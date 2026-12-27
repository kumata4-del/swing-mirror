import { bend, curve, curves, face, film, foot, knee, marks, project, torso } from '../../../core/figure/motion.ts'
import type { Body, Keys, Shot, Trunk } from '../../../core/figure/motion.ts'
import { add, mix, mul, sub, unit } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Track } from '../../../types.ts'

export type Style = 'ideal' | 'lunge' | 'door' | 'bob'

interface Moves extends Trunk {
  /** Between the hands, from the middle of the shoulders. */
  grip: Keys
  /** Where the barrel points. */
  bat: Keys
  /** Where the elbows point. */
  leadElbow: Keys
  rearElbow: Keys
  /** Ball of the front foot, its turn, its heel up. */
  leadFoot: Keys
  /** Turn of the back foot, its heel up. The ball of the foot stays where it is. */
  rearFoot: Keys
}

const ideal: Moves = {
  hips: [
    [-0.983, -1.1, 48, -6.5], [-0.833, -1.9, 48.3, -6.5], [-0.722, -1.5, 48.2, -6.5], [-0.54, -7.6, 48.3, -6.5], [-0.378, -5.2, 47, -6.5], [-0.3, -2.3, 45.7, -6.5],
    [-0.2, 2, 44.8, -6.5], [-0.1, 4.7, 44.7, -5.5], [0, 6, 45, -4.5], [0.15, 7, 45.1, -3.5], [0.35, 7, 45.4, -3.2], [0.55, 6.4, 45.2, -3.4], [0.75, 6.6, 45.4, -3.3],
  ],
  pelvis: [
    [-0.983, 3, 0], [-0.755, 1, 0], [-0.463, -13, 3], [-0.378, -10, 2], [-0.339, -5.5, 1], [-0.3, 2.5, -1], [-0.25, 12, -2], [-0.2, 21.5, -3], [-0.16, 28.5, -2.5],
    [-0.12, 39, -1], [-0.08, 53, 1], [-0.04, 64, 2.5], [0, 71, 4], [0.05, 77, 4], [0.1, 81, 4], [0.38, 87, 2], [0.75, 84, 1],
  ],
  lean: [
    [-0.983, 1, 18.6], [-0.807, 2, 17.8], [-0.703, 1.5, 18], [-0.521, 8, 17], [-0.378, 6, 19], [-0.3, 2.5, 20], [-0.2, -4, 20.5], [-0.1, -8.5, 19.5],
    [0, -12.5, 18], [0.15, -12, 15.5], [0.38, -9.5, 13.5], [0.6, -8, 13], [0.75, -8.2, 12.4],
  ],
  chest: [
    [-0.983, -7, -3], [-0.82, -9, -2.4], [-0.69, -8, -3], [-0.495, -14, -2.4], [-0.332, -19.5, -7], [-0.3, -18, -7], [-0.2, -10, -6], [-0.15, -6, -3], [-0.11, 1, 3],
    [-0.07, 16, 10], [-0.03, 37, 17], [0, 52, 21], [0.04, 70, 22], [0.08, 82, 20], [0.12, 90, 17], [0.2, 101, 10], [0.36, 110, 3], [0.75, 105, 2],
  ],
  neck: [
    [-0.983, 5, 12], [-0.788, 6, 11.4], [-0.69, 5, 12], [-0.482, 8, 12], [-0.3, 8, 14], [-0.2, 6, 16], [0, 14, 20], [0.15, 14, 14], [0.4, 12, 8], [0.75, 10, 7],
  ],
  face: [
    [-0.983, 69, -3], [-0.722, 67, -4], [-0.3, 70, -6], [-0.15, 66, -12], [-0.05, 54, -28], [0.02, 48, -36], [0.08, 48, -34], [0.16, 57, -22],
    [0.3, 76, -4], [0.45, 84, 2], [0.75, 87, 3],
  ],
  grip: [
    [-0.983, -11, -4.3, 16.6], [-0.865, -12.1, -3.5, 16.2], [-0.742, -11.5, -4.4, 16.5], [-0.573, -12.2, -3.6, 15], [-0.3, -15.4, 0, 13], [-0.2, -15.6, -0.4, 13],
    [-0.15, -14.6, -1.4, 13.2], [-0.1, -10.2, -6, 13.8], [-0.06, -3, -14, 15], [-0.03, 5.8, -20.2, 16.4], [0, 15, -18.2, 16.5], [0.04, 26, -15, 13], [0.08, 31, -5, 6],
    [0.12, 29, 6.5, -1], [0.16, 22, 14.5, -7], [0.21, 9, 18.5, -12], [0.27, -3, 19.3, -14], [0.34, -8.5, 19.6, -14.5], [0.52, -8, 18, -14], [0.75, -7.4, 16.6, -13.7],
  ],
  bat: [
    [-0.983, 0.2, 0.96, -0.04], [-0.885, 0.36, 0.9, -0.2], [-0.768, 0.24, 0.95, -0.08], [-0.651, 0.36, 0.9, -0.2], [-0.495, 0.34, 0.9, -0.26], [-0.3, 0.42, 0.82, -0.38],
    [-0.19, 0.45, 0.8, -0.4], [-0.15, 0.42, 0.82, -0.38], [-0.12, 0.31, 0.9, -0.3], [-0.1, 0.14, 0.97, -0.2], [-0.08, -0.14, 0.99, -0.04], [-0.06, -0.5, 0.85, 0.16],
    [-0.04, -0.82, 0.44, 0.38], [-0.02, -0.74, -0.14, 0.66], [0, -0.05, -0.3, 0.95], [0.02, 0.62, -0.25, 0.74], [0.04, 0.95, -0.02, 0.31], [0.065, 0.96, 0.28, -0.08],
    [0.09, 0.78, 0.58, -0.25], [0.12, 0.43, 0.85, -0.29], [0.15, -0.02, 0.94, -0.33], [0.18, -0.5, 0.77, -0.38], [0.21, -0.87, 0.38, -0.31], [0.24, -0.98, -0.07, -0.2],
    [0.28, -0.83, -0.55, -0.05], [0.33, -0.58, -0.82, 0.03], [0.4, -0.39, -0.92, 0.07], [0.55, -0.33, -0.94, 0.08], [0.75, -0.37, -0.93, 0.08],
  ],
  leadElbow: [
    [-0.722, 0.2, -1, 0.5], [-0.3, 0.4, -1, 0.5], [-0.12, 0.8, -0.7, 0.4], [0, 1, -0.1, 0.1], [0.1, 0.8, 0.3, -0.3], [0.2, 0.9, 0.3, -0.3],
    [0.35, 1, 0.1, -0.2], [0.75, 1, 0, -0.1],
  ],
  rearElbow: [
    [-0.722, -1, -0.7, -0.2], [-0.3, -1, -0.35, -0.5], [-0.15, -0.8, -0.8, -0.2], [-0.06, -0.4, -1, 0.1], [0, -0.4, -1, 0], [0.08, 0, -1, 0.3],
    [0.2, 0.8, -0.7, 0.5], [0.35, 1, -0.5, 0.4], [0.75, 1, -0.7, 0.4],
  ],
  leadFoot: [
    [-0.742, 18.4, 0, 6.6, 12, 0], [-0.69, 17.8, 0.8, 6.7, 12, 12], [-0.625, 14.5, 7, 7.4, 12, 22], [-0.547, 8.8, 14, 9, 14, 27], [-0.482, 7.4, 15.4, 10, 16, 26],
    [-0.404, 12.5, 12.4, 10.4, 21, 20], [-0.326, 24, 5.8, 9.4, 29, 13], [-0.25, 31.6, 1.3, 8.4, 34, 7], [-0.2, 33.5, 0, 8, 35, 2], [-0.15, 33.5, 0, 8, 35, 0],
  ],
  rearFoot: [[-0.22, 4, 0], [-0.1, 22, 18], [0, 52, 42], [0.12, 75, 56], [0.38, 84, 62], [0.75, 82, 57]],
}

