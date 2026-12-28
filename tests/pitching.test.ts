import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mirror, PARTNER } from '../src/core/landmarks.ts'
import { match } from '../src/core/score.ts'
import { clean } from '../src/core/signal.ts'
import { pitching } from '../src/sports/pitching/index.ts'
import { sample, type Style } from '../src/sports/pitching/demo/throw.ts'
import { ARM, mend, reach, sure } from '../src/sports/pitching/phases.ts'
import type { Facing, Frame, RawFrame, RawTrack, Track } from '../src/types.ts'
import { atRate, fixture, noisy, PITCHES, reflected, stretched, thinned } from './helpers.ts'

const STYLES: Style[] = ['ideal', 'elbow', 'early', 'knee']
const PHASES = ['set', 'lift', 'land', 'cock', 'release', 'follow']
const FACING: Record<(typeof PITCHES)[number], Facing> = {
  'pitch-right-chest-30fps': { lead: 'left', dir: 1 }, 'pitch-right-chest-24fps': { lead: 'left', dir: 1 }, 'pitch-left-back-30fps': { lead: 'right', dir: 1 },
}

/** The analysis, once it is sure that the phases are in order and that every number is one. */
function analyze(track: Track, anchor?: number) {
  const a = pitching.analyze(track, anchor), at = PHASES.map(p => a.phases[p]), last = track.frames.length - 1
  assert.deepEqual(Object.keys(a.phases), PHASES)
  assert.ok(at[0] >= 0 && at.every((k, i) => !i || k >= at[i - 1]) && a.phases.cock < a.phases.release && a.phases.release < a.phases.follow && a.phases.follow <= last, JSON.stringify(a.phases))
  assert.ok([...at, ...Object.values(a.values), ...a.curve, a.body.scale, ...a.body.origin.flatMap(o => [o.x, o.y])].every(Number.isFinite))
  assert.ok(a.curve.length === last + 1 && a.body.origin.length === last + 1 && a.curve.every(v => v >= 0 && v <= 1))
  return a
}
const read = (raw: RawTrack) => clean(raw) ?? assert.fail('no track')
const real = (name: (typeof PITCHES)[number]) => fixture(name).raw as Track

/** Every phase has to be at most `slack` seconds outside of what a person would accept. */
function check(name: (typeof PITCHES)[number], change: (raw: RawTrack) => Track, slack: number, note = '') {
  const { raw, truth } = fixture(name), track = change(raw), a = analyze(track)
  assert.deepEqual(a.facing, FACING[name], `${name}${note}`)
  for (const p of PHASES) {
    const at = track.frames[a.phases[p]].t, [from, to] = truth[p].map(k => raw.frames[k].t), extra = slack + 0.002
    assert.ok(at >= from - extra && at <= to + extra, `${name}${note}: ${p} at ${at.toFixed(3)}, not ${from.toFixed(3)} to ${to.toFixed(3)}`)
  }
}

test('three real pitches have their phases where a person sees them, at normal speed', () => {
  for (const name of PITCHES) {
    check(name, raw => raw as Track, 0)
    assert.equal(pitching.guessSlow(real(name)), 1, name)
  }
})

test('a mirror image has the same phases and values and the other facing', () => {
  for (const track of [sample('ideal', 60, -1.95, 0.7), ...PITCHES.map(real)]) {
    const a = analyze(track), b = analyze(mirror(track))
    assert.deepEqual([b.phases, b.auto, b.notes], [a.phases, a.auto, a.notes])
    assert.deepEqual(b.facing, { lead: a.facing.lead === 'left' ? 'right' : 'left', dir: -a.facing.dir })
    for (const [key, v] of Object.entries(a.values)) assert.ok(Math.abs(b.values[key] - v) < 1e-6, `${key}: ${b.values[key]}, not ${v}`)
    for (const m of pitching.compare(a, b)) assert.ok(m.gap < 1e-6 && m.score === 100, m.id)
  }
  check('pitch-right-chest-30fps', raw => mirror(read(reflected(raw))), 1 / 30)
})

test('noise and lost frames move a phase by two frames at most', () => {
  for (const name of PITCHES.slice(0, 2)) for (let seed = 1; seed <= 12; seed++) {
    check(name, raw => read(noisy(raw, 2, 0.01, seed)), 2 / 24, `, noise ${seed}`)
    check(name, raw => read(thinned(raw, 0.1, seed)), 2.5 / 24, `, frames lost ${seed}`)
  }
})

