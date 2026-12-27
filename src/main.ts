import { match } from './core/score.ts'
import { inside } from './core/sync.ts'
import * as library from './media/library.ts'
import { MediaError, openVideo, type FileClip } from './media/video.ts'
import { goOffline } from './offline.ts'
import { faceSameWay, filmed, NAME, replace, sideOf, type Pair, type Role, type Slot } from './pair.ts'
import { sports } from './sports/index.ts'
import type { Advice, Metric } from './types.ts'
import { removeDialog, reportDialog, retakeDialog } from './ui/dialogs.ts'
import { $, el, phaseLabel, press } from './ui/dom.ts'
import { layerControls, overlayControls } from './ui/overlay-controls.ts'
import { createPanes } from './ui/panes.ts'
import { createPlayer, type Sides, type View } from './ui/player.ts'
import { renderResults } from './ui/results.ts'
import { createShelf, portrait } from './ui/shelf.ts'
import type { OverlayOptions } from './view/overlay.ts'
import { renderReport } from './view/report.ts'

const sport = sports[0]
const MINE = 'mine'
const query = new URLSearchParams(location.search)
const options: OverlayOptions = { layers: { picture: true, bones: true, tool: true, trace: true, headLine: true }, mix: 0.5, dx: 0, dy: 0, zoom: 1 }

const pairs = new Map<string, Pair>()
let shown = ''
let sides: Sides
/** The side that was mirrored without being asked, until the page shows it. */
let turned: Role | null = null
let metrics: Metric[]
let advice: Advice[]
let models: library.Model[] = []

const panes = createPanes($('panes'), sport, {
  onFiles: (role, files) => {
    const video = files.slice(0, 2)
    if (video[0]) take(role, video[0])
    if (video[1]) take(role === 'ideal' ? 'self' : 'ideal', video[1])
  },
  onName: (name, done) => {
    const { ideal } = pairs.get(shown)!
    // Everything has the name by its last letter. To write it again would take away the button whose press ended the change.
    if (done) return void update(ideal)
    ideal.name = name
    sides.ideal.name = name || NAME.ideal
    tell()
  },
  onFlip: role => change(role, slot => (slot.flip = !slot.flip)),
  onAnchor: (role, by) => {
    const { track, analysis } = sides[role], { dir } = analysis.facing
    const at = by === 'here' ? player.frame(role) : by === 'auto' ? undefined : analysis.phases[sport.anchor] + by
    // The buttons are off there, but a press may come before they are painted.
    if (at !== undefined && !inside(track, at)) return
    change(role, slot => (slot.anchor = at))
    // Around the right moment the swing may turn out to go the other way.
    if (sides[role].analysis.facing.dir !== dir) change(role, () => (turned = faceSameWay(sport, pairs.get(shown)!, role)))
    if (by === 'here') player.jump(sport.anchor)
    update(pairs.get(shown)![role])
  },
  onRetake: role => {
    const slot = pairs.get(shown)![role], clip = slot.clip as FileClip
    retakeDialog(clip, phaseLabel(sport, sport.anchor), (at, slow) => take(role, clip.file, { at, slow }, slot))
  },
  onCancel: stop,
})
const player = createPlayer(sport, panes.canvases, options, panes.frame)
const shelf = createShelf({
  onPick: pick,
  onSave: () => keep(),
  onRemove: model => removeDialog(model.name || '名前のない見本', () => remove(model)),
})
const tabs = new Map([...sport.demos, { id: MINE, label: '選んだ動画' }].map(({ id, label }) => [id, el('button', { type: 'button', onclick: () => open(id, true) }, label)]))

/** Everything on the page follows from the two slots. */
function refresh() {
  const pair = pairs.get(shown)!
  sides = { ideal: sideOf(sport, 'ideal', pair.ideal), self: sideOf(sport, 'self', pair.self) }
  metrics = sport.compare(sides.ideal.analysis, sides.self.analysis)
  advice = sport.advise(metrics)
  for (const s of [sides.ideal, sides.self]) panes.show(s, s.role === turned)
  turned = null
  player.show(sides)
  tell()
}

/** Everything that calls the ideal by its name. */
function tell() {
  $('panes').querySelector('.mix .ideal')!.textContent = sides.ideal.name
  renderResults($('result'), sport, sides, metrics, named(), look, report)
  shelve()
}

/** The numbers in the advice are those of an athlete people know by name. */
const named = () => advice.map(a => ({ ...a, gap: a.gap.replace(NAME.ideal, () => sides.ideal.name) }))

