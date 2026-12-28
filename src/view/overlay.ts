import { head, hips, LM, shoulders, type XY } from '../core/landmarks.ts'
import { COLOR, FONT } from '../theme.ts'
import type { Ctx, Frame, Side, Sport } from '../types.ts'
import { dots, frameOf, headLine, headRing, lastPhase, line, picture, place, silhouette, skeleton, stage, stroke, sweep, tall, tool, trace, word, type Box, type Layers, type Shot } from './body.ts'

/** Size of a label, its distance to its neighbours and the edge, and to the bodies. */
const LABEL = { w: 68, h: 38, gap: 4, clear: 12 }

export type { Layers }
export interface OverlayOptions {
  layers: Layers
  /** 0 shows only the ideal, 1 only the athlete. */
  mix: number
  /** Moves the athlete to the right and down, in percent of the standing height. */
  dx: number
  dy: number
  /** Scales the athlete around the hips. */
  zoom: number
}

/** Both athletes in one box, equally tall and with the hips on the same point in every frame. */
export function drawOverlay(ctx: Ctx, box: Box, ideal: Side, self: Side, ii: number, si: number, o: OverlayOptions, sport: Sport) {
  const [mine, theirs] = [reach(ideal, sport), reach(self, sport)]
  const left = Math.min(mine[0], theirs[0]), right = Math.max(mine[1], theirs[1])
  const [behind, front] = [ideal, self].flatMap(s => reach(s, sport, true)).reduce(([a, b], v) => [Math.min(a, v - 0.03), Math.max(b, v + 0.03)], [0, 0])
  // The bodies stand in the middle, with room for the labels on both sides, and what they swing stays inside.
  const size = Math.min(0.58 * box.h, (box.w - 2 * (LABEL.gap + LABEL.w + LABEL.clear)) / (right - left), box.w / (front - behind))
  const middle = Math.min(box.w - size * front, Math.max(-size * behind, box.w / 2 - (size * (left + right)) / 2))
  const shot = (side: Side, i: number, zoom: number, dx: number, dy: number): Shot => ({
    side, i, k: (size * zoom) / side.analysis.body.scale,
    x: box.x + middle + (size * dx) / 100,
    y: box.y + box.h * 0.6 + (size * dy) / 100,
    from: n => hips(side.track.frames[n]),
  })
  const a = shot(ideal, ii, 1, 0, 0), b = shot(self, si, o.zoom, o.dx, o.dy)
  const shares: [Shot, number][] = [[a, Math.min(1, 2 - 2 * o.mix)], [b, Math.min(1, 2 * o.mix)]]
  const both = Math.min(shares[0][1], shares[1][1])
  stage(ctx, box)
  const solid = o.layers.picture && shares.some(([s]) => s.side.clip.solid)
  if (solid) bodies(ctx, shares, o.mix)
  else if (o.layers.picture) pictures(ctx, box, a, b, o.mix)
  // Flat shapes would hide the relief of a solid body.
  if (!solid) shapes(ctx, shares, both, o.layers.picture ? 0.35 : 0.75)

  ctx.globalAlpha = 1
  if (o.layers.headLine) headLine(ctx, box, place(a, head(frameOf(a))))
  for (const [s, share] of shares) {
    ctx.globalAlpha = share
    if (o.layers.bones) skeleton(ctx, s)
    else if (o.layers.headLine) headRing(ctx, s)
    trace(ctx, s, sport, o.layers)
  }
  const held = (draw: (s: Shot) => void) => {
    if (o.layers.tool) for (const [s, share] of shares) if (share) {
      ctx.globalAlpha = share
      draw(s)
    }
  }
  held(s => sweep(ctx, s, sport))
  ctx.globalAlpha = both
  // The boxes hide the paths, but not what is held, or it would be gone when it lies level. No line runs over a text.
  const { boxes, write } = labels(ctx, box, a, b, sport)
  // Nor does a word leave the picture.
  for (const [x, y] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) boxes.push({ ...box, x: box.x + x * box.w, y: box.y + y * box.h })
  held(s => tool(ctx, s, COLOR[s.side.role], boxes))
  write()
  ctx.globalAlpha = 1
  note(ctx, box)
  ctx.restore()
}

