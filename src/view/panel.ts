import { head } from '../core/landmarks.ts'
import { COLOR } from '../theme.ts'
import type { Ctx, Side, Sport } from '../types.ts'
import { headLine, headRing, picture, place, skeleton, stage, sweep, tool, trace, type Box, type Layers, type Shot } from './body.ts'

/** What somebody needs who holds something long. */
const ROOM = { behind: 0.6, ahead: 0.95, above: 1.32 }

/** The same standing height and the same ground point in every box of this size, whatever the footage. */
export function stand(box: Box, side: Side, i: number, sport: Sport): Shot {
  const { body, facing } = side.analysis
  // What reaches higher would lie under the buttons of a phone.
  const { behind, ahead, above } = sport.room ?? ROOM, size = Math.min((0.7125 / above) * box.h, box.w / (behind + ahead))
  return {
    side, i,
    k: size / body.scale,
    x: box.x + box.w / 2 - ((ahead - behind) / 2) * size * facing.dir,
    y: box.y + box.h * 0.92,
    from: n => body.origin[n],
  }
}

/** One athlete. */
export function drawPanel(ctx: Ctx, box: Box, side: Side, i: number, layers: Layers, sport: Sport, covered: boolean) {
  const shot = stand(box, side, i, sport)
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
    const start = side.analysis.phases[sport.phases[0].id]
    headLine(ctx, box, place(shot, head(side.track.frames[start]), start))
  }
  if (layers.bones) skeleton(ctx, shot)
  else if (layers.headLine) headRing(ctx, shot)
  trace(ctx, shot, sport, layers, box)
  if (layers.tool) {
    sweep(ctx, shot, sport)
    tool(ctx, shot, COLOR.text)
  }
  ctx.restore()
}
