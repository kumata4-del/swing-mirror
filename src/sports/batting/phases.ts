import { foot, other, stature } from '../../core/body.ts'
import { hips, LM, mean, PARTNER, type XY } from '../../core/landmarks.ts'
import { fill, median, smooth } from '../../core/signal.ts'
import { inside } from '../../core/sync.ts'
import type { Facing, Frame, Pt3, Track } from '../../types.ts'

/** Both hands on the bat as one point. */
export const grip = (f: Frame) => mean(f, 15, 16, 17, 18, 19, 20)

/** Whether the camera looks at the batter's chest or at his back. */
export const fromChest = ({ lead, dir }: Facing) => (lead === 'left') === (dir === 1)

/** Pixels the hands are behind a point of the body, away from the pitcher. They share the bat, so when they are read apart, the one nearer to the body is wrong: that arm is hidden or points at the camera. */
export const reach = (track: Track, dir: Facing['dir'], from: (f: Frame) => XY) =>
  track.frames.map(f => Math.max(dir * (from(f).x - mean(f, 15, 17, 19).x), dir * (from(f).x - mean(f, 16, 18, 20).x)))

export interface Swing { facing: Facing; stance: number; load: number; stride: number; contact: number; follow: number }

/** First and last frame inside a span of time, at least one frame. */
export function span(t: number[], from: number, to: number): [number, number] {
  let a = 0, b = t.length - 1
  while (a < b && t[a] < from - 1e-9) a++
  while (b > a && t[b] > to + 1e-9) b--
  return [a, b]
}

const nearest = (t: number[], at: number) => t.reduce((best, v, k) => (Math.abs(v - at) < Math.abs(t[best] - at) ? k : best), 0)

/** The hands seen from the hips, which way they swing, and the moment they are lowest on their way through. Where a person has set the contact, only the frames next to it count. */
export function burst(track: Track, scale: number, set?: number) {
  const t = track.frames.map(f => f.t)
  const x = smooth(t, track.frames.map(f => (grip(f).x - hips(f).x) / scale), 0.02)
  const up = smooth(t, track.frames.map(f => (hips(f).y - grip(f).y) / scale), 0.02)
  // In a swing they come down, sweep through and shoot up again, all within a moment.
  const dip = t.map((now, k) => {
    const [a, b] = span(t, now - 0.2, now + 0.2)
    return Math.max(...up.slice(a, k + 1)) + Math.max(...up.slice(k, b + 1)) - 2 * up[k]
  })
  /** How far they get to one side: from the other end of their way shortly before a frame to this end of it shortly after. A camera behind the batter sees them come back at once, so where they are at a certain time tells little. */
  const way = (k: number, dir: number) => {
    const [a, b] = span(t, t[k] - 0.1, t[k] + 0.1)
    return Math.max(...x.slice(k, b + 1).map(v => dir * v)) - Math.min(...x.slice(a, k + 1).map(v => dir * v))
  }
  /** Until the ball is hit the batter looks at the pitcher, however the camera stands and moves: 1 is clearly to the right. */
  const looks = (k: number) => {
    const [a, b] = span(t, t[k] - 0.6, t[k])
    return Math.max(-1, Math.min(1, median(track.frames.slice(a, b + 1).map(f => f.p[LM.nose].x - mean(f, LM.leftEar, LM.rightEar).x)) / (0.02 * scale)))
  }
  /** He hits from both feet, set wide by the stride. Whoever drops the bat or runs brings them together. */
  const wide = (k: number) => Math.min(0.3, Math.abs(foot(track.frames[k], 'left').x - foot(track.frames[k], 'right').x) / scale)
  const runs = (k: number) => {
    const [a, b] = span(t, t[k] - 0.2, t[k] + 0.2)
    return Math.abs(hips(track.frames[b]).x - hips(track.frames[a]).x) / scale
  }
  /** Whoever runs swings the arms to the side as well, but does not bring both hands down for it. At a moment set by hand only the direction is left to find. */
  const falls = (k: number) => (set === undefined ? Math.min(1, dip[k] / 0.1) : 1)
  /** They also dip while they are drawn back, but up at the chest. The ball is rarely hit so high above the hips. */
  const high = (k: number) => (set === undefined ? 1.5 * Math.max(0, up[k] - 0.15) : 0)
  const all = t.map((_, k) => k).filter(k => set === undefined || Math.abs(t[k] - t[set]) <= 0.15)
  const lows = all.filter(k => up[k] <= (up[k - 1] ?? Infinity) && up[k] <= (up[k + 1] ?? Infinity))
  const { low, dir } = (lows.length ? lows : all).flatMap(low => ([1, -1] as const).map(dir => ({ low, dir, sum: dip[low] + 2 * way(low, dir) * falls(low) + 0.15 * dir * looks(low) + wide(low) - runs(low) / 2 - high(low) }))).reduce((a, b) => (b.sum > a.sum ? b : a))
  let at = t[low]
  if (low && low < t.length - 1) {
    // Between the frames, from the curve through three of them.
    const p = t[low] - t[low - 1], q = t[low + 1] - t[low], m = (up[low] - up[low - 1]) / p, n = (up[low + 1] - up[low]) / q
    if (n - m > 1e-9) at = (t[low - 1] + t[low]) / 2 - (m * (p + q)) / 2 / (n - m)
  }
  return { t, x, up, dir, at }
}

