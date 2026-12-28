import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { PARTNER } from '../src/core/landmarks.ts'
import { landmarks, pose, shotOf, type Style } from '../src/sports/batting/demo/swing.ts'
import type { V } from '../src/core/figure/vec.ts'
import type { Clip, Ctx, RawFrame, RawTrack } from '../src/types.ts'

export const FIXTURES = ['left-chest-30fps', 'right-back-24fps'] as const
/** The same for pitches: right-handed from the chest side, twice, and left-handed from behind. */
export const PITCHES = ['pitch-right-chest-30fps', 'pitch-right-chest-24fps', 'pitch-left-back-30fps'] as const
export const PHASES = ['stance', 'load', 'stride', 'contact', 'follow']

type Row = [number, number[] | null, number[] | null]

/** The skeleton of a real swing, and for every phase the first and last frame that a person would accept. */
/** As the light model read it that the app used at first, or the full one it uses now. */
export function fixture(name: (typeof FIXTURES | typeof PITCHES)[number] | 'pitch-drawn-60fps', model: '' | '-full' = ''): { raw: RawTrack; truth: Record<string, [number, number]> } {
  const { width, height, truth, frames } = JSON.parse(readFileSync(new URL(`./fixtures/${name}${model}.json`, import.meta.url), 'utf8'))
  const point = (list: number[], i: number) => list.slice(3 * i, 3 * i + 3)
  const all = <T>(list: number[] | null, make: (a: number, b: number, c: number) => T) => list && PARTNER.map((_, i) => make(...(point(list, i) as [number, number, number])))
  return {
    truth,
    raw: { width, height, frames: frames.map(([t, p, w]: Row): RawFrame => ({ t, p: all(p, (x, y, v) => ({ x, y, v })), w: all(w, (x, y, z) => ({ x, y, z })) })) },
  }
}

/** The drawn swing as a camera sees it that stands `yaw` degrees around the batter: 0 looks at the chest, less is nearer to the pitcher. */
export function seenFrom(style: Style, yaw: number, fps = 60): RawTrack {
  const { size } = shotOf(style), c = Math.cos((yaw * Math.PI) / 180), s = Math.sin((yaw * Math.PI) / 180)
  const turn = ([x, y, z]: V): V => [x * c - z * s, y, x * s + z * c]
  const frames = Array.from({ length: Math.round(1.95 * fps) + 1 }, (_, i): RawFrame => {
    const body = pose(style, i / fps - 1.2, size), hips = turn(body.hips), marks = landmarks(body, size).map(turn)
    return {
      t: i / fps,
      p: marks.map(([x, y, z]) => ({ x: 450 + (2000 * x) / (7 - z), y: 480 - (2000 * (y - 1)) / (7 - z), v: 0.95 })),
      w: marks.map(([x, y, z]) => ({ x: x - hips[0], y: hips[1] - y, z: hips[2] - z })),
    }
  })
  return { width: 900, height: 960, frames }
}

/** Random numbers that are the same in every run. */
export function dice(seed: number): () => number {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let n = Math.imul(s ^ (s >>> 15), 1 | s)
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296
  }
}

/** Every landmark moved at random: `pixels` is the spread in the picture, `metres` in the world. */
export function noisy(raw: RawTrack, pixels: number, metres: number, seed = 1): RawTrack {
  const roll = dice(seed)
  const bell = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll())
  return {
    ...raw,
    frames: raw.frames.map(f => ({
      t: f.t,
      p: f.p && f.p.map(q => ({ x: q.x + pixels * bell(), y: q.y + pixels * bell(), v: q.v })),
      w: f.w && f.w.map(q => ({ x: q.x + metres * bell(), y: q.y + metres * bell(), z: q.z + metres * bell() })),
    })),
  }
}

/** The clip without a share of its frames, picked at random. */
export function thinned(raw: RawTrack, share: number, seed = 1): RawTrack {
  const roll = dice(seed)
  return { ...raw, frames: raw.frames.filter(() => roll() >= share) }
}

/** The same movement at another frame rate, in straight lines between the frames. Frames without a person are bridged. */
export function atRate(raw: RawTrack, fps: number): RawTrack {
  const seen = raw.frames.filter(f => f.p)
  const frames: RawFrame[] = []
  for (let n = 0, j = 0; ; n++) {
    const t = seen[0].t + n / fps
    while (j < seen.length - 2 && seen[j + 1].t < t) j++
    const a = seen[j], b = seen[j + 1], u = (t - a.t) / (b.t - a.t)
    if (u > 1 + 1e-9) return { ...raw, frames }
    const mix = (from: number, to: number) => from + (to - from) * u
    frames.push({
      t,
      p: a.p!.map((p, i) => ({ x: mix(p.x, b.p![i].x), y: mix(p.y, b.p![i].y), v: mix(p.v, b.p![i].v) })),
      w: a.w!.map((p, i) => ({ x: mix(p.x, b.w![i].x), y: mix(p.y, b.w![i].y), z: mix(p.z, b.w![i].z) })),
    })
  }
}

/** Slow motion: the same frames, `times` as long. */
export const stretched = (raw: RawTrack, times: number): RawTrack => ({ ...raw, frames: raw.frames.map(f => ({ ...f, t: f.t * times })) })

/** Raw footage seen in a mirror. */
export const reflected = (raw: RawTrack): RawTrack => ({
  ...raw,
  frames: raw.frames.map(f => ({
    t: f.t,
    p: f.p && PARTNER.map(i => ({ ...f.p![i], x: raw.width - f.p![i].x })),
    w: f.w && PARTNER.map(i => ({ ...f.w![i], x: -f.w![i].x })),
  })),
})

/** How light a drawn athlete is on average, 0 to 255. */
export function greyOf(clip: Clip, i: number): number {
  const { width, height } = clip.track, canvas = createCanvas(width / 2, height / 2), ctx = canvas.getContext('2d')
  ctx.scale(0.5, 0.5)
  clip.draw(ctx as unknown as Ctx, i, 'figure')
  const seen = ctx.getImageData(0, 0, canvas.width, canvas.height).data.filter((_, n, all) => n % 4 === 0 && all[n + 3] === 255)
  return seen.reduce((sum, v) => sum + v, 0) / seen.length
}