test('the release stays at the same moment at any frame rate', () => {
  for (const name of PITCHES) {
    const track = real(name), at = track.frames[analyze(track).phases.release].t
    for (const fps of [60, 120, 240]) {
      const fine = atRate(track, fps) as Track, then = fine.frames[analyze(fine).phases.release].t
      assert.ok(Math.abs(then - at) < 1 / 24, `${name} at ${fps}: ${then.toFixed(3)}, not ${at.toFixed(3)}`)
    }
  }
})

test('the drawn throws, whose moments are known exactly', () => {
  for (const style of STYLES) for (const fps of [30, 60, 120, 240]) {
    const track = sample(style, fps, -1.95, 0.7), { phases, facing } = analyze(track), at = (p: string) => track.frames[phases[p]].t - 1.95
    assert.deepEqual(facing, { lead: 'left', dir: 1 })
    for (const [phase, when, slack] of [['set', -1.6, 0.04], ['lift', -0.96, 0.03], ['land', -0.14, 0.02], ['cock', -0.035, 0.015], ['release', 0, 1e-6], ['follow', 0.09, 0.04]] as const) {
      const off = Math.abs(at(phase) - when)
      assert.ok(off <= Math.max(slack, phase === 'release' ? 0.017 : 0) + (phase === 'release' ? 0 : 0.5 / fps), `${style} at ${fps}: ${phase} at ${at(phase).toFixed(3)}, not ${when}`)
    }
  }
})

test('the release set by hand stays there, and the other phases follow', () => {
  for (const track of [sample('early', 60, -1.95, 0.7), ...PITCHES.map(real)]) {
    const own = analyze(track), last = track.frames.length - 1
    for (let k = 1; k < last; k++) {
      const a = analyze(track, k)
      assert.deepEqual([a.phases.release, a.auto], [k, own.auto])
    }
    assert.deepEqual(analyze(track, own.auto), own)
    for (const by of [-2, 2]) assert.notDeepEqual(analyze(track, own.auto + by).values, own.values)
    for (const k of [-Infinity, -1, 0, 0.5, 1.5, last - 0.5, last, last + 1, Infinity, NaN]) assert.throws(() => pitching.analyze(track, k), RangeError, String(k))
  }
})

test('any clip gives its phases in order', () => {
  for (const raw of [...PITCHES.map(real), sample('knee', 30, -1.95, 0.7)]) {
    const cut = (a: number, b?: number) => { const track = clean({ ...raw, frames: raw.frames.slice(a, b) }); if (track) analyze(mend(track)) }
    for (let k = 0; k <= raw.frames.length - 8; k += 3) { cut(k); cut(0, k + 8); cut(k, k + 8); cut(k, k + 15) }
    analyze(mend(read({ ...raw, frames: raw.frames.map((f, k) => ({ ...f, t: raw.frames[k & ~1].t })) })))
    analyze(mend(read({ ...raw, frames: raw.frames.map(f => ({ ...raw.frames[5], t: f.t })) })))
  }
})

test('slow motion is recognised, also in pictures as far apart as those of the first search', () => {
  for (const times of [1, 2, 4, 8, 16]) {
    for (const style of STYLES) for (const fps of [30, 15]) assert.equal(pitching.guessSlow(read(stretched(sample(style, fps * times, -1.95, 0.7), times))), times, `${style}, ${times} times slower at ${fps}`)
    for (const name of PITCHES.slice(0, 2)) assert.equal(pitching.guessSlow(read(stretched(atRate(real(name), 30 * times), times))), times, `${name}, ${times} times slower`)
  }
})

/** The arm of a throw as a slow camera shows it: a streak that the model puts anywhere, and says so. */
function streaked(track: Track, from: number, to: number, { lead }: Facing = { lead: 'left', dir: 1 }): Track {
  const { shoulder, elbow, wrist } = ARM[lead]
  return { ...track, frames: track.frames.map(f => {
    if (f.t < from || f.t > to) return f
    const p = [...f.p]
    for (const i of [elbow, wrist, wrist + 2, wrist + 4, wrist + 6]) p[i] = { x: f.p[shoulder].x + 5, y: f.p[shoulder].y + 0.1 * track.height, v: 0.2 }
    return { ...f, p }
  }) }
}

