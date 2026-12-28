import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mirror } from '../src/core/landmarks.ts'
import { match, score } from '../src/core/score.ts'
import { clean } from '../src/core/signal.ts'
import { demos } from '../src/sports/batting/demo/index.ts'
import { moments, pose, sample, shotOf, type Pose, type Style } from '../src/sports/batting/demo/swing.ts'
import { mix, sub, type V } from '../src/core/figure/vec.ts'
import { batting } from '../src/sports/batting/index.ts'
import type { Analysis, Frame, Track } from '../src/types.ts'
import { FIXTURES, fixture } from './helpers.ts'

const { analyze, compare, advise } = batting
const DEG = 180 / Math.PI
// Right-handed and seen from the chest side: the pitcher is on the right, the plate toward the camera.
// The everyday swing, with a leg kick.
const good = sample('plain', 60, -1.2, 0.75), ideal = analyze(good), S = ideal.body.scale, METRES = shotOf('plain').size
const real = FIXTURES.map(name => clean(fixture(name).raw)!)
const by = (a: Analysis, b: Analysis) => Object.fromEntries(compare(a, b).map(m => [m.id, m]))

test('the same swing has no gap, also at another size and place and in a mirror', () => {
  const small: Track = { ...good, frames: good.frames.map(f => ({ ...f, p: f.p.map(q => ({ ...q, x: 0.4 * q.x + 77, y: 0.4 * q.y + 31 })) })) }
  for (const [a, b] of [[good, good], [good, small], [good, mirror(good)], ...real.flatMap(r => [[r, r], [r, mirror(r)]])]) {
    const metrics = compare(analyze(a), analyze(b))
    assert.deepEqual(metrics.map(m => m.id), ['head', 'top', 'wall', 'grip', 'open', 'tempo'])
    for (const m of metrics) assert.ok(m.gap < 1e-6 && m.score === 100, `${m.id}: ${m.gap}`)
    assert.equal(match(metrics), 100)
    assert.deepEqual(advise(metrics), [])
  }
})

test('a mirror image has the same values, the other facing and a mirrored ground', () => {
  for (const track of [good, ...real]) {
    const a = analyze(track), b = analyze(mirror(track))
    assert.deepEqual(b.facing, { lead: a.facing.lead === 'left' ? 'right' : 'left', dir: -a.facing.dir })
    assert.deepEqual([b.phases, b.auto, b.notes], [a.phases, a.auto, a.notes])
    for (const [key, v] of Object.entries(a.values)) assert.ok(Math.abs(b.values[key] - v) < 1e-6, `${key}: ${b.values[key]}, not ${v}`)
    a.body.origin.forEach((o, k) => assert.ok(Math.hypot(track.width - o.x - b.body.origin[k].x, o.y - b.body.origin[k].y) < 1e-6))
    a.curve.forEach((v, k) => assert.ok(Math.abs(b.curve[k] - v) < 1e-6))
    mirror(mirror(track)).frames.forEach((f, k) => f.p.forEach((q, i) => assert.ok(Math.abs(q.x - track.frames[k].p[i].x) < 1e-9 && q.v === track.frames[k].p[i].v)))
  }
})

test('the values of the drawn swings are those of their joints', () => {
  const turn = ([front, rear]: [V, V]) => Math.atan2(rear[2] - front[2], front[0] - rear[0]) * DEG
  const fromUp = (low: V, high: V) => Math.atan2(high[0] - low[0], high[1] - low[1]) * DEG
  const range = (x: number[]) => Math.max(...x) - Math.min(...x)
  for (const style of ['ideal', 'plain', 'lunge', 'door', 'bob'] as Style[]) {
    const { size } = shotOf(style), at = (t: number) => pose(style, t, size), pct = 100 / size, { stance, stride } = moments(style)
    const film = (from: number, to: number) => Array.from({ length: Math.round((to - from) * 240) + 1 }, (_, i) => at(from + i / 240))
    const start = at(stance), land = at(stride), hit = at(0), behind = (p: Pose) => (p.neck[0] + p.hips[0]) / 2 - mix(p.hand[0], p.hand[1], 0.5)[0]
    const exact = {
      headForward: (hit.head[0] - start.head[0]) * pct,
      headVertical: range(film(stance, 0).map(p => p.head[1])) * pct,
      separation: turn(land.hip) - turn(land.shoulder),
      topDepth: Math.max(...film(stance, stride).map(behind)) * pct,
      knee: 180 - Math.abs(fromUp(hit.knee[0], hit.hip[0]) - fromUp(hit.ankle[0], hit.knee[0])),
      drift: sub(hit.hips, land.hips)[0] * pct,
      chest: turn(land.shoulder) - turn(start.shoulder),
      turned: Math.max(...film(stride, moments(style).follow).map(p => turn(p.shoulder))) - turn(start.shoulder),
      axis: range(film(stride, 0.2).map(p => fromUp(p.hips, p.neck))),
    }
    const { values } = analyze(sample(style, 120, -1.2, 0.75))
    // The follow-through is found once the hands are nearly up, when the chest of the ideal still turns.
    for (const [key, v] of Object.entries(exact)) assert.ok(Math.abs(values[key] - v) < (key !== 'turned' ? 3 : style === 'ideal' ? 20 : 5), `${style} ${key}: ${values[key].toFixed(1)}, not ${v.toFixed(1)}`)
  }
})

