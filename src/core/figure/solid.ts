import { add, cross, mul } from './vec.ts'
import type { V } from './vec.ts'

/** A surface of triangles, in metres of the room. */
export interface Solid {
  /** x, y, z of every corner in a row. */
  at: Float32Array
  /** The direction a corner faces, in the same order. */
  normal: Float32Array
  /** How much light reaches a corner past what lies around it, 0 to 1. Missing: all of it. */
  open?: Float32Array
  /** Three corners for each triangle, counterclockwise seen from outside. The edge from the last one back to the first is the diagonal of a quad, where no line is drawn. */
  faces: Uint16Array
  /** How light it is beside the others. Missing: 1. */
  tone?: number
}

/** One cross-section of a round thing: its middle and its two half axes. */
export interface Hoop { c: V; a: V; b: V }

/** Corners between the hoops, `around` of them on each. The axes and the way along follow the right hand: a cross b points on. */
export function loft(hoops: Hoop[], around: number, tone = 1): Solid {
  const at: number[] = [], faces: number[] = []
  for (const { c, a, b } of hoops) for (let i = 0; i < around; i++) {
    const w = (i / around) * 2 * Math.PI
    at.push(...add(c, add(mul(a, Math.cos(w)), mul(b, Math.sin(w)))))
  }
  for (let r = 0; r + 1 < hoops.length; r++) for (let i = 0; i < around; i++) {
    const p = r * around + i, q = r * around + (i + 1) % around
    faces.push(p, q, q + around, q + around, p + around, p)
  }
  // Both ends are closed with a fan around a point in the middle.
  for (const [r, turn] of [[0, 1], [hoops.length - 1, 0]]) {
    const middle = at.length / 3
    at.push(...hoops[r].c)
    for (let i = 0; i < around; i++) {
      const p = r * around + i, q = r * around + (i + 1) % around
      faces.push(middle, ...(turn ? [q, p] : [p, q]))
    }
  }
  const solid = { at: new Float32Array(at), normal: new Float32Array(at.length), faces: new Uint16Array(faces), tone }
  round(solid)
  return solid
}

/** Works out where every corner faces: the mean of the triangles around it, the larger ones counting more. */
export function round({ at, normal, faces }: Pick<Solid, 'at' | 'normal' | 'faces'>) {
  normal.fill(0)
  for (let f = 0; f < faces.length; f += 3) {
    const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2]
    const ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    for (const k of [a, b, c]) {
      normal[k] += x
      normal[k + 1] += y
      normal[k + 2] += z
    }
  }
  for (let k = 0; k < normal.length; k += 3) {
    const size = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1
    normal[k] /= size
    normal[k + 1] /= size
    normal[k + 2] /= size
  }
}

/** Axes for a hoop around the way `along`, the first one as near to `side` as it can be. */
export function hoop(c: V, along: V, side: V, wide: number, deep = wide): Hoop {
  const b = cross(along, side), size = Math.hypot(...b), second = mul(b, 1 / size)
  return { c, a: mul(cross(second, along), wide), b: mul(second, deep) }
}
