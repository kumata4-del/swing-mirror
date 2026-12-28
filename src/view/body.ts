import { head, hips, LM, shoulders, type XY } from '../core/landmarks.ts'
import { COLOR, FONT } from '../theme.ts'
import type { Ctx, Frame, Side, Sport } from '../types.ts'

export interface Box { x: number; y: number; w: number; h: number }
export interface Layers { picture: boolean; bones: boolean; tool: boolean; trace: boolean; joint?: boolean; level?: boolean; headLine: boolean }

/** One athlete at frame i, k canvas pixels to one of the track. from(n) is the point of frame n that is held at x, y. */
export interface Shot { side: Side; i: number; k: number; x: number; y: number; from(n: number): XY }

const EDGE = 'rgba(13, 17, 23, 0.7)'
/** Seconds between two dots on the trace. */
const BEAT = 1 / 30

export const tall = (s: Shot) => s.side.analysis.body.scale * s.k
export const frameOf = (s: Shot) => s.side.track.frames[s.i]
const weight = (s: Shot) => Math.max(2, tall(s) * 0.011)
/** What lies on the body: finer over a solid one, which has to stay in view behind it. */
const boneWeight = (s: Shot) => weight(s) * (s.side.clip.solid ? 0.7 : 1)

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

export function picture(ctx: Ctx, s: Shot, only?: 'figure' | 'room') {
  const { clip, flip } = s.side
  const corner = place(s, { x: flip ? clip.track.width : 0, y: 0 })
  ctx.save()
  ctx.translate(corner.x, corner.y)
  ctx.scale(flip ? -s.k : s.k, s.k)
  clip.draw(ctx, s.i, only)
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

const WORD = `700 12px ${FONT}`

/** A word with a dark edge, readable over any picture. */
export function word(ctx: Ctx, text: string, x: number, y: number, align: CanvasTextAlign, font = WORD) {
  ctx.font = font
  ctx.textAlign = align
  ctx.lineWidth = 4
  ctx.strokeStyle = EDGE
  ctx.strokeText(text, x, y)
  ctx.fillStyle = COLOR.text
  ctx.fillText(text, x, y)
}

/** The phase every path ends with. */
export const lastPhase = (sport: Sport) => sport.end?.id ?? sport.phases[sport.phases.length - 1].id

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
  const f = frameOf(s), width = boneWeight(s), color = COLOR[s.side.role]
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
  stroke(ctx, boneWeight(s), COLOR[s.side.role])
}

/** A path from the second phase to the last; at(n, u) runs from frame n at 0 to the next at 1. What lies ahead is faint, wide gaps between the dots mean speed, and what is not sure is dashed. */
function path(ctx: Ctx, s: Shot, sport: Sport, at: (n: number, u: number) => XY, width: number, sure = (_: number) => true) {
  const { frames } = s.side.track, { phases } = s.side.analysis
  const first = phases[sport.phases[1].id], last = phases[lastPhase(sport)], zero = frames[phases[sport.anchor]].t
  const color = COLOR[s.side.role], alpha = ctx.globalAlpha, seen = (n: number) => sure(n) && sure(n + 1)
  const now = Math.min(last, Math.max(first, s.i))
  const run = (from: number, to: number) => {
    const beats: XY[] = []
    // Counted on from frame to frame, because rounding would lose a beat that falls exactly on a frame.
    let beat = Math.ceil((frames[from].t - zero) / BEAT - 1e-6)
    for (let n = from; n < to;) {
      const plain = seen(n), points: XY[] = []
      for (; n < to && seen(n) === plain; n++) {
        const start = frames[n].t, end = frames[n + 1].t
        for (let u = 0; u < 1; u += 0.1) points.push(at(n, u))
        for (; zero + beat * BEAT < end - 1e-6; beat++) if (plain) beats.push(at(n, (zero + beat * BEAT - start) / (end - start)))
      }
      points.push(at(n - 1, 1))
      // From the end that stands still, or the dashes ahead would run with every frame.
      line(ctx, from === now ? points.reverse() : points)
      ctx.setLineDash(plain ? [] : [width, 3.5 * width])
      stroke(ctx, width, color)
      ctx.setLineDash([])
    }
    dots(ctx, beats, 1.6 * width, color)
  }
  ctx.globalAlpha = alpha * 0.45
  run(now, last)
  ctx.globalAlpha = alpha
  run(first, now)
}

/** The path of a point of the body as a smooth curve through the frames, and where it is now. Thin beside a more important one. */
function follow(ctx: Ctx, s: Shot, sport: Sport, point: (f: Frame) => XY & { v?: number }, thin: boolean): XY[] {
  const width = weight(s), points = s.side.track.frames.map(point), spots = points.map((p, n) => place(s, p, n))
  const at = (n: number, u: number): XY => {
    const [a, b, c, d] = [spots[Math.max(0, n - 1)], spots[n], spots[n + 1], spots[Math.min(spots.length - 1, n + 2)]]
    const on = (k: 'x' | 'y') => b[k] + (u * (c[k] - a[k] + u * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + u * (3 * (b[k] - c[k]) + d[k] - a[k])))) / 2
    return { x: on('x'), y: on('y') }
  }
  path(ctx, s, sport, at, width * (thin ? 0.3 : 0.6), n => (points[n].v ?? 1) >= 0.5)
  dots(ctx, [spots[s.i]], width * (thin ? 0.8 : 1.2), COLOR.text)
  return spots
}

