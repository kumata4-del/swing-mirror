import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { clean } from '../src/core/signal.ts'
import { change, list, open, remove, save } from '../src/media/library.ts'
import { Adrift, MediaError, trouble } from '../src/media/errors.ts'
import { fileClip, type FileClip } from '../src/media/video.ts'
import { sideOf } from '../src/pair.ts'
import { batting } from '../src/sports/batting/index.ts'
import { fixture } from './helpers.ts'

afterEach(() => { globalThis.indexedDB = new IDBFactory() })

/** A clip of a real swing as openVideo leaves it: a picture of three bytes for every frame. */
function recorded(name: string): FileClip {
  const track = clean(fixture('left-chest-30fps').raw)!
  track.frames.forEach((f, k) => (f.held = { from: { x: k, y: 1 }, tip: { x: k, y: 2 }, sure: true }))
  return fileClip({ name, file: new File(['video of ' + name], name, { type: 'video/mp4' }), slow: 2, at: 3.25, track, pictures: track.frames.map((_, i) => new Blob([new Uint8Array([i, i + 1, i + 2])], { type: 'image/jpeg' })) })
}
const bytes = async (all: Blob[]) => (await Promise.all(all.map(b => b.bytes()))).map(b => [...b])
const says = (message: string) => (e: Error) => e instanceof MediaError && e.message === message
/** The page lets go of an ideal only when it is told so. */
const adrift = (message: string) => (e: Error) => e instanceof Adrift && says(message)(e)

test('an ideal comes back with its name, its hand-made anchor, its skeleton, every picture and the video', async () => {
  const clip = recorded('own.mp4'), { auto } = batting.analyze(clip.track)
  const { id, rev } = await save({ name: '見本A', anchor: auto + 2, face: 'data:,a', sport: 'batting' }, clip)
  assert.deepEqual(await list(), [{ id, rev, name: '見本A', anchor: auto + 2, face: 'data:,a', sport: 'batting' }])
  const { clip: back, ...named } = await open(id)
  assert.deepEqual(named, { name: '見本A', anchor: auto + 2, rev })
  assert.deepEqual([back.name, back.slow, back.at], ['own.mp4', 2, 3.25])
  assert.deepEqual(back.track, clip.track)
  assert.deepEqual(await bytes(back.pictures), await bytes(clip.pictures))
  assert.equal(await back.file.text(), 'video of own.mp4')
  assert.equal(batting.analyze(back.track, auto + 2).phases.contact, auto + 2)
})

test('several are kept in order, and each is changed, replaced and removed alone', async () => {
  const first = await save({ name: '見本A', face: 'a' }, recorded('a.mp4')), { id: b, rev } = await save({ name: '', face: 'b' }, recorded('b.mp4')), { id: c } = await save({ name: '見本C', face: 'c' }, recorded('c.mp4')), a = first.id
  const names = async () => (await list()).map(m => m.name)
  await change(b, { name: '見本B', anchor: 7 }, rev)
  assert.deepEqual(await names(), ['見本A', '見本B', '見本C'])
  assert.deepEqual((await list())[1], { id: b, rev, name: '見本B', anchor: 7, face: 'b' })
  // Analysed again: the same place, other footage.
  assert.equal((await save({ ...first, name: '見本A', face: 'a2' }, recorded('a2.mp4'))).id, a)
  const back = await open(b)
  assert.deepEqual([(await open(a)).clip.name, back.clip.name, back.name, back.anchor], ['a2.mp4', 'b.mp4', '見本B', 7])
  await remove(b)
  assert.deepEqual(await names(), ['見本A', '見本C'])
  await assert.rejects(open(b), says(trouble.gone))
  assert.equal((await open(c)).clip.name, 'c.mp4')
})