test('an arm lost in the whip is put back on its way, close to where it was, and marked as an estimate', () => {
  for (const style of STYLES) for (const flip of [false, true]) for (const fps of [30, 60]) for (let n = 0; n < 5; n++) {
    const zero = 1.95 - n / 5 / fps, seen = sample(style, fps, -zero, 0.7), whole = flip ? mirror(seen) : seen, { facing, body: { scale }, auto } = analyze(whole)
    const [elbow, wrist] = [ARM[facing.lead].elbow, ARM[facing.lead].wrist]
    const lost = streaked(whole, zero - 0.05, zero + 0.05, facing), back = mend(lost)
    assert.ok(Math.abs(analyze(back).auto - auto) <= fps / 30, `${style}: the release moved to ${analyze(back).auto} from ${auto}`)
    let before = 0, after = 0
    back.frames.forEach((f, k) => {
      if (lost.frames[k] === whole.frames[k]) return assert.equal(f, whole.frames[k], 'a frame that shows the arm is left alone')
      // The hand gets 0.3 of the height ahead in a sixtieth of a second.
      for (const [i, near] of [[elbow, 0.13], [wrist, 0.4]]) {
        const [a, b, c] = [f, whole.frames[k], lost.frames[k]].map(o => o.p[i]), off = Math.hypot(a.x - b.x, a.y - b.y) / scale
        before += Math.hypot(c.x - b.x, c.y - b.y) / scale
        after += off
        assert.ok(off < near && a.v <= 0.4, `${style}, ${i} at ${(f.t - zero).toFixed(3)}: ${off.toFixed(3)}`)
      }
      // Nothing but the throwing arm is touched, and the world landmarks stay what the model said.
      f.p.forEach((q, i) => assert.ok([elbow, wrist, wrist + 2, wrist + 4, wrist + 6].includes(i) || q === lost.frames[k].p[i]))
      assert.equal(f.w, lost.frames[k].w)
    })
    assert.ok(after < 0.6 * before, `${style}: ${after.toFixed(2)} of ${before.toFixed(2)}`)
  }
})

test('the release is found where the arm was not seen around it, wherever the frames fall', () => {
  for (const style of STYLES) for (const fps of [24, 30, 60]) for (const [before, after] of [[0.03, 0.03], [0.04, 0.04], [0.05, 0.05], [0.02, 0.04]]) for (let n = 0; n < 6; n++) {
    const zero = 1.95 - n / 6 / fps, track = mend(streaked(sample(style, fps, -zero, 0.7), zero - before, zero + after)), off = track.frames[analyze(track).phases.release].t - zero
    assert.ok(Math.abs(off) < 0.5 / fps + 0.02, `${style} at ${fps}, unseen from -${before} to ${after}, ${n}: ${off.toFixed(3)}`)
  }
})

test('a release that was seen stays where it is when the arm is a streak only after it', () => {
  for (const style of STYLES) for (const [from, to] of [[0.04, 0.06], [0.06, 0.08], [0.07, 0.12]]) for (let n = 0; n < 10; n++) {
    const zero = 1.95 - n / 10 / 60, seen = sample(style, 60, -zero, 0.7), a = analyze(seen), b = analyze(mend(streaked(seen, zero + from, zero + to))), label = `${style}, unseen from ${from} to ${to}, ${n}`
    assert.equal(b.phases.release, a.phases.release, label)
    assert.ok(!b.unseen!.includes('layback'), label)
  }
})

test('real arms are mended only where they were not seen, without a jump and without moving the release', () => {
  for (const name of PITCHES) {
    const track = real(name), a = analyze(track), back = mend(track), { scale } = a.body, { wrist } = ARM[a.facing.lead]
    assert.ok(Math.abs(analyze(back).auto - a.auto) <= 1, name)
    back.frames.forEach((f, k) => sure(track.frames[k], a.facing) >= 0.7 && assert.equal(f, track.frames[k]))
    const { release, follow } = a.phases
    // Up to 30 metres a second, a hand may go so far from one frame to the next.
    for (let k = release - 3; k < follow; k++) {
      const [p, q] = [back.frames[k], back.frames[k + 1]], way = Math.hypot(p.p[wrist].x - q.p[wrist].x, p.p[wrist].y - q.p[wrist].y) / scale
      assert.ok(way < 16 * (q.t - p.t), `${name}: ${way.toFixed(2)} from ${k}`)
    }
    // Were the arm a streak around the release, it would still be found where a person sees it.
    for (const [from, to] of name.includes('chest') ? [[-0.04, 0.02], [-0.04, 0.05], [-0.07, 0.05]] : []) {
      const { truth } = fixture(name), at = track.frames[release].t, again = analyze(mend(streaked(track, at + from, at + to, a.facing))).phases.release
      assert.ok(again >= truth.release[0] && again <= truth.release[1], `${name}, hidden from ${from} to ${to}: ${again}`)
    }
    // When the ball leaves, the hand is above the head and ahead of the shoulder.
    const [, , up, behind] = reach(back.frames[release], a.facing, scale)
    assert.ok(up > 0.05 && behind < 0.2, `${name}: ${up.toFixed(2)} ${behind.toFixed(2)}`)
  }
})

