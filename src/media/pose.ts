import type { PoseLandmarker } from '@mediapipe/tasks-vision'
import type { VideoSample } from 'mediabunny'
import type { Frame } from '../types.ts'
import { isMemory, MediaError, trouble } from './errors.ts'
import type { Box } from './pick.ts'

/** Side of the square the model looks at. It works on 256 pixels around a person, so more would only cost time. */
const SIDE = 640
/** Bytes in public/mediapipe/ apart from the small loader. */
const TOTAL = 16_931_363

const local = (name: string) => new URL(`mediapipe/${name}`, document.baseURI).href

let model: Promise<PoseLandmarker> | null = null
let watch: (share: number) => void
let view: OffscreenCanvasRenderingContext2D

/** Fetches and starts the pose model once. After a failure the next call tries again. */
export function ready(onProgress: (share: number) => void): Promise<PoseLandmarker> {
  watch = onProgress
  return (model ??= start().catch(e => {
    model = null
    throw e
  }))
}

async function start(): Promise<PoseLandmarker> {
  // Without it the model starts and then fails at the first picture.
  if (!document.createElement('canvas').getContext('webgl2')) throw new MediaError(trouble.browser)
  let loaded = 0
  const download = async (name: string) => {
    const response = await fetch(local(name))
    if (!response.ok) throw new Error(`${name}: ${response.status}`)
    const counted = response.body!.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(part, out) {
        watch(Math.min(1, (loaded += part.length) / TOTAL))
        out.enqueue(part)
      },
    }))
    return new Response(counted).arrayBuffer()
  }
  const [{ PoseLandmarker }, wasm, weights] = await Promise.all([
    import('@mediapipe/tasks-vision'), download('vision_wasm_internal.wasm'), download('pose_landmarker_lite.task'),
  ]).catch(() => { throw new MediaError(trouble.model) })

  // The library writes its start-up notes to the console as errors, unless its loader finds these two.
  Object.assign(globalThis, { Module: { printErr: console.debug }, dbg: console.debug })
  const files = { wasmLoaderPath: local('vision_wasm_internal.js'), wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })) }
  let reason: unknown
  try {
    // On the graphics chip it is twice as fast, but the first picture blocks the page for seconds and results differ between devices.
    for (const delegate of ['CPU', 'GPU'] as const) {
      const canvas = document.createElement('canvas')
      // The browser may take the graphics context away, which ends this copy of the model.
      canvas.addEventListener('webglcontextlost', () => (model = null))
      try {
        return await PoseLandmarker.createFromOptions(files, {
          canvas, baseOptions: { modelAssetBuffer: new Uint8Array(weights), delegate }, runningMode: 'IMAGE', numPoses: 3, minPoseDetectionConfidence: 0.3,
        })
      } catch (e) {
        reason = e
      }
    }
  } finally {
    URL.revokeObjectURL(files.wasmBinaryPath)
  }
  throw isMemory(reason) ? reason : new MediaError(trouble.browser)
}

/** Everybody in that part of the picture, in pixels of the whole picture. */
export async function see(picture: VideoSample, box: Box): Promise<Frame[]> {
  const scale = SIDE / Math.max(box.w, box.h)
  const look = async () => {
    const task = await ready(watch)
    // No waiting from here on: the canvas is shared.
    view ??= new OffscreenCanvas(SIDE, SIDE).getContext('2d', { alpha: false })!
    view.imageSmoothingQuality = 'high'
    view.clearRect(0, 0, SIDE, SIDE)
    picture.draw(view, box.x, box.y, box.w, box.h, 0, 0, box.w * scale, box.h * scale)
    return task.detect(view.canvas)
  }
  const { landmarks, worldLandmarks } = await look().catch(() => {
    model = null
    return look()
  })
  return landmarks.map((marks, i) => ({
    t: picture.timestamp,
    p: marks.map(m => ({ x: box.x + (m.x * SIDE) / scale, y: box.y + (m.y * SIDE) / scale, v: m.visibility })),
    w: worldLandmarks[i].map(({ x, y, z }) => ({ x, y, z })),
  }))
}
