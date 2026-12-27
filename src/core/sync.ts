import type { Track } from '../types.ts'

/** Seconds from the anchor frame to frame i. */
export const relTime = (track: Track, anchor: number, i: number) => track.frames[i].t - track.frames[anchor].t

/** Whether a frame can be the anchor. A movement needs a moment before and after it, so the first and the last cannot. */
export const inside = (track: Track, i: number) => Number.isInteger(i) && i > 0 && i < track.frames.length - 1

/** The frame nearest to `rel` seconds from the anchor. The ends of the clip hold still. */
export function frameAt(track: Track, anchor: number, rel: number): number {
  const { frames } = track
  const t = frames[anchor].t + rel
  let lo = 0, hi = frames.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (frames[mid].t <= t) lo = mid
    else hi = mid
  }
  return t - frames[lo].t <= frames[hi].t - t ? lo : hi
}

/** False when the clip has no picture for that moment, because it starts later or ends earlier. */
export function covers(track: Track, anchor: number, rel: number): boolean {
  const { frames } = track
  const t = frames[anchor].t + rel
  const slack = (frames[frames.length - 1].t - frames[0].t) / Math.max(1, frames.length - 1)
  return t >= frames[0].t - slack && t <= frames[frames.length - 1].t + slack
}
