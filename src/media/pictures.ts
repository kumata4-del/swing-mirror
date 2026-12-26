import type { Ctx } from '../types.ts'

/** Decoded pictures in memory, about 3 MB each, and how many of them lie ahead of the one on screen. */
const KEEP = 24, AHEAD = 8

/** The kept frames of a video: compressed all the time, decoded shortly before they are needed. */
export function album(blobs: Blob[], onload: () => void) {
  /** Least recently used first. */
  const ready = new Map<number, ImageBitmap>()
  const coming = new Map<number, Promise<void>>()
  let last = NaN, start = 0, wanted = -1, closed = false

  function use(i: number, picture: ImageBitmap) {
    ready.delete(i)
    ready.set(i, picture)
  }

  function decode(i: number): Promise<void> {
    const work = createImageBitmap(blobs[i]).finally(() => coming.delete(i)).then(picture => {
      if (closed) return picture.close()
      use(i, picture)
      for (const [k, old] of ready) {
        if (ready.size <= KEEP) break
        // Playing in a loop comes back to where it started, and that must not stutter.
        if (k >= start && k <= start + AHEAD) continue
        old.close()
        ready.delete(k)
      }
      if (wanted < 0) return
      wanted = -1
      onload()
    })
    coming.set(i, work)
    return work
  }

  return {
    async load(i: number): Promise<void> {
      const picture = ready.get(i)
      if (picture) use(i, picture)
      else await (coming.get(i) ?? decode(i))
    },
    /** Paints picture i, or the nearest one there is while it is being decoded. */
    draw(ctx: Ctx, i: number) {
      if (closed) return
      const step = i < last ? -1 : 1
      if (!(Math.abs(i - last) <= AHEAD)) start = i
      last = i
      for (let k = 0; k <= AHEAD; k++) {
        const next = i + k * step
        if (blobs[next] && !ready.has(next) && !coming.has(next) && coming.size < AHEAD) decode(next).catch(() => {})
      }
      const picture = ready.get(i)
      if (picture) use(i, picture)
      wanted = picture ? -1 : i
      const shown = picture ?? ready.get([...ready.keys()].reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a), Infinity))
      if (shown) ctx.drawImage(shown, 0, 0)
    },
    close() {
      closed = true
      for (const picture of ready.values()) picture.close()
      ready.clear()
      blobs.length = 0
    },
  }
}
