import type { Frame, Track } from '../types.ts'

/** MediaPipe pose landmark numbers. Every left one is odd and its right partner is the next number, from the shoulders down. */
export const LM = {
  nose: 0, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftPinky: 17, rightPinky: 18, leftIndex: 19, rightIndex: 20, leftThumb: 21, rightThumb: 22,
  leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
  leftHeel: 29, rightHeel: 30, leftFoot: 31, rightFoot: 32,
}

/** Where landmark i ends up when left and right change places. */
export const PARTNER = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31]

export interface XY { x: number; y: number }

export function mean(frame: Frame, ...ids: number[]): XY {
  let x = 0, y = 0
  for (const i of ids) { x += frame.p[i].x; y += frame.p[i].y }
  return { x: x / ids.length, y: y / ids.length }
}

export const head = (f: Frame) => mean(f, LM.nose, LM.leftEar, LM.rightEar)
export const shoulders = (f: Frame) => mean(f, LM.leftShoulder, LM.rightShoulder)
export const hips = (f: Frame) => mean(f, LM.leftHip, LM.rightHip)

/** The same movement seen in a mirror: a right-handed athlete becomes a left-handed one. */
export const mirror = (track: Track): Track => ({
  ...track,
  frames: track.frames.map(f => ({
    ...f,
    p: PARTNER.map(i => ({ ...f.p[i], x: track.width - f.p[i].x })),
    w: PARTNER.map(i => ({ ...f.w[i], x: -f.w[i].x })),
    ...(f.held && { held: { ...f.held, from: { ...f.held.from, x: track.width - f.held.from.x }, tip: { ...f.held.tip, x: track.width - f.held.tip.x } } }),
  })),
})
