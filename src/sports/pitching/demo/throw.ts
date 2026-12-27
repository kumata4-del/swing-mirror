import { DEG, bend, curve, curves, face, film, foot, knee, marks, torso } from '../../../core/figure/motion.ts'
import type { Body, Keys, Shot, Trunk } from '../../../core/figure/motion.ts'
import { add, mix, mul, sub, unit } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Track } from '../../../types.ts'

export type Style = 'ideal' | 'elbow' | 'early' | 'knee'

interface Moves extends Trunk {
  /** Throwing arm in the frame of the chest: elbow above the line of the shoulders, elbow before the chest, forearm turned back (0 ahead, 90 up, 180 back), bend of the elbow. */
  arm: Keys
  /** Glove hand from the middle of the shoulders, and how much it still holds the throwing hand. */
  glove: Keys
  /** Where the elbow of the glove arm points. */
  gloveElbow: Keys
  /** Ball of the foot, its turn, its heel up. */
  leadFoot: Keys
  rearFoot: Keys
}

const ideal: Moves = {
  hips: [
    [-1.35, -34, 50.4, -3], [-1.15, -36, 50.9, -3], [-0.8, -38, 51.2, -3.5], [-0.62, -36.5, 50, -3.5], [-0.45, -29, 47, -3], [-0.32, -18.5, 43, -2.5], [-0.22, -6, 40, -2],
    [-0.15, 3, 39, -1.5], [-0.08, 9, 41, -1], [0, 13.5, 44.3, 0], [0.08, 17, 46, 1], [0.2, 21.5, 46.5, 2], [0.35, 24.5, 46, 3], [0.6, 27, 46.5, 4],
  ],
  pelvis: [
    [-1.35, 0, 0], [-0.8, -14, 5], [-0.55, -12, 2], [-0.35, -4, -2], [-0.25, 10, -3], [-0.15, 38, -3], [-0.1, 60, 0], [-0.05, 79, 2], [0, 91, 3], [0.08, 101, 3], [0.2, 110, 2], [0.4, 116, 0], [0.6, 112, 0],
  ],
  lean: [
    [-1.35, -1, 3], [-0.8, -4, 5], [-0.55, -5, 7], [-0.35, -8, 6], [-0.15, -4, 2], [-0.1, 3, -6], [-0.05, 15, -14], [0, 30, -19], [0.06, 44, -20], [0.14, 57, -15], [0.25, 62, -8], [0.4, 56, -3], [0.6, 46, 0],
  ],
  chest: [
    [-1.35, 2, 0], [-0.8, -16, 4], [-0.55, -18, 6], [-0.35, -14, 10], [-0.25, -11, 11], [-0.15, -4, 9], [-0.11, 14, 5], [-0.08, 38, 0], [-0.05, 68, -7], [-0.02, 94, -15], [0, 107, -19],
    [0.04, 122, -22], [0.1, 138, -20], [0.2, 152, -12], [0.35, 156, -6], [0.6, 146, -2],
  ],
  neck: [[-1.35, 4, 3], [-0.8, 4, 4], [-0.35, 3, 5], [-0.15, 4, 2], [-0.05, 14, -12], [0, 24, -18], [0.1, 40, -14], [0.25, 50, -6], [0.6, 40, 0]],
  face: [[-1.35, 62, -4], [-0.8, 66, -4], [-0.35, 78, -3], [-0.15, 86, -4], [0, 94, -8], [0.1, 100, -14], [0.25, 98, -14], [0.6, 92, -6]],
  arm: [
    [-1.35, -72, 38, -5, 122], [-0.8, -70, 40, -5, 126], [-0.62, -73, 34, -5, 112], [-0.5, -78, 0, -10, 70], [-0.4, -62, -45, -20, 38], [-0.3, -28, -46, -15, 52], [-0.22, -8, -38, 15, 78],
    [-0.15, -1, -26, 55, 88], [-0.1, 2, -20, 105, 92], [-0.06, 3, -6, 155, 90], [-0.035, 3, 4, 172, 84], [-0.015, 3, 8, 155, 52], [0, 3, 10, 128, 22], [0.025, -2, 18, 70, 12], [0.05, -10, 32, 25, 16],
    [0.1, -26, 58, 5, 24], [0.2, -50, 82, 0, 30], [0.35, -62, 86, 0, 36], [0.6, -66, 70, 0, 48],
  ],
  glove: [
    [-1.35, 0, 0, 0, 1], [-0.62, 6, -14, 15, 1], [-0.5, 14, -14, 16, 0], [-0.38, 26, -8, 14, 0], [-0.25, 33, -4, 9, 0], [-0.15, 33, -5, 4, 0], [-0.09, 25, -8, 0, 0], [-0.04, 12, -14, -7, 0], [0, 4, -18, -10, 0],
    [0.1, -4, -18, -14, 0], [0.25, -8, -16, -18, 0], [0.6, -4, -20, -14, 0],
  ],
  gloveElbow: [[-1.35, 0.7, -1, 0], [-0.6, 0.7, -1, 0], [-0.4, 0.2, -1, 0.3], [-0.15, 0, -1, 0.4], [-0.05, 0.2, -1, -0.6], [0, -0.4, -0.8, -0.8], [0.2, -0.8, 0, -0.8], [0.6, -0.8, -0.4, -0.6]],
  leadFoot: [
    [-1.35, -25, 0, 4, 8, 0], [-1.25, -25, 1, 4.6, 10, 14], [-1.1, -23.5, 13, 13, 18, 28], [-0.95, -21, 25, 19, 26, 32], [-0.8, -20, 29.5, 20, 30, 28], [-0.66, -20.5, 25, 19, 28, 26], [-0.52, -17, 12, 12, 22, 16],
    [-0.4, -8, 6, 8, 20, 4], [-0.28, 16, 5.5, 5, 42, -12], [-0.2, 35, 4, 2.5, 62, -14], [-0.15, 44, 0.6, 1, 74, -6], [-0.12, 45, 0, 1, 78, 0],
  ],
  rearFoot: [
    [-0.5, -42, 0, 4, 0, 0], [-0.35, -42, 0, 4, 3, 4], [-0.25, -41, 0, 4, 10, 18], [-0.15, -36.2, 0, 4, 32, 44], [-0.08, -28, 0, 5, 58, 62], [0, -18.5, 0.5, 7, 78, 70], [0.08, -11, 9, 11, 90, 78], [0.16, -8, 24, 15, 95, 84],
    [0.26, 4, 28, 24, 95, 70], [0.38, 28, 18, 30, 90, 40], [0.5, 43, 5, 32, 86, 14], [0.6, 46, 0, 32, 84, 0],
  ],
}

