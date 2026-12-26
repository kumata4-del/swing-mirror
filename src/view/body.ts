import { head, hips, LM, shoulders, type XY } from '../core/landmarks.ts'
import { COLOR } from '../theme.ts'
import type { Ctx, Side, Sport } from '../types.ts'

export interface Box { x: number; y: number; w: number; h: number }
export interface Layers { picture: boolean; bones: boolean; trace: boolean; headLine: boolean }

/** One athlete at frame i, k canvas pixels to one of the track. from(n) is the point of frame n that is held at x, y. */
export interface Shot { side: Side; i: number; k: number; x: number; y: number; from(n: number): XY }

const EDGE = 'rgba(13, 17, 23, 0.7)'
/** Seconds between two dots on the trace. */
const BEAT = 1 / 30

export const tall = (s: Shot) => s.side.analysis.body.scale * s.k
export const frameOf = (s: Shot) => s.side.track.frames[s.i]
const weight = (s: Shot) => Math.max(2, tall(s) * 0.011)

export function place(s: Shot, p: XY, n = s.i): XY {
  const o = s.from(n)
  return { x: s.x + (p.x - o.x) * s.k, y: s.y + (p.y - o.y) * s.k }
}

/** Fills the box and keeps the drawing inside it until ctx.restore(). */
export function stage(ctx: Ctx, { x, y, w, h }: Box) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = COLOR.panel
  ctx.fillRect(x, y, w, h)
}

export function picture(ctx: Ctx, s: Shot, figureOnly = false) {
  const { clip, flip } = s.side
  const corner = place(s, { x: flip ? clip.track.width : 0, y: 0 })
  ctx.save()
  ctx.translate(corner.x, corner.y)
  ctx.scale(flip ? -s.k : s.k, s.k)
  clip.draw(ctx, s.i, figureOnly)
  ctx.restore()
}

/** Strokes the path in a colour on a thin dark edge. */
export function stroke(ctx: Ctx, width: number, color: string, strength = 1) {
  const alpha = ctx.globalAlpha
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.lineWidth = width + 2
  ctx.strokeStyle = EDGE
  ctx.stroke()
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.globalAlpha = alpha * strength
  ctx.stroke()
  ctx.globalAlpha = alpha
}

export function line(ctx: Ctx, points: XY[]) {
  ctx.beginPath()
  for (const p of points) ctx.lineTo(p.x, p.y)
}

/** Dots on the same thin dark edge. */
export function dots(ctx: Ctx, points: XY[], r: number, color: string) {
  ctx.beginPath()
  for (const p of points) {
    ctx.moveTo(p.x + r, p.y)
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
  }
  ctx.lineWidth = 2
  ctx.strokeStyle = EDGE
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fill()
}

/** Adds to the path two circles and everything between them. Always clockwise, so that overlapping limbs melt into one body. */
function limb(ctx: Ctx, a: XY, ra: number, b: XY, rb: number) {
  const to = Math.atan2(b.y - a.y, b.x - a.x)
  const open = Math.acos(Math.min(1, Math.max(-1, (ra - rb) / (Math.hypot(b.x - a.x, b.y - a.y) || 1))))
  ctx.moveTo(a.x + ra * Math.cos(to + open), a.y + ra * Math.sin(to + open))
  ctx.arc(a.x, a.y, ra, to + open, to - open + Math.PI * 2)
  ctx.arc(b.x, b.y, rb, to - open, to + open)
  ctx.closePath()
}

/** Makes the outline of the whole body the path, from the landmarks alone. */
export function silhouette(ctx: Ctx, s: Shot) {
  const f = frameOf(s), h = tall(s)
  const between = (a: XY, b: XY, k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })
  // Points along a limb, each with half its thickness in parts of the standing height.
  const chain = (...links: [XY, number][]) => links.slice(1).forEach(([b, rb], i) => limb(ctx, links[i][0], links[i][1] * h, b, rb * h))
  const neck = place(s, shoulders(f)), top = place(s, head(f)), pelvis = place(s, hips(f))
  const nape = between(neck, top, 0.35)
  ctx.beginPath()
  for (const n of [0, 1]) {
    const [shoulder, elbow, wrist, finger, hip, knee, ankle, heel, toe] =
      [LM.leftShoulder, LM.leftElbow, LM.leftWrist, LM.leftIndex, LM.leftHip, LM.leftKnee, LM.leftAnkle, LM.leftHeel, LM.leftFoot].map(i => place(s, f.p[i + n]))
    const rib = between(shoulder, neck, 0.2)
    chain([nape, 0.034], [shoulder, 0.036], [elbow, 0.028], [wrist, 0.02], [finger, 0.021])
    chain([neck, 0.04], [rib, 0.045], [between(between(rib, hip, 0.6), between(neck, pelvis, 0.6), 0.15), 0.04], [hip, 0.056], [pelvis, 0.056])
    chain([hip, 0.056], [knee, 0.039], [between(knee, ankle, 0.35), 0.036], [ankle, 0.024], [heel, 0.019], [toe, 0.016])
  }
  chain([between(neck, pelvis, 0.3), 0.075], [pelvis, 0.065])
  chain([neck, 0.034], [top, 0.034])
  const lean = Math.atan2(top.x - neck.x, neck.y - top.y)
  ctx.moveTo(top.x + 0.056 * h * Math.cos(lean), top.y + 0.056 * h * Math.sin(lean))
  ctx.ellipse(top.x, top.y, 0.056 * h, 0.07 * h, lean, 0, Math.PI * 2)
}

