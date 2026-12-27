import type { Analysis, Metric } from '../types.ts'
import { score } from './score.ts'

/** Which advice a difference calls for, and how large it is when anyone can see it. The less one camera can tell, the larger. */
export type Fault = [cause: string, clear: number]
/** What a value shows, the phase where it shows best, the usual ends of its scale, and the fault when the athlete has more or less of it than the ideal. A `still` one should not move: forward counts what the ideal does not do either way, backward what it does not do backward. `behind` is by how much more it has to differ when somebody was filmed from behind. `timed`: it hangs on moments that are each known to one frame only, and changes by so much in a second around them. */
export interface Value { key: string; label: string; unit: string; digits: number; phase: string; range: [number, number]; behind?: number; still?: true; timed?: number; more?: Fault; less?: Fault }
export interface Kind { id: string; label: string; depth: boolean; values: Value[] }

/** One metric for every kind that both sides show something of. `hidden`: somebody was filmed from behind. */
export function gauge(kinds: Kind[], ideal: Analysis, self: Analysis, hidden: boolean): Metric[] {
  const unseen = [ideal, self].flatMap(a => a.unseen ?? [])
  return kinds.map(kind => ({ ...kind, values: kind.values.filter(v => !unseen.includes(v.key)) })).filter(kind => kind.values.length).map(({ id, label, depth, values }) => {
    const found = values.map(({ key, label, unit, digits, phase, range, behind, still, timed, more, less }) => {
      const reading = { label, unit, digits, ideal: ideal.values[key], self: self.values[key] }
      const { ideal: a, self: b } = reading
      const over = !still ? (b - a) / ((hidden && behind) || 1) : b < 0 ? Math.min(0, b - Math.min(0, a)) : Math.max(0, b - Math.abs(a))
      const [cause, clear] = (over > 0 ? more : less) ?? ['', Infinity]
      const size = Math.max(0, Math.abs(over) - (timed ?? 0) * (ideal.step + self.step)) / clear
      return { reading, phase, range, cause, size }
    })
    const worst = found.reduce((a, b) => (b.size > a.size ? b : a))
    const { reading: main, phase, range: [low, high], cause } = worst
    const gap = Math.hypot(...found.map(f => f.size)), room = (high - low) * 0.06
    return {
      id, label, depth, main, phase, cause, gap, score: score(gap),
      parts: found.filter(f => f !== worst).map(f => f.reading),
      range: [Math.min(low, main.ideal - room, main.self - room), Math.max(high, main.ideal + room, main.self + room)],
    }
  })
}