test('the values of the real swings are possible for a person', () => {
  const limits: Record<string, [number, number]> = {
    headForward: [-10, 30], headVertical: [2, 20], separation: [-10, 50], topDepth: [8, 30], knee: [130, 180], drift: [-5, 12],
    detour: [0, 15], away: [5, 35], chest: [-10, 40], order: [-0.04, 0.08], turned: [40, 130], time: [0.15, 0.33], axis: [3, 30],
  }
  for (const track of real) {
    const { values } = analyze(track)
    assert.deepEqual(Object.keys(values), Object.keys(limits))
    for (const [key, [low, high]] of Object.entries(limits)) assert.ok(values[key] >= low && values[key] <= high, `${key} ${values[key].toFixed(2)}`)
  }
})

test('a camera that follows the batter changes nothing', () => {
  assert.ok(ideal.body.origin.every(o => o.x === ideal.body.origin[0].x && o.y === ideal.body.origin[0].y), 'a steady camera has one ground point')
  const moved = good.frames.map(({ t }) => ({ x: 0.6 * S * (t + 0.1 * Math.sin(4 * t)), y: 0.06 * S * t }))
  const a = analyze({ ...good, frames: good.frames.map((f, k) => ({ ...f, p: f.p.map(q => ({ ...q, x: q.x - moved[k].x, y: q.y + moved[k].y })) })) })
  assert.deepEqual(a.phases, ideal.phases)
  for (const [key, v] of Object.entries(ideal.values)) assert.ok(Math.abs(a.values[key] - v) < (key === 'time' || key === 'order' ? 0.005 : 1), `${key}: ${a.values[key].toFixed(3)}, not ${v.toFixed(3)}`)
  for (let k = ideal.phases.stance; k <= ideal.phases.follow; k++) {
    const { x, y } = a.body.origin[k], o = ideal.body.origin[k]
    assert.ok(Math.hypot(x + moved[k].x - o.x, y - moved[k].y - o.y) < 0.03 * S, `the ground point slides at frame ${k}`)
  }
})

/** 0 before `from`, 1 after `to`, seconds from contact. */
const ramp = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)))
const HEAD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], HANDS = [15, 16, 17, 18, 19, 20, 21, 22], LEGS = [25, 26, 27, 28, 29, 30, 31, 32]

/** The ideal with something changed in every frame; `t` is seconds from contact. */
function changed(change: (f: Frame, t: number, k: number) => void): Track {
  const copy = structuredClone(good)
  copy.frames.forEach((f, k) => change(f, f.t - 1.2, k))
  return copy
}
const push = (f: Frame, ids: number[], forward: number, up = 0) => { for (const i of ids) { f.p[i].x += forward * S; f.p[i].y -= up * S } }
/** Turns the shoulders (11) or the hips (23) toward the pitcher, in the world only. */
function twist(f: Frame, i: number, angle: number) {
  const a = f.w[i], b = f.w[i + 1], x = (a.x - b.x) / 2, z = (a.z - b.z) / 2, c = Math.cos(angle / DEG), s = Math.sin(angle / DEG), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2
  Object.assign(a, { x: mx + x * c - z * s, z: mz + x * s + z * c })
  Object.assign(b, { x: mx - x * c + z * s, z: mz - x * s - z * c })
}
/** The same way of the body, but the time from landing to contact lasts `times` as long. */
const paced = (times: number) => changed(f => { const t = f.t - 1.2; f.t += Math.min(0, Math.max(-0.25, t)) * (times - 1) })

