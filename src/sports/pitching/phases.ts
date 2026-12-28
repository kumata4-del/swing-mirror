import { foot, other, stature } from '../../core/body.ts'
import { hips, shoulders, type XY } from '../../core/landmarks.ts'
import { median, smooth, valueAt } from '../../core/signal.ts'
import { inside } from '../../core/sync.ts'
import type { Facing, Frame, Track } from '../../types.ts'

/** Landmark numbers of the throwing arm. The front leg is always the one on the side of the glove. */
export const ARM = { left: { shoulder: 12, elbow: 14, wrist: 16 }, right: { shoulder: 11, elbow: 13, wrist: 15 } }

/** Whether the camera looks at the pitcher's chest or at their back. */
export const fromChest = ({ lead, dir }: Facing) => (lead === 'left') === (dir === 1)

export interface Pitch { facing: Facing; set: number; lift: number; land: number; cock: number; release: number; follow: number; /** The release in seconds, between the frames where the hand tells it. */ at: number; /** Whether the front foot was seen to come down. If not, `land` is a guess. */ planted: boolean }

/** First and last frame inside a span of time, at least one frame. */
export function span(t: number[], from: number, to: number): [number, number] {
  let a = 0, b = t.length - 1
  while (a < b && t[a] < from - 1e-9) a++
  while (b > a && t[b] > to + 1e-9) b--
  return [a, b]
}

/** The same around frame k, and at least the frame before and after it. */
function around(t: number[], k: number, half: number): [number, number] {
  const [a, b] = span(t, t[k] - half, t[k] + half)
  return [Math.min(a, Math.max(0, k - 1)), Math.max(b, Math.min(t.length - 1, k + 1))]
}

const nearest = (t: number[], at: number) => t.reduce((best, v, k) => (Math.abs(v - at) < Math.abs(t[best] - at) ? k : best), 0)

/** A point along the trunk and square to it, in pixels: how far up from the hips to the neck, and how far back from the target. */
export function alongTrunk(f: Frame, { dir }: Facing, v: XY): { up: number; back: number } {
  const low = hips(f), top = shoulders(f), long = Math.hypot(top.x - low.x, top.y - low.y) || 1
  const x = (top.x - low.x) / long, y = (top.y - low.y) / long
  return { up: v.x * x + v.y * y, back: dir * (v.x * y - v.y * x) }
}

/** Degrees the forearm leans back from the line of the trunk: about 90 when the chest is stretched the most. */
export function layback(f: Frame, facing: Facing): number {
  const { elbow, wrist } = ARM[facing.lead], a = f.p[elbow], b = f.p[wrist]
  const { up, back } = alongTrunk(f, facing, { x: b.x - a.x, y: b.y - a.y })
  return (Math.atan2(back, up) * 180) / Math.PI
}

/** How surely the throwing arm was seen, 0 to 1. In a slow picture the fastest hand is a mere streak, and the model then puts the arm anywhere. */
export const sure = (f: Frame, { lead }: Facing) => Math.min(f.p[ARM[lead].elbow].v, f.p[ARM[lead].wrist].v)
/** From here on an arm can be measured. */
export const SURE = 0.7

/** Elbow and wrist from the throwing shoulder, both along the trunk and back from the target, in standing heights. */
export const reach = (f: Frame, facing: Facing, scale: number) => {
  const { shoulder, elbow, wrist } = ARM[facing.lead], s = f.p[shoulder]
  return [elbow, wrist].flatMap(i => {
    const { up, back } = alongTrunk(f, facing, { x: f.p[i].x - s.x, y: f.p[i].y - s.y })
    return [up / scale, back / scale]
  })
}