/** Both bodies as flat shapes in their colours. */
function shapes(ctx: Ctx, shares: [Shot, number][], both: number, strength: number) {
  const fill = (color: string, share: number) => {
    ctx.fillStyle = color
    ctx.globalAlpha = share * strength
    ctx.fill()
  }
  for (const [s, share] of shares) {
    silhouette(ctx, s)
    fill(COLOR[s.side.role], share)
  }
  ctx.save()
  ctx.clip()
  silhouette(ctx, shares[0][0])
  // Over teal and orange together this comes out as a plain light grey.
  fill('#b9cbdd', both)
  ctx.restore()
}

let spare: HTMLCanvasElement | undefined

/** Lays a picture over the others as one: a figure drawn from many shapes cannot be blended shape by shape. */
function lay(ctx: Ctx, share: number, paint: (second: Ctx) => void) {
  const { canvas } = ctx, { width, height } = canvas
  // The canvas for Node cannot be cloned, only constructed.
  spare ??= (canvas.cloneNode?.() ?? Reflect.construct(canvas.constructor, [width, height])) as HTMLCanvasElement
  if (spare.width !== width || spare.height !== height) Object.assign(spare, { width, height })
  const second = spare.getContext('2d')!
  second.resetTransform()
  second.clearRect(0, 0, width, height)
  second.save()
  second.setTransform(ctx.getTransform())
  paint(second)
  second.restore()
  ctx.save()
  ctx.resetTransform()
  ctx.globalAlpha = share
  ctx.drawImage(spare, 0, 0)
  ctx.restore()
}

/** Mixes both pictures. */
function pictures(ctx: Ctx, box: Box, ideal: Shot, self: Shot, mix: number) {
  picture(ctx, ideal, 'figure')
  lay(ctx, mix, second => {
    stage(second, box)
    picture(second, self, 'figure')
    second.restore()
  })
}

/** A solid body lies over the video of the other one, or with the other body in one studio, and lets them shine through. */
function bodies(ctx: Ctx, shares: [Shot, number][], mix: number) {
  const [under, over] = shares[0][0].side.clip.solid && !shares[1][0].side.clip.solid ? [shares[1], shares[0]] : shares
  // What the room holds of a body, its shadow and the streak of its ball, has to be that of the one that shows more.
  if (under[0].side.clip.solid) picture(ctx, (over[1] > under[1] ? over : under)[0], 'room')
  for (const [s, share] of [under, [over[0], over[0].side.role === 'ideal' ? 1 - mix : mix]] as const) if (share) lay(ctx, share, second => picture(second, s, 'figure'))
}

/** All frames from the first phase to the last. */
const movement = ({ track, analysis: { phases } }: Side, sport: Sport) =>
  track.frames.slice(phases[sport.phases[0].id], phases[lastPhase(sport)] + 1)

/** How far the body gets to the left and right of the hips during the swing, in standing heights, on request with what the hands hold. */
function reach(side: Side, sport: Sport, all = false): [number, number] {
  const { scale } = side.analysis.body
  let left = 0, right = 0
  for (const f of movement(side, sport)) {
    const { x } = hips(f)
    for (const p of all && f.held ? [...f.p, f.held.tip] : f.p) {
      left = Math.min(left, p.x - x)
      right = Math.max(right, p.x - x)
    }
  }
  return [left / scale, right / scale]
}

/** What the numbers in the labels are, at the lower edge. */
function note(ctx: Ctx, box: Box) {
  const text = '腰をそろえたときの差。身長を100とした%', middle = box.x + box.w / 2, foot = box.y + box.h
  ctx.font = `400 12px ${FONT}`
  ctx.textAlign = 'center'
  const { width } = ctx.measureText(text)
  ctx.fillStyle = COLOR.panel
  ctx.fillRect(middle - width / 2 - 8, foot - 21, width + 16, 21)
  ctx.fillStyle = COLOR.dim
  ctx.fillText(text, middle, foot - 7)
}