/** The leg nearer the pitcher, by most of the frames from the stance to the ball. The model mixes up the legs for a few of them when they are close together or blurred. */
function front(track: Track, dir: number, contact: number): Facing['lead'] {
  const [a, b] = span(track.frames.map(f => f.t), contact - 0.6, contact), all = track.frames.slice(a, b + 1)
  const step = all.map(f => ({ x: foot(f, 'left').x - foot(f, 'right').x, y: foot(f, 'left').y - foot(f, 'right').y }))
  // A lifted foot may be anywhere, also behind the other one.
  const down = step.filter(s => Math.abs(s.y) < 0.1 * stature(track, 'p'))
  return median((down.length ? down : step).map(s => s.x)) * dir > 0 ? 'left' : 'right'
}

const LEGS = [25, 26, 27, 28, 29, 30, 31, 32]

/** The model takes each leg for the other, or both for one, for a few frames when they are blurred or the camera stands behind the batter. With both feet on the ground the front one is never behind the other, and nobody brings them together and sets them apart again in a moment. */
export function mend(track: Track): Track {
  const scale = stature(track, 'p'), { t, at, dir } = burst(track, scale), lead = front(track, dir, at)
  const ahead = (f: Frame) => (dir * (foot(f, lead).x - foot(f, other(lead)).x)) / scale
  const near = (k: number) => t[k] > at - 0.8 && t[k] < at + 0.2
  // A lifted foot may be anywhere.
  const swapped = (f: Frame) => ahead(f) < -0.05 && foot(f, other(lead)).y - foot(f, lead).y < 0.1 * scale
  const back = <T>(marks: T[]) => marks.map((m, i) => (LEGS.includes(i) ? marks[PARTNER[i]] : m))
  const swaps = track.frames.map((f, k) => near(k) && swapped(f)), frames = track.frames.map((f, k) => (swaps[k] ? { ...f, p: back(f.p), w: back(f.w) } : f))

  /** The most or the least within an eighth of a second. The least of the most fills every gap that is shorter than two of those. */
  const around = (x: number[], pick: (...x: number[]) => number) => t.map(now => {
    const [a, b] = span(t, now - 0.125, now + 0.125)
    return pick(...x.slice(a, b + 1))
  })
  const wide = frames.map(ahead), usual = around(around(wide, Math.max), Math.min), wrong = wide.map((w, k) => w < usual[k] - 0.08 && swaps.some((s, j) => s && Math.abs(t[j] - t[k]) < 0.1))
  // Smoothing has mixed them into the frames beside them.
  const lost = t.map(now => wrong.some((bad, j) => bad && Math.abs(t[j] - now) < 0.05))
  // The hips stay: the hands are measured from their middle, which is the same either way.
  for (const i of LEGS) for (const kind of ['p', 'w'] as const) for (const axis of ['x', 'y', 'z'] as const) {
    const x = frames.map((f, k) => (lost[k] ? NaN : (f[kind][i] as Pt3)[axis]))
    if (fill(t, x)) lost.forEach((bad, k) => bad && (frames[k] = { ...frames[k], [kind]: frames[k][kind].map((m, j) => (j === i ? { ...m, [axis]: x[k] } : m)) }))
  }
  return { ...track, frames }
}