/** The same way with a landing so much nearer, and higher: the shift grows until the foot is down. */
const nearer = (keys: Keys, by: number, rise = 0): Keys => keys.map(([t, x, y, ...more]) => {
  const share = Math.min(1, Math.max(0, (t + 0.45) / 0.3))
  return [t, x - by * share, y + rise * share, ...more]
})

/** The elbow never gets up to the shoulders: after a short stride the arm pushes the ball instead of whipping it. */
const elbow: Moves = {
  ...ideal,
  hips: nearer(ideal.hips, 6.5, 1.2),
  leadFoot: nearer(ideal.leadFoot, 9),
  rearFoot: ideal.rearFoot.map(([t, x, ...more]) => [t, t > 0.3 ? x - 12 : x, ...more]),
  lean: [...ideal.lean.slice(0, 5), [-0.1, 3, -2], [-0.05, 14, -5], [0, 27, -7], [0.06, 40, -8], [0.14, 52, -8], ...ideal.lean.slice(10)],
  chest: [...ideal.chest.slice(0, 5), [-0.15, -4, 5], [-0.11, 14, 3], [-0.08, 38, 0], [-0.05, 67, -3], [-0.02, 92, -6], [0, 104, -8], [0.04, 118, -10], [0.1, 134, -11], ...ideal.chest.slice(13)],
  arm: [
    ...ideal.arm.slice(0, 4), [-0.4, -66, -32, -20, 44], [-0.3, -50, -34, -25, 66], [-0.22, -38, -28, -10, 88], [-0.15, -30, -18, 12, 98], [-0.1, -27, -8, 60, 106], [-0.06, -25, 4, 108, 106],
    [-0.035, -23, 12, 138, 98], [-0.015, -21, 18, 136, 74], [0, -19, 24, 118, 50], [0.025, -20, 32, 84, 34], [0.05, -25, 42, 50, 30], [0.1, -36, 58, 20, 38], [0.2, -52, 74, 0, 52], [0.35, -62, 76, 0, 60], [0.6, -66, 66, 0, 62],
  ],
}

