import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { clean } from '../src/core/signal.ts'
import { change, list, open, remove, save } from '../src/media/library.ts'
import { MediaError, trouble } from '../src/media/errors.ts'
import { fileClip, type FileClip } from '../src/media/video.ts'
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

test('an ideal comes back with its name, its hand-made anchor, its skeleton, every picture and the video', async () => {
  const clip = recorded('ohtani.mp4'), { auto } = batting.analyze(clip.track)
  const id = await save({ name: '大谷選手', anchor: auto + 2, face: 'data:,a', sport: 'batting' }, clip)
  assert.deepEqual(await list(), [{ id, name: '大谷選手', anchor: auto + 2, face: 'data:,a', sport: 'batting' }])
  const { clip: back, ...named } = await open(id)
  assert.deepEqual(named, { name: '大谷選手', anchor: auto + 2 })
  assert.deepEqual([back.name, back.slow, back.at], ['ohtani.mp4', 2, 3.25])
  assert.deepEqual(back.track, clip.track)
  assert.deepEqual(await bytes(back.pictures), await bytes(clip.pictures))
  assert.equal(await back.file.text(), 'video of ohtani.mp4')
  assert.equal(batting.analyze(back.track, auto + 2).phases.contact, auto + 2)
})

test('several are kept in order, and each is changed, replaced and removed alone', async () => {
  const a = await save({ name: '大谷選手', face: 'a' }, recorded('a.mp4')), b = await save({ name: '', face: 'b' }, recorded('b.mp4')), c = await save({ name: '村上選手', face: 'c' }, recorded('c.mp4'))
  const names = async () => (await list()).map(m => m.name)
  await change(b, { name: 'イチロー選手', anchor: 7 })
  assert.deepEqual(await names(), ['大谷選手', 'イチロー選手', '村上選手'])
  assert.deepEqual((await list())[1], { id: b, name: 'イチロー選手', anchor: 7, face: 'b' })
  // Analysed again: the same place, other footage.
  assert.equal(await save({ id: a, name: '大谷選手', face: 'a2' }, recorded('a2.mp4')), a)
  const back = await open(b)
  assert.deepEqual([(await open(a)).clip.name, back.clip.name, back.name, back.anchor], ['a2.mp4', 'b.mp4', 'イチロー選手', 7])
  await remove(b)
  assert.deepEqual(await names(), ['大谷選手', '村上選手'])
  await assert.rejects(open(b), says(trouble.gone))
  assert.equal((await open(c)).clip.name, 'c.mp4')
})

test('a change to one that another tab has removed does not bring it back', async () => {
  const id = await save({ name: '大谷選手', face: '' }, recorded('a.mp4'))
  await remove(id)
  await change(id, { name: '別の名前' })
  assert.deepEqual(await list(), [])
})

test('a clip that was left just before it is saved loses no picture', async () => {
  const clip = recorded('a.mp4'), count = clip.pictures.length
  clip.close()
  assert.equal((await open(await save({ name: '', face: '' }, clip))).clip.pictures.length, count)
})

test('a clip that outlives its entry has the video for itself, because Safari takes away the stored one', async () => {
  const id = await save({ name: '', face: '' }, recorded('a.mp4')), { clip } = await open(id), stored = clip.file
  await save({ id, name: '', face: '' }, clip)
  const own = clip.file
  assert.notEqual(own, stored)
  await remove(id, clip)
  assert.notEqual(clip.file, own)
  assert.deepEqual([clip.file.name, clip.file.type, await clip.file.text()], ['a.mp4', 'video/mp4', 'video of a.mp4'])
  // A video that is gone already does not keep anybody from removing the rest.
  const other = await save({ name: '', face: '' }, recorded('b.mp4'))
  await remove(other, { ...clip, file: { arrayBuffer: () => Promise.reject(new DOMException('', 'NotFoundError')) } as unknown as File })
  assert.deepEqual(await list(), [])
})

test('without room nothing is left half saved, and the message says what helps', async t => {
  const kept = await save({ name: '大谷選手', face: '' }, recorded('a.mp4'))
  const { put } = IDBObjectStore.prototype
  // Browsers notice at the footage, after the entry of the list went in, and end the transaction with this error.
  t.mock.method(IDBObjectStore.prototype, 'put', function (this: { name: string; transaction: { _abort(why: string): void } }, ...what: unknown[]) {
    const ask = put.apply(this as never, what as never)
    if (this.name === 'footage') this.transaction._abort('QuotaExceededError')
    return ask
  })
  await assert.rejects(save({ name: '村上選手', face: '' }, recorded('b.mp4')), says(trouble.full))
  t.mock.restoreAll()
  assert.deepEqual((await list()).map(m => m.id), [kept])
})

test('a browser that keeps nothing says so instead of breaking', async () => {
  for (const broken of [undefined, { open() { throw new DOMException('no', 'SecurityError') } }, { open() { const ask: { onerror?(): void; error?: unknown } = { error: new DOMException('no', 'InvalidStateError') }; setTimeout(() => ask.onerror!()); return ask } }]) {
    Object.assign(globalThis, { indexedDB: broken })
    for (const work of [list, () => save({ name: '', face: '' }, recorded('a.mp4')), () => open(1), () => remove(1), () => change(1, { name: '' })]) await assert.rejects(work, says(trouble.store))
  }
})