export function detect(track: Track, scale: number, anchor?: number): Swing & { auto: number } {
  if (anchor !== undefined && !inside(track, anchor)) throw new RangeError(`frame ${anchor} of ${track.frames.length} cannot be the contact`)
  const { frames } = track
  const last = frames.length - 1
  const { t, up, at, dir: guess } = burst(track, scale)
  const auto = Math.min(last - 1, Math.max(1, nearest(t, at + 0.02)))
  const contact = anchor ?? auto
  const now = t[contact], dir = anchor === undefined ? guess : burst(track, scale, contact).dir
  const [a, b] = span(t, now - 0.1, now), lead = front(track, dir, now)

  // The front foot seen from the rear one, so that a panning camera does not matter.
  const step = frames.map(f => {
    const front = foot(f, lead), rear = foot(f, other(lead))
    return { f: (dir * (front.x - rear.x)) / scale, u: (rear.y - front.y) / scale }
  })
  const end = { f: median(step.slice(a, b + 1).map(s => s.f)), u: median(step.slice(a, b + 1).map(s => s.u)) }
  const off = (k: number) => Math.hypot(step[k].f - end.f, step[k].u - end.u)
  let stride = contact - 1
  // Nobody steps back and forth again in a tenth of a second: there the legs were read on top of each other.
  for (let k = stride - 1; k >= 0 && t[stride] - t[k] < 0.11; k--) if (off(k) < 0.036) stride = k
  const [first] = span(t, now - 0.8, now)
  let stance: number
  if (now - t[stride] > 0.45) {
    // The foot was down all along: take the usual times.
    stride = Math.min(contact - 1, nearest(t, now - 0.2))
    stance = Math.min(stride, nearest(t, now - 0.6))
  } else {
    const travel = step[stride].f - Math.min(...step.slice(first, stride + 1).map(s => s.f))
    // The last moment the foot stands and is still back. Drawn back close above the ground it only turns around there.
    let leaves = first
    for (let k = first; k <= stride && t[k] <= t[stride] - 0.1; k++) {
      const stands = Math.abs(step[k].f - step[span(t, t[k] - 0.1, now)[0]].f) < 0.05
      if (stands && step[k].u <= step[stride].u + 0.025 && step[k].f <= step[stride].f - 0.6 * travel) leaves = k
    }
    // A little earlier, before the weight starts to shift. A foot that only puts its heel down never leaves: take the usual time.
    stance = Math.min(stride, travel < 0.03 ? nearest(t, now - 0.6) : Math.max(first, nearest(t, t[leaves] - 0.1)))
  }

  // The last moment the hands are as far back as they get, until the front foot touches the ground, some 0.06 s before it rests. Drifting forward slowly is not the start of a swing yet.
  const back = smooth(t, reach(track, dir, hips).map(v => v / scale), 0.025)
  let load = stance
  for (let k = stance; t[k] <= t[stride] - 0.06 + 1e-9; k++) if (back[k] + 0.4 * t[k] >= back[load] + 0.4 * t[load]) load = k

  const [, stop] = span(t, now, now + 0.4)
  const high = Math.max(...up.slice(contact + 1, stop + 1))
  let follow = contact + 1
  while (follow < stop && up[follow] < high - 0.04) follow++
  return { facing: { lead, dir }, stance, load, stride, contact, follow, auto }
}
