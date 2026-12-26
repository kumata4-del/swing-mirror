import type { Facing, Frame, Pt3, Track } from '../types.ts'
import { mean, type XY } from './landmarks.ts'
import { smooth } from './signal.ts'

/** Ankle, heel and toe as one point. */
export const foot = (f: Frame, side: Facing['lead']): XY => (side === 'left' ? mean(f, 27, 29, 31) : mean(f, 28, 30, 32))

export const other = (side: Facing['lead']): Facing['lead'] => (side === 'left' ? 'right' : 'left')

/** Standing height from trunk, thigh and shin: in pixels from the picture ('p'), in metres from the world landmarks ('w'). Turned away from the camera they look short, so the long moments count. */
export function stature(track: Track, kind: 'p' | 'w'): number {
  const part = (...pairs: [number, number][]) => {
    const lengths = track.frames.map(f => {
      const marks: Partial<Pt3>[] = f[kind]
      const along = (axis: 'x' | 'y' | 'z') => pairs.reduce((sum, [a, b]) => sum + (marks[a][axis] ?? 0) - (marks[b][axis] ?? 0), 0)
      return Math.hypot(along('x'), along('y'), along('z')) / pairs.length
    })
    return lengths.sort((a, b) => a - b)[Math.floor(0.85 * (lengths.length - 1))]
  }
  return (part([11, 23], [12, 24]) + (part([23, 25]) + part([24, 26]) + part([25, 27]) + part([26, 28])) / 2) / 0.779
}

/**
 * For every frame the point on the ground between the feet, as they stand at landing. It moves only when the camera does,
 * and that shows in the planted foot: the rear one before landing, the front one from then to `end`.
 */
export function ground(track: Track, facing: Facing, scale: number, start: number, landing: number, end: number): XY[] {
  const { frames } = track
  const t = frames.map(f => f.t)
  const feet = [other(facing.lead), facing.lead].map(side => frames.map(f => foot(f, side)))
  const [rear, front] = feet.map(path => path[landing])
  const middle = { x: (rear.x + front.x) / 2, y: (rear.y + front.y) / 2 }
  const shift = frames.map((_, k) => {
    const path = feet[k < landing ? 0 : 1], at = path[Math.min(k, end)]
    return { x: at.x - path[landing].x, y: at.y - path[landing].y }
  })
  const still = shift.slice(start, end + 1).every(d => Math.hypot(d.x, d.y) < 0.05 * scale)
  if (still) return frames.map(() => middle)
  const x = smooth(t, shift.map(d => d.x), 0.08), y = smooth(t, shift.map(d => d.y), 0.08)
  return frames.map((_, k) => ({ x: middle.x + x[k], y: middle.y + y[k] }))
}
