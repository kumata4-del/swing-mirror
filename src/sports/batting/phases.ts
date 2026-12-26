import { foot, other } from '../../core/body.ts'
import { hips, mean, type XY } from '../../core/landmarks.ts'
import { median, smooth } from '../../core/signal.ts'
import { inside } from '../../core/sync.ts'
import type { Facing, Frame, Track } from '../../types.ts'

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
  const sweep = (k: number) => {
    const [a, b] = span(t, t[k] - 0.1, t[k] + 0.1)
    return x[b] - x[a]
  }
  const best = (frames: number[], score: (k: number) => number) => frames.reduce((a, b) => (score(b) > score(a) ? b : a))
  // The hands come round again soon after the ball, so the middle of their way after a frame counts against the one before it.
  const through = (k: number) => {
    const [a, b] = span(t, t[k] - 0.2, t[k] + 0.2), before = x.slice(a, k + 1), after = x.slice(k, b + 1)
    return Math.max(...after) + Math.min(...after) - Math.max(...before) - Math.min(...before)
  }
  const all = t.map((_, k) => k).filter(k => set === undefined || Math.abs(t[k] - t[set]) <= 0.15)
  const dir: Facing['dir'] = through(best(all, k => dip[k] + Math.abs(through(k)))) > 0 ? 1 : -1
  const lows = all.filter(k => up[k] <= (up[k - 1] ?? Infinity) && up[k] <= (up[k + 1] ?? Infinity))
  const low = best(lows.length ? lows : all, k => dip[k] + 2 * dir * sweep(k))
  let at = t[low]
  if (low && low < t.length - 1) {
    // Between the frames, from the curve through three of them.
    const p = t[low] - t[low - 1], q = t[low + 1] - t[low], m = (up[low] - up[low - 1]) / p, n = (up[low + 1] - up[low]) / q
    if (n - m > 1e-9) at = (t[low - 1] + t[low]) / 2 - (m * (p + q)) / 2 / (n - m)
  }
  return { t, x, up, dir, at }
}

export function detect(track: Track, scale: number, anchor?: number): Swing & { auto: number } {
  if (anchor !== undefined && !inside(track, anchor)) throw new RangeError(`frame ${anchor} of ${track.frames.length} cannot be the contact`)
  const { frames } = track
  const last = frames.length - 1
  const { t, up, at, dir: guess } = burst(track, scale)
  const auto = Math.min(last - 1, Math.max(1, nearest(t, at + 0.02)))
  const contact = anchor ?? auto
  const now = t[contact], dir = anchor === undefined ? guess : burst(track, scale, contact).dir
  const [a, b] = span(t, now - 0.1, now)
  const spread = median(frames.slice(a, b + 1).map(f => foot(f, 'left').x - foot(f, 'right').x))
  const lead = spread * dir > 0 ? 'left' : 'right'

  // The front foot seen from the rear one, so that a panning camera does not matter.
  const step = frames.map(f => {
    const front = foot(f, lead), rear = foot(f, other(lead))
    return { f: (dir * (front.x - rear.x)) / scale, u: (rear.y - front.y) / scale }
  })
  const end = { f: median(step.slice(a, b + 1).map(s => s.f)), u: median(step.slice(a, b + 1).map(s => s.u)) }
  const off = (k: number) => Math.hypot(step[k].f - end.f, step[k].u - end.u)
  let stride = contact - 1
  while (stride > 0 && off(stride - 1) < 0.036) stride--
  const [first] = span(t, now - 0.8, now)
  let stance: number
  if (now - t[stride] > 0.45) {
    // The foot was down all along: take the usual times.
    stride = Math.min(contact - 1, nearest(t, now - 0.2))
    stance = Math.min(stride, nearest(t, now - 0.6))
  } else {
    // The last moment the foot is down and still back, and a little earlier, before the weight starts to shift.
    const travel = step[stride].f - Math.min(...step.slice(first, stride + 1).map(s => s.f))
    let leaves = first
    for (let k = first; k <= stride && t[k] <= t[stride] - 0.1; k++) {
      if (step[k].u <= step[stride].u + 0.025 && step[k].f <= step[stride].f - 0.6 * travel) leaves = k
    }
    stance = Math.min(stride, Math.max(first, nearest(t, t[leaves] - 0.1)))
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
