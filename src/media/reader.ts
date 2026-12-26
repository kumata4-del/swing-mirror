import { BlobSource, EncodedPacketSink, Input, MP4, QTFF, VideoSampleSink, WEBM } from 'mediabunny'
import { isMemory, MediaError, trouble } from './errors.ts'

/** A video file, opened for reading its pictures at exact times. */
export async function read(file: File, signal: AbortSignal) {
  if (!('VideoDecoder' in globalThis)) throw new MediaError(trouble.browser)
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null)
    if (!track) throw new MediaError(trouble.file)
    if (!(await track.canDecode())) throw new MediaError((await track.getCodec()) === 'hevc' ? trouble.hevc : trouble.codec)

    const times: number[] = []
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
      signal.throwIfAborted()
      if (packet.timestamp >= 0) times.push(packet.timestamp)
    }
    if (times.length < 2) throw new MediaError(trouble.file)
    const sink = new VideoSampleSink(track)
    return {
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
      /** When each frame is shown, in order. */
      times: times.sort((a, b) => a - b),
      /** The pictures at some of these times. Each is gone once the next is asked for. */
      async *pictures(at: number[]) {
        try {
          for await (const picture of sink.samplesAtTimestamps(at)) {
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
      close: () => input.dispose(),
    }
  } catch (e) {
    input.dispose()
    throw e
  }
}