test('a retake keeps the name another tab has given, but not over one that was typed here', async t => {
  const { id, rev } = await save({ name: '見本A', face: '' }, recorded('a.mp4')), names = async () => (await list()).map(m => m.name)
  await change(id, { name: '見本B' })
  const second = await save({ id, rev, name: '見本A', known: '見本A', face: '' }, recorded('b.mp4'))
  assert.deepEqual([second.name, await names()], ['見本B', ['見本B']])
  // Given just as the retake looks up the name: were that not the transaction that writes as well, this one would come between.
  const { get } = IDBObjectStore.prototype
  let other: Promise<void> | undefined
  t.mock.method(IDBObjectStore.prototype, 'get', function (this: unknown, key: number) {
    other ??= Promise.resolve().then(() => change(id, { name: '見本C' }))
    return get.call(this, key)
  })
  const third = await save({ ...second, known: second.name, face: '' }, recorded('c.mp4'))
  await other
  t.mock.restoreAll()
  assert.deepEqual([await names(), (await open(id)).clip.name], [['見本C'], 'c.mp4'])
  const last = await save({ ...third, name: '見本D', known: '見本B', face: '' }, recorded('d.mp4'))
  assert.deepEqual([last.name, await names()], ['見本D', ['見本D']])
})

test('one that another tab has removed does not come back by a change or a retake, and that is said', async () => {
  const { id, rev } = await save({ name: '見本A', face: '' }, recorded('a.mp4'))
  await remove(id)
  for (const late of [() => change(id, { name: '別の名前' }, rev), () => change(id, { anchor: 7 }, rev), () => save({ id, rev, name: '見本A', face: '' }, recorded('a2.mp4'))]) await assert.rejects(late, adrift(trouble.gone))
  assert.deepEqual(await list(), [])
  // Nor does its footage lie around, and asked for as a new one it is kept.
  const again = await save({ name: '見本A', face: '' }, recorded('a2.mp4'))
  assert.notEqual(again.id, id)
  assert.deepEqual([(await list()).map(m => m.id), (await open(again.id)).clip.name], [[again.id], 'a2.mp4'])
})

test('what another tab has analysed again takes no frame and no footage of the one before', async () => {
  const { id, rev } = await save({ name: '見本A', anchor: 5, face: 'a' }, recorded('a.mp4')), here = await open(id), next = recorded('b.mp4')
  // Fewer frames than the anchor of the first tab.
  next.track.frames.length = 20
  const there = await save({ id, rev, name: '見本A', face: 'b' }, next), now = await list()
  assert.notEqual(there.rev, rev)
  await assert.rejects(change(id, { anchor: 26 }, here.rev), adrift(trouble.replaced))
  await assert.rejects(change(id, { anchor: undefined }, here.rev), adrift(trouble.replaced))
  await assert.rejects(save({ id, rev: here.rev, name: '見本A', face: 'c' }, recorded('c.mp4')), adrift(trouble.replaced))
  assert.deepEqual([await list(), (await open(id)).clip.name], [now, 'b.mp4'])
  // The name is that of the athlete, whatever the footage.
  await change(id, { name: '見本A の新しい名前' }, here.rev)
  await change(id, { anchor: 9 }, there.rev)
  assert.deepEqual(await list(), [{ ...now[0], name: '見本A の新しい名前', anchor: 9 }])
})

test('ideals from before footage had a number work on, and get one with the next footage', async t => {
  const { add } = IDBObjectStore.prototype
  t.mock.method(IDBObjectStore.prototype, 'add', function (this: unknown, { rev: _, ...model }: { rev: number }) { return add.call(this, model) })
  const { id } = await save({ name: '見本A', face: '' }, recorded('a.mp4'))
  t.mock.restoreAll()
  const old = await open(id)
  assert.equal(old.rev, undefined)
  await change(id, { anchor: 7 }, old.rev)
  assert.equal((await open(id)).anchor, 7)
  const { rev } = await save({ id, rev: old.rev, name: '見本A', face: '' }, recorded('b.mp4'))
  assert.equal((await list())[0].rev, rev)
  await assert.rejects(change(id, { anchor: 7 }, old.rev), adrift(trouble.replaced))
})