/** The chest turns to the target together with the hips and before the foot is down, and takes the head along: the arm has to throw alone. */
const early: Moves = {
  ...ideal,
  pelvis: [...ideal.pelvis.slice(0, 3), [-0.35, 3, -2], [-0.25, 24, -3], [-0.15, 50, -3], [-0.1, 65, 0], ...ideal.pelvis.slice(7)],
  lean: [...ideal.lean.slice(0, 3), [-0.35, -5, 5], [-0.15, 4.5, -4], [-0.1, 10, -13], [-0.05, 18, -21], [0, 26, -26], [0.06, 38, -26], [0.14, 50, -20], ...ideal.lean.slice(10)],
  chest: [
    ...ideal.chest.slice(0, 3), [-0.35, -3, 9], [-0.25, 17, 9], [-0.2, 31, 7], [-0.15, 46, 3], [-0.11, 58, -3], [-0.08, 68, -8], [-0.05, 80, -14], [-0.02, 94, -20], [0, 102, -23], [0.04, 114, -24], [0.1, 130, -20],
    ...ideal.chest.slice(13),
  ],
  arm: [
    ...ideal.arm.slice(0, 6), [-0.22, -14, -46, 0, 74], [-0.15, -8, -42, 30, 84], [-0.1, -5, -36, 84, 90], [-0.06, -3, -24, 138, 88], [-0.035, -2, -14, 160, 80], [-0.015, -2, -6, 146, 54], [0, -2, 0, 124, 32],
    [0.025, -6, 10, 72, 22], [0.05, -14, 26, 30, 22], ...ideal.arm.slice(15),
  ],
  glove: [
    [-1.35, 0, 0, 0, 1], [-0.62, 6, -14, 15, 1], [-0.5, 14, -14, 16, 0], [-0.38, 25, -8, 13, 0], [-0.28, 28, -7, 2, 0], [-0.2, 20, -12, -11, 0], [-0.13, 8, -18, -17, 0], [-0.06, -2, -21, -18, 0], [0, -6, -21, -18, 0],
    [0.1, -8, -19, -18, 0], [0.25, -8, -16, -18, 0], [0.6, -4, -20, -14, 0],
  ],
}

/** The front knee gives way after the landing: the hips slide on over it, the head runs ahead and the elbow comes late. */
const weak: Moves = {
  ...ideal,
  hips: [...ideal.hips.slice(0, 6), [-0.22, -4, 39.6, -2], [-0.15, 6, 38.2, -1.5], [-0.08, 14, 37.4, -1], [0, 21, 37.4, 0], [0.08, 26, 37.4, 1], [0.2, 31, 38, 2], [0.35, 33.5, 39.5, 3], [0.6, 34.5, 42, 4]],
  lean: [...ideal.lean.slice(0, 3), [-0.35, -4, 6], [-0.15, 4, 2], [-0.1, 11, -5], [-0.05, 23, -11], [0, 37, -14], [0.06, 50, -15], [0.14, 60, -12], ...ideal.lean.slice(10)],
  arm: ideal.arm.map(([t, up, ...more]) => [t, t > -0.25 && t < 0.03 ? up - 9 : up, ...more]),
  rearFoot: [
    ...ideal.rearFoot.slice(0, 2), [-0.25, -40, 0, 4, 10, 18], [-0.15, -33, 0, 4, 32, 45], [-0.08, -24, 0, 5, 58, 63], [0, -14.5, 0.5, 7, 78, 72], [0.08, -5, 5, 11, 90, 76], [0.16, 0, 14, 15, 95, 78], [0.26, 12, 17, 24, 95, 64],
    [0.38, 34, 12, 30, 90, 36], [0.5, 47, 3, 32, 86, 12], [0.6, 50, 0, 32, 84, 0],
  ],
}

const MOVES: Record<Style, Moves> = { ideal, elbow, early, knee: weak }

/** The throwing arm keeps its snap: the moving average over it is shorter. */
const CURVES = curves<Style, Moves>(MOVES, { arm: 0.008 })

/** Pairs are front side first: the left one of a right-handed pitcher, who throws with the second. */
export interface Pose extends Body {
  /** Middle of the ball while the hand holds it. */
  held: V
  /** Which way the fingers of each hand point. */
  fingers: [V, V]
}