const good = sample('ideal', 100, -1.95, 0.7), ideal = analyze(good), asRead = analyze(sample('ideal', 100, -1.95, 0.7, true))
const cards = (a: typeof ideal, b: typeof ideal) => pitching.advise(pitching.compare(a, b))

test('the same throw costs nothing at another size, place or frame rate', () => {
  const small: Track = { ...good, frames: good.frames.map(f => ({ ...f, p: f.p.map(q => ({ ...q, x: 0.4 * q.x + 77, y: 0.4 * q.y + 31 })) })) }
  const metrics = pitching.compare(ideal, analyze(small))
  assert.deepEqual(metrics.map(m => m.id), ['head', 'open', 'elbow', 'wall', 'release', 'tempo'])
  assert.equal(match(metrics), 100)
  for (const fps of [30, 60, 240]) assert.deepEqual(cards(ideal, analyze(sample('ideal', fps, -1.95, 0.7))), [], `at ${fps}`)
})

test('every built-in example shows its own fault first, and two that follow from it', () => {
  const found = pitching.demos.map(d => {
    const a = analyze(d.ideal().track), b = analyze(d.self().track), metrics = pitching.compare(a, b)
    assert.deepEqual([a.notes, b.notes, analyze(d.ideal(true).track).notes], [[], [], []])
    assert.ok(match(metrics) > 50 && match(metrics) < 90, `${d.id}: ${match(metrics)}`)
    // Beside a video the fault still comes first, though the pose model sees much less of a turn.
    assert.equal(pitching.advise(pitching.compare(analyze(d.ideal(true).track), b))[0].title, pitching.advise(metrics)[0].title, d.id)
    return [d.label, ...pitching.advise(metrics).map(c => c.title)]
  })
  assert.deepEqual(found, [
    ['肘下がり', 'お手本より肘が下がっている', '肘が伸びず、押し出している', '踏み出しの幅が狭い'],
    ['体の開き', '体の開きが早い', '肘が伸びず、押し出している', 'お手本より頭が前へ出ている'],
    ['前脚の壁', '前ひざが折れて、壁が弱い', '投げる間に頭が大きく上下している', 'お手本より肘が下がっている'],
  ])
})

test('a real pitch of a professional is not told off for what the pose model reads differently', () => {
  // The model hardly sees the hips turn ahead of the chest, in anybody. Against the exact ideal that would count as a fault.
  const pro = analyze(mend(real('pitch-right-chest-30fps')))
  assert.deepEqual(cards(asRead, pro), [])
  assert.ok(pitching.compare(ideal, pro).find(m => m.id === 'open')!.gap > 0.5)
  for (const name of PITCHES) assert.ok(!cards(asRead, analyze(mend(real(name)))).some(c => c.metric === 'open'), name)
})

/** As the app reads a video. */
const filmed = (track: Track) => analyze(mend(read(track)))
const builtIn = analyze(pitching.demos[0].ideal(true).track)
/** The drawn throw with every point of the body changed in metres around the hips, seen by the same camera. */
function changed(track: Track, change: (q: Frame['w'][0], i: number, t: number) => Frame['w'][0]): Track {
  const S = ideal.body.scale / 1.84
  return { ...track, frames: track.frames.map(f => {
    const hip = { x: (f.p[23].x + f.p[24].x) / 2, y: (f.p[23].y + f.p[24].y) / 2 }, w = f.w.map((q, i) => change(q, i, f.t - 1.95))
    return { t: f.t, w, p: w.map((q, i) => ({ x: hip.x + q.x * S, y: hip.y + q.y * S, v: f.p[i].v })) }
  }) }
}
const turned = (a: number, b: number, degrees: number) => { const c = Math.cos(degrees / 57.3), s = Math.sin(degrees / 57.3); return [a * c - b * s, a * s + b * c] }
/** The upper body leans so many degrees more to the glove side, wherever it looks. */
const leaning = (degrees: number, track = good) => changed(track, (q, i, t) => {
  if (i > 22) return q
  const [y, z] = turned(q.y, q.z, -degrees * Math.min(1, Math.max(0, (t + 0.45) / 0.2)))
  return { ...q, y, z }
})

