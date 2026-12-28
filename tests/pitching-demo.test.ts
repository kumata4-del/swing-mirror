import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { len, mix, sub, type V } from '../src/core/figure/vec.ts'
import { BALL } from '../src/core/figure/baseball.ts'
import type { Solid } from '../src/core/figure/solid.ts'
import { drawShadows } from '../src/core/figure/room.ts'
import { LM } from '../src/core/landmarks.ts'
import { pitcher } from '../src/sports/pitching/demo/figure.ts'
import { demos } from '../src/sports/pitching/demo/index.ts'
import { drawFlight, drawStudio } from '../src/sports/pitching/demo/studio.ts'
import { landmarks, pose, shotOf, type Pose, type Style } from '../src/sports/pitching/demo/throw.ts'
import { advise } from '../src/sports/pitching/advice.ts'
import { compare } from '../src/sports/pitching/measures.ts'
import { pitching } from '../src/sports/pitching/index.ts'
import type { Analysis, Ctx, Metric, Side } from '../src/types.ts'
import { place } from '../src/view/body.ts'
import { greyOf } from './helpers.ts'
import { drawPanel, stand } from '../src/view/panel.ts'

const STYLES: Style[] = ['ideal', 'elbow', 'early', 'knee'], RATE = 240
const film = (style: Style, from = -1.95, to = 0.7) =>
  Array.from({ length: Math.round((to - from) * RATE) + 1 }, (_, i) => ({ t: from + i / RATE, p: pose(style, from + i / RATE, shotOf(style).size) }))

test('bones keep their length, and nothing is lost', () => {
  for (const style of STYLES) {
    const { size, floor } = shotOf(style)
    for (const { t, p } of film(style)) {
      for (const i of [0, 1]) for (const [a, b, share] of [[p.hip[i], p.knee[i], 24.5], [p.knee[i], p.ankle[i], 24.6], [p.shoulder[i], p.elbow[i], 18.6], [p.elbow[i], p.wrist[i], 14.6]] as [V, V, number][]) {
        assert.ok(Math.abs(len(sub(a, b)) - (share * size) / 100) < 0.001, `${style} at ${t.toFixed(3)}: ${(len(sub(a, b)) * 100 / size).toFixed(2)}, not ${share}`)
      }
      const all = landmarks(p, size)
      assert.equal(all.length, 33)
      assert.ok([...all, p.held].flat().every(Number.isFinite), `${style} at ${t.toFixed(3)}`)
      assert.ok(all.every(([x, y, z]) => y > floor!(x, z) - 0.03), `${style} at ${t.toFixed(3)}: below the ground`)
    }
  }
})

