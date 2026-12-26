import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advise } from '../src/sports/batting/advice.ts'
import { compare } from '../src/sports/batting/measures.ts'
import type { Analysis, Metric } from '../src/types.ts'

/** Every cause, and the word that stands for a minus in its sentence. */
const MINUS: Record<string, string> = {
  'head.forward': '捕手側へ', 'head.back': '捕手側へ', 'head.vertical': 'マイナス', 'top.separation': '胸が腰より', 'top.depth': '体より投手側へ', 'wall.knee': 'マイナス', 'wall.drift': '捕手側へ', 'wall.back': '捕手側へ',
  'grip.detour': 'マイナス', 'grip.away': 'マイナス', 'open.chest': '捕手側へ', 'open.order': '胸が腰より', 'open.turn': '捕手側へ', 'tempo.slow': 'マイナス', 'tempo.axis': 'マイナス',
}
const causes = Object.keys(MINUS)

function metric(cause: string, { ideal = 4, self = 15, digits = 0, gap = 1 } = {}): Metric {
  return { id: cause.split('.')[0], label: '', main: { label: '', unit: '', digits, ideal, self }, parts: [], range: [0, 1], gap, score: 50, cause, phase: `phase of ${cause}`, depth: false }
}
const card = (cause: string, numbers = {}) => advise([metric(cause, numbers)])[0]

test('the three largest gaps come first and carry their metric and phase', () => {
  const metrics = [['head.forward', 0.4], ['top.depth', 2.1], ['wall.knee', 0.36], ['grip.away', 0.9], ['open.chest', 0], ['tempo.slow', 1.4]]
    .map(([cause, gap]) => metric(cause as string, { gap: gap as number }))
  assert.deepEqual(advise(metrics).map(a => [a.metric, a.phase]), [['top', 'phase of top.depth'], ['tempo', 'phase of tempo.slow'], ['grip', 'phase of grip.away']])
  assert.equal(metrics[0].cause, 'head.forward', 'the list handed in stays as it was')
})

test('below a gap of 0.35 there is nothing to say', () => {
  assert.deepEqual(advise([]), [])
  assert.deepEqual(advise(causes.map(c => metric(c, { gap: 0.349 }))), [])
  assert.deepEqual(advise([metric('head.forward', { gap: 0.35 }), metric('wall.knee', { gap: NaN })]).map(a => a.metric), ['head'])
})

test('equal gaps keep the order head, top, wall, grip, open, tempo', () => {
  const six = ['tempo.axis', 'open.order', 'grip.detour', 'wall.drift', 'top.separation', 'head.vertical'].map(c => metric(c))
  assert.deepEqual(advise(six).map(a => a.metric), ['head', 'top', 'wall'])
  assert.deepEqual(advise(six.slice(0, 3)).map(a => a.metric), ['grip', 'open', 'tempo'])
})

test('every cause has a card of its own that fits its place', () => {
  const cards = causes.map(c => card(c, { ideal: 13.4, self: 25.9, digits: 1 }))
  const limits: [string, number, (a: (typeof cards)[0]) => string][] = [
    ['title', 18, a => a.title], ['gap', 72, a => a.gap], ['why', 80, a => a.why], ['cue', 40, a => a.cue], ['drill name', 14, a => a.drill.name], ['drill', 90, a => a.drill.how],
  ]
  for (const [name, limit, read] of limits) {
    const texts = cards.map(read)
    texts.forEach((t, i) => assert.ok(t.length > 0 && t.length <= limit, `${causes[i]} ${name}: ${t.length} characters`))
    if (name !== 'gap') assert.equal(new Set(texts).size, causes.length, `two causes share a ${name}`)
  }
  for (const a of cards) assert.match(a.drill.how, /\d+[球回]/, `${a.drill.name} does not say how many`)
})

test('every fault the comparison can find has its card, and the card shows the numbers of that fault', () => {
  // Every measured value is 100, but for one that is 40 more, 40 less or on the other side of zero. Reading a value tells its name.
  const names = new Set<string>()
  const swing = (odd = '', by = 0) => ({ facing: { lead: 'left', dir: 1 }, step: 0, values: new Proxy({}, { get: (_, name: string) => (names.add(name), name === odd ? 100 + by : 100) }) }) as unknown as Analysis
  assert.deepEqual(advise(compare(swing(), swing())), [])
  const titles = new Set<string>()
  for (const name of names) for (const by of [-40, 40, -250]) for (const { title, gap } of advise(compare(swing(), swing(name, by)))) {
    titles.add(title)
    assert.match(gap, new RegExp(`100.*${Math.abs(100 + by)}`), `${name}: ${gap}`)
  }
  assert.equal(titles.size, causes.length)
})

