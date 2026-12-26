import { covers, frameAt, relTime } from '../core/sync.ts'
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

export function createPlayer(sport: Sport, surfaces: Surfaces, options: OverlayOptions, onWhen: (role: Role, text: string) => void) {
  const [from, to] = sport.window
  const zero = phaseLabel(sport, sport.anchor)
  const time = $('time'), seek = $<HTMLInputElement>('seek')
  const phases = new Map(sport.phases.map(p => [p.id, el('button', { type: 'button', onclick: () => jump(p.id) }, p.label)]))
  const speeds = new Map(SPEEDS.map(s => [s, el('button', { type: 'button', onclick: () => setSpeed(s) }, `${s === 1 ? '1.0' : s}x`)]))
  let sides: Sides
  let view: View = 'side'
  let t = from
  let speed = 0.25
  let loop = true
  let playing = false
  /** While a phase is held, each side shows its own moment of that phase instead of the common time. */
  let hold: string | null = null
  let last = 0
  let queued = 0
  /** What the pictures show, and whether something other than the time has changed since they were painted. */
  let painted = ''
  let stale = true
  /** On a phone the results lie below the pictures, and whoever reads them does not see the pictures. */
  let seen = true

  const anchor = (s: Side) => s.analysis.phases[sport.anchor]
  const frame = (role: Role) => (hold ? sides[role].analysis.phases[hold] : frameAt(sides[role].track, anchor(sides[role]), t))

  function pictures(shown: (s: Side) => boolean) {
    const { ideal, self } = sides
    if (view === 'side') {
      for (const s of [ideal, self]) {
        const c = surface(surfaces[s.role])
        if (c) drawPanel(c.ctx, { x: 0, y: 0, w: c.w, h: c.h }, s, frame(s.role), options.layers, sport, shown(s))
      }
    } else {
      const c = surface(surfaces.both)
      if (c) drawOverlay(c.ctx, { x: 0, y: 0, w: c.w, h: c.h }, ideal, self, frame('ideal'), frame('self'), options, sport)
    }
  }

  function paint() {
    const { ideal, self } = sides
    const shown = (s: Side) => hold !== null || covers(s.track, anchor(s), t)
    const now = [ideal, self].map(s => `${frame(s.role)} ${shown(s)}`).join()
    // Played slowly, the same frames stay on for several refreshes of the screen.
    if (seen && (stale || now !== painted)) pictures(shown)
    painted = now
    stale = false
    const bar = surface(time.querySelector('canvas')!)
    if (bar) drawTimeline(bar.ctx, bar.w, bar.h, sport, ideal, self, t, hold)
    seek.value = String(t)
    seek.setAttribute('aria-valuetext', Math.abs(t) < 0.005 ? zero : `${zero}の${Math.abs(t).toFixed(2)}秒${t < 0 ? '前' : '後'}`)
    for (const s of [ideal, self]) onWhen(s.role, hold && hold !== sport.anchor ? `${signed(relTime(s.track, anchor(s), frame(s.role)))}秒` : '')
    const here = hold ?? (Math.abs(t) < 1e-6 && !playing ? sport.anchor : null)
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
    t = Math.min(to, Math.max(from, rel))
  }

  /** One frame of the slower footage, so that every press moves both pictures. Steps always land on 0.00. */
  function step(count: number) {
    const gap = (s: Side) => (s.track.frames[s.track.frames.length - 1].t - s.track.frames[0].t) / (s.track.frames.length - 1)
    const size = Math.max(gap(sides.ideal), gap(sides.self))
    go((Math.round(t / size) + count) * size)
  }

  function jump(id: string) {
    go(relTime(sides.ideal.track, anchor(sides.ideal), sides.ideal.analysis.phases[id]))
    if (id === sport.anchor) t = 0
    else hold = id
  }

  $('phases').append(...phases.values())
  $('speed').append(...speeds.values())
  setSpeed(speed)
  Object.assign(seek, { min: from, max: to })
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
