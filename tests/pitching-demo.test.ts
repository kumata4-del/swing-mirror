import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { len, sub, type V } from '../src/core/figure/vec.ts'
import { LM } from '../src/core/landmarks.ts'
import { demos } from '../src/sports/pitching/demo/index.ts'
import { landmarks, pose, shotOf, type Pose, type Style } from '../src/sports/pitching/demo/throw.ts'
import { advise } from '../src/sports/pitching/advice.ts'
import { compare } from '../src/sports/pitching/measures.ts'
import { pitching } from '../src/sports/pitching/index.ts'
import type { Analysis, Ctx, Metric, Side } from '../src/types.ts'
import { place } from '../src/view/body.ts'
import { drawPanel, stand } from '../src/view/panel.ts'

const STYLES: Style[] = ['ideal', 'elbow', 'early', 'knee'], RATE = 240
const film = (style: Style, from = -1.85, to = 0.7) =>
  Array.from({ length: Math.round((to - from) * RATE) + 1 }, (_, i) => ({ t: from + i / RATE, p: pose(style, from + i / RATE, shotOf(style).size) }))

test('bones keep their length, and nothing is lost', () => {
  for (const style of STYLES) {
    const { size } = shotOf(style)
    for (const { t, p } of film(style)) {
      for (const i of [0, 1]) for (const [a, b, share] of [[p.hip[i], p.knee[i], 24.5], [p.knee[i], p.ankle[i], 24.6], [p.shoulder[i], p.elbow[i], 18.6], [p.elbow[i], p.wrist[i], 14.6]] as [V, V, number][]) {
        assert.ok(Math.abs(len(sub(a, b)) - (share * size) / 100) < 0.001, `${style} at ${t.toFixed(3)}: ${(len(sub(a, b)) * 100 / size).toFixed(2)}, not ${share}`)
      }
      const all = landmarks(p, size)
      assert.equal(all.length, 33)
      assert.ok([...all, p.held].flat().every(Number.isFinite), `${style} at ${t.toFixed(3)}`)
      assert.ok(all.every(([, y]) => y > -0.03), `${style} at ${t.toFixed(3)}: below the ground`)
    }
  }
})

test('the front foot stands once it has landed, the rear one until the push', () => {
  for (const style of STYLES) {
    const all = film(style), last = all[all.length - 1].p, first = all[0].p
    for (const { t, p } of all) {
      if (t > -0.1) assert.ok(len(sub(p.ball[0], last.ball[0])) < 0.005, `${style}, front foot at ${t.toFixed(3)}`)
      if (t < -0.4) assert.ok(len(sub(p.ball[1], first.ball[1])) < 0.01, `${style}, rear foot at ${t.toFixed(3)}`)
    }
  }
})

test('no joint ever jumps', () => {
  // Metres per second squared. A real throwing hand comes to several thousand.
  const limits: [string, number, (p: Pose) => V][] = [['hips', 60, p => p.hips], ['head', 90, p => p.head], ['front knee', 160, p => p.knee[0]], ['rear knee', 200, p => p.knee[1]], ['throwing elbow', 700, p => p.elbow[1]], ['throwing hand', 3200, p => p.hand[1]], ['glove', 500, p => p.hand[0]]]
  for (const style of STYLES) {
    const all = film(style).map(({ p }) => p)
    for (const [name, limit, joint] of limits) all.slice(1, -1).forEach((p, i) => {
      const [a, b, c] = [all[i], p, all[i + 2]].map(joint), pull = Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1], a[2] - 2 * b[2] + c[2]) * RATE ** 2
      assert.ok(pull < limit, `${style}, ${name}: ${pull.toFixed(0)} at ${((i + 1) / RATE - 1.85).toFixed(3)}`)
    })
  }
})

test('the clips are two cameras filming the same moment, with the whole body in the picture', () => {
  assert.deepEqual(demos.map(d => [d.id, d.label]), [['elbow', '肘下がり'], ['early', '体の開き'], ['knee', '前脚の壁']])
  for (const demo of demos) for (const [{ name, track }, called, fps, before] of [[demo.ideal(), '内蔵のお手本', 100, 1.7], [demo.self(), demo.label, 80, 1.85]] as const) {
    assert.deepEqual([name, track.width, track.height, track.frames.length], [called, 1000, 800, Math.round((before + 0.7) * fps) + 1])
    assert.ok(track.frames.every((f, i) => Math.abs(f.t - i / fps) < 1e-9 && f.p.length === 33 && f.w.length === 33))
    assert.ok(track.frames.every(f => f.p.every(q => q.x > 20 && q.x < 980 && q.y > 60 && q.y < 780)))
  }
})

