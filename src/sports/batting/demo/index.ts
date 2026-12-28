import { CLAY } from '../../../core/figure/athlete.ts'
import { modelled, painted } from '../../../core/figure/clip.ts'
import { drawShadows } from '../../../core/figure/room.ts'
import type { Clip, Demo } from '../../../types.ts'
import { batter } from './figure.ts'
import { drawFlight, drawStudio } from './studio.ts'
import { pose, sample, shotOf, type Style } from './swing.ts'

/** Pictures per second and the first and the last moment, different as with two real cameras. */
const FILM = { ideal: { fps: 120, from: -1.15, to: 0.72 }, self: { fps: 100, from: -1.35, to: 0.75 } }

function clip(style: Style, name: string, asRead = false): Clip {
  const who = style === 'ideal' ? 'ideal' : 'self', { fps, from, to } = FILM[who], shot = shotOf(style)
  return painted(name, {
    key: `batting-${style}`, fps, from,
    track: sample(style, fps, from, to, asRead),
    ...modelled(shot, CLAY[who], t => batter(shot, style, t)),
    behind(ctx, t) {
      drawStudio(ctx, shot)
      drawShadows(ctx, shot, pose(style, t, shot.size))
      drawFlight(ctx, shot, style, t)
    },
  })
}

export const demos: Demo[] = ([['lunge', '体の突っ込み'], ['door', 'ドアスイング'], ['bob', '頭のブレ']] as const).map(([id, label]) => ({
  id,
  label,
  ideal: asRead => clip('ideal', asRead ? '内蔵のお手本（動画からの推定）' : '内蔵のお手本', asRead),
  self: () => clip(id, label),
}))
