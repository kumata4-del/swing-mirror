import { BRAND, PAGES } from './brand.ts'
import { match } from './core/score.ts'
import { inside } from './core/sync.ts'
import { Adrift, trouble } from './media/errors.ts'
import * as library from './media/library.ts'
import { MediaError, openVideo, type FileClip } from './media/video.ts'
import { goOffline } from './offline.ts'
import { faceSameWay, filmed, NAME, replace, sideOf, type Pair, type Role, type Slot } from './pair.ts'
import { sports } from './sports/index.ts'
import type { Advice, Metric, Sport } from './types.ts'
import { removeDialog, reportDialog, retakeDialog } from './ui/dialogs.ts'
import { $, el, phaseLabel, press } from './ui/dom.ts'
import { layerControls, overlayControls } from './ui/overlay-controls.ts'
import { createPanes } from './ui/panes.ts'
import { createPlayer, type Sides, type View } from './ui/player.ts'
import { renderResults } from './ui/results.ts'
import { createShelf, portrait } from './ui/shelf.ts'
import type { OverlayOptions } from './view/overlay.ts'
import { renderReport } from './view/report.ts'

const MINE = 'mine'
const query = new URLSearchParams(location.search)
const options: OverlayOptions = { layers: { picture: true, bones: true, tool: true, trace: true, joint: true, level: true, headLine: true }, mix: 0.5, dx: 0, dy: 0, zoom: 1 }

/** One line above the pictures, or what can be used where there is nothing to say. */
interface Word {
  text: string | null
  bad?: boolean
  /** The ideal it is about, and whether that can be kept again. */
  about?: { name?: string }
  adrift?: boolean
}
/** What a person has open in every sport, and the word above it. It waits while another one is on show. */
const desks = new Map(sports.map(s => [s.id, { pairs: new Map<string, Pair>(), shown: '', word: { text: null } as Word }]))
const wanted = (id: string | null | undefined) => sports.find(s => s.id === id)
/** The one this page is about, unless the address names another. */
const home = wanted(document.documentElement.dataset.sport) ?? sports[0]
let sport: Sport = wanted(query.get('sport')) ?? home
let desk = desks.get(sport.id)!
let sides: Sides
/** The side that was mirrored without being asked, until the page shows it. */
let turned: Role | null = null
let metrics: Metric[]
let advice: Advice[]
/** All ideals in this browser, and those of the sport on show. */
let kept: library.Model[] = [], models: library.Model[] = []