const ARM = [LM.leftShoulder, LM.leftElbow, LM.leftWrist]
const LEG = [LM.leftHip, LM.leftKnee, LM.leftAnkle, LM.leftFoot]
const PAIRS = [ARM, LEG].map(left => [left, left.map(i => i + 1)])

export function skeleton(ctx: Ctx, s: Shot) {
  const f = frameOf(s), width = weight(s), color = COLOR[s.side.role]
  const at = (i: number) => place(s, f.p[i])
  // How many metres a limb is farther from the camera than its partner.
  const depth = (limb: number[]) => limb.reduce((sum, i) => sum + f.w[i].z, 0) / limb.length
  const limbs = PAIRS.flatMap(([a, b]) => [{ limb: a, behind: depth(a) - depth(b) }, { limb: b, behind: depth(b) - depth(a) }])
  const bones = ({ limb, behind }: { limb: number[]; behind: number }) => {
    const weak = Math.min(1, Math.max(0, behind / 0.2))
    line(ctx, limb.map(at))
    stroke(ctx, width * (1 - 0.25 * weak), color, 1 - 0.4 * weak)
    dots(ctx, limb.slice(1, 3).map(at), width * 0.7, COLOR.text)
  }
  limbs.filter(l => l.behind > 0).forEach(bones)
  line(ctx, [LM.leftShoulder, LM.rightShoulder, LM.rightHip, LM.leftHip].map(at))
  ctx.closePath()
  stroke(ctx, width, color)
  limbs.filter(l => l.behind <= 0).forEach(bones)
  headRing(ctx, s)
}

export function headRing(ctx: Ctx, s: Shot) {
  const f = frameOf(s), c = place(s, head(f)), neck = place(s, shoulders(f)), r = tall(s) * 0.07
  const to = Math.atan2(neck.y - c.y, neck.x - c.x)
  ctx.beginPath()
  ctx.arc(c.x, c.y, r, to, to + Math.PI * 2)
  if (Math.hypot(neck.x - c.x, neck.y - c.y) > r) ctx.lineTo(neck.x, neck.y)
  stroke(ctx, weight(s), COLOR[s.side.role])
}

/** The path of the traced point from the second phase to the last. What lies ahead is faint, and wide gaps between the dots mean speed. */
export function trace(ctx: Ctx, s: Shot, sport: Sport) {
  const { frames } = s.side.track, { phases } = s.side.analysis
  const first = phases[sport.phases[1].id], last = phases[sport.phases[sport.phases.length - 1].id], zero = frames[phases[sport.anchor]].t
  const color = COLOR[s.side.role], width = weight(s), alpha = ctx.globalAlpha
  const spots = frames.map((f, n) => place(s, sport.trace(f), n))
  /** A smooth curve through the frames; u runs from 0 at frame n to 1 at the next. */
  const at = (n: number, u: number): XY => {
    const [a, b, c, d] = [spots[Math.max(0, n - 1)], spots[n], spots[n + 1], spots[Math.min(spots.length - 1, n + 2)]]
    const on = (k: 'x' | 'y') => b[k] + (u * (c[k] - a[k] + u * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + u * (3 * (b[k] - c[k]) + d[k] - a[k])))) / 2
    return { x: on('x'), y: on('y') }
  }
  const run = (from: number, to: number) => {
    if (from === to) return
    const path: XY[] = [], beats: XY[] = []
    // Counted on from frame to frame, because rounding would lose a beat that falls exactly on a frame.
    let beat = Math.ceil((frames[from].t - zero) / BEAT - 1e-6)
    for (let n = from; n < to; n++) {
      const start = frames[n].t, end = frames[n + 1].t
      for (let u = 0; u < 1; u += 0.2) path.push(at(n, u))
      for (; zero + beat * BEAT < end - 1e-6; beat++) beats.push(at(n, (zero + beat * BEAT - start) / (end - start)))
    }
    line(ctx, [...path, spots[to]])
    stroke(ctx, width * 0.6, color)
    dots(ctx, beats, width, color)
  }
  const now = Math.min(last, Math.max(first, s.i))
  ctx.globalAlpha = alpha * 0.45
  run(now, last)
  ctx.globalAlpha = alpha
  run(first, now)
  dots(ctx, [spots[s.i]], width * 1.2, COLOR.text)
}

/** A level and an upright line through a point, on whole pixels to stay sharp. */
export function headLine(ctx: Ctx, { x, y, w, h }: Box, at: XY) {
  ctx.fillStyle = 'rgba(230, 237, 243, 0.55)'
  ctx.fillRect(x, Math.floor(at.y), w, 1)
  ctx.fillRect(Math.floor(at.x), y, 1, h)
}
