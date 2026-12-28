import assert from 'node:assert/strict'
import { test } from 'node:test'
import { relTime } from '../src/core/sync.ts'
import { batting } from '../src/sports/batting/index.ts'
import type { Clip, Side, Track } from '../src/types.ts'
import { createPanes } from '../src/ui/panes.ts'
import { createPlayer } from '../src/ui/player.ts'
import type { OverlayOptions } from '../src/view/overlay.ts'
import { stretched, thinned } from './helpers.ts'

/** Just enough of a page to press the player's buttons. Every canvas is 0 pixels wide, so nothing is painted. */
class Node {
  [key: string]: unknown
  clientWidth = 0
  text: unknown
  style = {}
  classList = { toggle() {} }
  append(...children: unknown[]) { this.text = children[0] }
  replaceChildren() {}
  observe() {}
  setAttribute(name: string, value: string) { this[name] = value }
  querySelector() { return new Node() }
}
const page = new Map<string, Node>(), made: Node[] = [], frames: ((now: number) => void)[] = []
const $ = (id: string) => page.get(id) ?? page.set(id, new Node()).get(id)!
const create = () => made[made.push(new Node()) - 1]
Object.assign(globalThis, {
  document: { getElementById: $, createElement: create, createElementNS: create },
  addEventListener() {}, IntersectionObserver: Node, ResizeObserver: Node,
  requestAnimationFrame: (f: (now: number) => void) => frames.push(f),
})
const press = (id: string) => ($(id).onclick as () => void)()

const when = { ideal: '', self: '' }
const none = () => {}
const panes = createPanes(new Node() as unknown as HTMLElement, batting, { onFiles: none, onName: none, onFlip: none, onAnchor: none, onRetake: none, onCancel: none })
const player = createPlayer(batting, panes.canvases, {} as OverlayOptions, (role, text, free) => {
  when[role] = text
  panes.frame(role, text, free)
})

const side = (role: Side['role'], track: Track): Side => ({ role, name: role, track, flip: false, clip: {} as Clip, analysis: batting.analyze(track) })
/** Both pictures as frames from contact, the way "このコマをインパクトに" counts them. */
function open(ideal: Track, self: Track) {
  const sides = { ideal: side('ideal', ideal), self: side('self', self) }
  player.show(sides)
  const off = (role: Side['role']) => player.frame(role) - sides[role].analysis.phases.contact
  return { sides, now: () => [off('ideal'), off('self')] }
}
/** What one refresh of the screen leaves on the page: the phase that is lit, and the time of each side while they differ. */
function shown() {
  frames.splice(0).forEach(f => f(performance.now()))
  return [made.filter(n => n['aria-pressed'] === 'true' && batting.phases.some(p => p.label === n.text)).map(n => n.text).join(), when.ideal, when.self]
}

/** What stands in a pane: which of −1, +1 and "このコマをインパクトに" are off, and why. */
function tune(role: Side['role'] = 'self') {
  shown()
  const off = ['−1コマ', '＋1コマ', 'このコマをインパクトに'].map(text => made.filter(n => n.text === text)[role === 'ideal' ? 0 : 1].disabled)
  return [...off, made.find(n => n.id === `why-${role}`)!.textContent]
}

const [lunge, door, bob] = batting.demos, ideal = lunge.ideal().track, self = lunge.self().track

test('from a phase both sides step on from their own moment of it', () => {
  const { now } = open(ideal, self)
  player.jump('stance')
  assert.deepEqual(now(), [-72, -78])
  assert.deepEqual(shown(), ['構え', '−0.60秒', '−0.78秒'])
  assert.equal($('seek')['aria-valuetext'], 'インパクトの0.60秒前')
  press('next')
  assert.deepEqual(now(), [-71, -77])
  assert.deepEqual(shown(), ['', '−0.59秒', '−0.77秒'])
  press('back')
  assert.deepEqual(now(), [-72, -78])
  assert.deepEqual(shown(), ['構え', '−0.60秒', '−0.78秒'])
  press('back')
  assert.deepEqual(now(), [-73, -79])
  player.jump('stance')
  assert.deepEqual(now(), [-72, -78])
  // From landing each needs its own number of steps to contact. Two batters who need the same reach it with the same press.
  player.jump('stride')
  assert.deepEqual(now(), [-20, -22])
  const same = open(door.self().track, bob.self().track)
  player.jump('stride')
  for (let n = 0; n < 22; n++) press('next')
  assert.deepEqual(same.now(), [0, 0])
  assert.deepEqual(shown(), ['インパクト', '0.00秒', '0.00秒'])
})

