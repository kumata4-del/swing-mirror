import { covers, frameAt, inside, relTime } from '../core/sync.ts'
import type { Ctx, Side, Sport } from '../types.ts'
import { drawOverlay, type OverlayOptions } from '../view/overlay.ts'
import { drawPanel } from '../view/panel.ts'
import { $, el, icon, phaseLabel, press, signed } from './dom.ts'
import { drawTimeline } from './timeline.ts'

type Role = Side['role']
export type Sides = Record<Role, Side>
export type View = 'side' | 'overlay'

const SPEEDS = [0.1, 0.25, 0.5, 1]

interface Surfaces { ideal: HTMLCanvasElement; self: HTMLCanvasElement; both: HTMLCanvasElement }

/** The canvas at the size it is shown, ready to draw in CSS pixels. */
function surface(canvas: HTMLCanvasElement): { ctx: Ctx; w: number; h: number } | null {
  const { clientWidth: w, clientHeight: h } = canvas
  if (!w || !h) return null
  const ratio = Math.min(devicePixelRatio, 2)
  const width = Math.round(w * ratio), height = Math.round(h * ratio)
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(width / w, 0, 0, height / h, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return { ctx, w, h }
}

export function createPlayer(sport: Sport, surfaces: Surfaces, options: OverlayOptions, onFrame: (role: Role, when: string, free: boolean) => void) {
  let from = 0, to = 0, zero = ''
  const time = $('time'), seek = $<HTMLInputElement>('seek')
  let phases = new Map<string, HTMLButtonElement>()
  const speeds = new Map(SPEEDS.map(s => [s, el('button', { type: 'button', onclick: () => setSpeed(s) }, `${s === 1 ? '1.0' : s}x`)]))
  let sides: Sides
  let view: View = 'side'
  let t = 0
  let speed = 0.25
  let loop = true
  let playing = false
  /** While a phase is held, each side shows its own moment of that phase instead of the common time. */
  let hold: string | null = null
  /** Steps taken since. Each side goes on from its own moment, counted in frames, so that none can turn around or stand still. */
  let away = 0
  let last = 0
  let queued = 0
  /** What the pictures show, and whether something other than the time has changed since they were painted. */
  let painted = ''
  let stale = true
  /** On a phone the results lie below the pictures, and whoever reads them does not see the pictures. */
  let seen = true

  const anchor = (s: Side) => s.analysis.phases[sport.anchor]
  /** One frame of the slower footage, so that every press moves both pictures. */
  const size = () => Math.max(sides.ideal.analysis.step, sides.self.analysis.step)
  /** The frame of a held side. Past the ends of the footage there is none. */
  const held = (s: Side) => s.analysis.phases[hold!] + Math.round((away * size()) / s.analysis.step)
  const covered = (s: Side) => (hold ? held(s) in s.track.frames : covers(s.track, anchor(s), t))
  const frame = (role: Role) => {
    const s = sides[role]
    return hold ? Math.min(s.track.frames.length - 1, Math.max(0, held(s))) : frameAt(s.track, anchor(s), t)
  }
  const at = (s: Side) => (hold ? relTime(s.track, anchor(s), frame(s.role)) : t)
  const within = (rel: number) => Math.min(to, Math.max(from, rel))

  function pictures() {
    const { ideal, self } = sides
    if (view === 'side') {
      for (const s of [ideal, self]) {
        const c = surface(surfaces[s.role])
        if (c) drawPanel(c.ctx, { x: 0, y: 0, w: c.w, h: c.h }, s, frame(s.role), options.layers, sport, covered(s))
      }
    } else {
      const c = surface(surfaces.both)
      if (c) drawOverlay(c.ctx, { x: 0, y: 0, w: c.w, h: c.h }, ideal, self, frame('ideal'), frame('self'), options, sport)
    }
  }

  function paint() {
    const { ideal, self } = sides
    const now = [ideal, self].map(s => `${frame(s.role)} ${covered(s)}`).join()
    // Played slowly, the same frames stay on for several refreshes of the screen.
    if (seen && (stale || now !== painted)) pictures()
    painted = now
    stale = false
    const bar = surface(time.querySelector('canvas')!)
    const main = at(ideal)
    if (bar) drawTimeline(bar.ctx, bar.w, bar.h, sport, ideal, self, [main, at(self)])
    seek.value = String(main)
    seek.setAttribute('aria-valuetext', Math.abs(main) < 0.005 ? zero : `${zero}の${Math.abs(main).toFixed(2)}秒${main < 0 ? '前' : '後'}`)
    for (const s of [ideal, self]) onFrame(s.role, hold ? `${signed(at(s))}秒` : '', inside(s.track, frame(s.role)))
    const here = hold && !away ? hold : !playing && [main, at(self)].every(v => Math.abs(v) < 1e-6) && sport.anchor
    for (const [id, button] of phases) press(button, id === here)
  }

  function tick(now: number) {
    queued = 0
    if (playing) {
      t += Math.min(0.1, (now - last) / 1000) * speed
      last = now
      if (t >= to) {
        if (loop) t = from
        else { t = to; setPlaying(false) }
      }
    }
    paint()
    if (playing) queued ||= requestAnimationFrame(tick)
  }

  function request() {
    stale = true
    queued ||= requestAnimationFrame(tick)
  }

  function setPlaying(on: boolean) {
    playing = on
    $('play').replaceChildren(icon(on ? 'pause' : 'play'))
    $('play').setAttribute('aria-label', on ? '一時停止' : '再生')
    if (!on) return request()
    // The common time goes on from what the ideal shows.
    t = within(at(sides.ideal))
    hold = null
    if (t >= to - 1e-6) t = from
    last = performance.now()
    request()
  }

  function setSpeed(next: number) {
    speed = next
    for (const [value, button] of speeds) press(button, value === speed)
  }

  function go(rel: number) {
    setPlaying(false)
    hold = null
    t = within(rel)
  }

  /** In the common time steps always land on 0.00. */
  function step(count: number) {
    if (!hold) return go((Math.round(t / size()) + count) * size())
    const any = () => covered(sides.ideal) || covered(sides.self), before = any()
    away += count
    // Not further than the footage. A contact moved by hand may have left it already, and then every way leads back.
    if (before && !any()) away -= count
    request()
  }

  function jump(id: string) {
    go(0)
    if (id === sport.anchor) return
    hold = id
    away = 0
  }

  /** The buttons and the timeline for that sport. Its first two sides have to follow at once. */
  function use(next: Sport) {
    sport = next
    ;[from, to] = sport.window
    zero = phaseLabel(sport, sport.anchor)
    phases = new Map(sport.phases.map(p => [p.id, el('button', { type: 'button', onclick: () => jump(p.id) }, p.label)]))
    $('phases').replaceChildren(...phases.values())
    Object.assign(seek, { min: from, max: to })
    hold = null
    t = from
  }

  use(sport)
  $('speed').append(...speeds.values())
  setSpeed(speed)
  seek.oninput = () => go(Number(seek.value))
  $('play').onclick = () => setPlaying(!playing)
  $('back').onclick = () => step(-1)
  $('next').onclick = () => step(1)
  $('loop').onclick = () => press($('loop'), (loop = !loop))

  // A range input can only be grabbed by its thumb on iOS, so the whole bar listens instead.
  const scrub = (e: PointerEvent) => {
    const box = time.getBoundingClientRect()
    go(from + ((e.clientX - box.left) / box.width) * (to - from))
  }
  // A finger may only want to scroll the page: it counts once it moves sideways or lifts.
  let touch: PointerEvent | null = null
  time.onpointerdown = e => {
    time.setPointerCapture(e.pointerId)
    touch = e.pointerType === 'touch' ? e : null
    if (!touch) scrub(e)
  }
  time.onpointermove = e => {
    if (!time.hasPointerCapture(e.pointerId) || (touch && Math.abs(e.clientX - touch.clientX) <= Math.max(6, Math.abs(e.clientY - touch.clientY)))) return
    touch = null
    scrub(e)
  }
  time.onpointerup = e => {
    if (touch) scrub(e)
    touch = null
  }
  time.onpointercancel = () => (touch = null)

  addEventListener('keydown', e => {
    const target = e.target as HTMLElement
    if (e.ctrlKey || e.metaKey || e.altKey || (target.closest('input, select, dialog') && !(e.key === ' ' && target === seek))) return
    const nth = Number(e.key)
    if (e.key === ' ' && !target.closest('button, a')) setPlaying(!playing)
    else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === 'ArrowRight') step(1)
    else if (nth >= 1 && nth <= sport.phases.length) jump(sport.phases[nth - 1].id)
    else return
    e.preventDefault()
  })
  // A control pressed with the mouse gives the keys back to the player. Later, because a label or a closing dialog moves the focus after the click.
  addEventListener('click', e => { if (e.detail) setTimeout(() => (document.activeElement as HTMLElement).closest<HTMLElement>('button, [type=checkbox]')?.blur()) })
  new IntersectionObserver(all => {
    seen = all[all.length - 1].isIntersecting
    request()
  }).observe($('panes'))
  const sizes = new ResizeObserver(request)
  for (const canvas of [surfaces.ideal, surfaces.self, surfaces.both, time]) sizes.observe(canvas)

  return {
    use,
    show(next: Sides) {
      sides = next
      sides.ideal.clip.onload = sides.self.clip.onload = request
      request()
    },
    setView(next: View) {
      view = next
      request()
    },
    restart(play: boolean) {
      hold = null
      t = play ? from : 0
      setPlaying(play)
    },
    paint: request,
    pause: () => setPlaying(false),
    frame,
    jump,
  }
}
