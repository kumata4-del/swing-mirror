import { painted } from '../../../core/figure/clip.ts'
import { drawShadows } from '../../../core/figure/room.ts'
import type { Clip, Demo } from '../../../types.ts'
import { drawFigure, KIT, reach } from './figure.ts'
import { drawBall, drawStudio } from './studio.ts'
import { pose, sample, shotOf, type Style } from './swing.ts'

/** Pictures per second and the first moment, different as with two real cameras. */
const FILM = { ideal: { fps: 120, from: -1.15 }, self: { fps: 100, from: -1.35 } }

function clip(style: Style, name: string, asRead = false): Clip {
  const who = style === 'ideal' ? 'ideal' : 'self', { fps, from } = FILM[who], shot = shotOf(style)
  return painted(name, {
    key: `batting-${style}`, fps, from,
    track: sample(style, fps, from, 0.75, asRead),
    reach: t => reach(shot, style, t),
    figure: (ctx, t) => drawFigure(ctx, shot, KIT[who], style, t),
    behind(ctx, t) {
      drawStudio(ctx, shot)
      drawShadows(ctx, shot, pose(style, t, shot.size))
    },
    before: (ctx, t) => drawBall(ctx, shot, style, t),
  })
}

export const demos: Demo[] = ([['lunge', '体の突っ込み'], ['door', 'ドアスイング'], ['bob', '頭のブレ']] as const).map(([id, label]) => ({
  id,
  label,
  ideal: asRead => clip('ideal', asRead ? '内蔵のお手本（動画からの推定）' : '内蔵のお手本', asRead),
  self: () => clip(id, label),
}))
