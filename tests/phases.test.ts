import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mirror, PARTNER } from '../src/core/landmarks.ts'
import { clean } from '../src/core/signal.ts'
import { moments, sample, type Style } from '../src/sports/batting/demo/swing.ts'
import { batting } from '../src/sports/batting/index.ts'
import type { Facing, RawFrame, RawTrack, Track } from '../src/types.ts'
import { atRate, FIXTURES, fixture, noisy, PHASES, reflected, seenFrom, stretched, thinned } from './helpers.ts'

const STYLES: Style[] = ['ideal', 'plain', 'lunge', 'door', 'bob']
/** A left-handed batter from the chest side and a right-handed one from behind. Their mirror images are the other two cases. */
const FACING: Record<(typeof FIXTURES)[number], Facing> = { 'left-chest-30fps': { lead: 'right', dir: -1 }, 'right-back-24fps': { lead: 'left', dir: -1 } }

/** The analysis, once it is sure that there are five phases in order and that every number is one. */
function analyze(track: Track, anchor?: number) {
  const a = batting.analyze(track, anchor), { stance, load, stride, contact, follow } = a.phases, last = track.frames.length - 1
  assert.deepEqual(Object.keys(a.phases), PHASES)
  assert.ok(0 <= stance && stance <= load && load <= stride && stride < contact && contact < follow && follow <= last, JSON.stringify(a.phases))
  assert.ok([...Object.values(a.phases), ...Object.values(a.values), ...a.curve, a.body.scale, ...a.body.origin.flatMap(o => [o.x, o.y])].every(Number.isFinite))
  assert.ok(a.curve.length === last + 1 && a.body.origin.length === last + 1 && a.curve.every(v => v >= 0 && v <= 1))
  return a
}
const read = (raw: RawTrack) => clean(raw) ?? assert.fail('no track')

/** Every phase has to be at most `slack` seconds outside of what a person would accept. */
function check(name: (typeof FIXTURES)[number], change: (raw: RawTrack) => RawTrack, slack: number | Record<string, number>, note = '', anchor?: number) {
  const { raw, truth } = fixture(name), track = read(change(raw)), a = analyze(track, anchor)
  assert.deepEqual(a.facing, FACING[name], `${name}${note}`)
  for (const p of PHASES) {
    const at = track.frames[a.phases[p]].t, [from, to] = truth[p].map(k => raw.frames[k].t), extra = (typeof slack === 'number' ? slack : slack[p]) + 0.002
    assert.ok(at >= from - extra && at <= to + extra, `${name}${note}: ${p} at ${at.toFixed(3)}, not ${from.toFixed(3)} to ${to.toFixed(3)}`)
  }
}

test('both real swings have their phases where a person sees them', () => {
  check('left-chest-30fps', raw => raw, 0)
  // One frame late by the bat, on the frame itself by the ball.
  check('right-back-24fps', raw => raw, { stance: 0, load: 0, stride: 0, contact: 1 / 24, follow: 0 })
})

test('the way a video goes through the app gives the same phases to a frame, and normal speed stays normal', () => {
  for (const name of FIXTURES) {
    const { raw, truth } = fixture(name, '-full'), a = analyze(clean(raw, true)!)
    assert.deepEqual(a.facing, FACING[name], name)
    for (const p of PHASES) assert.ok(a.phases[p] >= truth[p][0] - 1 && a.phases[p] <= truth[p][1] + 1, `${name}: ${p} at ${a.phases[p]}, not ${truth[p]}`)
    assert.equal(batting.guessSlow(read(raw)), 1, name)
  }
})

test('a mirror image has the same phases and the other facing', () => {
  for (const name of FIXTURES) {
    const { raw } = fixture(name), a = analyze(read(raw)), b = analyze(read(reflected(raw)))
    assert.deepEqual(b.phases, a.phases)
    assert.deepEqual(b.facing, { lead: a.facing.lead === 'left' ? 'right' : 'left', dir: -a.facing.dir })
  }
})

test('noise and lost frames move a phase by a frame or two at most', () => {
  for (const name of FIXTURES) for (let seed = 1; seed <= 15; seed++) {
    check(name, raw => noisy(raw, 3, 0.01, seed), 1 / 24, `, noise ${seed}`)
    check(name, raw => thinned(raw, 0.1, seed), 2 / 24, `, frames lost ${seed}`)
  }
})