/** With the hands closer to the head the bat has to stand steeper to miss the helmet. */
const steep: Keys = [...ideal.bat.slice(0, 5), [-0.3, 0.2, 0.9, -0.38], [-0.19, 0.2, 0.9, -0.4], [-0.15, 0.2, 0.9, -0.38], [-0.12, 0.16, 0.94, -0.3], [-0.1, 0.06, 0.98, -0.2], ...ideal.bat.slice(10)]

/** Chasing the ball: the hips slide on over a front knee that gives way, and the head goes with them. */
const lunge: Moves = {
  ...ideal,
  bat: steep,
  hips: [
    [-0.983, -1.1, 48, -6.5], [-0.833, -1.9, 48.3, -6.5], [-0.722, -1.5, 48.2, -6.5], [-0.54, -5, 48.2, -6.5], [-0.378, -0.5, 46.8, -6.5], [-0.3, 3.5, 45.6, -6.5],
    [-0.2, 8, 44.8, -6.5], [-0.1, 12, 44.2, -5.5], [0, 14.6, 43.8, -4.5], [0.15, 16.4, 43.3, -3.5], [0.35, 17, 43.2, -3.2], [0.55, 16.6, 43.2, -3.4], [0.75, 16.6, 43.4, -3.3],
  ],
  lean: [
    [-0.983, 1, 18.6], [-0.807, 2, 17.8], [-0.703, 1.5, 18], [-0.521, 9, 17], [-0.378, 9, 19], [-0.3, 8, 20], [-0.2, 5, 20.5], [-0.1, 2.5, 20],
    [0, 0.5, 19], [0.15, 0, 17.5], [0.38, 1.5, 16], [0.6, 2, 15], [0.75, 2, 15],
  ],
  grip: [
    ...ideal.grip.slice(0, 3), [-0.573, -11.4, -3.6, 15], [-0.3, -11.8, -0.8, 13.6], [-0.2, -11.4, -1.4, 13.6], [-0.15, -10.8, -3, 13.8], [-0.1, -8, -8, 14], ...ideal.grip.slice(8),
  ],
  leadFoot: [
    [-0.742, 18.4, 0, 6.6, 12, 0], [-0.69, 17.8, 0.8, 6.7, 12, 12], [-0.625, 14.5, 7, 7.4, 12, 22], [-0.547, 8.8, 14, 9, 14, 27], [-0.482, 8.4, 15.4, 10, 16, 26],
    [-0.404, 15, 12.4, 10.4, 21, 20], [-0.326, 27.5, 5.8, 9.4, 29, 13], [-0.25, 35.4, 1.3, 8.4, 36, 7], [-0.2, 37, 0, 8, 38, 2], [-0.15, 37, 0, 8, 38, 0],
  ],
  rearFoot: [[-0.22, 6, 6], [-0.1, 24, 30], [0, 50, 54], [0.12, 72, 68], [0.38, 80, 72], [0.75, 78, 70]],
}

