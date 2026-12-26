import { match } from './core/score.ts'
import { mirror } from './core/landmarks.ts'
import { inside } from './core/sync.ts'
import { MediaError, openVideo, type FileClip } from './media/video.ts'
import { goOffline } from './offline.ts'
import { sports } from './sports/index.ts'
import type { Advice, Clip, Metric, Side } from './types.ts'
import { reportDialog, retakeDialog } from './ui/dialogs.ts'
import { $, el, phaseLabel, press } from './ui/dom.ts'
import { layerControls, overlayControls } from './ui/overlay-controls.ts'
import { createPanes } from './ui/panes.ts'
import { createPlayer, type Sides, type View } from './ui/player.ts'
import { renderResults } from './ui/results.ts'
import type { OverlayOptions } from './view/overlay.ts'
import { renderReport } from './view/report.ts'

type Role = Side['role']
/** One side before analysis: what a person can change about it. */
interface Slot { clip: Clip; flip: boolean; anchor?: number }
type Pair = Record<Role, Slot>

const sport = sports[0]
const MINE = 'mine'
const query = new URLSearchParams(location.search)
const options: OverlayOptions = { layers: { picture: true, bones: true, trace: true, headLine: true }, mix: 0.5, dx: 0, dy: 0, zoom: 1 }

const pairs = new Map<string, Pair>()
let shown = ''
let sides: Sides
/** The side that was mirrored without being asked, until the page shows it. */
let turned: Role | null = null
let metrics: Metric[]
let advice: Advice[]

const panes = createPanes($('panes'), sport, {
  onFiles: (role, files) => {
    const video = files.slice(0, 2)
    if (video[0]) take(role, video[0])
    if (video[1]) take(role === 'ideal' ? 'self' : 'ideal', video[1])
  },
  onFlip: role => change(role, slot => (slot.flip = !slot.flip)),
  onAnchor: (role, by) => {
    const { track, analysis } = sides[role], { dir } = analysis.facing
    const at = by === 'here' ? player.frame(role) : by === 'auto' ? undefined : analysis.phases[sport.anchor] + by
    // The buttons are off there, but a press may come before they are painted.
    if (at !== undefined && !inside(track, at)) return
    change(role, slot => (slot.anchor = at))
    // Around the right moment the swing may turn out to go the other way.
    if (sides[role].analysis.facing.dir !== dir) change(role, () => faceSameWay(pairs.get(shown)!, role))
    if (by === 'here') player.jump(sport.anchor)
  },
  onRetake: role => {
    const clip = sides[role].clip as FileClip
    retakeDialog(clip, phaseLabel(sport, sport.anchor), (at, slow) => take(role, clip.file, { at, slow }))
  },
  onCancel: role => {
    jobs[role]?.abort()
    // Its turn may only come much later, so the pane does not wait for it.
    delete jobs[role]
    panes.progress(role, null)
  },
})
const player = createPlayer(sport, panes.canvases, options, panes.frame)
const tabs = new Map([...sport.demos, { id: MINE, label: '自分の動画' }].map(({ id, label }) => [id, el('button', { type: 'button', onclick: () => open(id, true) }, label)]))

function side(role: Role, { clip, flip, anchor }: Slot): Side {
  const track = flip ? mirror(clip.track) : clip.track
  return { role, clip, flip, track, analysis: sport.analyze(track, anchor) }
}

/** Everything on the page follows from the two slots. */
function refresh() {
  const pair = pairs.get(shown)!
  sides = { ideal: side('ideal', pair.ideal), self: side('self', pair.self) }
  metrics = sport.compare(sides.ideal.analysis, sides.self.analysis)
  advice = sport.advise(metrics)
  for (const s of [sides.ideal, sides.self]) panes.show(s, s.role === turned)
  turned = null
  player.show(sides)
  renderResults($('result'), sport, sides, metrics, advice, look, report)
}

function change(role: Role, edit: (slot: Slot) => void) {
  edit(pairs.get(shown)![role])
  refresh()
}

/** Athletes who face opposite ways cannot be compared, so one is turned: the new one, unless the other already was mirrored. Two swings filmed from the same side both stay as filmed. */
function faceSameWay(pair: Pair, role: Role) {
  const dir = (r: Role) => side(r, pair[r]).analysis.facing.dir
  if (dir('ideal') === dir('self')) return
  const other = pair[role === 'ideal' ? 'self' : 'ideal']
  if (other.flip) other.flip = false
  else {
    pair[role].flip = !pair[role].flip
    turned = role
  }
}