test('contact stays at the same moment at any frame rate', () => {
  for (const name of FIXTURES) {
    const { raw } = fixture(name), track = read(raw), hit = track.frames[analyze(track).phases.contact].t
    for (const fps of [60, 120, 240]) {
      check(name, r => atRate(r, fps), 1 / 24, ` at ${fps}`)
      const fine = read(atRate(raw, fps)), at = fine.frames[analyze(fine).phases.contact].t
      assert.ok(Math.abs(at - hit) < 0.01, `${name} at ${fps}: ${at.toFixed(3)}, not ${hit.toFixed(3)}`)
    }
  }
})

test('the drawn swings, whose moments are known exactly', () => {
  // The first picture may be taken at any moment, so none of them needs to be that of the ball.
  for (const style of STYLES) for (const fps of [30, 60, 120, 240]) for (const late of [0, 0.25, 0.5, 0.75]) {
    const from = -1.2 + late / fps, track = sample(style, fps, from, 0.75), { phases } = analyze(track), exact = moments(style), label = `${style} at ${fps}, ${late} of a frame late`
    const at = (p: string) => track.frames[phases[p]].t + from
    assert.ok(Math.abs(at('contact')) < 0.005 + 0.6 / fps, `${label}: contact ${at('contact').toFixed(3)}`)
    assert.ok(Math.abs(at('stance') - exact.stance) < 0.08, `${label}: stance ${at('stance').toFixed(3)}, not ${exact.stance}`)
    assert.ok(Math.abs(at('stride') - exact.stride) < 0.02 + 1 / fps, `${label}: landing ${at('stride').toFixed(3)}, not ${exact.stride}`)
    // The hands of the ideal hardly rise any more over the last moments.
    assert.ok(Math.abs(at('follow') - exact.follow) < (style === 'ideal' ? 0.08 : 0.04), `${label}: finish ${at('follow').toFixed(3)}, not ${exact.follow}`)
    assert.ok(Math.abs(at('load') - exact.load) < 0.03 + 1 / fps && at('load') < at('stride') - 0.05, `${label}: top ${at('load').toFixed(3)}, not ${exact.load}`)
  }
})

test('a camera up to 30 degrees off the side sees the same contact and direction', () => {
  for (const style of STYLES) for (const fps of [30, 60]) for (let yaw = -30; yaw <= 30; yaw += 5) {
    const track = read(seenFrom(style, yaw, fps)), { phases, facing } = analyze(track), label = `${style} at ${fps}, ${yaw} degrees`
    assert.ok(Math.abs(track.frames[phases.contact].t - 1.2) < 0.04, `${label}: contact ${(track.frames[phases.contact].t - 1.2).toFixed(3)}`)
    assert.deepEqual(facing, { lead: 'left', dir: 1 }, label)
  }
})

test('a camera 60 degrees off, far in front of the batter or behind, still tells the pitcher from the catcher', () => {
  for (const style of STYLES) for (const fps of [30, 60]) for (const yaw of [-60, -45, 45, 60]) for (let seed = 0; seed < 4; seed++) {
    const raw = seenFrom(style, yaw, fps), track = read(seed ? noisy(raw, 3, 0.01, seed) : raw), { phases, facing } = analyze(track), label = `${style} at ${fps}, ${yaw} degrees, noise ${seed}`
    assert.ok(Math.abs(track.frames[phases.contact].t - 1.2) < 0.09, `${label}: contact ${(track.frames[phases.contact].t - 1.2).toFixed(3)}`)
    assert.deepEqual(facing, { lead: 'left', dir: 1 }, label)
  }
})

/** The model took each leg for the other in `count` frames after `from`, and both for one in the frame before them and the one behind. */
function crossed(raw: RawTrack, from: number, count: number): RawTrack {
  const legs = <T>(marks: T[] | null, one: boolean) => marks && marks.map((m, i) => (i < 23 ? m : one ? marks[i % 2 ? i : i - 1] : marks[PARTNER[i]]))
  return { ...raw, frames: raw.frames.map((f, k): RawFrame => {
    const one = k === from || k === from + count + 1
    return k < from || k > from + count + 1 ? f : { ...f, p: legs(f.p, one), w: legs(f.w, one) }
  }) }
}

