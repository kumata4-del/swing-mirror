import { mirror } from './core/landmarks.ts'
import type { Clip, Side, Sport } from './types.ts'

export type Role = Side['role']

/** One side before analysis: what a person can change about it. */
export interface Slot {
  clip: Clip
  flip: boolean
  anchor?: number
  /** The athlete, where a person gave a name. */
  name?: string
  /** Its place in the library, once it is kept there, and which footage it has there. */
  id?: number
  rev?: number
  /** The name this page last read or wrote there. Where `name` is another one, somebody has typed it here since. */
  known?: string
}
export type Pair = Record<Role, Slot>

export const NAME = { ideal: 'お手本', self: '自分' }

/** Whether it is a person's own video, not a drawn one. */
export const filmed = ({ clip }: Slot) => 'file' in clip

export function sideOf(sport: Sport, role: Role, { clip, flip, anchor, name }: Slot): Side {
  const track = flip ? mirror(clip.track) : clip.track
  return { role, name: name || NAME[role], clip, flip, track, analysis: sport.analyze(track, anchor) }
}

/** Athletes who face opposite ways cannot be compared, so one is turned: the new one, unless the other already was mirrored. Two swings filmed from the same side both stay as filmed. Tells who was turned without being asked. */
export function faceSameWay(sport: Sport, pair: Pair, role: Role): Role | null {
  const dir = (r: Role) => sideOf(sport, r, pair[r]).analysis.facing.dir
  if (dir('ideal') === dir('self')) return null
  const other = pair[role === 'ideal' ? 'self' : 'ideal']
  if (other.flip) {
    other.flip = false
    return null
  }
  pair[role].flip = !pair[role].flip
  return role
}

/** The person's own pair with a new swing on one side, and the other side as it is. `before` is that pair so far, `shown` the one on the page: a demo on the other side is always the one they see. */
export function replace(sport: Sport, before: Pair | undefined, shown: Pair, role: Role, slot: Slot): Pair {
  return {
    ideal: before?.ideal ?? { clip: sport.demos[0].ideal(true), flip: false },
    // A copy, so that mirroring or tuning it here leaves the demo it came from alone.
    self: before && (shown === before || filmed(before.self)) ? before.self : { ...shown.self },
    [role]: slot,
  }
}
