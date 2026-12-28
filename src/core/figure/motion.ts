import type { Held, Pt, Pt3, Track } from '../../types.ts'
import { add, cross, flat, len, mix, mul, sub, unit } from './vec.ts'
import type { V } from './vec.ts'

/** Seconds from the anchor, then the values. Lengths are in percent of the standing height, angles in degrees. */
export type Keys = [number, ...number[]][]

/** What moves the body of a drawn athlete who stands sideways to the target. */
export interface Trunk {
  /** Middle of the hips: x to the target, y up, z to the camera. */
  hips: Keys
  /** Hips: turn to the target, front side up. */
  pelvis: Keys
  /** Trunk: lean to the target, lean towards the camera. */
  lean: Keys
  /** Shoulders: turn to the target, front side up. */
  chest: Keys
  /** Neck: lean to the target, lean towards the camera. */
  neck: Keys
  /** Face: turn to the target, up. */
  face: Keys
  /** Shoulder joints away from where the turn of the chest puts them: up and forward, front one first. */
  blades: Keys
}

export const DEG = Math.PI / 180

/** Half the width of the moving average, in seconds. */
const EASE = 0.018

/** Monotone cubic through the keys, then its exact moving average: it never swings past a key and neither speed nor acceleration jumps. */
export function curve(keys: Keys, ease = EASE): (t: number) => number[] {
  const at = keys.map(k => k[0]), last = at.length - 1
  const area = keys[0].slice(1).map((_, c) => {
    const y = keys.map(k => k[c + 1])
    const slope = y.map((v, i) => {
      if (i === 0 || i === last) return 0
      const h0 = at[i] - at[i - 1], h1 = at[i + 1] - at[i], s0 = (v - y[i - 1]) / h0, s1 = (y[i + 1] - v) / h1
      return s0 * s1 <= 0 ? 0 : (3 * (h0 + h1)) / ((2 * h1 + h0) / s0 + (h1 + 2 * h0) / s1)
    })
    let sum = 0
    const pieces = at.slice(0, last).map((from, i) => {
      const h = at[i + 1] - from, d = y[i + 1] - y[i], a = slope[i] * h, b = slope[i + 1] * h
      const piece = [sum, y[i], a / 2, d - (2 * a + b) / 3, (a + b) / 4 - d / 2]
      sum += h * (piece[1] + piece[2] + piece[3] + piece[4])
      return piece
    })
    return (t: number) => {
      let i = 0
      while (i < last - 1 && t > at[i + 1]) i++
      const h = at[i + 1] - at[i], u = Math.min(1, Math.max(0, (t - at[i]) / h)), p = pieces[i]
      const outside = t < at[0] ? (t - at[0]) * y[0] : t > at[last] ? (t - at[last]) * y[last] : 0
      return p[0] + h * u * (p[1] + u * (p[2] + u * (p[3] + u * p[4]))) + outside
    }
  })
  return t => area.map(f => (f(t + ease) - f(t - ease)) / (2 * ease))
}

/** The curves of every style of a sport. */
export const curves = <S extends string, M extends { [name in keyof M]: Keys }>(moves: Record<S, M>, ease: Partial<Record<keyof M, number>> = {}) =>
  Object.fromEntries(Object.entries<M>(moves).map(([style, all]) => [style, Object.fromEntries(Object.entries<Keys>(all).map(([name, keys]) => [name, curve(keys, ease[name as keyof M])]))])) as Record<S, Record<keyof M, (t: number) => number[]>>

/** A direction leaning x to the target and z to the camera, in degrees from straight up. */
export const upright = (x: number, z: number): V => unit([Math.tan(x * DEG), 1, Math.tan(z * DEG)])

/** Which way a turned and tilted body part has its front side, its top and its front. */
export interface Axes { side: V; up: V; front: V }
export function axes(turn: number, tilt: number, up: V): Axes {
  const side: V = [Math.cos(turn * DEG) * Math.cos(tilt * DEG), Math.sin(tilt * DEG), -Math.sin(turn * DEG) * Math.cos(tilt * DEG)]
  const top = unit(flat(up, side))
  return { side, up: top, front: cross(side, top) }
}