function change(role: Role, edit: (slot: Slot) => void) {
  edit(pairs.get(shown)![role])
  refresh()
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

/** Ends what one side is waiting for. */
function stop(role: Role) {
  jobs[role]?.abort()
  // Its turn may only come much later, so the pane does not wait for it.
  delete jobs[role]
  panes.progress(role, null)
}

/** Puts a swing into one side of the person's own pair. */
function put(role: Role, slot: Slot, play: boolean) {
  const before = pairs.get(MINE), pair = replace(sport, before, pairs.get(shown)!, role, slot)
  turned = faceSameWay(sport, pair, role)
  pairs.set(MINE, pair)
  open(MINE, play)
  const old = before?.[role].clip
  if (old && old !== slot.clip) old.close()
}

/** Files are analysed one after the other: the pose model exists once. A retake goes on under the name and in the place of the slot it came from. */
function take(role: Role, file: File, at: { at?: number; slow?: number } = {}, from?: Slot) {
  stop(role)
  const job = (jobs[role] = new AbortController())
  const { signal } = job
  // Only side by side there is room to see how far it is.
  setView('side')
  shelf.say(null)
  panes.progress(role, 0, waiting++ ? 'wait' : 'model')
  player.pause()
  // The analysis needs the memory more than the painted batters of the demos do.
  for (const pair of pairs.values()) for (const slot of [pair.ideal, pair.self]) if (!filmed(slot)) slot.clip.close()
  turn = turn.then(async () => {
    try {
      signal.throwIfAborted()
      const clip = await openVideo(file, sport, { ...at, signal, onProgress: (share, step) => jobs[role] === job && panes.progress(role, share, step) })
      if (signal.aborted) clip.close()
      signal.throwIfAborted()
      panes.progress(role, null)
      // The next file needs the computer for itself. `waiting` still counts this one.
      put(role, { clip, flip: false, name: from?.name }, waiting < 2)
      if (from?.id) keep(from.id)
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

/** One of the kept ideals, or the built-in one, takes the place of the present ideal. The last press counts. */
async function pick(id: number | null) {
  stop('ideal')
  if (id === present()) return
  const job = (jobs.ideal = new AbortController())
  shelf.say(null)
  try {
    const slot = id === null ? { clip: sport.demos[0].ideal(true) } : { ...(await library.open(id)), id }
    if (jobs.ideal !== job) return slot.clip.close()
    put('ideal', { ...slot, flip: false }, !waiting)
  } catch (e) {
    if (jobs.ideal === job) complain(e)
    relist().catch(() => {})
  }
}

/** Keeps the ideal on show in this browser, after a retake in its old place. It has that place only once it is in it, or a change would go to the footage before. */
async function keep(id?: number) {
  const slot = pairs.get(MINE)!.ideal, { name = '', anchor } = slot
  shelf.saving(true)
  try {
    slot.id = await library.save({ id, name, anchor, face: await portrait(sides.ideal, sport) }, slot.clip as FileClip)
    // It may have got its name while it was being written.
    await update(slot)
    shelf.say(`${slot.name || 'この見本'}をマイ見本に保存しました。次からはワンタップです。`)
  } catch (e) {
    complain(e)
  } finally {
    shelf.saving(false)
  }
}

/** What a person changes about a kept ideal is kept as well. */
async function update({ id, name = '', anchor }: Slot) {
  if (!id) return
  try {
    await library.change(id, { name, anchor })
    await relist()
  } catch (e) {
    complain(e)
  }
}

async function remove({ id, name }: library.Model) {
  try {
    // On show it stays, and can be kept again.
    const ideal = pairs.get(MINE)?.ideal, stays = ideal?.id === id
    await library.remove(id, stays ? ideal!.clip as FileClip : undefined)
    if (stays) delete ideal!.id
    await relist()
    shelf.say(`${name || '見本'}を削除しました。`)
  } catch (e) {
    complain(e)
  }
}

async function relist() {
  models = await library.list()
  shelve()
}

/** Which of the kept ideals is on show: null for the built-in one, undefined for one that is not kept. */
function present(): number | null | undefined {
  const { ideal } = pairs.get(shown)!
  return filmed(ideal) ? ideal.id : null
}

const shelve = () => shelf.show(models, present())

function complain(e: unknown) {
  if (!(e instanceof MediaError)) console.error(e)
  shelf.say(e instanceof MediaError ? e.message : '途中で止まりました。もう一度お試しください。', true)
}

function look(phase: string) {
  player.jump(phase)
  document.querySelector('.stage')!.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

async function report() {
  const canvas = el('canvas')
  await Promise.all(['600 20px "SM Num"', '400 20px "SM JP"', '700 20px "SM JP"'].map(f => document.fonts.load(f)))
  const date = new Date()
  await renderReport(canvas, { sport, ideal: sides.ideal, self: sides.self, metrics, match: match(metrics), advice: named(), date })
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

$('layers').append(...layerControls(options, sport, player.paint))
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
// Where nothing can be kept there is nothing to show, and the button that keeps one tells why.
relist().catch(() => {})
goOffline(() => waiting > 0 || pairs.has(MINE))