test('an anchor outside of the footage does not keep an ideal from opening', async () => {
  const { id, rev } = await save({ name: '見本A', face: '' }, recorded('a.mp4')), last = recorded('a.mp4').track.frames.length - 1
  for (const anchor of [-1, 0, 1.5, last, last + 1, 166, NaN, null as unknown as number]) {
    await change(id, { anchor }, rev)
    const slot = await open(id), { phases, auto } = sideOf(batting, 'ideal', { ...slot, flip: false }).analysis
    assert.deepEqual([slot.anchor, phases.contact], [undefined, auto], String(anchor))
  }
  await change(id, { anchor: last - 1 }, rev)
  assert.equal((await open(id)).anchor, last - 1)
})

test('a clip that was left just before it is saved loses no picture', async () => {
  const clip = recorded('a.mp4'), count = clip.pictures.length
  clip.close()
  assert.equal((await open((await save({ name: '', face: '' }, clip)).id)).clip.pictures.length, count)
})

test('a clip that outlives its entry has the video for itself, because Safari takes away the stored one', async () => {
  const { id, rev } = await save({ name: '', face: '' }, recorded('a.mp4')), { clip } = await open(id), stored = clip.file
  await save({ id, rev, name: '', face: '' }, clip)
  const own = clip.file
  assert.notEqual(own, stored)
  await remove(id, clip)
  assert.notEqual(clip.file, own)
  assert.deepEqual([clip.file.name, clip.file.type, await clip.file.text()], ['a.mp4', 'video/mp4', 'video of a.mp4'])
  // A video that is gone already does not keep anybody from removing the rest.
  const other = await save({ name: '', face: '' }, recorded('b.mp4'))
  await remove(other.id, { ...clip, file: { arrayBuffer: () => Promise.reject(new DOMException('', 'NotFoundError')) } as unknown as File })
  assert.deepEqual(await list(), [])
})

test('without its video, which another tab took away in Safari, a clip can still be kept', async () => {
  const clip = recorded('a.mp4'), gone = () => Promise.reject(new DOMException('', 'NotFoundError'))
  clip.file = { slice: () => ({ arrayBuffer: gone }), arrayBuffer: gone } as unknown as File
  const { clip: back } = await open((await save({ name: '見本A', face: '' }, clip)).id)
  assert.deepEqual([back.name, back.file.size, back.track, back.pictures.length], ['a.mp4', 0, clip.track, clip.pictures.length])
})

test('without room nothing is left half saved, and the message says what helps', async t => {
  const kept = await save({ name: '見本A', face: '' }, recorded('a.mp4'))
  const { put } = IDBObjectStore.prototype
  // Browsers notice at the footage, after the entry of the list went in, and end the transaction with this error.
  t.mock.method(IDBObjectStore.prototype, 'put', function (this: { name: string; transaction: { _abort(why: string): void } }, ...what: unknown[]) {
    const ask = put.apply(this as never, what as never)
    if (this.name === 'footage') this.transaction._abort('QuotaExceededError')
    return ask
  })
  await assert.rejects(save({ name: '見本C', face: '' }, recorded('b.mp4')), says(trouble.full))
  // A retake that finds no room leaves the one before.
  await assert.rejects(save({ ...kept, name: '見本A', face: '' }, recorded('b.mp4')), says(trouble.full))
  t.mock.restoreAll()
  assert.deepEqual((await list()).map(m => m.id), [kept.id])
  assert.equal((await open(kept.id)).clip.name, 'a.mp4')
})

test('a browser that keeps nothing says so instead of breaking', async () => {
  for (const broken of [undefined, { open() { throw new DOMException('no', 'SecurityError') } }, { open() { const ask: { onerror?(): void; error?: unknown } = { error: new DOMException('no', 'InvalidStateError') }; setTimeout(() => ask.onerror!()); return ask } }]) {
    Object.assign(globalThis, { indexedDB: broken })
    for (const work of [list, () => save({ name: '', face: '' }, recorded('a.mp4')), () => open(1), () => remove(1), () => change(1, { name: '' })]) await assert.rejects(work, says(trouble.store))
  }
})