/** The hands leave the body and sweep around, the chest opens before the foot is down. */
const door: Moves = {
  ...ideal,
  chest: [
    [-0.983, -7, -3], [-0.82, -9, -2.4], [-0.69, -8, -3], [-0.495, -13, -2.4], [-0.378, -11, -4], [-0.332, -7, -5], [-0.3, -1, -4], [-0.2, 12.5, -1], [-0.15, 20, 3], [-0.11, 27, 7],
    [-0.07, 37, 12], [-0.03, 49, 17], [0, 58, 19], [0.04, 74, 20], [0.08, 86, 18], [0.12, 92, 16], [0.2, 101, 10], [0.36, 110, 3], [0.75, 105, 2],
  ],
  grip: [
    [-0.983, -11, -4.3, 16.6], [-0.865, -12.1, -3.5, 16.2], [-0.742, -11.5, -4.4, 16.5], [-0.573, -12.2, -3.6, 15], [-0.3, -15.4, 0, 13.4], [-0.23, -16.2, -0.8, 16.6], [-0.18, -16, -4, 19.6],
    [-0.13, -13.4, -12, 19.6], [-0.09, -8.6, -18.4, 20], [-0.05, 0.4, -22.8, 20], [-0.016, 10.4, -24.6, 18], [0, 15, -24.1, 16.8], [0.04, 25, -16.5, 13], [0.08, 31, -6, 6.5],
    [0.12, 29.5, 6, 1], [0.16, 22, 14.5, -6], [0.21, 9, 18.5, -12], [0.27, -3, 19.3, -14], [0.34, -8.5, 19.6, -14.5], [0.52, -8, 18, -14], [0.75, -7.4, 16.6, -13.7],
  ],
  bat: [
    ...ideal.bat.slice(0, 5), [-0.3, 0.3, 0.86, -0.3], [-0.2, 0.1, 0.95, -0.1], [-0.15, -0.15, 0.92, 0.15], [-0.12, -0.4, 0.8, 0.35], [-0.09, -0.62, 0.52, 0.55], [-0.06, -0.7, 0.16, 0.7],
    [-0.03, -0.5, -0.14, 0.86], [0, -0.05, -0.28, 0.95], ...ideal.bat.slice(15),
  ],
}