test('legs that trade places for two to four frames never change the side of the batter, and hardly ever a phase', () => {
  let all = 0
  const wrong: string[] = []
  for (const name of FIXTURES) for (const model of ['', '-full'] as const) {
    const { raw, truth } = fixture(name, model)
    for (const count of [2, 3, 4]) for (let from = truth.stance[0]; from < truth.contact[0]; from++, all++) {
      const { facing, phases } = analyze(read(crossed(raw, from, count))), label = `${name}${model}, ${count} after ${from}`
      assert.deepEqual(facing, FACING[name], label)
      const off = PHASES.filter(p => phases[p] < truth[p][0] - 2 || phases[p] > truth[p][1] + 2)
      if (off.length) wrong.push(`${label}: ${off.map(p => `${p} ${phases[p]}`)}`)
    }
  }
  assert.ok(wrong.length < 0.02 * all, `${wrong.length} of ${all}: ${wrong}`)
})

test('hips and legs trade places on their own, and the hips keep their turn', () => {
  for (const name of FIXTURES) {
    const { raw, truth } = fixture(name, '-full'), own = analyze(read(raw)).values.separation
    for (const [first, last] of [[23, 24], [25, 32], [23, 32]]) for (const count of [2, 4]) for (let from = truth.stance[0]; from < truth.contact[0]; from++) {
      const swap = <T>(marks: T[] | null) => marks && marks.map((m, i) => (i >= first && i <= last ? marks[PARTNER[i]] : m))
      const { separation } = analyze(read({ ...raw, frames: raw.frames.map((f, k): RawFrame => (k < from || k >= from + count ? f : { ...f, p: swap(f.p), w: swap(f.w) })) })).values
      assert.ok(Math.abs(separation - own) < 5, `${name}, ${first} to ${last} for ${count} frames from ${from}: ${separation.toFixed(0)}, not ${own.toFixed(0)}`)
    }
  }
})

test('legs swapped in a smooth track are swapped back, and the hips stay', () => {
  for (const name of FIXTURES) {
    const track = read(fixture(name, '-full').raw), { stride } = analyze(track).phases, swap = <T>(marks: T[]) => marks.map((m, i) => (i > 24 ? marks[PARTNER[i]] : m))
    const frames = track.frames.map((f, k) => (k < stride || k > stride + 2 ? f : { ...f, p: swap(f.p), w: swap(f.w) }))
    assert.deepEqual(batting.mend!({ ...track, frames }), batting.mend!(track), name)
  }
})

test('a front foot that is drawn back to the other one, high or close above the ground, is left where it is', () => {
  for (const high of [0, 0.25]) for (const fps of [30, 60, 240]) {
    const swing = sample('plain', fps, -1.2, 0.75), scale = analyze(swing).body.scale, { p: still } = swing.frames[0], hit = 1.2
    // It leaves 0.45 s before the ball is hit, is back 0.15 s later and lands 0.15 s after that.
    const track = { ...swing, frames: swing.frames.map(f => {
      const t = f.t - swing.frames[0].t - hit, back = t < -0.45 || t > -0.15 ? 0 : Math.sin(((t + 0.45) / 0.3) * Math.PI) ** 2, lands = Math.min(1, Math.max(0, (t + 0.3) / 0.15))
      return { ...f, p: f.p.map((q, i) => {
        if (i < 25 || i % 2 === 0) return q
        const gap = { x: still[i].x - still[i + 1].x + lands * 0.2 * scale, y: still[i].y - still[i + 1].y }
        return { ...q, x: f.p[i + 1].x + gap.x * (1 - 0.9 * back), y: f.p[i + 1].y + gap.y - high * back * scale }
      }) }
    }) }
    assert.deepEqual(batting.mend!(track), track, `${high} up at ${fps}`)
    const { stance, stride, contact } = analyze(track).phases, at = (k: number) => track.frames[k].t - track.frames[contact].t
    assert.ok(at(stance) < -0.43 && Math.abs(at(stride) + 0.17) < 0.05, `${high} up at ${fps}: stance ${at(stance).toFixed(3)}, landing ${at(stride).toFixed(3)}`)
  }
})

test('a front foot held in the air behind the other one is still the front foot', () => {
  const swing = sample('plain', 60, -1.2, 0.75), { facing, body: { scale } } = analyze(swing)
  // It is up from 0.75 s before the ball is hit, 7 % of the height behind the other one, and lands 0.15 s before it.
  const track = { ...swing, frames: swing.frames.map(f => {
    const t = f.t - swing.frames[0].t - 1.2, up = Math.min(1, Math.max(0, Math.min((t + 0.75) / 0.1, (-0.15 - t) / 0.17)))
    return { ...f, p: f.p.map((q, i) => (i < 25 || i % 2 === 0 ? q : { ...q, x: q.x + up * (f.p[i + 1].x - 0.07 * scale - q.x), y: q.y - 0.25 * up * scale })) }
  }) }
  assert.deepEqual(analyze(track).facing, facing)
})

