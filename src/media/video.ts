import type { VideoSample } from 'mediabunny'
import { clean } from '../core/signal.ts'
import type { Clip, Frame, RawFrame, Sport } from '../types.ts'
import { isMemory, MediaError, trouble } from './errors.ts'
import { apart, around, follow, moments, place, room, same, slowed, stretch, thin, tiles, whereabouts, type Box, type Place } from './pick.ts'
import { album } from './pictures.ts'
import { ready, see } from './pose.ts'

export { MediaError }

export interface FileClip extends Clip {
  file: File
  /** How many times slower than life the footage plays. */
  slow: number
  /** The anchor of the movement, in seconds of video. */
  at: number
}

interface Options {
  /** Where to look, in seconds of video. Without it the whole video is searched. */
  at?: number
  /** Without it the speed of the movement tells. */
  slow?: number
  signal: AbortSignal
  onProgress(share: number, step: 'model' | 'search' | 'pose'): void
}

/** Longest side of the kept pictures, and about how many of them there are at most. */
const SIDE = 960, MOST = 150

/** Lets the page paint and answer. A timer would slow down to once a second while the page is in the background. */
const pause = () => new Promise<void>(done => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    port1.close()
    done()
  }
  port2.postMessage(0)
})

/** Stops waiting as soon as the person gives up. The work itself goes on for the next video. */
const unless = <T>(signal: AbortSignal, work: Promise<T>) => new Promise<T>((done, fail) => {
  signal.addEventListener('abort', () => fail(signal.reason), { once: true })
  work.then(done, fail)
})