test('the same throw gets no advice, wherever its frames fall', () => {
  for (const fps of [30, 60]) for (let n = 0; n < 20; n++) {
    const a = filmed(sample('ideal', fps, -1.95 - n / 20 / fps, 0.7, true))
    assert.deepEqual(cards(builtIn, a).map(c => c.title), [], `at ${fps}, ${n} twentieths of a frame later`)
  }
  // Nor when the ideal is a video as well, whichever of the two has more frames. In 24 a second the whip lies between two of them, and the elbow of such an ideal may seem higher than it is.
  const films = [24, 30, 60, 240].flatMap(fps => Array.from({ length: 10 }, (_, n) => ({ fps, n, a: filmed(sample('ideal', fps, -1.95 - n / 10 / fps, 0.7)) })))
  for (const p of films) for (const q of films) assert.deepEqual(cards(p.a, q.a).map(c => c.title).filter(title => p.fps > 24 || title !== 'お手本より肘が下がっている'), [], `${p.fps} (${p.n}) and ${q.fps} (${q.n})`)
})

test('an arm that was not seen gets no advice, and the notes say so', () => {
  const arm = ['お手本より肘が下がっている', '胸の張りと腕のしなりが足りない', '肘が伸びず、押し出している']
  for (const [from, to] of [[-0.02, 0.04], [-0.02, 0.07], [-0.1, 0.1], [-0.18, 0.1]]) for (const fps of [30, 60]) for (let n = 0; n < 20; n++) {
    const late = 1.95 + n / 20 / fps, blind = (style: Style) => filmed(streaked(sample(style, fps, -late, 0.7, true), late + from, late + to)), a = blind('ideal')
    assert.deepEqual(cards(builtIn, a).map(c => c.title).filter(title => arm.includes(title)), [], `${from} to ${to} at ${fps}`)
    if (to > 0.06) assert.ok(a.unseen!.includes('straight') && a.notes.some(note => note.includes('見えない数字は比べません')), a.notes.join())
    // What can be seen still counts: before the gap the elbow is as low as ever.
    if (from > -0.15 && n % 4 === 0) assert.equal(cards(builtIn, blind('elbow'))[0].title, arm[0], `${from} to ${to} at ${fps}`)
  }
})

test('an arm that was not seen after the release says nothing about how far it swings', () => {
  // The hand stops at the height of the shoulder.
  const short = (v: number) => filmed({ ...good, frames: good.frames.map(f => {
    const lift = Math.min(1, Math.max(0, (f.t - 1.99) / 0.05)), up = (i: number) => (f.p[12].y - f.p[i].y) * lift
    return { ...f, p: f.p.map((q, i) => (i > 13 && i < 23 && i % 2 === 0 ? { ...q, y: q.y + up(16), v: f.t > 2.02 ? v : q.v } : q)) }
  }) }), seen = short(0.95), blurred = short(0.2)
  assert.ok(cards(builtIn, seen).some(c => c.title.includes('振り切れて')))
  assert.ok(blurred.unseen!.includes('finish') && blurred.notes.some(n => n.includes('見えない数字は比べません')))
})

test('few frames do not make a fault of a good throw', () => {
  for (const fps of [15, 20, 24, 25]) for (let n = 0; n < 20; n++) {
    const a = filmed(sample('ideal', fps, -1.95 - n / 20 / fps, 0.7, true))
    // At 20 or less the arm is not compared at all, and the moment of the landing is not known well.
    assert.deepEqual(cards(builtIn, a).filter(c => fps > 20 || ['elbow', 'release'].includes(c.metric)).map(c => c.title), [], `at ${fps}, ${n} twentieths of a frame later`)
  }
})

test('a release set by hand on the right frame makes no fault of the same throw', () => {
  for (const style of STYLES) {
    const same = analyze(sample(style, 100, -1.95, 0.7))
    for (const fps of [30, 60]) for (let n = 0; n < 20; n++) {
      const track = sample(style, fps, -1.95 - n / 20 / fps, 0.7), k = Math.round(1.95 * fps + n / 20)
      assert.ok(!cards(same, analyze(track, k)).some(c => c.metric === 'release'), `${style} at ${fps}, ${n} twentieths of a frame later`)
    }
  }
})