const FAULTS: [cause: string, more: 1 | -1, Track][] = [
  ['head.forward', 1, changed((f, t) => push(f, HEAD, 0.12 * ramp(t, -0.6, 0)))],
  ['head.back', -1, changed((f, t) => push(f, HEAD, -0.12 * ramp(t, -0.6, 0)))],
  ['head.vertical', 1, changed((f, t) => push(f, HEAD, 0, -0.12 * ramp(t, -0.6, -0.3) * (1 - ramp(t, -0.3, 0))))],
  ['top.depth', -1, changed((f, t) => push(f, HANDS, 0.12 * (1 - ramp(t, -0.2, 0))))],
  ['top.separation', -1, changed((f, t) => twist(f, 23, -50 * ramp(t, -0.4, -0.25) * (1 - ramp(t, -0.15, 0))))],
  ['wall.knee', -1, changed(f => push(f, [25], 0.09))],
  ['wall.drift', 1, changed((f, t) => { const by = 0.09 * ramp(t, -0.2, 0); push(f, [...f.p.keys()].filter(i => !LEGS.includes(i)), by); push(f, [25, 26], by / 2) })],
  ['wall.back', -1, changed((f, t) => { const by = -0.14 * ramp(t, -0.2, 0); push(f, [...f.p.keys()].filter(i => ![...LEGS, ...HEAD].includes(i)), by); push(f, [25, 26], by / 2) })],
  ['grip.detour', 1, changed((f, t) => { for (const i of HANDS) f.w[i].z -= 0.12 * METRES * ramp(t, -0.2, -0.1) * (1 - ramp(t, -0.1, 0)) })],
  ['grip.away', 1, changed(f => { for (const i of HANDS) f.w[i].z -= 0.25 * METRES })],
  ['open.chest', 1, changed((f, t) => { const by = 45 * ramp(t, -0.6, -0.3) * (1 - ramp(t, -0.15, 0.3)); twist(f, 11, by); twist(f, 23, by) })],
  ['open.order', -1, changed((f, _, k) => { const early = good.frames[Math.max(0, k - 7)].w; for (const i of [23, 24]) f.w[i] = { ...early[i] } })],
  ['open.turn', -1, changed(f => { for (const i of [11, 23]) twist(f, i, -DEG * Math.atan2(f.w[i].z - f.w[i + 1].z, f.w[i].x - f.w[i + 1].x)) })],
  ['tempo.slow', 1, paced(1.8)],
  ['tempo.axis', 1, changed((f, t) => push(f, [...HEAD, 11, 12, 13, 14, ...HANDS], -0.12 * ramp(t, 0, 0.12)))],
]

test('a fault in one part of the body shows in its own metric, in the right direction', () => {
  for (const [cause, more, track] of FAULTS) {
    const id = cause.split('.')[0], metrics = by(ideal, analyze(track)), m = metrics[id]
    assert.equal(m.cause, cause, `${cause}: found ${m.cause} with ${m.gap.toFixed(2)}`)
    assert.equal(Math.sign(m.main.self - m.main.ideal), more, cause)
    assert.ok(m.gap > 0.5 && m.score < 80, `${cause}: a gap of ${m.gap.toFixed(2)} only`)
    assert.ok(Object.values(metrics).every(o => o.gap <= m.gap), `${cause}: ${Object.values(metrics).map(o => `${o.id} ${o.gap.toFixed(2)}`)}`)
    for (const o of Object.values(metrics)) for (const v of [o.main.ideal, o.main.self]) assert.ok(v > o.range[0] && v < o.range[1], `${o.id}: ${v} lies outside of ${o.range}`)
  }
})

test('being better than the ideal costs nothing', () => {
  for (const [cause, , track] of FAULTS) {
    const m = by(analyze(track), ideal)[cause.split('.')[0]]
    assert.ok(m.gap < 0.25, `${cause}: ${m.gap.toFixed(2)} for ${m.cause}`)
  }
})

test('a time counts only when it differs by more than the frames of both videos', () => {
  assert.ok(Math.abs(ideal.step - 1 / 60) < 1e-9)
  const slower = { ...ideal, values: { ...ideal.values, time: ideal.values.time + 0.08 } }, coarse = { ...slower, step: 1 / 24 }
  assert.ok(by(ideal, slower).tempo.gap > 0.35)
  assert.ok(by({ ...ideal, step: 1 / 24 }, coarse).tempo.gap < 1e-9)
})

/** The ideal with one value replaced. */
const having = (key: string, v: number) => ({ ...ideal, values: { ...ideal.values, [key]: v } })

test('falling back is a fault whatever the ideal does, unless it falls back as well', () => {
  const head = (a: number, b: number) => by(having('headForward', a), having('headForward', b)).head
  for (const [a, b] of [[25, -18], [2, -18], [-5, -20]]) assert.ok(head(a, b).cause === 'head.back' && head(a, b).gap > 1, `${b} against ${a}`)
  // To move less than the ideal is fine, and so are a few centimetres back.
  for (const [a, b] of [[25, 5], [-18, -18], [-5, 5], [2, -3]]) assert.ok(head(a, b).gap < 0.35, `${b} against ${a}`)
})