/** Everything in metres for a pitcher `size` metres tall. */
export function pose(style: Style, t: number, size: number): Pose {
  const c = CURVES[style], S = size / 100
  const { hips, pelvis, neck, chest, head, face, turn, hip, shoulder } = torso(c, t)
  const steps = [c.leadFoot(t), c.rearFoot(t)]
  const feet = steps.map(([x, y, z, toes, heel]) => foot([x, y, z], toes, heel))
  const knees = feet.map((f, i) => knee(hip[i], f.ankle, steps[i][3], turn))

  const [up, ahead, back, fold] = c.arm(t).map(v => v * DEG)
  const level = add(mul(chest.side, -Math.cos(ahead)), mul(chest.front, Math.sin(ahead)))
  const upper = add(mul(level, Math.cos(up)), mul(chest.up, Math.sin(up)))
  const forward = add(mul(chest.side, Math.sin(ahead)), mul(chest.front, Math.cos(ahead)))
  const above = add(mul(level, -Math.sin(up)), mul(chest.up, Math.cos(up)))
  const fore = add(mul(upper, Math.cos(fold)), mul(add(mul(forward, Math.cos(back)), mul(above, Math.sin(back))), Math.sin(fold)))
  const throwing = add(shoulder[1], mul(upper, 18.6)), ball = add(throwing, mul(fore, 18.6))

  const [gx, gy, gz, together] = c.glove(t)
  const inside = mix(add(neck, [gx, gy, gz]), add(ball, [2.5, 0, 2]), together)
  const reach = sub(inside, shoulder[0]), far = Math.sqrt(reach[0] ** 2 + reach[1] ** 2 + reach[2] ** 2)
  const glove = far > 36.6 ? add(shoulder[0], mul(reach, 36.6 / far)) : inside
  const elbows = [bend(shoulder[0], glove, 18.6, 18.6, c.gloveElbow(t) as V), throwing], hands = [glove, ball]
  const fingers = hands.map((h, i) => unit(sub(h, elbows[i])))
  // The hand stays in line with the forearm, 4 % beyond the wrist.
  const wrists = hands.map((h, i) => sub(h, mul(fingers[i], 4)))

  const m = (v: V) => mul(v, S)
  const pair = (v: V[]) => v.map(m) as [V, V]
  return {
    hips: m(hips), pelvis, neck: m(neck), chest, head: m(head), face,
    hip: pair(hip), knee: pair(knees), ankle: pair(feet.map(f => f.ankle)), heel: pair(feet.map(f => f.heel)), ball: pair(feet.map(f => f.ball)), toe: pair(feet.map(f => f.toe)),
    shoulder: pair(shoulder), elbow: pair(elbows), wrist: pair(wrists), hand: pair(hands),
    held: m(add(ball, mul(fingers[1], 3))), fingers: fingers as [V, V],
  }
}

export const PICTURE = { width: 1000, height: 800 }
const SHOT = { ideal: { size: 1.84, away: 7, zoom: 2060, x: 470, y: 430 }, self: { size: 1.74, away: 7.8, zoom: 2150, x: 500, y: 436 } }
export const shotOf = (style: Style): Shot => style === 'ideal' ? SHOT.ideal : SHOT.self

/** The 33 MediaPipe landmarks of a pose. */
export function landmarks(p: Pose, size: number): V[] {
  const S = size / 100
  const hand = (i: number, across: number, out: number) => add(add(p.hand[i], mul(p.chest.up, across * S)), mul(p.fingers[i], out * S))
  return marks(p, size, [hand(0, -1.2, 2), hand(1, -1.2, 2), hand(0, 0.8, 2.5), hand(1, 0.8, 2.5), hand(0, 1.4, 0), hand(1, 1.4, 0)])
}

/**
 * Seconds from the release, then the turn of the chest and of the hips that pose_landmarker_full reads from real pitchers seen from the side, the middle of three of them:
 * the hips smaller and later than they are. A stretched arm is read some 13 degrees short, as if the elbow were 5 cm nearer. An athlete's own video goes through the same model, so it is compared with these and not with the exact ones.
 */
const READ = curve([
  [-1.5, 10, 5], [-0.8, 8, -2], [-0.5, 10, -1], [-0.35, 12, 4], [-0.25, 14, 13], [-0.2, 15, 19], [-0.15, 19, 24], [-0.12, 27, 31], [-0.1, 38, 38], [-0.08, 55, 48], [-0.05, 88, 64],
  [-0.02, 100, 75], [0, 106, 82], [0.03, 116, 91], [0.06, 123, 98], [0.1, 130, 105], [0.2, 140, 112], [0.3, 150, 120],
])

/** The movement from `from` to `to` seconds around the release, exact or as the pose model would read it from a video. */
export function sample(style: Style, fps: number, from: number, to: number, read = false): Track {
  const shot = shotOf(style)
  return film(PICTURE, shot, fps, from, to, t => {
    const p = pose(style, t, shot.size)
    return { hips: p.hips, marks: landmarks(p, shot.size) }
  }, read ? (w, t) => {
    READ(t).forEach((turn, i) => face(w, i ? 23 : 11, turn))
    w[14].z -= 0.05
  } : undefined)
}