export async function openVideo(file: File, sport: Sport, o: Options): Promise<FileClip> {
  const { signal, onProgress } = o
  const [before, after] = sport.window
  const missed = `${sport.label}の動きが見つかりませんでした。構えから終わりまで映っている動画を選んでください。`
  signal.throwIfAborted()
  const { read } = await import('./reader.ts').catch(() => { throw new MediaError(trouble.model) })
  const video = await read(file, signal)
  const { width, height } = video
  let step: 'search' | 'pose' = 'search', left = 0, share = 0

  /** Works through the pictures at these times one by one and leaves the page time to breathe. */
  async function each(times: number[], work: (picture: VideoSample) => Promise<void>) {
    for await (const picture of video.pictures(times)) {
      await work(picture)
      // Work that was not planned slows the bar down instead of setting it back.
      share += (1 - share) / Math.max(left--, 8)
      onProgress(share, step)
      await pause()
      signal.throwIfAborted()
    }
  }

  /** That person in this picture, seen from close by. */
  async function find(picture: VideoSample, who: Frame[]): Promise<Frame | undefined> {
    const at = whereabouts(who, picture.timestamp)
    // Now and then the model misses somebody in plain view, but hardly ever at two sizes.
    for (const side of [1.6, 2.4]) {
      const found = same(await see(picture, around(at, side * at.tall, width, height)), at)
      if (found) return found
    }
  }

  /** Parts of the picture where people are large enough for the model, which misses who fills less than a quarter of its view. The most promising come first. */
  async function* views(times: number[]): AsyncGenerator<Box> {
    const short = Math.min(width, height), shown: Place[] = [], rest: { view: Box; hits: number }[] = []
    for (const side of new Set([Math.max(width, height), short, short / 2])) {
      const parts = tiles(width, height, side), count = side < short ? 3 : 6
      const seen: Frame[][] = []
      await each(Array.from({ length: count }, (_, i) => times[Math.floor(((i + 0.5) / count) * times.length)]), async picture => {
        const all: Frame[] = []
        for (const part of parts) all.push(...await see(picture, part))
        seen.push(all)
      })
      const people = follow(seen).map(who => ({ ...place(who[who.length >> 1]), hits: who.length / count })).sort((a, b) => b.hits * b.tall - a.hits * a.tall)
      for (const one of people) {
        const view = around(one, side, width, height)
        if (one.hits < 0.5) rest.push({ view, hits: one.hits })
        else if (!shown.some(p => apart(p, one) < 0.6)) {
          shown.push(...people.filter(p => p.hits >= 0.5 && p.x >= view.x && p.x <= view.x + view.w && p.y >= view.y && p.y <= view.y + view.h))
          yield view
        }
      }
    }
    for (const { view } of rest.sort((a, b) => b.hits - a.hits).slice(0, 3)) yield view
  }

  /** How many times slower than life these frames are, and the anchor in seconds of video, as the sport sees it. */
  function judge(frames: RawFrame[], known = o.slow): { slow: number; at: number } | null {
    const timed = (n: number) => clean({ width, height, frames: frames.map(f => ({ ...f, t: f.t / n })) })
    const track = timed(1)
    if (!track) return null
    const slow = known ?? sport.guessSlow(track), { frames: real } = timed(slow)!
    return { slow, at: real[sport.analyze({ ...track, frames: real }).auto].t * slow }
  }

  /** The same for a part of a coarse search. Whoever is said to move many times slower than life has to look like it. */
  function guess(who: Frame[], from: number, to: number) {
    const seen = judge(who.filter(f => f.t > from && f.t < to))
    return seen && (seen.slow <= 2 || slowed(who, sport.trace, seen.at, seen.slow)) ? seen : null
  }

  /** The athlete, the anchor and the speed of the footage, as far as a few pictures from the whole video can tell. */
  async function search(): Promise<{ who: Frame[]; at: number; slow: number }> {
    const [from, to] = o.at === undefined ? [0, Infinity] : stretch(o.at, o.slow ?? 1, before - 0.5, after + 0.3)
    const times = video.times.filter(t => t >= from && t <= to), span = times[times.length - 1] - times[0]
    const coarse = thin(times, Math.max(12, Math.min(15 * span, Math.max(100, 4 * span)))), gap = span / coarse.length
    /** In a long video the pictures are too far apart to be sure, so a closer look around the best moments follows. */
    const near = gap > 0.15 ? gap / 2 + 0.4 : 0
    left = 6 + coarse.length + 90 * near
    let anybody = false, spare: Frame[] | undefined
    for await (const view of views(times)) {
      anybody = true
      const found: Frame[][] = []
      await each(coarse, async picture => void found.push(await see(picture, view)))
      const people = follow(found)
      let best = moments(people, sport.trace, !near)
      if (near) {
        for (const { who, t } of best) {
          const fresh = times.filter(v => Math.abs(v - t) <= near && !who.some(f => Math.abs(f.t - v) < 0.001))
          await each(thin(fresh, 30 * near), async picture => {
            const found = await find(picture, who)
            if (found) who.push(found)
          })
          who.sort((a, b) => a.t - b.t)
        }
        best = moments([...new Set(best.map(m => m.who))], sport.trace)
      }
      if (o.at !== undefined) {
        // Somebody larger may stand near the athlete, who then shows in a closer view only.
        if (best.length) return { who: best[0].who, at: o.at, slow: o.slow ?? 1 }
        spare ??= people.sort((a, b) => b.length - a.length)[0]
        continue
      }
      // Whoever moves fastest is the athlete. Only where nobody moves fast may anybody be in slow motion, the tallest first.
      const athletes = best.length ? [best[0].who] : people.sort((a, b) => place(b[0]).tall - place(a[0]).tall)
      // Slow motion from a phone starts and ends at normal speed, where everything is faster than the movement itself. All that lies between shows it.
      for (const who of athletes.filter(p => p.length > 0.6 * coarse.length)) {
        const seen = guess(who, times[0] + 1, times[times.length - 1] - 1)
        if (seen && seen.slow > 2) return { who, ...seen }
      }
      if (!best.length) continue
      const { who, t } = best[0], seen = guess(who, t - 3, t + 3)
      // So few pictures often look like slow motion of factor 2. The next pass tells.
      return { who, at: seen?.at ?? t, slow: seen && seen.slow > 2 ? seen.slow : o.slow ?? 1 }
    }
    if (spare) return { who: spare, at: o.at!, slow: o.slow ?? 1 }
    throw new MediaError(anybody ? missed : trouble.nobody)
  }

  /** The pose in pictures that an earlier pass has already looked at. */
  const known = new Map<number, Frame | undefined>()

  /** The frames around that moment: the pictures to keep and the pose in them. */
  async function record(who: Frame[], at: number, slow: number) {
    // The ends of slow motion from a phone run at normal speed again and would look like another movement.
    const [from, to] = slow > 1 ? stretch(at, slow, before - 0.1, after + 0.1) : stretch(at, 1, before - 0.5, after + 0.3)
    const times = thin(video.times.filter(v => v >= from && v <= to), MOST)
    const box = room(who, times[0], times[times.length - 1], width, height), scale = Math.min(1, SIDE / Math.max(box.w, box.h))
    const canvas = new OffscreenCanvas(Math.round(box.w * scale), Math.round(box.h * scale)), ctx = canvas.getContext('2d', { alpha: false })!
    ctx.imageSmoothingQuality = 'high'
    const frames: RawFrame[] = [], blobs: Blob[] = []
    step = 'pose'
    left = times.length
    share = 0
    await each(times, async picture => {
      picture.draw(ctx, box.x, box.y, box.w, box.h, 0, 0, canvas.width, canvas.height)
      const blob = canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
      if (!known.has(picture.timestamp)) known.set(picture.timestamp, await find(picture, who))
      const found = known.get(picture.timestamp)
      frames.push({ t: picture.timestamp, p: found?.p.map(q => ({ x: (q.x - box.x) * scale, y: (q.y - box.y) * scale, v: q.v })) ?? null, w: found?.w ?? null })
      blobs.push(await blob)
    })
    return { width: canvas.width, height: canvas.height, frames, blobs }
  }

  signal.addEventListener('abort', video.close)
  try {
    signal.throwIfAborted()
    await unless(signal, ready(share => onProgress(share, 'model')))
    const { who, ...first } = await search()
    for (let { at, slow } = first, round = 1; ; round++) {
      const { blobs, ...raw } = await record(who, at, slow)
      // The last pass has to do with the speed it was made for.
      const seen = judge(raw.frames, round < 3 ? o.slow : slow), assumed = slow
      if (!seen) throw new MediaError(missed)
      ;({ at, slow } = seen)
      // Slow motion needs more of the video, normal speed closer pictures, and either may start or end outside of what was kept.
      const [from, to] = stretch(at, slow, before, after), { times } = video, { frames } = raw
      const complete = slow >= assumed && frames[0].t < Math.max(from, times[0]) + 0.05 * slow && frames[frames.length - 1].t > Math.min(to, times[times.length - 1]) - 0.05 * slow
      if (!complete && round < 3) continue

      const timed = (n: number) => clean({ ...raw, frames: frames.map(f => ({ ...f, t: f.t / n })) })!
      const pictures = album(blobs, () => clip.onload?.())
      const clip: FileClip = {
        name: file.name, file, slow, at, track: timed(slow),
        onload: null,
        draw: pictures.draw,
        load: pictures.load,
        close: pictures.close,
      }
      return clip
    }
  } catch (e) {
    signal.throwIfAborted()
    throw isMemory(e) ? new MediaError(trouble.memory) : e
  } finally {
    video.close()
  }
}
