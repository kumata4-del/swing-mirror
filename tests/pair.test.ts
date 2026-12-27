import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mirror } from '../src/core/landmarks.ts'
import { clean } from '../src/core/signal.ts'
import { faceSameWay, filmed, replace, sideOf, type Pair, type Role, type Slot } from '../src/pair.ts'
import { batting } from '../src/sports/batting/index.ts'
import { pitching } from '../src/sports/pitching/index.ts'
import type { Clip, Track } from '../src/types.ts'
import { renderResults } from '../src/ui/results.ts'
import { fixture } from './helpers.ts'

const player = clean(fixture('left-chest-30fps').raw)!
const video = (track: Track = player): Slot => ({ clip: { track, file: {} } as unknown as Clip, flip: false })
const [lunge, door] = batting.demos.map((d): Pair => ({ ideal: { clip: d.ideal(), flip: false }, self: { clip: d.self(), flip: false } }))

test('one side is replaced and the other stays, whichever comes first', () => {
  // Only the ideal: the demo on show stays as the athlete, and the demo itself is left alone.
  const star = video(), first = replace(batting, undefined, door, 'ideal', star)
  assert.ok(first.ideal === star && first.self.clip === door.self.clip && first.self !== door.self)
  // Only the athlete: against the built-in ideal, as a video of it would be read.
  const me = video(), alone = replace(batting, undefined, lunge, 'self', me)
  assert.ok(alone.self === me && !filmed(alone.ideal) && alone.ideal.clip.track !== lunge.ideal.clip.track)
  // Then the other side as well. The slot itself stays, with everything that is changed on it.
  for (const [pair, role, other] of [[first, 'self', 'ideal'], [alone, 'ideal', 'self']] as [Pair, Role, Role][]) {
    const both = replace(batting, pair, pair, role, video())
    assert.ok(both[other] === pair[other] && filmed(both.ideal) && filmed(both.self))
    // From a demo back to the own videos nothing of them is lost.
    const again = replace(batting, both, door, 'ideal', video())
    assert.equal(again.self, both.self)
  }
  // Another ideal while another demo is on show: that demo is what people see and mean.
  assert.equal(replace(batting, first, lunge, 'ideal', video()).self.clip, lunge.self.clip)
  assert.equal(replace(batting, first, first, 'ideal', video()).self, first.self)
})

test('a new ideal that faces the other way is turned, and told', () => {
  const turned = video(mirror(player)), pair = replace(batting, undefined, lunge, 'ideal', turned)
  const same = replace(batting, undefined, lunge, 'ideal', video())
  const roles = [pair, same].map(p => faceSameWay(batting, p, 'ideal'))
  assert.deepEqual(roles.filter(Boolean), ['ideal'])
  for (const p of [pair, same]) assert.equal(sideOf(batting, 'ideal', p.ideal).analysis.facing.dir, sideOf(batting, 'self', p.self).analysis.facing.dir)
})

/** Just enough of a page to read what is written on it. */
class Node {
  [key: string]: unknown
  all: unknown[] = []
  append(...more: unknown[]) { this.all.push(...more) }
  replaceChildren(...more: unknown[]) { this.all = more }
  setAttribute(name: string, value: string) { this[name] = value }
}
Object.assign(globalThis, { document: { createElement: () => new Node() } })
const read = (what: unknown): string => (what instanceof Node ? what.all.map(read).join('') : String(what))

test('the word about guessed depth is there only for numbers that depend on it', () => {
  for (const sport of [batting, pitching]) {
    const [demo] = sport.demos, sides = { ideal: sideOf(sport, 'ideal', { clip: demo.ideal(), flip: false }), self: sideOf(sport, 'self', { clip: demo.self(), flip: false }) }
    const all = sport.compare(sides.ideal.analysis, sides.self.analysis), deep = all.filter(m => m.depth).map(m => m.label).join('、')
    const last = (metrics: typeof all) => {
      const root = new Node()
      renderResults(root as unknown as HTMLElement, sport, sides, metrics, [], () => {}, () => {})
      return read(root.all.at(-1))
    }
    assert.ok(deep && last(all).endsWith(`100点になります。${deep}は、1台のカメラから奥行きを推定するため、ほかより誤差が大きくなります。`), last(all))
    assert.equal(last(all.filter(m => !m.depth)), '長さの%は、身長を100とした割合です。お手本を上回っている指標は100点になります。')
  }
})

test('a name takes the place of the usual word wherever the two sides are told apart', () => {
  const words = (name?: string) => {
    const root = new Node(), sides = { ideal: sideOf(batting, 'ideal', { ...video(), name }), self: sideOf(batting, 'self', lunge.self) }
    sides.ideal.analysis.notes.push('一言')
    renderResults(root as unknown as HTMLElement, batting, sides, batting.compare(sides.ideal.analysis, sides.self.analysis), [], () => {}, () => {})
    const inside = (what: unknown): Node[] => (what instanceof Node ? [what, ...what.all.flatMap(inside)] : [])
    return { text: read(root), spoken: inside(root).map(n => n['aria-label']).filter(Boolean).join() }
  }
  const { text, spoken } = words('大谷選手')
  for (const part of ['大谷選手との一致度', '大谷選手自分差', '大谷選手一言']) assert.ok(text.includes(part), part)
  assert.ok(spoken.includes(' 大谷選手') && !spoken.includes('お手本'))
  for (const none of [undefined, '']) assert.ok(words(none).text.includes('お手本との一致度') && words(none).text.includes('お手本自分差'))
})