/** The joint between a and b when the bones are m and n long and it points to `pole`. */
export function bend(a: V, b: V, m: number, n: number, pole: V): V {
  const d = len(sub(b, a)), axis = unit(sub(b, a)), along = (m * m - n * n + d * d) / (2 * d)
  return add(add(a, mul(axis, along)), mul(unit(flat(pole, axis)), Math.sqrt(Math.max(0, m * m - along * along))))
}

/** Joints of an athlete. Pairs are front side first: the left one of somebody right-handed. */
export interface Body {
  hips: V; pelvis: Axes
  neck: V; chest: Axes
  head: V; face: Axes
  hip: [V, V]; knee: [V, V]; ankle: [V, V]; heel: [V, V]; ball: [V, V]; toe: [V, V]
  shoulder: [V, V]; elbow: [V, V]; wrist: [V, V]; hand: [V, V]
  /** Where the elbows point, for arms that get so straight that their joints do not tell. */
  point?: [V, V]
}

/** Hips, trunk, head and shoulders at one moment. `turn` is that of the hips. */
export function torso(c: Record<keyof Trunk, (t: number) => number[]>, t: number) {
  const hips = c.hips(t) as V
  const [turn, roll] = c.pelvis(t), [leanX, leanZ] = c.lean(t), [neckX, neckZ] = c.neck(t)
  const trunk = upright(leanX, leanZ)
  const pelvis = axes(turn, roll, mix([0, 1, 0], trunk, 0.7))
  const neck = add(hips, mul(trunk, 28.8))
  const [chestTurn, chestTilt] = c.chest(t)
  const chest = axes(chestTurn, chestTilt, trunk)
  const head = add(neck, mul(upright(neckX, neckZ), 11))
  const [yaw, pitch] = c.face(t).map(v => v * DEG)
  const front: V = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)]
  const faceSide: V = [Math.cos(yaw), 0, -Math.sin(yaw)]
  const face = { side: faceSide, up: cross(front, faceSide), front }
  const hip = [add(hips, mul(pelvis.side, 6.5)), sub(hips, mul(pelvis.side, 6.5))]
  const blades = c.blades(t)
  const shoulder = [11.5, -11.5].map((side, i) => add(neck, add(mul(chest.side, side), add(mul(chest.up, blades[2 * i]), mul(chest.front, blades[2 * i + 1])))))
  return { hips, pelvis, neck, chest, head, face, turn, hip, shoulder }
}

/** The knee between a hip and a foot that is turned by `toes` degrees. */
export function knee(hip: V, ankle: V, toes: number, turn: number, up = 0.15): V {
  const toward = (toes + turn) / 2 * DEG
  return bend(hip, ankle, 24.5, 24.6, [Math.sin(toward), up, Math.cos(toward)])
}

/** Where a shoe can touch the ground, in percent of the standing height: along the foot, up and to each side from the joint of its ball, which is half a percent above the sole. Those of the toes bend with them. */
const HEEL: V[] = [[-11.2, -0.5, 1.6], [-5, -0.5, 2.2], [0, -0.5, 2.7], [0, 0.5, 2.9]], TOES: V[] = [[2.4, -0.4, 2.7], [4.4, -0.2, 2.5], [4.8, 0.5, 2.6], [5.9, 0.6, 0.4], [2.7, 2.7, 2.2]]

