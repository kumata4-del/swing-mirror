import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { XY } from '../src/core/landmarks.ts'
import { clean, median, smooth, valueAt } from '../src/core/signal.ts'
import { sample } from '../src/sports/batting/demo/swing.ts'
import type { RawFrame, RawTrack } from '../src/types.ts'
import { FIXTURES, fixture } from './helpers.ts'

// A drawn swing, so the right answer is known. The batter is 600 pixels tall.
const swing = sample('plain', 60, -1, 0.6)
const good = clean(swing)!
const LEGS = [23, 25, 27, 29, 31], ARMS = [13, 15, 17, 19, 21]

/** A copy in which some frames are changed. */
const broken = (at: (k: number) => boolean, change: (f: RawFrame) => void): RawTrack => {
  const copy: RawTrack = structuredClone(swing)
  copy.frames.forEach((f, k) => at(k) && change(f))
  return copy
}
const empty = (f: RawFrame) => { f.p = f.w = null }

/** The largest distance in pixels to the undamaged swing, and proof that every number is one. */
function off(raw: RawTrack): number {
  const track = clean(raw) ?? assert.fail('no track')
  return Math.max(...track.frames.flatMap((f, k) => {
    assert.ok(f.p.length === 33 && f.w.length === 33 && [...f.p, ...f.w].every(q => Object.values(q).every(Number.isFinite)), `frame ${k}`)
    return f.p.map((q, i) => Math.hypot(q.x - good.frames[k].p[i].x, q.y - good.frames[k].p[i].y))
  }))
}

test('without a person there is no track', () => {
  const cut = (n: number) => ({ ...swing, frames: swing.frames.slice(0, n) })
  assert.equal(clean(cut(0)), null)
  assert.equal(clean(cut(1)), null)
  assert.equal(clean(cut(7)), null)
  assert.equal(clean(cut(8))?.frames.length, 8)
  assert.equal(clean(broken(() => true, empty)), null)
  assert.equal(clean(broken(k => k % 5 > 1, empty)), null)
  assert.equal(clean(broken(() => true, f => { for (const q of f.p!) q.x = NaN })), null)
  // All of it in one point has no size to measure in, neither in the picture nor in metres.
  assert.equal(clean(broken(() => true, f => { for (const q of f.p!) q.x = q.y = 5 })), null)
  assert.equal(clean(broken(() => true, f => { for (const q of f.w!) q.x = q.y = q.z = 0 })), null)
})

test('gaps are bridged and the frames stay', () => {
  assert.ok(off(broken(k => k >= 10 && k < 15, empty)) < 3)
  assert.ok(off(broken(k => k < 4 || k > swing.frames.length - 5, empty)) < 12)
  assert.ok(off(broken(k => k % 7 === 3, f => { f.p![15].x = NaN; f.w![23].z = NaN; f.p![28].y = Infinity })) < 3)
  assert.ok(off(broken(() => true, f => { for (const q of f.p!) q.v = 0 })) < 1e-6)
  assert.deepEqual(clean(broken(k => k === 30, empty))!.frames.map(f => f.t), swing.frames.map(f => f.t))
})

test('frames with the two sides swapped are put right', () => {
  const swap = (ids: number[]) => (f: RawFrame) => {
    for (const i of ids) { [f.p![i], f.p![i + 1]] = [f.p![i + 1], f.p![i]]; [f.w![i], f.w![i + 1]] = [f.w![i + 1], f.w![i]] }
  }
  assert.ok(off(broken(k => k === 20 || (k > 50 && k < 55), swap(LEGS))) < 1e-6)
  assert.ok(off(broken(k => k > 24 && k < 31, swap(ARMS))) < 1e-6)
  assert.ok(off(broken(k => k === 40, swap([...LEGS, ...ARMS, 11]))) < 1e-6)
})

test('the legs of a clip that ends in the follow-through keep their sides', () => {
  const { raw } = fixture('pitch-right-chest-30fps'), frames = raw.frames.slice(0, 76), track = clean({ ...raw, frames })!
  for (let k = 66; k < 76; k++) for (const i of [27, 28]) {
    const [near, far] = [i, 55 - i].map(j => Math.hypot(track.frames[k].p[i].x - frames[k].p![j].x, track.frames[k].p[i].y - frames[k].p![j].y))
    assert.ok(near < far, `${i} in frame ${k}: ${near}, ${far}`)
  }
})