/** The head sinks into the stride, then the whole trunk rears up through the swing. */
const bob: Moves = {
  ...ideal,
  bat: steep,
  hips: [
    [-0.983, -1.1, 48, -6.5], [-0.833, -1.9, 48.3, -6.5], [-0.722, -1.5, 48.2, -6.5], [-0.54, -6.6, 49.4, -6.5], [-0.378, -5.2, 43.5, -7], [-0.3, -2.3, 38.9, -7.5],
    [-0.2, 2, 37.8, -7.5], [-0.1, 4.7, 41, -6], [0, 6, 44.5, -4.5], [0.15, 7, 45, -3.3], [0.35, 7, 45.2, -3], [0.55, 6.4, 45, -3.2], [0.75, 6.6, 45.2, -3.1],
  ],
  lean: [
    [-0.983, 1, 18.6], [-0.807, 2, 17.8], [-0.703, 1.5, 18], [-0.521, 6, 15], [-0.378, 8, 24], [-0.3, 7, 29], [-0.2, 4, 29.5], [-0.1, -3, 24.5],
    [0, -12.5, 15], [0.15, -15.5, 8], [0.38, -14.5, 5], [0.6, -12, 5], [0.75, -11.5, 5],
  ],
  grip: [
    ...ideal.grip.slice(0, 3), [-0.573, -11.6, -3.6, 15], [-0.3, -12.6, 0.4, 13.4], [-0.2, -12.4, 0, 13.4], [-0.15, -11.8, -1.8, 13.6], [-0.1, -8.6, -7, 14], ...ideal.grip.slice(8),
  ],
}

const MOVES: Record<Style, Moves> = { ideal, lunge, door, bob }

const REAR_BALL: V = [-16.5, 0, 6.7]
const CURVES = curves<Style, Moves>(MOVES)

/** Pairs are front side first: the left one of a right-handed batter. */
export interface Pose extends Body { knob: V; tip: V; bat: V }

/** Everything in metres for a batter `size` metres tall. */
export function pose(style: Style, t: number, size: number): Pose {
  const c = CURVES[style], S = size / 100
  const { hips, pelvis, neck, chest, head, face, turn, hip, shoulder } = torso(c, t)
  const lead = c.leadFoot(t), rear = c.rearFoot(t)
  const feet = [foot([lead[0], lead[1], lead[2]], lead[3], lead[4]), foot(REAR_BALL, rear[0], rear[1])]
  const knees = feet.map((f, i) => knee(hip[i], f.ankle, i ? rear[0] : lead[3], turn))

  const grip = add(neck, c.grip(t) as V), bat = unit(c.bat(t) as V)
  const hand = [add(grip, mul(bat, -2.5)), add(grip, mul(bat, 2.5))]
  // The hand stays in line with the forearm, 4 % beyond the wrist.
  const elbow = hand.map((h, i) => bend(shoulder[i], h, 18.6, 18.6, c[i ? 'rearElbow' : 'leadElbow'](t) as V))
  const wrist = hand.map((h, i) => add(h, mul(unit(sub(elbow[i], h)), 4)))
  const knob = add(grip, mul(bat, -6))

  const m = (v: V) => mul(v, S)
  const pair = (v: V[]) => v.map(m) as [V, V]
  return {
    hips: m(hips), pelvis, neck: m(neck), chest, head: m(head), face,
    hip: pair(hip), knee: pair(knees), ankle: pair(feet.map(f => f.ankle)), heel: pair(feet.map(f => f.heel)), ball: pair(feet.map(f => f.ball)), toe: pair(feet.map(f => f.toe)),
    shoulder: pair(shoulder), elbow: pair(elbow), wrist: pair(wrist), hand: pair(hand),
    knob: m(knob), tip: add(m(knob), mul(bat, 0.84)), bat,
  }
}