test('the gap sentence names both sides with their own numbers', () => {
  const says = (cause: string, ideal: number, self: number, digits: number, pattern: RegExp) => assert.match(card(cause, { ideal, self, digits }).gap, pattern)
  says('head.forward', 3.9, 13.1, 1, /お手本の頭は投手側へ身長の3\.9%、自分は投手側へ身長の13\.1%.*約16cmの差/)
  says('head.forward', -2.6, 6.1, 1, /お手本の頭は捕手側へ身長の2\.6%、自分は投手側へ身長の6\.1%.*約15cmの差/)
  says('head.back', 1.6, -8.4, 1, /お手本の頭は投手側へ身長の1\.6%、自分は捕手側へ身長の8\.4%.*約17cmの差/)
  says('head.vertical', 2, 7, 0, /お手本が身長の2%、自分が身長の7%.*約9cmの差/)
  says('top.separation', 28, -5, 0, /お手本は腰が胸より28度先、自分は胸が腰より5度先/)
  says('top.depth', 18, -3, 0, /お手本が身長の18%、自分が体より投手側へ身長の3%.*約36cmの差/)
  says('wall.knee', 168, 142, 0, /お手本が168度、自分が142度/)
  says('wall.drift', -1, 9, 0, /お手本の腰は捕手側へ身長の1%、自分は投手側へ身長の9%.*約17cmの差/)
  says('wall.back', 4, -9, 0, /お手本の腰は投手側へ身長の4%、自分は捕手側へ身長の9%.*約22cmの差/)
  says('grip.detour', 8, 27, 0, /お手本は8%、自分は27%遠回り/)
  says('grip.away', 22, 31, 0, /お手本が身長の22%、自分が身長の31%.*約15cmの差/)
  says('open.chest', -8, 25, 0, /お手本が捕手側へ8度、自分が投手側へ25度/)
  says('open.order', 0.05, -0.01, 2, /お手本は腰が胸より0\.05秒先、自分は胸が腰より0\.01秒先/)
  says('open.turn', 88, 20, 0, /お手本が投手側へ88度、自分が投手側へ20度/)
  says('tempo.slow', 0.24, 0.33, 2, /お手本は0\.24秒、自分は0\.33秒です。差の0\.09秒で、時速100kmの球は約2\.5m/)
  says('tempo.axis', 4, 15, 0, /お手本は4度、自分は15度/)
})

test('decimals are added until the two numbers differ', () => {
  assert.match(card('grip.away', { ideal: 21.6, self: 22.4 }).gap, /身長の21\.6%.*身長の22\.4%.*約1cmの差/)
  assert.match(card('head.vertical', { ideal: 2.11, self: 2.13 }).gap, /身長の2\.11%.*身長の2\.13%.*1cm未満の差/)
  assert.match(card('open.chest', { ideal: -0.04, self: 0.04 }).gap, /捕手側へ0\.04度.*投手側へ0\.04度/)
})

test('no value of any sign or size breaks a sentence', () => {
  const values = [-1234.5, -12.34, -1, -0.4, -0.004, -0, 0.004, 0.4, 1, 12.34, 1234.5]
  for (const cause of causes) for (const digits of [0, 1, 2]) for (const ideal of values) for (const self of values) if (ideal !== self) {
    const { gap } = card(cause, { ideal, self, digits })
    const found = gap.match(/お手本(\D*)([\d.]+)[^、]*、自分(\D*)([\d.]+)/) ?? assert.fail(gap)
    const [a, b] = [1, 3].map(i => +found[i + 1] * (found[i].includes(MINUS[cause]) ? -1 : 1))
    const half = 0.501 * 10 ** -(found[2].split('.')[1]?.length ?? 0)
    assert.ok(Math.abs(a - ideal) <= half && Math.abs(b - self) <= half, `${ideal} and ${self} became: ${gap}`)
    assert.notEqual(a, b, gap)

    // The length and the pitch have to follow from the numbers the reader sees.
    const apart = Math.abs(b - a)
    const [, cm] = gap.match(/約(\d+)cmの差/) ?? [], [, metres] = gap.match(/約([\d.]+)m進/) ?? []
    if (cm) assert.ok(+cm >= 1 && Math.abs(+cm - apart * 1.7) <= 0.501, gap)
    if (gap.includes('1cm未満')) assert.ok(apart * 1.7 < 1, gap)
    if (metres) assert.ok(Math.abs(+metres / (apart * 27.78) - 1) < 0.06, gap)
    assert.doesNotMatch(gap, /NaN|undefined|Infinity|[-−°０-９％．ｃｍ]/, gap)
  }
})