test('no step from any phase turns a side around or leaves it standing', () => {
  // Stance lies before the start of the timeline, and a camera that leaves out pictures.
  const slow = stretched(self, 1.5) as Track, gaps = thinned(self, 0.3) as Track
  for (const demo of batting.demos) {
    for (const [a, b] of [[demo.ideal().track, demo.self().track], [demo.ideal().track, slow], [slow, demo.self().track], [demo.ideal().track, gaps], [gaps, demo.self().track]]) {
      const { sides, now } = open(a, b)
      const steps = [sides.ideal.analysis.step, sides.self.analysis.step], finer = steps[0] < steps[1] ? 0 : 1
      for (const { id } of batting.phases) {
        // From contact on the common time counts, and what the camera left out holds one side still.
        if (id === batting.anchor && [a, b].includes(gaps)) continue
        for (const [key, way] of [['next', 1], ['back', -1]] as const) {
          player.jump(id)
          const start = now()
          for (let n = 1; n <= 5; n++) {
            const before = now()
            press(key)
            const moved = now().map((v, i) => (v - before[i]) * way)
            assert.ok(moved[finer] >= 1 && moved[1 - finer] === 1, `${demo.id} ${id} ${key} ${n}: ${moved}`)
          }
          const apart = (now()[finer] - start[finer]) * way * steps[finer] - 5 * steps[1 - finer]
          assert.ok(Math.abs(apart) <= steps[finer] / 2 + 1e-9, `${demo.id} ${id} ${key}: the sides drift apart`)
          for (let n = 0; n < 5; n++) press(way > 0 ? 'back' : 'next')
          assert.deepEqual(now(), start, `${demo.id} ${id}: there and back`)
        }
      }
    }
  }
})

test('playing and contact bring both sides back to the common time', () => {
  const { sides, now } = open(ideal, self)
  const apart = () => relTime(sides.self.track, sides.self.analysis.phases.contact, player.frame('self')) - relTime(sides.ideal.track, sides.ideal.analysis.phases.contact, player.frame('ideal'))
  player.jump('stance')
  press('next')
  assert.ok(Math.abs(apart() + 0.18) < 0.005)
  press('play')
  press('play')
  assert.ok(Math.abs(apart()) < 0.01)
  assert.deepEqual(shown(), ['', '', ''])
  player.jump('stride')
  press('next')
  player.jump('contact')
  press('next')
  press('back')
  assert.deepEqual(now(), [0, 0])
  assert.deepEqual(shown(), ['インパクト', '', ''])
})

test('stepping ends with the footage and turns back at once', () => {
  const { sides, now } = open(ideal, self)
  player.jump('stance')
  for (let n = 0; n < 500; n++) press('back')
  assert.deepEqual(now(), [-138, -135])
  press('next')
  assert.deepEqual(now(), [-138, -134])
  // Moving contact by hand moves the phases as well.
  for (const s of [sides.ideal, sides.self]) s.analysis.phases.stance -= 20
  for (let n = 0; n < 30; n++) press('next')
  assert.equal(now()[1], -124)
})

test('the first and the last frame are not offered as contact, and every other one is taken as it is', () => {
  const why = '最初と最後のコマは選べません', { sides, now } = open(ideal, self), last = self.frames.length - 1
  const show = (contact?: number) => {
    sides.self = { ...sides.self, analysis: batting.analyze(self, contact) }
    for (const s of [sides.ideal, sides.self]) panes.show(s, false)
    player.show(sides)
  }
  show()
  player.jump('stance')
  assert.deepEqual(tune(), [false, false, false, ''])
  for (const [phase, key, back, end] of [['stance', 'back', 'next', -135], ['follow', 'next', 'back', 75]] as const) {
    player.jump(phase)
    while (now()[1] !== end) press(key)
    assert.deepEqual(tune(), [false, false, true, why])
    press(back)
    assert.deepEqual(tune(), [false, false, false, ''])
  }
  // One frame further in, the step that would lead to the end is off as well.
  for (const [contact, off] of [[1, [true, false, false, why]], [last - 1, [false, true, false, why]]] as const) {
    show(contact)
    player.jump('contact')
    assert.deepEqual(tune(), off)
  }
  // A clip that starts late holds its first frame for as long as the common time is before it.
  const late = { ...ideal, frames: ideal.frames.slice(80) }
  sides.ideal = side('ideal', late)
  show()
  $('seek').value = -0.8
  ;($('seek').oninput as () => void)()
  assert.deepEqual([tune('ideal'), tune()], [[false, false, true, why], [false, false, false, '']])
  sides.ideal = { ...sides.ideal, analysis: batting.analyze(late, 1) }
  show()
  player.jump('contact')
  assert.deepEqual(tune('ideal'), [true, false, false, why])
  for (let i = 1; i < last; i++) assert.equal(batting.analyze(self, i).phases.contact, i)
})
