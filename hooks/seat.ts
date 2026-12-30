// One game at a time. The claude-mods-games games share the band above the prompt and the same letter
// keys, and a key two mods both draw a Button for presses neither. So each game keeps a seat, the
// time it was last called up, where the others can read it: the latest has the band, and the rest
// draw nothing and stand still until their command calls them up. The seat is stored too, so the
// next session opens with the same game; a game just installed takes the band the first time.
//
// This file is the same in every game but for ME and MINE. A new game is added to the list in each.
import { read } from 'claude-code'
import type { EngineInterface, StateDollar } from 'claude-code'

const ME = 'code-quest'
const MINE = { plugin: 'code-quest', key: 'seat' } as const

const MAH_JONG = { plugin: 'mah-jong', key: 'seat' } as const
const HOLD_EM = { plugin: 'hold-em', key: 'seat' } as const
const CODE_QUEST = { plugin: 'code-quest', key: 'seat' } as const
const COIN_PUSHER = { plugin: 'coin-pusher', key: 'seat' } as const
const PLUGINS = { plugin: 'engine', key: 'plugins' } as const

const STORE_KEY = 'seat'
type Dollar = StateDollar & Pick<EngineInterface, 'store' | 'clock'>

// the other games' seats: those that took one this session and have not been turned off since
async function others($: StateDollar): Promise<{ name: string; at: number }[]> {
  const loaded = await read($, PLUGINS)
  const seats = [
    { name: 'mah-jong', at: await read($, MAH_JONG) },
    { name: 'hold-em', at: await read($, HOLD_EM) },
    { name: 'code-quest', at: await read($, CODE_QUEST) },
    { name: 'coin-pusher', at: await read($, COIN_PUSHER) },
  ]
  return seats.flatMap(({ name, at }) =>
    name === ME || at === undefined || (loaded && !loaded.some(p => p.name === name && p.state === 'enabled')) ? [] : [{ name, at }])
}

// whether this game has the band; read while drawing, it draws again as the band changes hands
export async function isSeated($: StateDollar): Promise<boolean> {
  const mine = (await read($, MINE)) ?? 0
  return (await others($)).every(o => mine > o.at || (mine === o.at && ME < o.name))
}

// this game called up: the others give way
export async function takeSeat($: Dollar): Promise<void> {
  const at = Math.max(await $.clock.now(), ...(await others($)).map(o => o.at + 1))
  await $.state.set(MINE, at)
  await $.store.set(STORE_KEY, at)
}

// as a session starts: the seat the last one left; a hot reload keeps the one it holds
export async function restoreSeat($: Dollar): Promise<void> {
  if ((await $.state.get(MINE)).version !== 0) return
  const held = await $.store.get(STORE_KEY)
  if (typeof held === 'number') await $.state.set(MINE, held)
  else await takeSeat($)
}
