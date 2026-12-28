/** The ideal and the first demo of a sport as real video files with different lengths, sizes, frame rates and sides, for tests/browser.py: node tools/make_videos.ts <folder> <sport>. Needs ffmpeg. */
import { createCanvas } from '@napi-rs/canvas'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { frameAt } from '../src/core/sync.ts'
import { sports } from '../src/sports/index.ts'
import type { Clip, Ctx } from '../src/types.ts'

/** Stands still for `before` seconds, moves, stands still for `after` seconds. */
async function write(clip: Clip, file: string, size: number, mirrored: boolean, fps: number, before: number, after: number, codec: string[]) {
  const { frames } = clip.track, width = clip.track.width * size, height = clip.track.height * size
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d')
  ctx.setTransform(mirrored ? -size : size, 0, 0, size, mirrored ? width : 0, 0)
  const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', ...codec, '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'inherit', 'inherit'] })
  const total = before + frames[frames.length - 1].t - frames[0].t + after
  for (let n = 0, drawn = -1; n / fps < total; n++) {
    const i = frameAt(clip.track, 0, n / fps - before)
    if (i !== drawn) {
      // A picture not waited for is painted coarse, as if it were moving.
      await clip.load(i)
      clip.draw(ctx as unknown as Ctx, (drawn = i))
    }
    if (!ffmpeg.stdin.write(canvas.data())) await once(ffmpeg.stdin, 'drain')
  }
  ffmpeg.stdin.end()
  const [code] = await once(ffmpeg, 'close')
  if (code) throw new Error(`ffmpeg ended with ${code}`)
}

const [folder, id] = process.argv.slice(2)
const [first] = sports.find(s => s.id === id)!.demos
await Promise.all([
  write(first.ideal(), join(folder, 'ideal.mp4'), 1, false, 60, 0.4, 0.3, ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']),
  // Any smaller, and the pose model now and then loses the throwing arm or takes the front of the drawn athlete for the back. Chrome cannot read VP9 with an odd width.
  write(first.self(), join(folder, `${first.id}.webm`), 0.9, true, 30, 1.2, 0.8, ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '30', '-b:v', '0']),
])