const PICTURE = { width: 720, height: 960 }
const SHOT = { ideal: { size: 1.8, away: 6.5, zoom: 2020, x: 320, y: 489 }, self: { size: 1.7, away: 7.4, zoom: 2072, x: 366, y: 495 } }
export const shotOf = (style: Style): Shot => style === 'ideal' ? SHOT.ideal : SHOT.self

/** The 33 MediaPipe landmarks of a pose. */
export function landmarks(p: Pose, size: number): V[] {
  const S = size / 100
  const hand = (i: number, along: number, out: number) => add(add(p.hand[i], mul(p.bat, along * S)), mul(unit(sub(p.hand[i], p.wrist[i])), out * S))
  return marks(p, size, [hand(0, -1.6, 1), hand(1, -1.6, 1), hand(0, 1.6, 1), hand(1, 1.6, 1), hand(0, 1.2, -1), hand(1, 1.2, -1)])
}

/**
 * Seconds from contact, then the turn of the chest and of the hips that pose_landmarker_full reads from this very ideal: smaller and later than it is,
 * as with real players. An athlete's own video goes through the same model, so it is compared with these turns and not with the exact ones.
 */
const READ = curve([
  [-0.9, -8, 2.5], [-0.7, -7, 2.5], [-0.5, -7.5, 3], [-0.4, -6, 6.5], [-0.35, -5, 9.5], [-0.3, -4.5, 11.5], [-0.25, -4.5, 12.5], [-0.2, -2.5, 14.5], [-0.15, 1, 18], [-0.1, 9.5, 23.5],
  [-0.05, 24.5, 31], [0, 42.5, 38], [0.05, 66, 49], [0.1, 78, 57.5], [0.15, 85.5, 62], [0.2, 90.5, 66], [0.3, 103.5, 71.5], [0.5, 115.5, 78],
])

/** The movement from `from` to `to` seconds around contact, exact or as the pose model would read it from a video. */
export function sample(style: Style, fps: number, from: number, to: number, read = false): Track {
  const shot = shotOf(style)
  return film(PICTURE, shot, fps, from, to, t => {
    const p = pose(style, t, shot.size)
    return { hips: p.hips, marks: landmarks(p, shot.size), held: { from: project(shot, mix(p.hand[0], p.hand[1], 0.5)), tip: project(shot, p.tip), sure: true } }
  }, read ? (w, t) => READ(t).forEach((turn, i) => face(w, i ? 23 : 11, turn)) : undefined)
}

/** The true phases in seconds from contact: the front foot leaves the ground, the hands are farthest back before it touches again, it stands, contact, the hands are highest. */
export function moments(style: Style) {
  const step = MOVES[style].leadFoot, stance = step[0][0], stride = step[step.length - 2][0]
  const most = (from: number, to: number, how: (t: number) => number) => {
    let best = from
    for (let t = from; t <= to; t += 0.002) if (how(t) > how(best)) best = t
    return best
  }
  return { stance, load: most(stance, stride - 0.06, t => -CURVES[style].grip(t)[0]), stride, contact: 0, follow: most(0.1, 0.75, t => pose(style, t, 1).hand[1][1]) }
}