test('a pitcher who waits on the front foot is told how long, and one whose foot is not seen to land is not', () => {
  const { land } = ideal.phases
  for (const wait of [0.1, 0.2, 0.3, 0.5, 0.7]) {
    const more = Math.round(wait * 100), stop = Array.from({ length: more }, (_, n) => ({ ...good.frames[land], t: good.frames[land].t + n / 100 }))
    const a = analyze({ ...good, frames: [...good.frames.slice(0, land), ...stop, ...good.frames.slice(land).map(f => ({ ...f, t: f.t + wait }))] })
    assert.ok(Math.abs(a.values.time - ideal.values.time - wait) < 0.04, `${wait}: ${a.values.time}`)
    assert.deepEqual(cards(ideal, a).map(c => c.title), ['着地から投げるまでが長い'], `${wait}`)
  }
  // The front foot stands where it lands from the first frame on.
  const feet = (i: number) => i > 24 && i % 2 === 1, still = analyze({ ...good, frames: good.frames.map((f, k) => (k < land ? { ...f, p: f.p.map((q, i) => (feet(i) ? good.frames[land].p[i] : q)) } : f)) })
  assert.ok(['time', 'stride', 'chest'].every(key => still.unseen!.includes(key)) && still.notes.some(n => n.includes('着地が読み取れません')), still.notes.join())
  assert.ok(!cards(ideal, still).some(c => ['tempo', 'open', 'head'].includes(c.metric)))
})

test('an arm from the side or from below is found as well', () => {
  for (const fps of [30, 60]) for (const degrees of [30, 60, 80]) {
    const track = leaning(-degrees, sample('ideal', fps, -1.95, 0.7)), a = filmed(track), hand = track.frames[a.phases.release]
    if (degrees === 80) assert.ok(hand.p[16].y > hand.p[24].y - 0.1 * a.body.scale, 'the hand is no higher than the hips')
    for (const b of [a, analyze(track, a.auto - 1), analyze(track, a.auto + 1)]) assert.deepEqual(b.facing, { lead: 'left', dir: 1 }, `${degrees} at ${fps}`)
    assert.ok(Math.abs(track.frames[a.phases.release].t - 1.95) < 0.034 && Math.abs(a.values.stride - ideal.values.stride) < 6, `${degrees} at ${fps}: ${a.values.stride}`)
    assert.equal(pitching.guessSlow(read(track)), 1)
  }
})

test('leaning to the side does not make an elbow low', () => {
  for (const degrees of [20, 30, 40]) {
    const a = analyze(leaning(degrees))
    assert.ok(a.values.elbow < ideal.values.elbow - 1 && Math.abs(a.values.raised - ideal.values.raised) < 1, `${a.values.elbow} ${a.values.raised}`)
    assert.ok(!cards(ideal, a).some(c => c.metric === 'elbow'), String(degrees))
  }
  // The guessed depth of a small dark video hides half of a low elbow, but not all of it.
  const low = (deep: number) => cards(ideal, { ...ideal, values: { ...ideal.values, elbow: ideal.values.elbow - 8, raised: ideal.values.raised - deep } }).map(c => c.title)
  assert.deepEqual([low(3), low(0)], [['お手本より肘が下がっている'], []])
})

const windup = (style: Style) => changed(sample(style, 100, -1.95, 0.7), (q, _, t) => { const [x, z] = turned(q.x, q.z, 85 * Math.min(1, Math.max(0, (-0.85 - t) / 0.35))); return { ...q, x, z } })

test('a wind-up, where the pitcher faces the batter first, opens no earlier or later than a stretch', () => {
  const a = analyze(windup('ideal'))
  assert.ok(Math.abs(a.values.chest - ideal.values.chest) < 15, String(a.values.chest))
  for (const pair of [[a, ideal], [ideal, a]]) assert.ok(!cards(pair[0], pair[1]).some(c => c.metric === 'open'))
  assert.equal(cards(ideal, analyze(windup('early')))[0].title, '体の開きが早い')
})

test('a camera that follows the pitcher does not move the landing', () => {
  const x = good.frames.map(f => (f.p[23].x + f.p[24].x) / 2)
  for (const share of [0.3, 0.5, 0.7]) for (const lag of [0, 10, 20]) {
    const a = analyze({ ...good, frames: good.frames.map((f, k) => ({ ...f, p: f.p.map(q => ({ ...q, x: q.x - share * (x[Math.max(0, k - lag)] - x[0]) })) })) })
    assert.ok(Math.abs(a.values.time - ideal.values.time) < 0.04, `${share}, ${lag}: ${a.values.time}`)
    assert.deepEqual(cards(ideal, a), [], `${share}, ${lag}`)
    if (share > 0.6 && !lag) assert.match(a.notes[0], /カメラが/)
  }
})

