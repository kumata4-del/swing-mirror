import type { Advice, Metric, Reading } from '../types.ts'

/** What an advice says about one cause, and how it puts the numbers of that metric. */
export type Card = Omit<Advice, 'metric' | 'phase' | 'gap'> & { gap(r: Reading): string }

/** Hands both numbers and their difference to a sentence, with enough decimals to tell them apart and a word in place of a minus sign. */
export function say({ ideal, self, digits }: Reading, text: (ideal: string, self: string, diff: string) => string, plus = '', minus = 'マイナス'): string {
  while (ideal !== self && +ideal.toFixed(digits) === +self.toFixed(digits)) digits++
  const [a, b] = [+ideal.toFixed(digits), +self.toFixed(digits)]
  const word = (v: number) => (v < 0 ? minus : plus) + Math.abs(v).toFixed(digits)
  return text(word(a), word(b), Math.abs(b - a).toFixed(digits))
}

/** A share of standing height as a length anyone can picture. */
export function tall(percent: string): string {
  const cm = +percent * 1.7
  return `身長170cmなら${cm < 1 ? '1cm未満' : `約${Math.round(cm)}cm`}の差です。`
}

/** At most three cards, the largest gap first; the order of the cards settles ties. Below 0.35 a movement counts as the same as the ideal. */
export function topThree(cards: Record<string, Card>, metrics: Metric[]): Advice[] {
  const order = Object.keys(cards)
  return metrics
    .filter(m => m.gap >= 0.35)
    .sort((a, b) => b.gap - a.gap || order.indexOf(a.cause) - order.indexOf(b.cause))
    .slice(0, 3)
    .map(m => ({ ...cards[m.cause], metric: m.id, phase: m.phase, gap: cards[m.cause].gap(m.main) }))
}
