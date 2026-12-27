import { stature } from '../core/body.ts'
import { hips, mean, type XY } from '../core/landmarks.ts'
import { median } from '../core/signal.ts'
import type { Frame, Sport } from '../types.ts'

/** A part of the picture, in its pixels. */
export interface Box { x: number; y: number; w: number; h: number }

/** Where somebody is: the middle of the trunk and the standing height, in pixels. */
export interface Place extends XY { t: number; tall: number }

type Trace = Sport['trace']

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const tallness = (frames: Frame[]) => stature({ width: 0, height: 0, frames }, 'p')
export const place = (f: Frame): Place => ({ ...mean(f, 11, 12, 23, 24), t: f.t, tall: tallness([f]) })

/** About `most` of the frame times, evenly spread over time and never between two frames. */
export function thin(times: number[], most: number): number[] {
  const step = (0.99 * (times[times.length - 1] - times[0])) / most
  let last = -Infinity
  return times.filter(t => {
    if (t - last < step) return false
    last = t
    return true
  })
}

/** Squares that cover the picture, each half over the next. */
export function tiles(width: number, height: number, side: number): Box[] {
  const starts = (length: number) => {
    const last = Math.max(0, length - side), count = Math.ceil(last / (side / 2))
    return Array.from({ length: count + 1 }, (_, i) => (count ? (i * last) / count : 0))
  }
  return starts(height).flatMap(y => starts(width).map(x => ({ x, y, w: Math.min(side, width), h: Math.min(side, height) })))
}

/** A square around a point, moved inside the picture. */
export function around(at: XY, side: number, width: number, height: number): Box {
  const w = Math.min(side, width), h = Math.min(side, height)
  return { x: clamp(at.x - w / 2, 0, width - w), y: clamp(at.y - h / 2, 0, height - h), w, h }
}

/** How little two findings look like the same person: 0 is the same place and size, 1 is a standing height away. */
export const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y) / Math.max(a.tall, b.tall) + Math.abs(Math.log(a.tall / b.tall))

/** The person at that place, if the model found them. */
export const same = (people: Frame[], at: Place): Frame | undefined =>
  people.map(f => ({ f, off: apart(place(f), at) })).filter(o => o.off < 0.45).sort((a, b) => a.off - b.off)[0]?.f

/** Joins what was seen moment by moment into one list for every person. The longer somebody is missing, the less likely it is that whoever shows up near by is the same one, so in the end only the same place will do. But the model may lose a pitcher for more than half a second in the middle of his stride, and one picture means little where they are seconds apart. */
export function follow(seen: Frame[][]): Frame[][] {
  const people: { frames: Frame[]; last: Place; missed: number }[] = []
  for (const all of seen) {
    const found = all.map(f => ({ f, at: place(f) }))
    // The model now and then finds the same person twice.
    const fresh = new Set(found.filter((a, i) => !found.slice(0, i).some(b => apart(a.at, b.at) < 0.3)))
    const pairs = [...fresh].flatMap(one => people.map(who => ({ one, who, off: apart(one.at, who.last) + clamp(2 * (one.at.t - who.last.t - 0.7), 0, Math.min(0.4, 0.05 * who.missed)) }))).filter(p => p.off < 0.6).sort((a, b) => a.off - b.off)
    const taken = new Set<unknown>()
    for (const who of people) who.missed++
    for (const { one, who } of pairs) {
      if (!fresh.has(one) || taken.has(who)) continue
      who.frames.push(one.f)
      who.last = one.at
      who.missed = 0
      taken.add(who)
      fresh.delete(one)
    }
    for (const one of fresh) people.push({ frames: [one.f], last: one.at, missed: 0 })
  }
  return people.map(p => p.frames)
}

/** The known moments before and after t, and how far t is from one to the other. Beyond the ends the last known one holds. */
function neighbours<T extends { t: number }>(known: T[], t: number): [T, T, number] {
  const next = known.findIndex(k => k.t >= t)
  const b = known[next < 0 ? known.length - 1 : next], a = next > 0 ? known[next - 1] : b
  return [a, b, b.t > a.t ? (t - a.t) / (b.t - a.t) : 0]
}

/** Where that person is at time t, also between and beyond the moments they were seen. */
export function whereabouts(who: Frame[], t: number): Place {
  const [a, b, u] = neighbours(who, t), p = place(a), q = place(b)
  return { t, x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y), tall: p.tall + u * (q.tall - p.tall) }
}

