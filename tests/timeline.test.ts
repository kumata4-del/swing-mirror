import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sideOf } from '../src/pair.ts'
import { sports } from '../src/sports/index.ts'
import type { Ctx } from '../src/types.ts'
import { drawTimeline } from '../src/ui/timeline.ts'

test('every number on the time bar is whole, however narrow the screen', () => {
  for (const sport of sports) {
    const [demo] = sport.demos, [from, to] = sport.window
    const ideal = sideOf(sport, 'ideal', { clip: demo.ideal(), flip: false }), self = sideOf(sport, 'self', { clip: demo.self(), flip: false })
    for (const w of [1100, 366, 336, 296]) for (const time of [from, 0, to]) {
      const texts: { text: string; left: number; right: number; y: number }[] = [], pen: Record<string, unknown> = {
        // As wide as in the typeface of the app.
        measureText: (text: string) => ({ width: 4.8 * text.length }),
        fillText(text: string, x: number, y: number) {
          const wide = 4.8 * text.length, left = x - { left: 0, center: 0.5, right: 1 }[pen.textAlign as 'left'] * wide
          texts.push({ text, left, right: left + wide, y })
        },
      }
      drawTimeline(new Proxy(pen, { get: (o, key: string) => o[key] ?? (() => {}) }) as unknown as Ctx, w, 90, sport, ideal, self, [time, time])
      const where = `${sport.id}, ${w} wide, at ${time}`
      for (const { text, left, right } of texts) assert.ok(left >= -1e-9 && right <= w + 1e-9, `${text} from ${left.toFixed(1)} to ${right.toFixed(1)}: ${where}`)
      const scale = texts.filter(t => t.y > 45)
      assert.deepEqual([scale.length, scale.at(-1)!.text], [Math.floor(to * 5 + 1e-9) - Math.ceil(from * 5) + 1, '+0.4'], where)
      scale.slice(1).forEach((t, i) => assert.ok(t.left > scale[i].right + 3, `${scale[i].text} runs into ${t.text}: ${where}`))
    }
  }
})