/** The way an arm usually goes: seconds from the release, then what `reach` tells, in percent. It lies between the built-in ideal, whose arm comes late and whips far, and the real pitchers whose arms could be seen. They all differ from it by up to a tenth of their height at the elbow and a fifth at the wrist. */
const USUAL = [
  [-0.3, -7.9, 6, -13.3, 17], [-0.23, -3, 7.8, -2.2, 18.6], [-0.18, -2, 9.5, 3.3, 17.9], [-0.145, -2.2, 11, 5.9, 16.7], [-0.115, -3.9, 12.7, 8.2, 16.2],
  [-0.095, -4.9, 14.8, 8, 17.4], [-0.08, -5, 16.2, 6.6, 18.5], [-0.065, -3.2, 14.2, 4.6, 19.8], [-0.05, 0.6, 9.3, 3, 19.6], [-0.035, 4.6, 5, 3.1, 18.8],
  [-0.03, 5.9, 3.7, 4.7, 18.2], [-0.02, 8, 1.5, 11.5, 14.3], [-0.005, 9.8, -0.9, 21.4, 4.6], [0.005, 11.2, -2.4, 24.6, -3], [0.015, 12.3, -5.1, 25.5, -10.4],
  [0.02, 12.5, -6.6, 24.7, -14.1], [0.03, 12.5, -9.1, 23.1, -19.2], [0.035, 11.9, -10.6, 21.5, -21.9], [0.045, 9.7, -13.8, 16.4, -26.8],
  [0.06, 6.5, -15.9, 10.8, -30.3], [0.07, 3.9, -16.3, 6, -31.4], [0.095, -1.3, -15.9, -5.4, -30.2], [0.115, -5.6, -14.6, -14.2, -25.6],
  [0.14, -8.6, -12.9, -19, -21.1], [0.16, -9.8, -12.1, -21, -19.5], [0.195, -10.3, -12.7, -22.3, -20.5], [0.24, -10, -14.4, -21.8, -23.5],
  [0.27, -8.9, -15.9, -19.4, -25.9], [0.295, -7.3, -16.5, -16.5, -26.7], [0.34, -4.3, -16.2, -11, -25.1], [0.37, -2.4, -15.6, -7.5, -22.9],
  [0.4, -1.1, -14.9, -5.3, -20.3],
]
const [WHEN, ...WAY] = [0, 1, 2, 3, 4].map(n => USUAL.map(row => row[n]))
export const usual = (at: number) => WAY.map(way => valueAt(WHEN, way, at) / 100)

/** Which hand throws, where to, and when the ball leaves it: right after the hand was fastest. Where a person has set the release, only the frames next to it count. */
export function burst(track: Track, scale: number, set?: number) {
  const { frames } = track, t = frames.map(f => f.t), last = t.length - 1
  const all = t.map((_, k) => k).filter(k => set === undefined || Math.abs(t[k] - t[set]) <= 0.15)
  const hands = (['left', 'right'] as const).map(lead => {
    const { wrist } = ARM[lead]
    const x = smooth(t, track.frames.map(f => (f.p[wrist].x - hips(f).x) / scale), 0.015)
    const up = smooth(t, track.frames.map(f => (hips(f).y - f.p[wrist].y) / scale), 0.015)
    // The hand with the glove swings too, but not as far in so short a time and seldom above the shoulders.
    const best = all.map(k => {
      const [a, b] = around(t, k, 0.06), way = x[b] - x[a]
      return { k, way, rank: Math.abs(way) * Math.min(1, Math.max(0.3, (Math.max(...up.slice(a, b + 1)) - 0.1) / 0.2)) }
    }).reduce((a, b) => (b.rank > a.rank ? b : a))
    return { lead, x, up, ...best }
  })
  const { lead, x, up, k: middle, way } = hands[0].rank > hands[1].rank ? hands[0] : hands[1]
  const dir: Facing['dir'] = way > 0 ? 1 : -1
  const speed = t.map((_, k) => {
    const [a, b] = around(t, k, 0)
    return (dir * (x[b] - x[a])) / (t[b] - t[a] || 1)
  })
  const [a, b] = span(t, t[middle] - 0.08, t[middle] + 0.08)
  let top = middle
  for (let k = a; k <= b; k++) if (speed[k] > speed[top]) top = k
  let at = t[top]
  if (top && top < t.length - 1) {
    // Between the frames, from the curve through three of them.
    const p = t[top] - t[top - 1], q = t[top + 1] - t[top], m = (speed[top] - speed[top - 1]) / p, n = (speed[top + 1] - speed[top]) / q
    if (p > 0 && q > 0 && m - n > 1e-9) at = Math.min(t[top + 1], Math.max(t[top - 1], (t[top - 1] + t[top]) / 2 + (m * (p + q)) / 2 / (m - n)))
  }
  // The fastest moment that can be seen may lie before a whip that cannot.
  const facing: Facing = { lead, dir }, [from, beside] = around(t, top, 0.02), [, to] = around(t, top, 0.1)
  const hidden = (end: number) => frames.slice(from, end + 1).some(f => sure(f, facing) < SURE)
  at += 0.013
  if (hidden(to)) {
    // The rest of the arm swing tells when it must have been.
    const known = frames.map((f, k) => ({ at: t[k], how: sure(f, facing), arm: reach(f, facing, scale) })).filter(f => f.how >= SURE)
    const start = at
    for (let round = 0; round < 4; round++) {
      // The same frames count for every guess, or one that leaves most of them out would win.
      const middle = at, near = known.filter(f => Math.abs(f.at - middle) < 0.25).map(f => ({ ...f, w: Math.exp(-(((f.at - middle) / 0.1) ** 2)) }))
      if (near.length < 3) break
      let least = Infinity
      for (let now = start - 0.045; now <= start + 0.045; now += 0.003) {
        const off = near.reduce((sum, f) => sum + f.w * Math.hypot(...usual(f.at - now).map((v, n) => v - f.arm[n])), 0)
        if (off < least) [least, at] = [off, now]
      }
    }
    // Where it was seen after all and the swing says nearly the same, only the arm after the release is a streak.
    at = !hidden(beside) && Math.abs(at - start) < 0.025 ? start : Math.min(t[last], Math.max(t[0], at))
  }
  return { t, x, up, speed, at, facing }
}

