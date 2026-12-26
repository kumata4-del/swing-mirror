import { head } from '../core/landmarks.ts'
import { COLOR } from '../theme.ts'
import type { Ctx, Side, Sport } from '../types.ts'
import { headLine, headRing, picture, place, skeleton, stage, trace, type Box, type Layers, type Shot } from './body.ts'

/** One athlete. The same standing height and the same ground point in every box of this size, whatever the footage. */
export function drawPanel(ctx: Ctx, box: Box, side: Side, i: number, layers: Layers, sport: Sport, covered: boolean) {
  const { body, facing, phases } = side.analysis
  // With the bat, a swing reaches from 0.6 heights behind the ground point to 0.95 in front of it.
  const size = Math.min(0.62 * box.h, box.w / 1.55)
  const shot: Shot = {
    side, i,
    k: size / body.scale,
    x: box.x + box.w / 2 - 0.175 * size * facing.dir,
    y: box.y + box.h * 0.88,
    from: n => body.origin[n],
  }
  stage(ctx, box)
  ctx.fillStyle = COLOR.line
  ctx.fillRect(box.x, Math.round(shot.y), box.w, 1)
  if (layers.picture) picture(ctx, shot)
  if (!covered) {
    ctx.globalAlpha = 0.6
    ctx.fillStyle = COLOR.panel
    ctx.fillRect(box.x, box.y, box.w, box.h)
    ctx.globalAlpha = 1
  }
  if (layers.headLine) {
    const start = phases[sport.phases[0].id]
    headLine(ctx, box, place(shot, head(side.track.frames[start]), start))
  }
  if (layers.bones) skeleton(ctx, shot)
  else if (layers.headLine) headRing(ctx, shot)
  if (layers.trace) trace(ctx, shot, sport)
  ctx.restore()
}