test('footage cut short is not judged by what it leaves out', () => {
  for (const track of [good, ...PITCHES.map(real)]) {
    const whole = analyze(track), t = track.frames.map(f => f.t), at = t[whole.phases.release]
    for (const after of [0.05, 0.08, 0.12, 0.16]) {
      const a = analyze({ ...track, frames: track.frames.filter(f => f.t < at + after) })
      assert.ok(a.unseen!.includes('finish') && !cards(whole, a).some(c => c.title.includes('振り切れて')) && a.notes.some(n => n.includes('終わりが映って')), `${after}`)
    }
    for (const before of [0.95, 1]) {
      const a = analyze({ ...track, frames: track.frames.filter(f => f.t > at - before) })
      assert.ok(a.unseen!.includes('chest') && !cards(whole, a).some(c => c.title === '体の開きが早い') && a.notes.some(n => n.includes('始まりが映って')), `${before}`)
    }
  }
})

test('the values of real pitches are possible for a person', () => {
  const limits: Record<string, [number, number]> = {
    headAhead: [-10, 25], headVertical: [1, 15], chest: [-10, 40], separation: [-10, 40], elbow: [-6, 8], raised: [-8, 8], layback: [40, 120], knee: [105, 175], drift: [3, 20],
    ahead: [-15, 25], straight: [135, 180], finish: [0, 35], time: [0.09, 0.2], stride: [70, 100], aside: [0, 10],
  }
  for (const name of PITCHES) {
    const { values } = analyze(mend(real(name)))
    assert.deepEqual(Object.keys(values), Object.keys(limits))
    for (const [key, [low, high]] of Object.entries(limits)) assert.ok(values[key] >= low && values[key] <= high, `${name}: ${key} ${values[key].toFixed(2)}`)
  }
})

test('a body taken back to front for a moment throws with the same arm at the same time, also where its sides pass each other in a frame of their own', () => {
  for (const style of STYLES) for (const seconds of [0.07, 0.13, 0.2]) for (const between of [false, true]) for (let start = -0.4; start + seconds < -0.05; start += 0.05) {
    const raw: RawTrack = sample(style, 60, -1.95, 0.7)
    const inside = (k: number) => k / 60 - 1.95 >= start && k / 60 - 1.95 < start + seconds
    /** The sides of everything below the head: traded, or both halfway. */
    const trade = <T extends { x: number; y: number }>(marks: T[] | null, half: boolean) => marks && marks.map((m, i) => {
      const other = marks[PARTNER[i]]
      return i < 11 ? m : half ? { ...m, x: (m.x + other.x) / 2, y: (m.y + other.y) / 2 } : other
    })
    const frames = raw.frames.map((f, k): RawFrame => {
      const half = between && !inside(k) && (inside(k - 1) || inside(k + 1))
      return half || inside(k) ? { ...f, p: trade(f.p, half), w: trade(f.w, half) } : f
    })
    const track = read({ ...raw, frames }), a = analyze(track), label = `${style}, ${seconds} s from ${start.toFixed(2)}, ${between}`
    assert.deepEqual(a.facing, { lead: 'left', dir: 1 }, label)
    assert.ok(Math.abs(track.frames[a.phases.release].t - 1.95) < 0.02, `${label}: release ${(track.frames[a.phases.release].t - 1.95).toFixed(3)}`)
    assert.equal(pitching.guessSlow(track), 1, label)
  }
})

test('a drawn throw that the model took back to front around the landing is read as the throw it is', () => {
  const { raw, truth } = fixture('pitch-drawn-60fps'), track = read(raw), a = analyze(track), [from, to] = truth.release
  assert.deepEqual([a.facing, pitching.guessSlow(track)], [{ lead: 'left', dir: 1 }, 1])
  assert.ok(a.phases.release >= from && a.phases.release <= to, `${a.phases.release}`)
})