/** The foot turns, lifts its heel around its ball and rolls around its own length. The toes bend that far, or until their tip is no lower than in a foot that stands. No part of the shoe goes into the ground. */
export function foot(at: V, turn: number, lift: number, roll = 0, ground: (x: number, z: number) => number = () => 0, bend?: number) {
  const s = Math.sin(lift * DEG), c = Math.cos(lift * DEG), x = Math.sin(turn * DEG), z = Math.cos(turn * DEG), way: V = [x * c, -s, z * c]
  const top = add(mul([x * s, c, z * s], Math.cos(roll * DEG)), mul([z, 0, -x], Math.sin(roll * DEG))), side = cross(top, way), ball = add(at, mul(top, 0.5))
  const from = (along: number, up: number, front = way, over = top) => add(ball, add(mul(front, along), mul(over, up)))
  /** Lifts the foot until these points are out of the ground. */
  const free = (points: V[], front = way, over = top) => {
    ball[1] += Math.max(0, ...points.flatMap(([along, up, aside]) => [aside, -aside].map(v => { const p = add(from(along, up, front, over), mul(side, v)); return ground(p[0], p[2]) - p[1] })))
  }
  free(HEEL)
  // In the figure a tenth of what the toes bend is left out.
  const tip = from(4.5, 0), deep = Math.max(0, ground(tip[0], tip[2]) + 0.5 - tip[1]), rise = Math.min(1, (way[1] + deep / 4.5) / Math.hypot(way[1], top[1]))
  const bent = bend !== undefined ? bend * DEG : deep && Math.min(60 * DEG, Math.asin(rise) - Math.atan2(way[1], top[1]))
  const toes = (by: number): [V, V] => [add(mul(way, Math.cos(by)), mul(top, Math.sin(by))), sub(mul(top, Math.cos(by)), mul(way, Math.sin(by)))]
  free(TOES, ...toes(0.9 * bent))
  return { ball, ankle: from(-6.7, 3.4), heel: from(-10.7, 0), toe: from(4.5, 0, ...toes(bent)) }
}

/** The camera, and how many metres tall the athlete in front of it is. */
export interface Shot {
  size: number; away: number; zoom: number; x: number; y: number
  /** How high the ground is at x and z, in metres, where it is not level. */
  floor?: (x: number, z: number) => number
}
/** Height of the camera above the ground. */
export const EYE = 1

/** Picture point of a point in space. */
export function project(shot: Shot, v: V): { x: number; y: number } {
  const k = shot.zoom / (shot.away - v[2])
  return { x: shot.x + v[0] * k, y: shot.y - (v[1] - EYE) * k }
}

/** The 33 MediaPipe landmarks of a body whose hands have the given little fingers, index fingers and thumbs. */
export function marks(p: Body, size: number, hands: V[]): V[] {
  const S = size / 100
  const face = (f: number, up: number, side: number) => add(p.head, mul(add(add(mul(p.face.front, f), mul(p.face.up, up)), mul(p.face.side, side)), S))
  const out: V[] = [
    face(6.4, -1, 0),
    face(5, 1.2, 1), face(5, 1.2, 1.75), face(4.6, 1.2, 2.5), face(5, 1.2, -1), face(5, 1.2, -1.75), face(4.6, 1.2, -2.5),
    face(0, 0, 4.2), face(0, 0, -4.2), face(5.3, -3.2, 1.4), face(5.3, -3.2, -1.4),
  ]
  for (const pair of [p.shoulder, p.elbow, p.wrist]) out.push(...pair)
  out.push(...hands)
  for (const pair of [p.hip, p.knee, p.ankle, p.heel, p.toe]) out.push(...pair)
  return out
}

/** What a perfect pose model would read from a film of these landmarks. `edit` changes the world landmarks of the frame at t. */
export function film(picture: { width: number; height: number }, shot: Shot, fps: number, from: number, to: number, at: (t: number) => { hips: V; marks: V[]; held?: Held }, edit?: (w: Pt3[], t: number) => void): Track {
  const frames = Array.from({ length: Math.round((to - from) * fps) + 1 }, (_, i) => {
    const t = from + i / fps, { hips, marks, held } = at(t)
    const w = marks.map((m): Pt3 => ({ x: m[0] - hips[0], y: hips[1] - m[1], z: hips[2] - m[2] }))
    edit?.(w, t)
    return { t: i / fps, p: marks.map((m): Pt => ({ ...project(shot, m), v: 0.95 })), w, ...(held && { held }) }
  })
  return { ...picture, frames }
}

/** Turns a pair of world landmarks around the middle between them, seen from above, to that many degrees. */
export function face(w: Pt3[], left: number, turn: number) {
  const a = w[left], b = w[left + 1]
  const wide = Math.hypot(a.x - b.x, a.z - b.z) / 2, x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, c = wide * Math.cos(turn * DEG), s = wide * Math.sin(turn * DEG)
  Object.assign(a, { x: x + c, z: z + s })
  Object.assign(b, { x: x - c, z: z - s })
}
