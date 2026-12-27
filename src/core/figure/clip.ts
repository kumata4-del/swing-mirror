import type { Clip, Ctx, Track } from '../../types.ts'

/** Pixels per picture point of a moving athlete at most: a loop of both then takes 100 MB on any screen. */
const MOVING = 0.6

/** A painted athlete and where its canvas belongs. */
interface Picture { canvas: HTMLCanvasElement; x: number; y: number }

/** The athletes painted so far, by movement and size. Two sets stay, one for each athlete, so that a loop runs smoothly from its second round on. */
const albums = new Map<string, Map<number, Picture>>()

function drop(key: string) {
  // Safari counts a canvas until it is empty, not until it is forgotten.
  for (const { canvas } of albums.get(key)!.values()) canvas.width = 0
  albums.delete(key)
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
  /** What stands behind the athlete, and what passes in front. */
  behind(ctx: Ctx, t: number): void
  before(ctx: Ctx, t: number): void
}

export function painted(name: string, { key: style, fps, from, track, reach, figure, behind, before }: Scene): Clip {
  /** The frame on show, whether it stands still by now, and its athlete with all the pixels the screen has. */
  let shown = -1, still = false, fine: Picture & { key?: string } | undefined, timer: ReturnType<typeof setTimeout> | undefined

  /** On a canvas of its own: the shading needs an empty one, and a blend then meets one finished figure. */
  function paint(t: number, a: number, d: number): Picture {
    const [left, top, right, bottom] = reach(t), x = Math.floor(Math.min(a * left, a * right)), y = Math.floor(d * top)
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(Math.max(a * left, a * right)) - x, height: Math.ceil(d * bottom) - y })
    // Painted by the processor: at some sizes one of these small curves crashes the graphics process of Chrome, which then takes WebGL from the page, and no video can be analysed any more.
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.setTransform(a, 0, 0, d, -x, -y)
    figure(ctx, t)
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

  function drawAthlete(ctx: Ctx, i: number, t: number) {
    if (typeof document === 'undefined') return figure(ctx, t)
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
    track,
    onload: null,
    draw(ctx, i, figureOnly) {
      const t = from + i / fps
      if (!figureOnly) behind(ctx, t)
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
      for (const key of albums.keys()) if (key.startsWith(`${style},`)) drop(key)
    },
  }
  return self
}