test('a jump of one landmark or to another person leaves no trace', () => {
  assert.ok(off(broken(k => k === 45, f => { f.p![15].x += 200; f.p![27].y -= 150 })) < 1)
  assert.ok(off(broken(k => k === 45 || k === 47, f => { f.p![27].y -= 150 })) < 3)
  assert.ok(off(broken(k => k >= 20 && k < 23, f => { for (const q of f.p!) q.x += 260 })) < 2)
  // Aside or upside down, with the frames beside it lost.
  for (const move of [(q: XY) => (q.x += 130), (q: XY) => (q.y = 960 - q.y)]) assert.ok(off(broken(k => k > 39 && k < 43, f => (f.t === swing.frames[41].t ? f.p!.forEach(move) : empty(f)))) < 2)
})

test('hands that are really that fast are left alone, and one that is hidden follows its partner', () => {
  // To and fro, so that no frame lies between its neighbours.
  const dash = [0, 200, 60, 260, 100], move = (f: RawFrame, way: number) => { for (const i of [15, 17, 19, 21]) f.p![i].x += way }
  const track = clean(broken(k => k >= 40 && k < 45, f => move(f, dash[swing.frames.findIndex(o => o.t === f.t) - 40])))!
  assert.ok(track.frames[41].p[15].x - good.frames[41].p[15].x > 100, 'the movement was thrown away')

  const lost = broken(k => k >= 40 && k < 50, f => { move(f, 150); for (const i of [15, 17, 19, 21]) f.p![i].v = 0.05 }), apart = (t: typeof good, k: number) => Math.hypot(t.frames[k].p[15].x - t.frames[k].p[16].x, t.frames[k].p[15].y - t.frames[k].p[16].y)
  assert.ok(apart(clean(lost)!, 45) > 100 && apart(clean(lost, true)!, 45) < 25)
  const [own, near] = [clean(lost)!, clean(lost, true)!].map(({ frames }) => frames[45])
  assert.ok(near.p[13].x < own.p[13].x - 40, 'its elbow follows')
  const far = structuredClone(swing) as RawTrack
  for (const f of far.frames) for (const i of [15, 17, 19, 21]) { f.p![i].v = 0.05; f.w![i].z += 0.3 }
  assert.ok(clean(far, true)!.frames[45].w[15].z < clean(far)!.frames[45].w[15].z - 0.2, 'in depth as well')
  assert.deepEqual(clean(swing, true), good, 'hands that are both seen stay where they are')
})

test('smoothing does not delay, shorten or bend', () => {
  const t = Array.from({ length: 40 }, (_, k) => k / 30 + (k % 3) * 0.008)
  smooth(t, t.map(v => 5 - 3 * v), 0.027).forEach((v, k) => assert.ok(Math.abs(v - (5 - 3 * t[k])) < 1e-9, `a straight line stays one, frame ${k}`))
  const bump = smooth(t, t.map(v => Math.exp(-(((v - t[20]) / 0.06) ** 2))), 0.013)
  assert.equal(bump.indexOf(Math.max(...bump)), 20)
  assert.ok(bump[20] > 0.9)

  // On real footage the hands keep their fastest moment and nearly all of its speed.
  for (const name of FIXTURES) {
    const { raw } = fixture(name), track = clean(raw)!
    const speed = (frames: RawFrame[]) => frames.slice(1).map((f, k) => (f.p && frames[k].p ? Math.hypot(f.p[15].x - frames[k].p![15].x, f.p[15].y - frames[k].p![15].y) / (f.t - frames[k].t) : 0)).slice(0, 38)
    const before = speed(raw.frames), after = speed(track.frames), top = before.indexOf(Math.max(...before))
    assert.ok(Math.max(...after.slice(top - 1, top + 2)) > 0.75 * before[top], `${name}: ${Math.max(...after)} of ${before[top]}`)
  }
})

test('the small helpers', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.deepEqual([-1, 0, 0.5, 2, 9].map(at => valueAt([0, 1, 3], [10, 20, 40], at)), [10, 10, 15, 30, 40])
})