test('where the model takes the front of the body for the back, its turns are not compared', () => {
  for (const pairs of [[11], [23], [11, 23]]) {
    const back = analyze({ ...good, frames: good.frames.map(f => {
      if (f.t - 1.95 < -0.3 || f.t - 1.95 > -0.05) return f
      const w = [...f.w]
      for (const i of pairs) [w[i], w[i + 1]] = [f.w[i + 1], f.w[i]]
      return { ...f, w }
    }) })
    assert.deepEqual(back.unseen, ['separation', 'chest'], `${pairs}`)
    assert.ok(back.notes.some(n => n.includes('体の開きは比べません')) && !pitching.compare(ideal, back).some(m => m.id === 'open'), `${pairs}`)
  }
  assert.deepEqual(ideal.unseen, [])
})

/** The drawn throw from a camera that stands so many degrees around the pitcher. */
const around = (degrees: number, track = good) => {
  const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180), S = ideal.body.scale / 1.84
  return { ...track, frames: track.frames.map((f): Frame => {
    const w = f.w.map(q => ({ x: q.x * c - q.z * s, y: q.y, z: q.x * s + q.z * c })), hip = { x: (f.p[23].x + f.p[24].x) / 2, y: (f.p[23].y + f.p[24].y) / 2 }
    return { t: f.t, w, p: w.map((q, i) => ({ x: hip.x + q.x * S, y: hip.y + q.y * S, v: f.p[i].v })) }
  }) }
}

test('the same throw gets no advice, wherever the camera stands in front of the pitcher', () => {
  for (const degrees of [-50, -40, -30, -25, -20, -15, -10, -5, 5, 10, 15, 20, 25, 30, 40, 50]) {
    const track = around(degrees), a = analyze(track), wound = analyze(around(degrees, windup('ideal')))
    for (const b of [a, wound]) {
      assert.deepEqual(cards(ideal, b).map(c => c.title), [], `${degrees}`)
      assert.ok(Math.abs(b.values.chest - ideal.values.chest) < 18, `${degrees}: ${b.values.chest}`)
    }
    assert.ok(cards(ideal, analyze(around(degrees, windup('early')))).some(c => c.title === '体の開きが早い'), `${degrees}`)
  }
  // Nor when a set position is a little more open.
  const open = (degrees: number) => analyze(changed(good, (q, _, t) => { const [x, z] = turned(q.x, q.z, degrees * Math.min(1, Math.max(0, (-0.85 - t) / 0.35))); return { ...q, x, z } })).values.chest
  for (let n = 0; n < 60; n += 2) assert.ok(Math.abs(open(n) - open(n + 2)) < 5, `${n} degrees: ${open(n)} and ${open(n + 2)}`)
})

test('the stride of somebody filmed from an angle is not compared, and the notes say so', () => {
  const slant = analyze(around(50)), metrics = pitching.compare(ideal, slant), tempo = metrics.find(m => m.id === 'tempo')!
  assert.ok(slant.values.stride < 60 && slant.values.aside > 15)
  assert.ok(tempo.gap < 0.35 && !cards(ideal, slant).some(c => c.metric === 'tempo'), String(tempo.gap))
  assert.match(slant.notes[0], /真横から/)
  // Nor is it shown beside the ideal's.
  assert.ok(![tempo.main, ...tempo.parts].some(r => r.label === '踏み出しの幅'))
})

test('the notes say what limits the footage', () => {
  const says = (track: Track, ...starts: string[]) => assert.deepEqual(analyze(track).notes.map(n => starts.find(s => n.includes(s)) ?? n), starts)
  says(real('pitch-right-chest-30fps'), '1秒60コマ以上')
  says(real('pitch-left-back-30fps'), '背中側から', '1秒60コマ以上')
  // Few pictures are another matter than an arm that is blurred in them.
  for (const fps of [25, 21, 15, 12, 10]) says(sample('ideal', fps, -1.95, 0.7), 'コマが少なく、腕の振りの途中が写っていません')
  for (const fps of [100, 15]) {
    const track = sample('ideal', fps, -1.95, 0.7)
    says({ ...track, frames: track.frames.map(f => ({ ...f, p: f.p.map((q, i) => (i >= 13 && i <= 22 ? { ...q, v: 0.1 } : q)) })) }, '腕の振りがぶれて写り')
  }
  says(sample('ideal', 30, -1.95, 0.7), 'コマが少ない動画です')
  says({ ...good, frames: good.frames.slice(125) }, '投球の始まり')
  says({ ...good, frames: good.frames.slice(0, 210) }, '投球の終わり')
  // Somebody who only waves with both feet on the ground.
  says({ ...good, frames: good.frames.map(f => ({ ...f, p: f.p.map((q, i) => (i > 24 ? good.frames[0].p[i] : q)) })) }, '投げる動き')
})
