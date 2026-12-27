import { painted } from '../../../core/figure/clip.ts'
import { drawShadows } from '../../../core/figure/room.ts'
import { clean } from '../../../core/signal.ts'
import type { Clip, Demo } from '../../../types.ts'
import { drawFigure, KIT, reach } from './figure.ts'
import { drawBall, drawStudio } from './studio.ts'
import { pose, sample, shotOf, type Style } from './throw.ts'

/** Pictures per second and the first moment, different as with two real cameras. */
const FILM = { ideal: { fps: 100, from: -1.7 }, self: { fps: 80, from: -1.85 } }

function clip(style: Style, name: string, asRead = false): Clip {
  const who = style === 'ideal' ? 'ideal' : 'self', { fps, from } = FILM[who], shot = shotOf(style)
  return painted(name, {
    key: `pitching-${style}`, fps, from,
    // The model's reading goes through the same smoothing as that of a video.
    track: asRead ? clean(sample(style, fps, from, 0.7, true))! : sample(style, fps, from, 0.7),
    reach: t => reach(shot, style, t),
    figure: (ctx, t) => drawFigure(ctx, shot, KIT[who], style, t),
    behind(ctx, t) {
      drawStudio(ctx, shot)
      drawShadows(ctx, shot, pose(style, t, shot.size))
    },
    before: (ctx, t) => drawBall(ctx, shot, style, t),
  })
}

export const demos: Demo[] = ([['elbow', '肘下がり'], ['early', '体の開き'], ['knee', '前脚の壁']] as const).map(([id, label]) => ({
  id,
  label,
  ideal: asRead => clip('ideal', asRead ? '内蔵のお手本（動画からの推定）' : '内蔵のお手本', asRead),
  self: () => clip(id, label),
}))