test('frames lost near the ball do not turn the hands that are drawn back into the contact', () => {
  for (const name of FIXTURES) {
    const { raw, truth } = fixture(name, '-full'), [first, last] = truth.contact.map(k => raw.frames[k].t)
    for (const count of [1, 2]) for (let from = truth.stride[0]; from <= truth.contact[1] + 1; from++) for (const joined of [false, true]) {
      const track = clean({ ...raw, frames: raw.frames.map((f, k): RawFrame => (k < from || k >= from + count ? f : { t: f.t, p: null, w: null })) }, joined) ?? assert.fail('no track')
      const { phases, facing } = analyze(track), { t } = track.frames[phases.contact]
      assert.ok(t > first - 0.09 && t < last + 0.09, `${name}, ${count} from ${from}${joined ? ', joined' : ''}: ${t.toFixed(2)} for ${first.toFixed(2)}`)
      assert.deepEqual(facing, FACING[name])
    }
  }
})

test('one frame read upside down between two lost ones is no contact', () => {
  for (const name of FIXTURES) {
    const { raw } = fixture(name), own = analyze(read(raw)), wrong: number[] = []
    for (let k = 1; k < raw.frames.length - 1; k++) {
      if (!raw.frames[k].p) continue
      const track = read({ ...raw, frames: raw.frames.map((f, i) => {
        if (Math.abs(i - k) > 1) return f
        return i === k ? { t: f.t, p: f.p!.map(q => ({ ...q, y: raw.height - q.y })), w: f.w!.map(q => ({ ...q, y: -q.y })) } : { t: f.t, p: null, w: null }
      }) }), a = analyze(track)
      if (Math.abs(raw.frames[a.phases.contact].t - raw.frames[own.phases.contact].t) > 0.09 || a.facing.dir !== own.facing.dir) wrong.push(k)
    }
    assert.ok(wrong.length <= 1, `${name}: ${wrong}`)
  }
})

test('a contact set by hand long after the ball is said to be no swing', () => {
  for (const { id, self } of batting.demos) for (const late of [0.25, 0.35]) {
    const { track } = self(), { contact } = analyze(track).phases, hit = track.frames[contact].t + late
    assert.ok(analyze(track, track.frames.findIndex(f => f.t >= hit)).notes.some(n => n.includes('振る動き')), `${id}, ${late} s later`)
  }
})

test('contact set by hand also tells the direction', () => {
  // A swing to the left, then one to the right: only one of them can be found.
  const swing = sample('plain', 60, -1, 0.6), pause = 1.8
  const both = { ...swing, frames: [...mirror(swing).frames, ...swing.frames.map(f => ({ ...f, t: f.t + pause }))] }
  for (const [hit, dir] of [[1, -1], [1 + pause, 1]]) {
    const a = analyze(both, both.frames.findIndex(f => Math.abs(f.t - hit) < 1e-6))
    assert.deepEqual([a.facing.dir, both.frames[a.phases.contact].t.toFixed(3)], [dir, hit.toFixed(3)])
  }
})

test('hands that go back, down and up again before the swing are no contact', () => {
  const track = sample('plain', 60, -1.35, 0.75), { scale } = batting.analyze(track).body, usual = analyze(track)
  for (const f of track.frames) for (let i = 15; i < 23; i++) {
    f.p[i].x -= 0.1 * scale * Math.min(1, f.t / 0.7)
    f.p[i].y += 0.45 * scale * Math.exp(-(((f.t - 0.35) / 0.08) ** 2))
  }
  const waggled = analyze(track)
  assert.deepEqual([waggled.phases.contact, waggled.facing], [usual.phases.contact, usual.facing])
})

test('a front foot that never leaves the ground gives the usual times', () => {
  const track = sample('plain', 60, -1.2, 0.75), { stride } = analyze(track).phases
  for (const f of track.frames.slice(0, stride)) for (const i of [27, 29, 31]) f.p[i] = track.frames[stride].p[i]
  const { phases } = analyze(track), at = (p: string) => track.frames[phases[p]].t - 1.2
  assert.ok(Math.abs(at('stance') + 0.6) < 0.01 && Math.abs(at('stride') + 0.2) < 0.01 && Math.abs(at('contact')) < 0.005, JSON.stringify(phases))
})

