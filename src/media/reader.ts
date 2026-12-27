import { BlobSource, EncodedPacketSink, Input, MP4, QTFF, VideoSampleSink, WEBM } from 'mediabunny'
import type { Ctx } from '../types.ts'
import { isMemory, MediaError, trouble } from './errors.ts'

/** One picture of a video. */
export interface Picture {
  timestamp: number
  draw(ctx: Ctx | OffscreenCanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void
  close(): void
}

/** Until the video element says so. It may also fail, lose its file or hang. */
function reaches(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((done, fail) => {
    let left = 20
    // Only seconds on screen count: a phone stops the video while its owner is elsewhere, and goes on afterwards.
    const types = [event, 'error', 'emptied'], timer = setInterval(() => document.hidden || --left || end(), 1000)
    function end(e?: Event) {
      clearInterval(timer)
      for (const type of types) video.removeEventListener(type, end)
      if (e?.type === event) done()
      else fail(video.error ?? new Error(`no ${event}`))
    }
    for (const type of types) video.addEventListener(type, end)
  })
}

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms))

async function load(video: HTMLVideoElement, url: string) {
  Object.assign(video, { muted: true, playsInline: true, preload: 'auto' })
  const opened = reaches(video, 'loadedmetadata')
  video.src = url
  await opened
  // Where only the sound can be played the element opens all the same.
  if (!video.videoWidth) throw new Error('no picture')
  // Safari on a phone has no picture to show before it has played.
  await Promise.race([video.play().then(() => video.pause(), () => {}), sleep(2000)])
}

/** The pictures at some of the times of a video, from an element that stands at each in turn. */
async function* stand(video: HTMLVideoElement, times: number[], at: number[]): AsyncGenerator<Picture> {
  for (const timestamp of at) {
    const i = times.indexOf(timestamp), next = times[i + 1] ?? 2 * timestamp - times[i - 1]
    const there = reaches(video, 'seeked'), painted = new Promise<void>(done => video.requestVideoFrameCallback?.(() => done()))
    // The middle of a frame is safe from rounding.
    video.currentTime = (timestamp + next) / 2
    await there
    // The picture may come a moment after the event, and in a page in the background there is no word of it.
    await Promise.race([painted, sleep(250)])
    yield { timestamp, draw: (ctx, ...box) => ctx.drawImage(video, ...box), close() {} }
  }
}

/** A video file, opened for reading its pictures at exact times. */
export async function read(file: File, signal: AbortSignal) {
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(file) }), video = document.createElement('video')
  let url = ''
  const close = () => {
    input.dispose()
    if (!url) return
    URL.revokeObjectURL(url)
    url = ''
    video.removeAttribute('src')
    video.load()
  }
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null)
    if (!track) throw new MediaError(trouble.file)
    // Browsers hide their decoder from every page that came over plain http, such as from a computer in the same network. A video element shows the same pictures there, only more slowly.
    const direct = await track.canDecode()
    if (!direct) await load(video, (url = URL.createObjectURL(file))).catch(async () => { throw new MediaError((await track.getCodec()) === 'hevc' ? trouble.hevc : trouble.codec) })

    const times: number[] = []
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
      signal.throwIfAborted()
      if (packet.timestamp >= 0) times.push(packet.timestamp)
    }
    if (times.length < 2) throw new MediaError(trouble.file)
    times.sort((a, b) => a - b)
    const sink = new VideoSampleSink(track)
    return {
      width: direct ? await track.getDisplayWidth() : video.videoWidth,
      height: direct ? await track.getDisplayHeight() : video.videoHeight,
      /** When each frame is shown, in order. */
      times,
      /** The pictures at some of these times. Each is gone once the next is asked for. */
      async *pictures(at: number[]): AsyncGenerator<Picture> {
        try {
          for await (const picture of direct ? sink.samplesAtTimestamps(at) : stand(video, times, at)) {
            if (!picture) continue
            try {
              yield picture
            } finally {
              picture.close()
            }
          }
        } catch (e) {
          throw isMemory(e) ? e : new MediaError(trouble.decode)
        }
      },
      close,
    }
  } catch (e) {
    close()
    throw e
  }
}