test('no part of the drawn body goes into the slope of the mound, the soles of both shoes included', () => {
  for (const style of STYLES) {
    const shot = shotOf(style)
    for (const { t } of film(style)) {
      const [{ at }] = pitcher(shot, style, t)
      let deepest = Infinity
      for (let i = 0; i < at.length; i += 3) deepest = Math.min(deepest, at[i + 1] - shot.floor!(at[i], at[i + 2]))
      assert.ok(deepest > -0.001, `${style} at ${t.toFixed(3)}: ${(1000 * deepest).toFixed(1)} mm`)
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

test('no limb goes through another one: the front leg passes behind the rear one, and the glove swings past the trunk', () => {
  /** The least distance between two lines, in percent of the height. */
  const apart = ([a, b]: [V, V], [c, d]: [V, V], size: number) => {
    let least = Infinity
    for (let i = 0; i <= 20; i++) for (let k = 0; k <= 20; k++) least = Math.min(least, len(sub(mix(a, b, i / 20), mix(c, d, k / 20))))
    return (least * 100) / size
  }
  for (const style of STYLES) {
    const { size } = shotOf(style)
    for (const { t, p } of film(style).filter((_, i) => i % 6 === 0)) {
      // From the middle of the thigh down.
      const [front, rear] = [0, 1].map((i): [V, V][] => [[mix(p.hip[i], p.knee[i], 0.5), p.knee[i]], [p.knee[i], p.ankle[i]]])
      if (t < -0.9) for (const a of front) for (const b of rear) assert.ok(apart(a, b, size) > 6, `${style}, legs at ${t.toFixed(3)}: ${apart(a, b, size).toFixed(1)}`)
      if (t > 0.2) assert.ok(apart([p.elbow[0], p.wrist[0]], [p.hips, p.neck], size) > 10, `${style}, glove arm at ${t.toFixed(3)}: ${apart([p.elbow[0], p.wrist[0]], [p.hips, p.neck], size).toFixed(1)}`)
    }
  }
})

test('no joint ever jumps', () => {
  // Metres per second squared. A real throwing hand comes to several thousand.
  const limits: [string, number, (p: Pose) => V][] = [['hips', 60, p => p.hips], ['head', 160, p => p.head], ['front knee', 160, p => p.knee[0]], ['rear knee', 200, p => p.knee[1]], ['rear ankle', 250, p => p.ankle[1]], ['rear toes', 250, p => p.toe[1]], ['throwing elbow', 1200, p => p.elbow[1]], ['throwing hand', 3200, p => p.hand[1]], ['glove', 500, p => p.hand[0]]]
  for (const style of STYLES) {
    const all = film(style).map(({ p }) => p)
    for (const [name, limit, joint] of limits) all.slice(1, -1).forEach((p, i) => {
      const [a, b, c] = [all[i], p, all[i + 2]].map(joint), pull = Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1], a[2] - 2 * b[2] + c[2]) * RATE ** 2
      assert.ok(pull < limit, `${style}, ${name}: ${pull.toFixed(0)} at ${((i + 1) / RATE - 1.95).toFixed(3)}`)
    })
  }
})

test('the ideal moves like the pitch on the film: a knee above the belt, a long stride, late shoulders, an arm laid back, a firm front leg, the rear foot high behind', () => {
  const { size } = shotOf('ideal'), pct = 100 / size, at = (t: number) => pose('ideal', t, size)
  const [set, lift, stride, land, cock, release, after, swing] = [-1.6, -0.95, -0.25, -0.14, -0.035, 0, 0.1, 0.32].map(at)
  /** Degrees around the vertical axis: 0 along the line to the target, 90 when the front of the body looks at it. */
  const turn = ([a, b]: [V, V]) => Math.atan2(b[2] - a[2], a[0] - b[0]) * 180 / Math.PI
  const bend = (a: V, b: V, c: V) => { const u = sub(a, b), v = sub(c, b); return Math.acos((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v))) * 180 / Math.PI }
  const lean = (p: Pose) => Math.atan2(p.neck[0] - p.hips[0], p.neck[1] - p.hips[1]) * 180 / Math.PI
  // Both hands in front of the face until the knee is up, over a straight rear leg.
  for (const p of [set, lift]) assert.ok(len(sub(p.hand[0], p.hand[1])) * pct < 9 && p.hand[1][1] > p.neck[1] - 0.05 * size)
  assert.ok((lift.knee[0][1] - lift.hip[0][1]) * pct > 4 && bend(lift.hip[1], lift.knee[1], lift.ankle[1]) > 150 && Math.abs(lean(lift)) < 10)
  // The hips move on first, while the chest stays closed. The foot comes down with the elbow at the shoulders and the hips far ahead of them.
  assert.ok((stride.hips[0] - lift.hips[0]) * pct > 25 && turn(stride.shoulder) < -20)
  assert.ok((land.ball[0][0] - land.ball[1][0]) * pct > 85 && turn(land.hip) - turn(land.shoulder) > 35 && turn(land.shoulder) < -20 && Math.abs(land.elbow[1][1] - land.shoulder[1][1]) * pct < 5)
  // The forearm lies back behind an elbow above the shoulder, and then whips over the front foot at the height of a bent trunk.
  assert.ok(cock.hand[1][0] < cock.elbow[1][0] - 0.1 * size && cock.elbow[1][1] > cock.shoulder[1][1] + 0.05 * size && turn(cock.shoulder) > 60)
  assert.ok(release.hand[1][1] > release.head[1] + 0.15 * size && Math.abs(release.hand[1][0] - release.toe[0][0]) * pct < 6 && lean(release) > 50 && bend(release.shoulder[1], release.elbow[1], release.wrist[1]) > 145)
  const speed = (t: number) => len(sub(at(t + 0.002).hand[1], at(t - 0.002).hand[1])) / 0.004, fastest = Array.from({ length: 100 }, (_, i) => -0.2 + i * 0.004).reduce((a, b) => (speed(b) > speed(a) ? b : a))
  assert.ok(Math.abs(fastest) < 0.013 && speed(fastest) > 28 && speed(fastest) < 38, `${speed(fastest)} at ${fastest}`)
  // The front knee gives a little and gets straighter from then on. The rear foot swings up above the hips, over a trunk that turns on.
  assert.ok(bend(release.hip[0], release.knee[0], release.ankle[0]) > 150 && bend(after.hip[0], after.knee[0], after.ankle[0]) >= bend(release.hip[0], release.knee[0], release.ankle[0]))
  assert.ok(after.hand[1][1] < after.head[1] - 0.35 * size && swing.ball[1][1] > swing.hips[1] + 0.1 * size && turn(swing.shoulder) > 110)
})

test('the clips are two cameras filming the same moment, with the whole body in the picture', () => {
  assert.deepEqual(demos.map(d => [d.id, d.label]), [['elbow', '肘下がり'], ['early', '体の開き'], ['knee', '前脚の壁']])
  for (const demo of demos) for (const [{ name, track }, called, fps, before] of [[demo.ideal(), '内蔵のお手本', 100, 1.95], [demo.self(), demo.label, 80, 1.9]] as const) {
    assert.deepEqual([name, track.width, track.height, track.frames.length], [called, 1000, 800, Math.round((before + 0.7) * fps) + 1])
    assert.ok(track.frames.every((f, i) => Math.abs(f.t - i / fps) < 1e-9 && f.p.length === 33 && f.w.length === 33))
    assert.ok(track.frames.every(f => f.p.every(q => q.x > 20 && q.x < 980 && q.y > 60 && q.y < 780)))
    const analysis = pitching.analyze(track), { release } = analysis.phases, side: Side = { role: 'self', name: '自分', clip: demo.self(), flip: false, track, analysis }
    assert.ok(Math.abs(track.frames[release].t - before) < 1e-9, `${called}: the ball leaves the hand in another frame than the release`)
    // The outermost joints, and what lies around them.
    const rim = 0.03 * analysis.body.scale, [from, to] = pitching.window
    for (const box of [{ x: 0, y: 0, w: 479, h: 560 }, { x: 0, y: 0, w: 390, h: 203 }]) track.frames.forEach((f, i) => {
      const shot = stand(box, side, i, pitching), at = f.t - before
      if (at >= from && at <= to) for (const q of f.p) for (const x of [q.x - rim, q.x + rim]) assert.ok(place(shot, { x, y: q.y }).x >= 0 && place(shot, { x, y: q.y }).x <= box.w, `${called} at ${at.toFixed(2)} is cut off by a pane ${box.w} wide`)
    })
  }
})

test('every pitcher can be painted, with and without the studio, and the ideal is the lightest of them', () => {
  const light: number[] = []
  for (const clip of [demos[0].ideal(), ...demos.map(d => d.self())]) {
    const { release } = pitching.analyze(clip.track).phases
    for (const i of [0, release, clip.track.frames.length - 1]) {
      const share = (only?: 'figure' | 'room') => {
        const ctx = createCanvas(250, 200).getContext('2d') as unknown as Ctx
        ctx.scale(0.25, 0.25)
        clip.draw(ctx, i, only)
        return ctx.getImageData(0, 0, 250, 200).data.filter((v, n) => n % 4 === 3 && v > 200).length / (250 * 200)
      }
      assert.equal(share(), 1)
      assert.equal(share('room'), 1)
      assert.ok(share('figure') > 0.03 && share('figure') < 0.2, `the pitcher covers ${share('figure')} of the picture`)
    }
    light.push(greyOf(clip, release))
  }
  assert.ok(Math.min(...light.slice(1).map(v => light[0] - v)) > 10, light.join())
})

test('nothing in the studio is placed by a number that is none', () => {
  const call = (...all: unknown[]): unknown => { for (const v of all) assert.ok(typeof v !== 'number' || Number.isFinite(v), all.join()); return ctx }
  const ctx = new Proxy({}, { set: () => true, get: () => call }) as Ctx
  for (const style of STYLES) {
    const shot = shotOf(style)
    drawStudio(ctx, shot)
    for (const { t, p } of film(style)) {
      drawShadows(ctx, shot, p)
      drawFlight(ctx, shot, style, t)
    }
  }
})

test('the ball lies in the fingers until the release, flies from there, and is gone once it has left the widest pane', () => {
  for (const style of STYLES) {
    const shot = shotOf(style), middle = ([, { at }]: Solid[]): V => { const sum = [0, 0, 0]; at.forEach((v, i) => { sum[i % 3] += v }); return sum.map(v => v / (at.length / 3)) as V }
    let last: V | undefined
    for (let t = -0.2; t < 0.004; t += 1 / RATE) {
      const all = pitcher(shot, style, t), spot = middle(all), { at } = all[0]
      let near = 0
      for (let i = 0; i < at.length; i += 3) if (len(sub([at[i], at[i + 1], at[i + 2]], spot)) < BALL + 0.012) near++
      if (t < 0) assert.ok(near > 40, `${style}: ${near} corners of the hand around the ball at ${t.toFixed(3)}`)
      if (last) assert.ok(len(sub(spot, last)) * RATE < 46, `${style}: the ball jumps at ${t.toFixed(3)}`)
      last = spot
    }
    assert.ok(pitcher(shot, style, 0.04).length > 1)
    assert.equal(pitcher(shot, style, 0.2).length, 1)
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
    // Afterwards the head comes to where the hand was, and the word gives way.
    for (let i = release + 1; i < release + 45; i++) {
      at.length = 0
      drawPanel(ctx as unknown as Ctx, box, { ...side, role }, i, { ...NONE, trace: true }, pitching, true)
      const now = place(stand(box, side, i, pitching), clip.track.frames[i].p[LM.nose])
      for (const [left, right, top, bottom] of at) assert.ok(now.x < left || now.x > right || now.y < top || now.y > bottom, `${w}x${h}: on the face ${i - release} frames later`)
    }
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