/** The traced point as seen from the hips, in standing heights. One wrong finding between two good ones does not count. */
function spots(who: Frame[], trace: Trace) {
  const tall = tallness(who)
  const raw = who.map(f => {
    const p = trace(f), h = hips(f)
    return { t: f.t, x: (p.x - h.x) / tall, y: (p.y - h.y) / tall }
  })
  const calm = (axis: 'x' | 'y', i: number) => (raw[i + 1]?.t - raw[i - 1]?.t < 0.25 ? median([raw[i - 1][axis], raw[i][axis], raw[i + 1][axis]]) : raw[i][axis])
  return raw.map(({ t }, i) => ({ t, x: calm('x', i), y: calm('y', i) }))
}

/** How far the path leads from half a width before t to half a width after it. */
function sweep(path: (XY & { t: number })[], t: number, width: number): number {
  const [from, to] = [t - width / 2, t + width / 2].map(end => {
    const [a, b, u] = neighbours(path, end)
    return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) }
  })
  return Math.hypot(to.x - from.x, to.y - from.y)
}

/** Whether somebody's traced point goes as far around t as in a fast movement but takes its time, as it must in footage so many times slower than life. */
export function slowed(who: Frame[], trace: Trace, t: number, slow: number): boolean {
  const path = spots(who, trace), way = (width: number) => Math.max(...[-0.4, -0.2, 0, 0.2, 0.4].map(k => sweep(path, t + k * width, width)))
  return way(0.3 * slow) > 0.28 && way(0.3) < 0.45 * way(0.3 * slow)
}

export interface Moment { who: Frame[]; t: number }

/** So many seconds, and how many standing heights a fast movement carries the traced point in that time. Slowed footage takes longer, and in a longer time people do more while they only wait. */
const FAST = [[0.3, 0.2], [0.6, 0.28], [1.2, 0.28], [2.4, 0.28]]

/** When somebody's traced point gets furthest in a short time: the best three moments, a second or more apart. The larger person wins a tie. Whoever runs swings the arms as well, so the way of the whole body counts against it where it is the longer one. A stride is not. It is measured mostly before the moment: somebody who runs is under way by then, and a camera that follows the ball has not turned yet. Pictures that are far apart miss most of a fast movement, so there `sure` is off and any will do. */
export function moments(people: Frame[][], traces: Trace | Trace[], sure = true): Moment[] {
  const seen = people.filter(who => who.length > 3).flatMap(who => [traces].flat().map(trace => ({ who, path: spots(who, trace), body: who.map(place), tall: tallness(who) })))
  const largest = Math.max(...seen.map(s => s.tall)), times = [...new Set(people.flat().map(f => f.t))]
  const near = (all: number[], t: number) => all.filter(v => Math.abs(v - t) <= 1).length
  for (const [width, far] of FAST) {
    const all = seen.flatMap(({ who, path, body, tall }) => path.map(({ t }) => {
      const way = sweep(path, t, width), run = sweep(body, t - 0.75 * width, 2.5 * width) / tall
      return { who, t, way, rank: (sure ? way - Math.max(0, run - way) : way) * Math.sqrt(tall / largest) }
    // Somebody who flickers in and out is a mistake of the model, and its jumps look fast.
    })).filter(m => m.way > (sure ? far : 0) && near(m.who.map(f => f.t), m.t) >= near(times, m.t) / 2).sort((a, b) => b.rank - a.rank)
    const best: Moment[] = []
    for (const m of all) if (best.length < 3 && best.every(o => Math.abs(o.t - m.t) >= 1)) best.push(m)
    if (best.length) return best
  }
  return []
}

/** What to keep of the picture between two moments: the person wherever they go, with room for the arms and for what they hold. */
export function room(who: Frame[], from: number, to: number, width: number, height: number): Box {
  const way = Array.from({ length: 21 }, (_, i) => whereabouts(who, from + (i / 20) * (to - from)))
  const tall = Math.max(...way.map(p => p.tall)), xs = way.map(p => p.x), ys = way.map(p => p.y)
  const x = Math.floor(clamp(Math.min(...xs) - tall, 0, width)), y = Math.floor(clamp(Math.min(...ys) - 0.85 * tall, 0, height))
  return { x, y, w: Math.ceil(clamp(Math.max(...xs) + tall, 0, width)) - x, h: Math.ceil(clamp(Math.max(...ys) + 0.8 * tall, 0, height)) - y }
}

/** The stretch of video from `before` to `after` real seconds around a moment, when it plays `slow` times slower than life. */
export const stretch = (at: number, slow: number, before: number, after: number): [number, number] => [at + before * slow, at + after * slow]
