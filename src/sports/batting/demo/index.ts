import type { Clip, Ctx, Demo } from '../../../types.ts'
import { drawFigure, KIT, reach } from './figure.ts'
import { drawBall, drawShadows, drawStudio } from './studio.ts'
import { sample, shotOf, type Style } from './swing.ts'

/** Pictures per second and the first moment, different as with two real cameras. */
const FILM = { ideal: { fps: 120, from: -1.15 }, self: { fps: 100, from: -1.35 } }

/** Pixels per picture point of a moving batter at most: a loop of both then takes 100 MB on any screen. */
const MOVING = 0.6

/** A painted batter and where its canvas belongs. */
interface Picture { canvas: HTMLCanvasElement; x: number; y: number }

/** The batters painted so far, by swing and size. Two sets stay, one for each athlete, so that a loop runs smoothly from its second round on. */
const albums = new Map<string, Map<number, Picture>>()

function drop(key: string) {
  // Safari counts a canvas until it is empty, not until it is forgotten.
  for (const { canvas } of albums.get(key)!.values()) canvas.width = 0
  albums.delete(key)
}

function clip(style: Style, name: string, asRead = false): Clip {
  const who = style === 'ideal' ? 'ideal' : 'self', { fps, from } = FILM[who], shot = shotOf(style)
  /** The frame on show, whether it stands still by now, and its batter with all the pixels the screen has. */
  let shown = -1, still = false, fine: Picture & { key?: string } | undefined, timer: ReturnType<typeof setTimeout> | undefined

  /** On a canvas of its own: the shading needs an empty one, and a blend then meets one finished figure. */
  function paint(t: number, a: number, d: number): Picture {
    const [left, top, right, bottom] = reach(shot, style, t), x = Math.floor(Math.min(a * left, a * right)), y = Math.floor(d * top)
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(Math.max(a * left, a * right)) - x, height: Math.ceil(d * bottom) - y })
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(a, 0, 0, d, -x, -y)
    drawFigure(ctx, shot, KIT[who], style, t)
    return { canvas, x, y }
  }

  function kept(i: number, t: number, a: number, d: number): Picture {
    const key = [style, a.toFixed(3), d.toFixed(3)].join(), album = albums.get(key) ?? new Map<number, Picture>()
    albums.delete(key)
    albums.set(key, album)
    if (albums.size > 2) drop(albums.keys().next().value!)
    const picture = album.get(i) ?? paint(t, a, d)
    album.set(i, picture)
    return picture
  }

  function drawBatter(ctx: Ctx, i: number, t: number) {
    if (typeof document === 'undefined') return drawFigure(ctx, shot, KIT[who], style, t)
    if (i !== shown) {
      shown = i
      still = false
      clearTimeout(timer)
      timer = setTimeout(() => { still = true; self.onload?.() }, 150)
    }
    const { a, d, e, f } = ctx.getTransform(), key = [i, a, d].join(), k = still ? 1 : Math.min(1, MOVING / d)
    if (still && fine?.key !== key) {
      if (fine) fine.canvas.width = 0
      fine = { key, ...paint(t, a, d) }
    }
    const picture = still ? fine! : kept(i, t, a * k, d * k)
    ctx.save()
    ctx.setTransform(1 / k, 0, 0, 1 / k, Math.round(e), Math.round(f))
    ctx.drawImage(picture.canvas, picture.x, picture.y)
    ctx.restore()
  }

  const self: Clip = {
    name,
    track: sample(style, fps, from, 0.75, asRead),
    onload: null,
    draw(ctx, i, figureOnly) {
      const t = from + i / fps
      if (!figureOnly) {
        drawStudio(ctx, shot)
        drawShadows(ctx, shot, style, t)
      }
      drawBatter(ctx, i, t)
      if (!figureOnly) drawBall(ctx, shot, style, t)
    },
    async load(i) {
      shown = i
      still = true
    },
    close() {
      clearTimeout(timer)
      shown = -1
      if (fine) fine.canvas.width = 0
      fine = undefined
      for (const key of albums.keys()) if (key.startsWith(`${style},`)) drop(key)
    },
  }
  return self
}

export const demos: Demo[] = ([['lunge', '体の突っ込み'], ['door', 'ドアスイング'], ['bob', '頭のブレ']] as const).map(([id, label]) => ({
  id,
  label,
  ideal: asRead => clip('ideal', asRead ? '内蔵のお手本（動画からの推定）' : '内蔵のお手本', asRead),
  self: () => clip(id, label),
}))