test('every frame can be painted, with and without the ground', () => {
  /** Takes every call of a canvas and refuses numbers that are none. */
  const call = (...args: unknown[]) => {
    for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) assert.fail('not a number')
    return { addColorStop() {} }
  }
  const strict = new Proxy({}, { set: () => true, get: () => call }) as Ctx
  for (const clip of [demos[0].ideal(), ...demos.map(d => d.self())]) {
    clip.track.frames.forEach((_, i) => {
      clip.draw(strict, i)
      if (i % 10 === 0) clip.draw(strict, i, true)
    })
    for (const i of [0, clip.track.frames.length >> 1, clip.track.frames.length - 1]) {
      const share = (figureOnly: boolean) => {
        const ctx = createCanvas(250, 200).getContext('2d') as unknown as Ctx
        ctx.scale(0.25, 0.25)
        clip.draw(ctx, i, figureOnly)
        return ctx.getImageData(0, 0, 250, 200).data.filter((v, n) => n % 4 === 3 && v > 200).length / (250 * 200)
      }
      assert.equal(share(false), 1)
      assert.ok(share(true) > 0.03 && share(true) < 0.2, `the pitcher covers ${share(true)} of the picture`)
    }
  }
})

const [demo] = demos, clip = demo.self(), side: Side = { role: 'self', name: '自分', clip, flip: false, track: clip.track, analysis: pitching.analyze(clip.track) }
const NONE = { picture: false, bones: false, tool: false, trace: false, joint: false, level: false, headLine: false }

test('every layer of the picture can be switched on alone, and the release has its name on it', () => {
  const words: string[] = []
  const paint = (layers: Partial<typeof NONE>) => {
    const ctx = createCanvas(480, 560).getContext('2d'), write = ctx.fillText.bind(ctx)
    ctx.fillText = (text: string, ...at: [number, number]) => { words.push(text); write(text, ...at) }
    drawPanel(ctx as unknown as Ctx, { x: 0, y: 0, w: 480, h: 560 }, side, side.analysis.phases.land, { ...NONE, ...layers }, pitching, true)
    return Buffer.from(ctx.getImageData(0, 0, 480, 560).data.buffer).toString('base64')
  }
  const seen = new Set([paint({})])
  for (const layer of ['picture', 'bones', 'trace', 'joint', 'level', 'headLine'] as const) {
    seen.add(paint({ [layer]: true }))
    assert.deepEqual(words.splice(0), layer === 'trace' ? ['リリース'] : [], layer)
  }
  assert.equal(seen.size, 7)
})

test('the name of the release stays inside the picture, however small, and off the head', () => {
  for (const role of ['ideal', 'self'] as const) for (const [w, h] of [[150, 170], [280, 150], [180, 290], [480, 560], [960, 560]]) {
    const ctx = createCanvas(w, h).getContext('2d'), write = ctx.fillText.bind(ctx), at: number[][] = []
    ctx.fillText = (text: string, x: number, y: number) => {
      const m = ctx.measureText(text)
      at.push([x - m.actualBoundingBoxLeft, x + m.actualBoundingBoxRight, y - m.actualBoundingBoxAscent, y + m.actualBoundingBoxDescent])
      write(text, x, y)
    }
    const box = { x: 0, y: 0, w, h }, { release } = side.analysis.phases
    drawPanel(ctx as unknown as Ctx, box, { ...side, role }, release, { ...NONE, trace: true }, pitching, true)
    const [[left, right, top, bottom]] = at, nose = place(stand(box, side, release, pitching), clip.track.frames[release].p[LM.nose])
    assert.equal(at.length, 1)
    assert.ok(left >= 0 && right <= w && top >= 0 && bottom <= h, `${w}x${h}: ${at[0].map(Math.round)}`)
    assert.ok(nose.x < left || nose.x > right || nose.y < top || nose.y > bottom, `${w}x${h}: on the head`)
  }
})

test('the path of an arm that was not seen is dashed', () => {
  const dashes = (v: number) => {
    let n = 0
    const ctx = createCanvas(480, 560).getContext('2d'), set = ctx.setLineDash.bind(ctx)
    ctx.setLineDash = (dash: number[]) => { if (dash.length) n++; set(dash) }
    const { release } = side.analysis.phases, frames = clip.track.frames.map((f, k) => (Math.abs(k - release) > 2 ? f : { ...f, p: f.p.map(q => ({ ...q, v })) }))
    drawPanel(ctx as unknown as Ctx, { x: 0, y: 0, w: 480, h: 560 }, { ...side, track: { ...clip.track, frames } }, release, { ...NONE, trace: true, joint: true }, pitching, true)
    return n
  }
  assert.equal(dashes(0.95), 0)
  assert.ok(dashes(0.4) >= 2)
})

