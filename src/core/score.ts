import type { Metric, Reading } from '../types.ts'

/** Points for one difference: 100 when there is none, 50 when it is clear to see. */
export const score = (gap: number) => Math.round(100 / (1 + gap * gap))

/** How alike the two movements are, 0 to 100: every metric counts the same. */
export function match(metrics: Metric[]): number {
  return Math.round(metrics.reduce((sum, m) => sum + 100 / (1 + m.gap * m.gap), 0) / metrics.length)
}

/** A number as people see it: rounded, with a real minus sign and none before zero. */
export const shown = ({ digits }: Reading, value: number) => value.toFixed(digits).replace(/^-(?=0\.?0*$)/, '').replace('-', '−')

/** Of the numbers as shown, so that the sum is right on paper. */
export function difference(r: Reading): string {
  const diff = Number(r.self.toFixed(r.digits)) - Number(r.ideal.toFixed(r.digits))
  return (diff > 0 ? '+' : '') + shown(r, diff)
}