function open(id: string, play: boolean) {
  const demo = sport.demos.find(d => d.id === id)
  if (demo && !pairs.has(id)) pairs.set(id, { ideal: { clip: demo.ideal(), flip: false }, self: { clip: demo.self(), flip: false } })
  shown = id
  remember('demo', demo ? id : null)
  tabs.get(MINE)!.hidden = !pairs.has(MINE)
  for (const [key, tab] of tabs) press(tab, key === id)
  // A shift made by hand belongs to the pair it was made for.
  $('panes').querySelector<HTMLButtonElement>('.shift .plain')!.click()
  refresh()
  player.restart(play)
}

const jobs: Partial<Record<Role, AbortController>> = {}
let turn: Promise<unknown> = Promise.resolve()
let waiting = 0

/** Files are analysed one after the other: the pose model exists once. */
function take(role: Role, file: File, at: { at?: number; slow?: number } = {}) {
  jobs[role]?.abort()
  const job = (jobs[role] = new AbortController())
  const { signal } = job
  panes.progress(role, 0, waiting++ ? 'wait' : 'model')
  player.pause()
  // The analysis needs the memory more than the painted batters of the demos do.
  for (const pair of pairs.values()) for (const { clip } of [pair.ideal, pair.self]) if (!('file' in clip)) clip.close()
  turn = turn.then(async () => {
    try {
      signal.throwIfAborted()
      const clip = await openVideo(file, sport, { ...at, signal, onProgress: (share, step) => jobs[role] === job && panes.progress(role, share, step) })
      if (signal.aborted) clip.close()
      signal.throwIfAborted()
      const base = pairs.get(MINE) ?? { ideal: { clip: sport.demos[0].ideal(true), flip: false }, self: pairs.get(shown)!.self }
      const old = pairs.get(MINE)?.[role].clip
      // Copies, so that mirroring or tuning here leaves the demo it came from alone.
      const pair: Pair = { ideal: { ...base.ideal }, self: { ...base.self }, [role]: { clip, flip: false } }
      pairs.set(MINE, pair)
      faceSameWay(pair, role)
      panes.progress(role, null)
      // The next file needs the computer for itself. `waiting` still counts this one.
      open(MINE, waiting < 2)
      if (old && old !== clip) old.close()
    } catch (e) {
      // Stopped, or another file took its place.
      if (jobs[role] !== job) return
      if (!(e instanceof MediaError)) console.error(e)
      // The overlay hides both panes, and the message with them.
      setView('side')
      panes.fail(role, e instanceof MediaError ? e.message : '解析の途中で止まりました。もう一度お試しください。')
    } finally {
      waiting--
    }
  })
}

function look(phase: string) {
  player.jump(phase)
  document.querySelector('.stage')!.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

async function report() {
  const canvas = el('canvas')
  await Promise.all(['600 20px "SM Num"', '400 20px "SM JP"', '700 20px "SM JP"'].map(f => document.fonts.load(f)))
  const date = new Date()
  await renderReport(canvas, { sport, ideal: sides.ideal, self: sides.self, metrics, match: match(metrics), advice, date })
  canvas.toBlob(blob => blob && reportDialog(blob, `swingmirror-${date.toLocaleDateString('sv')}.png`))
}

function remember(key: string, value: string | null) {
  if (value) query.set(key, value)
  else query.delete(key)
  history.replaceState(null, '', query.size ? `?${query}` : location.pathname)
}

function setView(view: View) {
  if (view === 'overlay') tune(false)
  document.body.dataset.view = view
  for (const b of $('view').querySelectorAll('button')) press(b, b.dataset.view === view)
  remember('view', view === 'side' ? null : view)
  player.setView(view)
}

function tune(on: boolean) {
  document.body.classList.toggle('tuning', on)
  press($('tune'), on)
}

$('layers').append(...layerControls(options, sport.traceLabel, player.paint))
$('panes').querySelector('.both')!.append(overlayControls(options, player.paint))
for (const b of $('view').querySelectorAll('button')) b.onclick = () => setView(b.dataset.view as View)
$('sets').append(...tabs.values())
$('tune').onclick = () => {
  const on = !document.body.classList.contains('tuning')
  tune(on)
  if (on) {
    setView('side')
    player.jump(sport.anchor)
  }
}

const wanted = query.get('demo')
open(sport.demos.find(d => d.id === wanted)?.id ?? sport.demos[0].id, !matchMedia('(prefers-reduced-motion: reduce)').matches)
setView(query.get('view') === 'overlay' ? 'overlay' : 'side')
document.fonts.ready.then(player.paint)
goOffline(() => waiting > 0 || pairs.has(MINE))
