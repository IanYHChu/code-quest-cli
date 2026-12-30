import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Game } from '../types'
import { FRESH, conclude, enqueue } from './game'

const RUN = { args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } } as const
const BAND = {
  plugin: 'code-quest', component: 'AbovePrompt', surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 76, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const START = { cwd: '/repo', surface: 'terminal', isInteractive: true } as const

// the engine beneath a session start: a clock, the command table, a store that records what the
// plugin keeps, and a log that takes its lines
function boot(on: On, saved?: unknown): { store: Map<string, unknown>; clock: MockClock; elsewhere(run: unknown): void } {
  const store = new Map<string, unknown>(saved === undefined ? [] : [['game', saved]])
  let version = store.size
  const clock = mock.clock(on)
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('store.get', (_$, e) => ({ value: store.get(e.key), version }))
  on('store.set', (_$, e) => {
    const isSet = e.ifVersion === undefined || e.ifVersion === version
    if (isSet) {
      store.set(e.key, e.value)
      version++
    }
    return { value: e.ifVersion === undefined ? undefined : { isSet, version } }
  })
  on('ui.log', () => ({ value: undefined }))
  // another session writes the run
  const elsewhere = (run: unknown) => {
    store.set('game', run)
    version++
  }
  return { store, clock, elsewhere }
}

// the run the band shows: "run 7, no elements" on the hero's third row
async function runShown($: Engine): Promise<number> {
  const ui = await $.ui.mount(BAND)
  const row = await ui.find({ type: 'Text', text: /^run \d+, no elements$/ })
  await ui.unmount()
  return Number(/\d+/.exec(row?.text ?? '')?.[0] ?? NaN)
}

test('a new session picks up the saved run', async ($, on) => {
  const saved: Game = { ...FRESH, run: 7, steps: 40 }
  boot(on, saved)
  await $.session.start(START)
  expect(await runShown($)).toBe(7)
})

test("a save from another build's shape starts fresh", async ($, on) => {
  boot(on, { version: 1, run: 9 })
  await $.session.start(START)
  expect(await runShown($)).toBe(1)
})

test('each tool call is saved for the next session', async ($, on) => {
  const { store } = boot(on)
  on('tool.call', () => ({ result: { stdout: '' }, text: '' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  expect(store.get('game')).toMatchObject({ steps: 1 })
})

test('a run another session moved on is taken up, and the change made on top', async ($, on) => {
  const { store, elsewhere } = boot(on, { ...FRESH, run: 2 })
  on('tool.call', () => ({ result: { stdout: '' }, text: '' }) as never)
  await $.session.start(START)
  elsewhere({ ...FRESH, run: 6, steps: 10 })
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  expect(store.get('game')).toMatchObject({ run: 6, steps: 11 })
  expect(await runShown($)).toBe(6)
})

test('tool calls at the same time each count', async ($, on) => {
  const { store } = boot(on)
  on('tool.call', () => ({ result: { stdout: '' }, text: '' }) as never)
  await $.session.start(START)
  await Promise.all([1, 2, 3, 4, 5].map(() => $.tool.call({ tool: 'Bash', command: 'ls' } as never)))
  expect(store.get('game')).toMatchObject({ steps: 5 })
})

test('a fight two sessions play ends once', async ($, on) => {
  const fought = enqueue(FRESH, { name: 'a rat', source: 'x.ts', element: null, hp: 1, atk: 1, isBoss: false, intro: '' })
  const { store, clock, elsewhere } = boot(on, fought)
  await $.session.start(START)
  // the other session saw the fight out, and equipped what it dropped
  const over = conclude(fought)
  const won = { ...over, bag: [], gear: { ...over.gear, [over.bag[0]!.slot]: over.bag[0]! } }
  elsewhere(won)
  for (let i = 0; i < fought.fight!.frames.length + 12; i++) await clock.advance(260)
  expect(store.get('game')).toEqual(won)
})

test('/cq-help explains the band, the gear keys and the commands', async $ => {
  const { text } = await $.command.run({ command: 'cq-help', ...RUN })
  for (const s of ['THE BAND', 'q previous, a next, e equip, z drop', '/cq-nudge', '/cq-reroll']) expect(text).toContain(s)
})

test('/cq-reroll asks first; only "Reroll" starts over', async ($, on) => {
  const { store } = boot(on, { ...FRESH, run: 5 })
  let answer = 'Keep playing'
  on('tool.call', { tool: 'AskUserQuestion' }, (_$, e) => {
    const q = (e as unknown as { questions: { question: string }[] }).questions[0]?.question ?? ''
    return { result: { questions: [], answers: { [q]: answer } }, text: '' } as never
  })
  await $.session.start(START)
  expect((await $.command.run({ command: 'cq-reroll', ...RUN })).text).toMatch(/cancelled/)
  expect(await runShown($)).toBe(5)
  answer = 'Reroll'
  expect((await $.command.run({ command: 'cq-reroll', ...RUN })).text).toMatch(/rerolled/)
  expect(await runShown($)).toBe(1)
  expect(store.get('game')).toMatchObject({ run: 1 })
})