const panes = createPanes($('panes'), sport, {
  onFiles: (role, files) => {
    const video = files.slice(0, 2)
    if (video[0]) take(role, video[0])
    if (video[1]) take(role === 'ideal' ? 'self' : 'ideal', video[1])
  },
  onName: (name, done) => {
    const { ideal } = desk.pairs.get(desk.shown)!
    // Everything has the name by its last letter. To write it again would take away the button whose press ended the change.
    if (done) return void update(ideal, { name })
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
    if (sides[role].analysis.facing.dir !== dir) change(role, () => (turned = faceSameWay(sport, desk.pairs.get(desk.shown)!, role)))
    if (by === 'here') player.jump(sport.anchor)
    update(desk.pairs.get(desk.shown)![role], { anchor: at })
  },
  onRetake: role => {
    const slot = desk.pairs.get(desk.shown)![role], clip = slot.clip as FileClip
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
const switches = new Map(sports.map(s => [s.id, el('button', { type: 'button', onclick: () => s !== sport && enter(s, true) }, s.label)]))
let tabs = new Map<string, HTMLButtonElement>()

/** Everything on the page follows from the two slots. */
function refresh() {
  const pair = desk.pairs.get(desk.shown)!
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
  edit(desk.pairs.get(desk.shown)![role])
  refresh()
}

/** The whole page for that sport, the way it was left. */
function enter(next: Sport, play: boolean, demo?: string | null) {
  if (next !== sport) {
    stop('ideal')
    stop('self')
    tune(false)
    drop(desk.pairs)
    // Only what went wrong is worth a second look.
    if (!desk.word.bad) desk.word = { text: null }
  }
  sport = next
  desk = desks.get(sport.id)!
  document.title = PAGES.find(p => p.sport === sport.id)!.title
  remember('sport', sport === home ? null : sport.id)
  for (const [id, button] of switches) press(button, id === sport.id)
  tabs = new Map([...sport.demos, { id: MINE, label: '選んだ動画' }].map(({ id, label }) => [id, el('button', { type: 'button', onclick: () => open(id, true) }, label)]))
  $('sets').replaceChildren(...tabs.values())
  $('layers').replaceChildren(...layerControls(options, sport, player.paint))
  $('tune').title = `${phaseLabel(sport, sport.anchor)}の位置を直す`
  panes.use(sport)
  $('film').textContent = `撮影のコツ：${sport.filming}`
  player.use(sport)
  sort()
  open(desk.shown || (sport.demos.find(d => d.id === demo) ?? sport.demos[0]).id, play)
}

/** The painted athletes of the demos need much memory, and can be painted again. */
function drop(pairs: Map<string, Pair>) {
  for (const pair of pairs.values()) for (const slot of [pair.ideal, pair.self]) if (!filmed(slot)) slot.clip.close()
}

function open(id: string, play: boolean) {
  const demo = sport.demos.find(d => d.id === id)
  if (demo && !desk.pairs.has(id)) desk.pairs.set(id, { ideal: { clip: demo.ideal(), flip: false }, self: { clip: demo.self(), flip: false } })
  desk.shown = id
  remember('demo', demo ? id : null)
  tabs.get(MINE)!.hidden = !desk.pairs.has(MINE)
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
  const before = desk.pairs.get(MINE), pair = replace(sport, before, desk.pairs.get(desk.shown)!, role, slot)
  turned = faceSameWay(sport, pair, role)
  desk.pairs.set(MINE, pair)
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
  hush()
  panes.progress(role, 0, waiting++ ? 'wait' : 'model')
  player.pause()
  // The analysis needs their memory more.
  drop(desk.pairs)
  turn = turn.then(async () => {
    try {
      signal.throwIfAborted()
      const clip = await openVideo(file, sport, { ...at, signal, onProgress: (share, step) => jobs[role] === job && panes.progress(role, share, step) })
      if (signal.aborted) clip.close()
      signal.throwIfAborted()
      panes.progress(role, null)
      // The next file needs the computer for itself. `waiting` still counts this one.
      put(role, { clip, flip: false, name: from?.name }, waiting < 2)
      if (from?.id) writing = { id: from.id, done: keep(from) }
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
  const at = sport
  stop('ideal')
  if (id === present()) return
  const job = (jobs.ideal = new AbortController())
  hush()
  try {
    // Until its retake is written, its place has the footage before.
    if (id === writing.id) await writing.done
    if (jobs.ideal !== job || id === present()) return
    const slot: Omit<Slot, 'flip'> = id === null ? { clip: sport.demos[0].ideal(true) } : { ...(await library.open(id)), id }
    if (jobs.ideal !== job) return slot.clip.close()
    put('ideal', { ...slot, known: slot.name, flip: false }, !waiting)
  } catch (e) {
    if (jobs.ideal === job) complain(e, at, kept.find(m => m.id === id))
    else relist().catch(() => {})
  }
}

let writing: { id?: number; done?: Promise<void> } = {}

/** Keeps the ideal on show in this browser, after a retake in the place of the one `before`. It has that place only once it is in it, or a change would go to the footage before. */
async function keep(before?: Slot) {
  const at = sport, slot = desk.pairs.get(MINE)!.ideal, { name = '', anchor } = slot, { id, rev, known } = before ?? {}
  shelf.saving(true)
  try {
    const now = await library.save({ id, rev, known, sport: sport.id, name, anchor, face: await portrait(sides.ideal, sport) }, slot.clip as FileClip)
    const typed = (slot.name ?? '') !== name
    Object.assign(slot, now, { known: now.name }, typed && { name: slot.name })
    // Its next retake may have been asked for already.
    if (before) Object.assign(before, { rev: slot.rev, name: slot.name, known: slot.known })
    if (!typed && now.name !== name && desk.pairs.get(desk.shown)!.ideal === slot) refresh()
    say(at, { text: `${slot.name || '名前のない見本'}をマイ見本に保存しました。次からはワンタップです。` })
    // Only what was changed here while it was being written: the rest may be from before what another tab has done since.
    await update(slot, { ...(typed && { name: slot.name }), ...(slot.anchor !== anchor && { anchor: slot.anchor }) }, at)
  } catch (e) {
    complain(e, at, slot)
  } finally {
    shelf.saving(false)
  }
}

/** What a person changes about a kept ideal is kept as well. */
async function update(slot: Slot, part: Pick<Slot, 'name' | 'anchor'>, at = sport) {
  const { id, rev } = slot
  if (!id) return
  try {
    await library.change(id, part, rev)
    if (part.name !== undefined) slot.known = part.name
    await relist()
  } catch (e) {
    // Not the one it was any more: it can be kept again.
    if (e instanceof Adrift && slot.id === id) delete slot.id
    complain(e, at, slot)
  }
}

async function remove({ id, name }: library.Model) {
  const at = sport
  try {
    // On show it stays, and can be kept again.
    const ideal = desk.pairs.get(MINE)?.ideal, stays = ideal?.id === id
    await library.remove(id, stays ? ideal!.clip as FileClip : undefined)
    if (stays) delete ideal!.id
    await relist()
    say(at, { text: `${name || '見本'}を削除しました。` })
  } catch (e) {
    complain(e, at)
  }
}

async function relist() {
  kept = await library.list()
  sort()
  shelve()
}

const sort = () => void (models = kept.filter(m => (m.sport ?? sports[0].id) === sport.id))

/** Which of the kept ideals is on show: null for the built-in one, undefined for one that is not kept, or not any more. */
function present(): number | null | undefined {
  const { ideal } = desk.pairs.get(desk.shown)!
  return filmed(ideal) ? kept.find(m => m.id === ideal.id)?.id : null
}

/** The row of the kept ideals and the word beside it, which is always read next to the ideal on show. */
function shelve() {
  const { text, bad = false, about, adrift } = desk.word
  if (about && about !== desk.pairs.get(desk.shown)!.ideal) shelf.say(`${about.name || '名前のない見本'}：${text}`, bad)
  else shelf.say(adrift ? `${text}残すときは「この見本を端末に保存」を押してください。` : text, bad)
  // After the word, which may bring the row back on a phone: only what is on the page can be moved into view.
  shelf.show(models, present())
}

/** Shown now, or once that sport is back. */
function say(at: Sport, word: Word) {
  desks.get(at.id)!.word = word
  if (at === sport) shelve()
}

/** Makes room for what comes next. The same press may have ended a change of the name, though: what came of that stays, with the name before it once another ideal is on show. */
function hush() {
  const { about, text } = desk.word
  if (about !== desk.pairs.get(desk.shown)!.ideal || text === trouble.replaced) say(sport, { text: null })
}

function complain(e: unknown, at: Sport, about?: Word['about']) {
  if (!(e instanceof MediaError)) console.error(e)
  // The list on this page may be older than what another tab did, or than the half that worked.
  relist().catch(() => {})
  say(at, { text: e instanceof MediaError ? e.message : '途中で止まりました。もう一度お試しください。', bad: true, about, adrift: e instanceof Adrift })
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
  canvas.toBlob(blob => blob && reportDialog(blob, `${BRAND.toLowerCase()}-${date.toLocaleDateString('sv')}.png`))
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

$('sport').append(...switches.values())
$('panes').querySelector('.both')!.append(overlayControls(options, player.paint))
for (const b of $('view').querySelectorAll('button')) b.onclick = () => setView(b.dataset.view as View)
$('tune').onclick = () => {
  const on = !document.body.classList.contains('tuning')
  tune(on)
  if (on) {
    setView('side')
    player.jump(sport.anchor)
  }
}

enter(sport, !matchMedia('(prefers-reduced-motion: reduce)').matches, query.get('demo'))
setView(query.get('view') === 'overlay' ? 'overlay' : 'side')
document.fonts.ready.then(player.paint)
// Where nothing can be kept there is nothing to show, and the button that keeps one tells why.
relist().catch(() => {})
goOffline(() => waiting > 0 || [...desks.values()].some(d => d.pairs.has(MINE)))