/** An arm that was not seen while it whipped around is put where it belongs between the frames that show it, on the way it usually takes. It keeps a low v, so that it is drawn as an estimate. */
export function mend(track: Track): Track {
  const scale = stature(track, 'p'), { frames } = track, { t, at, facing } = burst(track, scale), { shoulder, elbow, wrist } = ARM[facing.lead]
  const seen = frames.map((f, k) => ({ k, how: sure(f, facing), off: reach(f, facing, scale).map((v, n) => v - usual(t[k] - at)[n]) }))
  const known = seen.filter(s => s.how >= SURE)
  return {
    ...track,
    frames: frames.map((f, k) => {
      const now = t[k] - at
      if (seen[k].how >= SURE || now < -0.12 || now > 0.32) return f
      const a = known.findLast(s => s.k < k), b = known.find(s => s.k > k)
      // How far this arm is off the usual way next to the gap. Its weight fades with the time that has passed.
      const weights = [a, b].map(s => (s ? Math.max(0, 1 - Math.abs(t[s.k] - t[k]) / 0.15) : 0)), sum = weights[0] + weights[1]
      const strong = Math.max(...weights), arm = usual(now).map((v, n) => v + (sum ? (strong * (weights[0] * (a?.off[n] ?? 0) + weights[1] * (b?.off[n] ?? 0))) / sum : 0))
      const low = hips(f), top = shoulders(f), long = Math.hypot(top.x - low.x, top.y - low.y) || 1, x = (top.x - low.x) / long, y = (top.y - low.y) / long
      // After the ball has left, the way back to what the model says is gentle.
      const mix = Math.min(1, (0.32 - now) / 0.1), p = [...f.p]
      const put = (i: number, up: number, back: number) => {
        const v = { x: f.p[shoulder].x + scale * (up * x + facing.dir * back * y), y: f.p[shoulder].y + scale * (up * y - facing.dir * back * x) }
        const shift = { x: (v.x - f.p[i].x) * mix, y: (v.y - f.p[i].y) * mix }
        // The hand goes with its wrist.
        for (const n of i === wrist ? [i, i + 2, i + 4, i + 6] : [i]) p[n] = { x: f.p[n].x + shift.x, y: f.p[n].y + shift.y, v: Math.min(f.p[n].v, 0.4) }
      }
      put(elbow, arm[0], arm[1])
      put(wrist, arm[2], arm[3])
      return { ...f, p }
    }),
  }
}