test('any clip gives five phases in order', () => {
  const clips = [...FIXTURES.map(name => fixture(name).raw), sample('plain', 30, -1, 0.6) as RawTrack]
  for (const raw of clips) {
    const cut = (a: number, b?: number) => { const track = clean({ ...raw, frames: raw.frames.slice(a, b) }); if (track) analyze(track) }
    for (let k = 0; k <= raw.frames.length - 8; k += 3) { cut(k); cut(0, k + 8); cut(k, k + 8); cut(k, k + 15) }
    analyze(read({ ...raw, frames: raw.frames.map((f, k) => ({ ...f, t: raw.frames[k & ~1].t })) }))
    // Somebody who stands still turns nothing before anything else.
    assert.equal(analyze(read({ ...raw, frames: raw.frames.map(f => ({ ...raw.frames[5], t: f.t })) })).values.order, 0)
  }
})

test('the clip may start or end close to the swing', () => {
  for (const name of FIXTURES) {
    const { raw, truth } = fixture(name), hit = read(raw).frames[analyze(read(raw)).phases.contact].t
    for (const [a, b] of [[truth.load[0], undefined], [truth.stride[1], undefined], [0, truth.contact[1] + 4]]) {
      const track = read({ ...raw, frames: raw.frames.slice(a, b) }), at = track.frames[analyze(track).phases.contact].t
      assert.ok(Math.abs(at - hit) < 1.5 / 24, `${name} from ${a} to ${b}: ${at.toFixed(3)}, not ${hit.toFixed(3)}`)
    }
  }
})

test('contact moved by hand stays there, and the other phases follow', () => {
  for (const name of FIXTURES) {
    const track = read(fixture(name).raw), own = analyze(track), last = track.frames.length - 1
    for (let k = 1; k < last; k++) {
      const a = analyze(track, k)
      assert.equal(a.phases.contact, k)
      assert.equal(a.auto, own.auto)
    }
    assert.deepEqual(analyze(track, own.auto), own)
    for (const by of [-2, 2]) {
      check(name, raw => raw, { stance: 1 / 24, load: 2 / 24, stride: 1 / 24, contact: 3 / 24, follow: 1 / 24 }, ` moved by ${by}`, own.auto + by)
      assert.notDeepEqual(analyze(track, own.auto + by).values, own.values)
    }
  }
})

test('contact set by hand is refused on the first and the last frame, between two frames and outside of the clip', () => {
  for (const name of FIXTURES) {
    const track = read(fixture(name).raw), last = track.frames.length - 1
    for (const k of [-Infinity, -1, 0, 0.5, 1.5, last - 0.5, last, last + 1, Infinity, NaN]) assert.throws(() => batting.analyze(track, k), RangeError, `${name}: ${k}`)
  }
})

test('slow motion is recognised', () => {
  for (const times of [1, 2, 4, 8, 16]) {
    // A camera with that many more frames, played at 30 a second.
    for (const name of FIXTURES) for (const model of ['', '-full'] as const) assert.equal(batting.guessSlow(read(stretched(atRate(fixture(name, model).raw, 30 * times), times))), times, `${name}${model}, ${times} times slower`)
    // Twice as slow, hands as quick as those of the ideal still pass for usual ones.
    for (const style of STYLES) if (style !== 'ideal' || times !== 2) assert.equal(batting.guessSlow(read(stretched(sample(style, 30 * times, -1, 0.6), times))), times, `${style}, ${times} times slower`)
  }
})

test('hands that are more than half as fast again as usual are no footage of half the factor', () => {
  for (const name of FIXTURES) for (const model of ['', '-full'] as const) for (const times of [8, 16]) {
    const { raw } = fixture(name, model), frames = raw.frames.map((f): RawFrame => {
      if (!f.p) return f
      const [a, b] = [f.p[23], f.p[24]], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
      return { ...f, p: f.p.map((q, i) => (i > 14 && i < 23 ? { ...q, x: x + 1.6 * (q.x - x), y: y + 1.6 * (q.y - y) } : q)) }
    })
    assert.equal(batting.guessSlow(read(stretched(atRate({ ...raw, frames }, 30 * times), times))), times, `${name}${model}, ${times} times slower`)
  }
})