/** Every cause, and the word that stands for a minus in its sentence. */
const MINUS: Record<string, string> = {
  'elbow.low': '下へ', 'elbow.layback': 'マイナス', 'open.early': '二塁側へ', 'open.separation': '胸が腰より', 'wall.knee': 'マイナス', 'wall.drift': '身長のマイナス', 'head.ahead': '後ろへ', 'head.vertical': 'マイナス',
  'release.behind': '後ろへ', 'release.bent': 'マイナス', 'release.short': '上へ', 'tempo.stride': 'マイナス', 'tempo.slow': 'マイナス',
}
const causes = Object.keys(MINUS)
const card = (cause: string, { ideal = 4, self = 15, digits = 0 } = {}) =>
  advise([{ id: cause.split('.')[0], label: '', main: { label: '', unit: '', digits, ideal, self }, parts: [], range: [0, 1], gap: 1, score: 50, cause, phase: 'land', depth: false } satisfies Metric])[0]

test('every cause has a card of its own that fits its place', () => {
  const cards = causes.map(c => card(c, { ideal: 13.4, self: 25.9, digits: 1 }))
  for (const [name, limit, text] of [['title', 18, a => a.title], ['gap', 72, a => a.gap], ['why', 80, a => a.why], ['cue', 40, a => a.cue], ['drill name', 14, a => a.drill.name], ['drill', 90, a => a.drill.how]] as [string, number, (a: (typeof cards)[0]) => string][]) {
    const texts = cards.map(text)
    texts.forEach((t, i) => assert.ok(t.length > 0 && t.length <= limit, `${causes[i]} ${name}: ${t.length} characters`))
    if (name !== 'gap') assert.equal(new Set(texts).size, causes.length, `two causes share a ${name}`)
  }
  for (const a of cards) assert.match(a.drill.how, /\d+[球回]/, `${a.drill.name} does not say how many`)
})

test('every fault the comparison can find has its card, and the card shows the numbers of that fault', () => {
  // Every measured value is 100, but for one that is 40 more, 40 less or on the other side of zero. The height of the elbow is measured in two ways.
  const names = new Set<string>()
  const throwing = (odd = '', by = 0) => ({ facing: { lead: 'left', dir: 1 }, step: 0, values: new Proxy({}, { get: (_, key: string) => { const name = key === 'raised' ? 'elbow' : key; names.add(name); return name === odd ? 100 + by : 100 } }) }) as unknown as Analysis
  assert.deepEqual(advise(compare(throwing(), throwing())), [])
  // As much as the report has room for beside its numbers.
  for (const { main, parts } of compare(throwing(), throwing())) for (const { label } of [main, ...parts]) assert.ok(label.length <= 13, label)
  const titles = new Set<string>()
  for (const name of names) for (const by of [-40, 40, -250]) for (const { title, gap } of advise(compare(throwing(), throwing(name, by)))) {
    titles.add(title)
    assert.match(gap, new RegExp(`100.*${Math.abs(100 + by)}`), `${name}: ${gap}`)
  }
  assert.equal(titles.size, causes.length)
})

test('no value of any sign or size breaks a sentence', () => {
  const values = [-1234.5, -12.34, -1, -0.4, -0.004, -0, 0.004, 0.4, 1, 12.34, 1234.5]
  for (const cause of causes) for (const digits of [0, 1, 2]) for (const ideal of values) for (const self of values) if (ideal !== self) {
    const { gap } = card(cause, { ideal, self, digits })
    const found = gap.match(/お手本(\D*)([\d.]+)[^、]*、(?:自分)(\D*)([\d.]+)/) ?? assert.fail(gap)
    const [a, b] = [1, 3].map(i => +found[i + 1] * (found[i].includes(MINUS[cause]) ? -1 : 1))
    const half = 0.501 * 10 ** -(found[2].split('.')[1]?.length ?? 0)
    assert.ok(Math.abs(a - ideal) <= half && Math.abs(b - self) <= half, `${ideal} and ${self} became: ${gap}`)
    const apart = Math.abs(b - a), [, cm] = gap.match(/約(\d+)cmの差/) ?? []
    if (cm) assert.ok(+cm >= 1 && Math.abs(+cm - apart * 1.7) <= 0.501, gap)
    if (gap.includes('1cm未満')) assert.ok(apart * 1.7 < 1, gap)
    assert.doesNotMatch(gap, /NaN|undefined|Infinity|[-−°０-９％．ｃｍ]/, gap)
  }
})
