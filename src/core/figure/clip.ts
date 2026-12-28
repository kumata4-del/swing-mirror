import type { Clip, Ctx, Track } from '../../types.ts'
import type { Shot } from './motion.ts'
import { bounds, render, shadow } from './render.ts'
import type { View } from './render.ts'
import type { Solid, Stuff } from './solid.ts'

/** Pixels per picture point of a moving athlete at most: a loop of both then takes 130 MB on any screen. A shadow is soft and needs far fewer. */
const MOVING = 0.6, SHADOW = 0.25

/** A painted athlete and where its canvas belongs. */
interface Picture { canvas: HTMLCanvasElement; x: number; y: number }

/** The athletes painted so far and their shadows, by movement and size. Two sets stay, one for each athlete, so that a loop runs smoothly from its second round on. */
type Albums = Map<string, Map<number, Picture>>
const albums: Albums = new Map(), shadows: Albums = new Map()

function drop(all: Albums, key: string) {
  // Safari counts a canvas until it is empty, not until it is forgotten.
  for (const { canvas } of all.get(key)!.values()) canvas.width = 0
  all.delete(key)
}

/** Something painted on an empty canvas of its own. */
interface Layer {
  /** Left, top, right and bottom of everything `paint` paints, in picture points. */
  reach(t: number): [number, number, number, number]
  paint(ctx: Ctx, t: number): void
}

/** An athlete drawn by program, filmed at `fps` from the moment `from` on. The name of its key belongs to it alone. */
export interface Scene {
  key: string
  fps: number
  from: number
  track: Track
  /** Left, top, right and bottom of everything `figure` paints, in picture points. */
  reach(t: number): [number, number, number, number]
  figure(ctx: Ctx, t: number): void
  /** What a solid athlete casts on the floor. A flat drawing has none. */
  shadow?: Layer
  /** What stands behind the athlete, and what passes in front. */
  behind(ctx: Ctx, t: number): void
  before(ctx: Ctx, t: number): void
}

export function painted(name: string, { key: style, fps, from, track, reach, figure, shadow: cast, behind, before }: Scene): Clip {
  const athlete: Layer = { reach, paint: figure }
  /** The frame on show, whether it stands still by now, and its athlete with all the pixels the screen has. */
  let shown = -1, still = false, fine: Picture & { key?: string } | undefined, timer: ReturnType<typeof setTimeout> | undefined

  /** On a canvas of its own: the shading needs an empty one, and a blend then meets one finished figure. */
  function paint(like: Ctx, layer: Layer, t: number, a: number, d: number): Picture {
    const [left, top, right, bottom] = layer.reach(t), x = Math.floor(Math.min(a * left, a * right)), y = Math.floor(d * top)
    // The canvas for Node cannot be created by a page, only constructed.
    const canvas: HTMLCanvasElement = typeof document === 'undefined' ? Reflect.construct(like.canvas.constructor, [1, 1]) : document.createElement('canvas')
    Object.assign(canvas, { width: Math.ceil(Math.max(a * left, a * right)) - x, height: Math.ceil(d * bottom) - y })
    // Painted by the processor: at some sizes one of these small curves crashes the graphics process of Chrome, which then takes WebGL from the page, and no video can be analysed any more.
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.setTransform(a, 0, 0, d, -x, -y)
    layer.paint(ctx, t)
    return { canvas, x, y }
  }

  function kept(like: Ctx, all: Albums, layer: Layer, i: number, t: number, a: number, d: number): Picture {
    const key = [style, a.toFixed(3), d.toFixed(3)].join(), album = all.get(key) ?? new Map<number, Picture>()
    all.delete(key)
    all.set(key, album)
    if (all.size > 2) drop(all, all.keys().next().value!)
    const picture = album.get(i) ?? paint(like, layer, t, a, d)
    album.set(i, picture)
    return picture
  }

  /** A picture painted with k times the pixels of the canvas it goes on. */
  function put(ctx: Ctx, picture: Picture, k: number) {
    const { e, f } = ctx.getTransform()
    ctx.save()
    ctx.setTransform(1 / k, 0, 0, 1 / k, Math.round(e), Math.round(f))
    ctx.drawImage(picture.canvas, picture.x, picture.y)
    ctx.restore()
  }

  function drawShadow(ctx: Ctx, i: number, t: number) {
    const { a, d } = ctx.getTransform(), k = Math.min(1, SHADOW / d)
    if (cast) put(ctx, kept(ctx, shadows, cast, i, t, a * k, d * k), k)
  }

  function drawAthlete(ctx: Ctx, i: number, t: number) {
    if (typeof document === 'undefined' && !cast) return figure(ctx, t)
    if (i !== shown) {
      shown = i
      still = false
      clearTimeout(timer)
      timer = setTimeout(() => { still = true; self.onload?.() }, 150)
    }
    const { a, d } = ctx.getTransform(), key = [i, a, d].join(), k = still ? 1 : Math.min(1, MOVING / d)
    if (still && fine?.key !== key) {
      if (fine) fine.canvas.width = 0
      fine = { key, ...paint(ctx, athlete, t, a, d) }
    }
    put(ctx, still ? fine! : kept(ctx, albums, athlete, i, t, a * k, d * k), k)
  }

  const self: Clip = {
    name,
    track,
    solid: !!cast,
    onload: null,
    draw(ctx, i, figureOnly) {
      const t = from + i / fps
      if (!figureOnly) {
        behind(ctx, t)
        drawShadow(ctx, i, t)
      }
      drawAthlete(ctx, i, t)
      if (!figureOnly) before(ctx, t)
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
      for (const all of [albums, shadows]) for (const key of all.keys()) if (key.startsWith(`${style},`)) drop(all, key)
    },
  }
  return self
}

/** Fills a canvas with what `paint` makes of the part of the picture that it shows. */
function fill(ctx: Ctx, paint: (view: View) => Uint8ClampedArray<ArrayBuffer>) {
  const { a, d, e, f } = ctx.getTransform(), { width, height } = ctx.canvas, image = ctx.createImageData(width, height)
  image.data.set(paint({ a, d, x: -e, y: -f, width, height }))
  ctx.putImageData(image, 0, 0)
}

/** The parts of a scene that show solids in space: an athlete and what they hold, in metres, at every moment. */
export function modelled(shot: Shot, stuffs: Stuff[], solids: (t: number) => Solid[]): Pick<Scene, 'reach' | 'figure' | 'shadow'> {
  // Each of them asks for the same moment.
  let last: { t: number; all: Solid[] } | undefined
  const at = (t: number) => (last?.t === t ? last : (last = { t, all: solids(t) })).all
  return {
    reach: t => bounds(shot, at(t)),
    figure: (ctx, t) => fill(ctx, view => render(shot, at(t), stuffs, view)),
    shadow: { reach: t => bounds(shot, at(t), true), paint: (ctx, t) => fill(ctx, view => shadow(shot, at(t), view)) },
  }
}