/** The paths of the traced point and of the second joint. `room`: with a word at the anchor that stays inside this box. */
export function trace(ctx: Ctx, s: Shot, sport: Sport, layers: Layers, room?: Box) {
  const { track: { frames }, analysis: { facing, phases } } = s.side, { joint } = sport, width = weight(s)
  if (layers.level && joint) for (const points of joint.level.lines(frames[s.i], facing)) {
    line(ctx, points.map(p => place(s, p)))
    stroke(ctx, 1.5, COLOR.text)
  }
  if (layers.joint && joint) follow(ctx, s, sport, f => joint.at(f, facing), true)
  if (!layers.trace) return
  const spots = follow(ctx, s, sport, f => sport.trace(f, facing), !!(layers.tool && frames[s.i].held))
  if (!sport.marked) return
  const at = spots[phases[sport.anchor]]
  ctx.beginPath()
  ctx.arc(at.x, at.y, width * 2.4, 0, Math.PI * 2)
  stroke(ctx, width * 0.6, COLOR.text)
  if (!room) return
  const { label } = sport.phases.find(p => p.id === sport.anchor)!
  ctx.font = WORD
  const h = tall(s), half = ctx.measureText(label).width / 2 + 4, [low, high] = [room.x + half, room.x + room.w - half], zero = phases[sport.anchor]
  const clear = (p: XY, n: number) => { const face = place(s, head(frames[n]), n); return Math.abs(face.x - p.x) > half + 0.07 * h || Math.abs(face.y - p.y) > 8 + 0.07 * h }
  // Clear of the hand and of what leaves it, or above them where the picture ends too soon or the head is in the way.
  const beside = { x: at.x + facing.dir * (width * 2.4 + 2 + 0.08 * h + half), y: at.y + 4 }, above = { x: Math.min(high, Math.max(low, at.x)), y: at.y - 0.13 * h - 6 }
  const spot = beside.x >= low && beside.x <= high && clear(beside, zero) ? beside : above
  // Later the head comes by here, and the word gives way.
  if (s.i === zero || clear(spot, s.i)) word(ctx, label, spot.x, spot.y, 'center')
}

/** The path of the far end of what the hands hold. */
export function sweep(ctx: Ctx, s: Shot, sport: Sport) {
  const { frames } = s.side.track
  if (!frames[s.i].held) return
  const ends = frames.map((f, n) => {
    const from = place(s, f.held!.from, n), tip = place(s, f.held!.tip, n)
    return { from, turn: Math.atan2(tip.y - from.y, tip.x - from.x), length: Math.hypot(tip.x - from.x, tip.y - from.y) }
  })
  /** Between two frames it turns around the hands, the shorter way. */
  const at = (n: number, u: number): XY => {
    const [a, b] = [ends[n], ends[n + 1]], turn = a.turn + u * Math.atan2(Math.sin(b.turn - a.turn), Math.cos(b.turn - a.turn)), length = a.length + u * (b.length - a.length)
    return { x: a.from.x + u * (b.from.x - a.from.x) + length * Math.cos(turn), y: a.from.y + u * (b.from.y - a.from.y) + length * Math.sin(turn) }
  }
  path(ctx, s, sport, at, weight(s) * 0.6, n => frames[n].held!.sure)
}

/** What the hands hold in this frame, in that colour. A word beside it keeps clear of the boxes in `taken`, and is one of them from then on. */
export function tool(ctx: Ctx, s: Shot, color: string, taken: Box[] = []) {
  const { held } = frameOf(s), width = boneWeight(s)
  if (!held) return
  const [from, tip] = [held.from, held.tip].map(p => place(s, p))
  line(ctx, [from, tip])
  ctx.setLineDash(held.sure ? [] : [width, 3 * width])
  stroke(ctx, width * 0.9, color)
  ctx.setLineDash([])
  dots(ctx, [tip], width * 1.3, COLOR.text)
  if (held.sure) return
  // Back over the tool, where there is always room: above the ideal's and below the athlete's, or else on its other side or nearer to the hands.
  ctx.font = WORD
  const text = '推定', w = ctx.measureText(text).width, sides = [-1.3 * width - 5, 1.3 * width + 14], left = tip.x < from.x ? 0 : w
  if (s.side.role === 'self') sides.reverse()
  const spots = [0, 0.25, 0.5, 0.75, 1].flatMap(k => sides.map((down): Box => ({ x: tip.x + k * (from.x - tip.x) - left, y: tip.y + k * (from.y - tip.y) + down - 12, w, h: 15 })))
  const spot = spots.find(a => taken.every(b => a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y)) ?? spots[0]
  taken.push(spot)
  word(ctx, text, spot.x, spot.y + 12, 'left')
}

/** A level and an upright line through a point, on whole pixels to stay sharp. */
export function headLine(ctx: Ctx, { x, y, w, h }: Box, at: XY) {
  ctx.fillStyle = 'rgba(230, 237, 243, 0.55)'
  ctx.fillRect(x, Math.floor(at.y), w, 1)
  ctx.fillRect(Math.floor(at.x), y, 1, h)
}