/** How fast a point moves on average between two moments, in pixels per second. */
function pace(t: number[], path: XY[], from: number, to: number): XY {
  const [a, b] = span(t, from, to), some = path.slice(a, b + 1), when = t.slice(a, b + 1), mid = when.reduce((sum, v) => sum + v, 0) / when.length
  const spread = when.reduce((sum, v) => sum + (v - mid) ** 2, 0) || 1, slope = (axis: 'x' | 'y') => some.reduce((sum, p, i) => sum + p[axis] * (when[i] - mid), 0) / spread
  return { x: slope('x'), y: slope('y') }
}

export function detect(track: Track, scale: number, anchor?: number): Pitch & { auto: number } {
  if (anchor !== undefined && !inside(track, anchor)) throw new RangeError(`frame ${anchor} of ${track.frames.length} cannot be the release`)
  const { frames } = track, last = frames.length - 1
  const found = burst(track, scale), { t } = found
  const auto = Math.min(last - 1, Math.max(1, nearest(t, found.at)))
  const release = anchor ?? auto, now = t[release]
  const { facing, up, at } = anchor === undefined ? found : burst(track, scale, release)
  const { lead } = facing

  // From the release back to the moment the front foot came to rest. A camera that follows the pitcher moves both feet in the picture: the rear one shows how fast until it starts to drag, the front one once it stands, and in between lies what was in between.
  const front = frames.map(f => foot(f, lead)), rear = frames.map(f => foot(f, other(lead))), [a, b] = span(t, now - 0.08, now)
  const push = pace(t, rear, now - 0.55, now - 0.35), stay = pace(t, front, now - 0.08, now + 0.08)
  for (const [k, p] of front.entries()) {
    const before = Math.min(0.29, Math.max(0, now - 0.06 - t[k])), more = (before * before) / 0.58
    front[k] = { x: p.x + stay.x * (before - more) + push.x * more, y: p.y + stay.y * (before - more) + push.y * more }
  }
  // Of an even number the mean of the two in the middle, or a mirror image would stand elsewhere.
  const middle = (x: number[]) => (median(x) - median(x.map(v => -v))) / 2, still = front.slice(a, b + 1)
  const rest = { x: middle(still.map(p => p.x)), y: middle(still.map(p => p.y)) }
  const off = (k: number) => Math.hypot(front[k].x - rest.x, front[k].y - rest.y) / scale
  let land = Math.max(0, release - 1)
  while (land > 0 && off(land - 1) < 0.04 + 0.05 * (now - t[land - 1])) land--
  // The foot was never seen to come down: take the usual time. Even a drill that stops on the front foot goes on within a second.
  const planted = land > 0 && now - t[land] <= 1
  if (!planted) land = Math.min(release - 1, nearest(t, now - 0.15))

  // The front knee seen from the hips, so that a panning camera does not matter.
  const knee = smooth(t, frames.map(f => (hips(f).y - f.p[lead === 'left' ? 25 : 26].y) / scale), 0.03)
  const [first, before] = span(t, t[land] - 1.3, t[land] - 0.12)
  let lift = Math.min(land, before)
  for (let k = first; k <= Math.min(land, before); k++) if (knee[k] > knee[lift]) lift = k
  // The last moment the foot is still down, and a little earlier, before the weight starts to shift.
  const [early] = span(t, t[lift] - 1.2, t[lift]), low = Math.min(...knee.slice(early, lift + 1))
  let leaves = lift
  while (leaves > early && knee[leaves] > low + 0.15 * (knee[lift] - low)) leaves--
  const set = Math.min(lift, Math.max(0, nearest(t, t[leaves] - 0.1)))

  // The forearm falls back the furthest shortly before it whips forward.
  const lay = smooth(t, frames.map(f => layback(f, facing)), 0.01), [from] = span(t, now - 0.09, now)
  let cock = release - 1
  for (let k = Math.max(land, from); k < release; k++) if (lay[k] > lay[cock]) cock = k

  const [, stop] = span(t, now, now + 0.3), deep = Math.min(...up.slice(release + 1, stop + 1))
  let follow = release + 1
  while (follow < stop && up[follow] > deep + 0.02) follow++
  // An eye tells the release to about one frame, the hand to less than that.
  return { facing, set, lift, land: Math.min(land, cock), cock, release, follow, auto, planted, at: Math.min(t[release + 1], Math.max(t[release - 1], at)) }
}