/** Boxes that say how far the athlete's head, chest, traced point and front knee are from the ideal's, in percent of the standing height. Returns them and what writes their texts. */
function labels(ctx: Ctx, box: Box, ideal: Shot, self: Shot, sport: Sport) {
  // Every label has one place for the whole swing: beside both bodies, as high as its point is on average.
  const ends = [ideal, self].map(s => reach(s.side, sport).map(r => s.x + r * tall(s)))
  const left = Math.round(Math.max(box.x + LABEL.gap, Math.min(ends[0][0], ends[1][0]) - LABEL.clear - LABEL.w))
  const right = Math.round(Math.min(box.x + box.w - LABEL.gap - LABEL.w, Math.max(ends[0][1], ends[1][1]) + LABEL.clear))

  const { dir } = ideal.side.analysis.facing
  const knee = (f: Frame, s: Side) => f.p[s.analysis.facing.lead === 'left' ? LM.leftKnee : LM.rightKnee]
  const behind: [string, (f: Frame, s: Side) => XY][] = [['頭', head], ['胸', shoulders]]
  const front: typeof behind = [[sport.traceLabel.replace(/の?軌道$/, ''), (f, s) => sport.trace(f, s.analysis.facing)], ['前ひざ', knee]]
  const moves = movement(self.side, sport)
  const alpha = ctx.globalAlpha, boxes: Box[] = [], texts: (() => void)[] = []
  for (const [column, points] of dir > 0 ? [[left, behind], [right, front]] as const : [[left, front], [right, behind]] as const) {
    const onRight = column === right
    let free = box.y + LABEL.gap
    for (const [name, point] of points) {
      const [from, to] = [ideal, self].map(s => place(s, point(frameOf(s), s.side)))
      const forward = ((to.x - from.x) * dir * 100) / tall(ideal), up = ((from.y - to.y) * 100) / tall(ideal)
      const way = Math.abs(forward) > Math.abs(up) ? (forward > 0 ? '前' : '後ろ') : up > 0 ? '上' : '下'
      const gap = Math.max(Math.abs(forward), Math.abs(up))
      // Fades in around 3 percent, so that a gap near the limit does not flicker.
      const strength = Math.min(1, Math.max(0, 4 * gap - 11.6))
      const level = self.y + (moves.reduce((sum, f) => sum + point(f, self.side).y - hips(f).y, 0) / moves.length) * self.k
      const y = Math.round(Math.min(box.y + box.h - LABEL.gap - LABEL.h, Math.max(free, level - LABEL.h / 2)))
      free = y + LABEL.h + LABEL.gap
      ctx.globalAlpha = alpha * strength
      line(ctx, [{ x: onRight ? column : column + LABEL.w, y: y + LABEL.h / 2 }, to])
      stroke(ctx, 1, COLOR.text)
      dots(ctx, [to], 2.5, COLOR.text)
      // Closed as soon as its text can be read, so that no path shines through between the letters.
      ctx.globalAlpha = Math.min(1, 8 * alpha * strength)
      ctx.fillStyle = COLOR.bg
      ctx.fillRect(column, y, LABEL.w, LABEL.h)
      const write = (font: string, text: string, x: number, base: number) => {
        ctx.font = font
        const { width } = ctx.measureText(text)
        word(ctx, text, onRight ? column + 5 + x : column + LABEL.w - 5 - x - width, y + base, 'left', font)
        return x + width + 3
      }
      const digits: [string, string] = [`600 19px ${FONT}`, `${Math.round(gap)}%`], side: [string, string] = [`700 12px ${FONT}`, way]
      const [first, second] = onRight ? [digits, side] : [side, digits]
      if (alpha * strength) boxes.push({ x: column, y, w: LABEL.w, h: LABEL.h })
      texts.push(() => {
        ctx.globalAlpha = alpha * strength
        write(`400 12px ${FONT}`, name, 0, 14)
        write(...second, write(...first, 0, 32), 32)
      })
    }
  }
  return { boxes, write: () => texts.forEach(write => write()) }
}