test('if either was filmed from behind, the hands and the turn of the chest have to differ twice as much', () => {
  const behind = (a: Analysis): Analysis => ({ ...a, facing: { lead: 'right', dir: 1 } })
  for (const [id, key, more] of [['top', 'topDepth', -10], ['grip', 'away', 20], ['open', 'turned', -60]] as const) {
    const a = having(key, ideal.values[key] + more), { gap } = by(ideal, a)[id]
    for (const [x, y] of [[ideal, behind(a)], [behind(ideal), a]]) assert.ok(gap > 0.5 && Math.abs(by(x, y)[id].gap - gap / 2) < 1e-9, key)
  }
})

test('from behind the app says nothing about a detour of hands nobody can see', () => {
  const behind = analyze(clean(fixture('right-back-24fps', '-full').raw, true)!), read = analyze(demos[0].ideal(true).track), metrics = compare(read, behind)
  assert.ok(metrics.find(m => m.id === 'grip')!.gap < 0.35 && !advise(metrics).some(c => c.metric === 'grip'))
})

test('the ideal turns as the full model reads it', () => {
  const { separation, chest, turned } = analyze(demos[0].ideal(true).track).values
  assert.deepEqual([separation, chest, turned].map(Math.round), [21, -5, 122])
})

test('every built-in example shows its own faults first, and none has a note', () => {
  const cards = demos.map(d => {
    const a = analyze(d.ideal().track), b = analyze(d.self().track), read = analyze(d.ideal(true).track), metrics = compare(a, b)
    assert.deepEqual([a.notes, b.notes, read.notes], [[], [], []])
    const gaps = metrics.map(m => m.gap).sort((x, y) => y - x)
    assert.ok(gaps[2] > 0.42 && gaps[2] < 0.9, `${d.id}: ${gaps[2].toFixed(2)}`)
    return advise(metrics).map(c => c.metric)
  })
  assert.deepEqual(cards.map(c => c.slice(0, 2)), [['head', 'wall'], ['grip', 'top'], ['head', 'tempo']])
  assert.ok(cards.every(c => c.length === 3))
})

test('the notes say what limits the footage', () => {
  const says = (track: Track, ...starts: string[]) => assert.deepEqual(analyze(track).notes.map(n => starts.find(s => n.includes(s)) ?? n), starts)
  const seen = (track: Track, held = good.frames[0].held as Frame['held'] | null): Track => ({ ...track, frames: track.frames.map(f => ({ ...f, held: held ?? undefined })) })
  says(seen(real[0]), '1秒60コマ以上')
  says(seen(real[1]), '背中側から', '1秒60コマ以上')
  says(seen(real[1], null), 'バットを背景と見分けられなかった', '背中側から')
  for (const track of [real[1], mirror(real[1])]) says(track, '以前の読み方で', '背中側から')
  says({ ...good, frames: good.frames.slice(48) }, 'スイングの始まり')
  says({ ...good, frames: good.frames.slice(0, 80) }, 'スイングの終わり')
  // Nobody hits a ball without turning, or squatting like a catcher.
  says(FAULTS.find(([cause]) => cause === 'open.turn')![2], '振る動き')
  says(changed(f => push(f, [25], 0.25)), '振る動き')
  // From behind only the hands tell: here the chest stands still, and then they do as well.
  const stiff = seen({ ...real[1], frames: real[1].frames.map(f => ({ ...f, w: f.w.map((q, i) => (i === 11 || i === 12 ? real[1].frames[0].w[i] : q)) })) })
  assert.ok(analyze(stiff).values.turned < 5)
  says(stiff, '背中側から', '1秒60コマ以上')
  const near = (f: Frame) => (f.p[23].x + f.p[24].x) / 2
  says({ ...stiff, frames: stiff.frames.map(f => ({ ...f, p: f.p.map((q, i) => (i > 14 && i < 23 ? { ...q, x: near(f) + 0.3 * (q.x - near(f)) } : q)) })) }, '振る動き', '背中側から')
  // The camera moved a third of a right angle around the batter.
  says(changed(f => { const c = Math.cos(40 / DEG), s = Math.sin(40 / DEG); f.w.forEach((w, i) => { const { x, z } = w; w.x = x * c - z * s; w.z = x * s + z * c; f.p[i].x = 320 + (w.x * S) / METRES }) }), '真横から')
})

test('points fall as the gap grows', () => {
  assert.deepEqual([0, 0.5, 1, 2, 1e9].map(score), [100, 80, 50, 20, 0])
  const metrics = compare(ideal, ideal), [m] = metrics
  assert.equal(match([{ ...m, gap: 0 }, { ...m, gap: 2 }]), 60)
  assert.deepEqual(metrics.map(m => [m.depth, ...[m.main, ...m.parts].map(r => r.unit)].join(' ')), ['false % %', 'true ° %', 'false ° %', 'true % %', 'true ° 秒 °', 'false 秒 °'])
})
