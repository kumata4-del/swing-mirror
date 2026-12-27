import { inside } from '../core/sync.ts'
import { Adrift, MediaError, trouble } from './errors.ts'
import { fileClip, type FileClip, type Footage } from './video.ts'

/** A swing somebody keeps to compare with, as far as the list on the page needs it. */
export interface Model {
  id: number
  /** The sport it was kept in. Missing in those from the time when there was only the first. */
  sport?: string
  /** The athlete. Empty until somebody gives a name. */
  name: string
  /** The anchor frame, where it was moved by hand. */
  anchor?: number
  /** The analysis its footage is from: another number each time, so that no tab takes a frame of one for a frame of the next. Missing in those from before. */
  rev?: number
  /** A small picture as a data: address. */
  face: string
}

/** The pictures as plain bytes: Safari takes a stored Blob away as soon as its entry is removed, even while it is on show. */
type Kept = Omit<Footage, 'pictures'> & { pictures: ArrayBuffer[] }

/** One transaction in this browser's own database, whole or not at all. Its connection ends with it, because Safari drops those that stay open. */
async function use<T>(mode: IDBTransactionMode, work: (models: IDBObjectStore, footage: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let db: IDBDatabase | undefined
  try {
    db = await new Promise<IDBDatabase>((done, fail) => {
      const ask = indexedDB.open('swingmirror', 1)
      ask.onupgradeneeded = () => {
        ask.result.createObjectStore('models', { keyPath: 'id', autoIncrement: true })
        // Apart from the list, which then loads at once however much is kept.
        ask.result.createObjectStore('footage')
      }
      ask.onsuccess = () => done(ask.result)
      ask.onerror = () => fail(ask.error)
    })
    const all = db.transaction(['models', 'footage'], mode)
    return await new Promise<T>((done, fail) => {
      all.onabort = () => fail(all.error)
      const ask = work(all.objectStore('models'), all.objectStore('footage'))
      all.oncomplete = () => done(ask.result)
    })
  } catch (e) {
    throw new MediaError((e as Error | null)?.name === 'QuotaExceededError' ? trouble.full : trouble.store)
  } finally {
    db?.close()
  }
}

/** The oldest first, so that each keeps its place. */
export const list = () => use<Model[]>('readonly', models => models.getAll())

/** The same reason as with the pictures, for a clip that outlives the entry its video came from. A copy only then, because a video can be large. */
async function detach(clip: FileClip) {
  const { file } = clip
  // Without the video it can still be shown.
  await file.arrayBuffer().then(all => (clip.file = new File([all], file.name, { type: file.type })), () => {})
}

/** Writes to an ideal only while it is there, and with footage of `rev` only while that is the one kept. All in one transaction, because another tab may remove it or analyse it again at any moment. */
async function rewrite(id: number, rev: number | undefined, footed: boolean, write: (old: Model, models: IDBObjectStore, footage: IDBObjectStore) => void) {
  const fits = (old: Model) => !footed || old.rev === rev
  const old = await use<Model | undefined>('readwrite', (models, footage) => {
    const ask = models.get(id)
    ask.onsuccess = () => ask.result && fits(ask.result) && write(ask.result, models, footage)
    return ask
  })
  if (!old) throw new Adrift(trouble.gone)
  if (!fits(old)) throw new Adrift(trouble.replaced)
}

/** Keeps a clip, in place of the footage `rev` of an earlier one when `model` has its id. A name that is still the `known` one gives way to what is kept there by now, because another tab may have changed it. Resolves to its place and its name. */
export async function save({ id, rev, known, ...model }: Omit<Model, 'id'> & { id?: number; known?: string }, clip: FileClip): Promise<{ id: number; rev: number; name: string }> {
  if (id) await detach(clip)
  const { name, slow, at, track, pictures } = clip
  // Safari has none left where another tab removed the entry it came from. The rest is worth keeping.
  const file = await clip.file.slice(0, 1).arrayBuffer().then(() => clip.file, () => new File([], name))
  const kept: Kept = { name, file, slow, at, track, pictures: await Promise.all(pictures.map(p => p.arrayBuffer())) }
  const entry = { ...model, rev: Math.random() }
  if (id) await rewrite(id, rev, true, (old, models, footage) => {
    if (entry.name === known) entry.name = old.name
    models.put({ ...entry, id })
    footage.put(kept, id!)
  })
  else id = await use('readwrite', (models, footage) => {
    const ask = models.add(entry)
    ask.onsuccess = () => footage.put(kept, ask.result)
    return ask
  }) as number
  // Browsers clear out what they were not asked to keep.
  navigator.storage?.persist?.().catch(() => {})
  return { id, rev: entry.rev, name: entry.name }
}

/** Another name, or another anchor in the footage `rev`. */
export const change = (id: number, part: Pick<Partial<Model>, 'name' | 'anchor'>, rev?: number) => rewrite(id, rev, 'anchor' in part, (old, models) => models.put({ ...old, ...part }))

/** With the name and the anchor of this moment: another tab may have changed them since the list was read. */
export async function open(id: number): Promise<{ clip: FileClip; name: string; anchor?: number; rev?: number }> {
  let ask: IDBRequest<Model | undefined>
  const kept = await use<Kept | undefined>('readonly', (models, footage) => {
    ask = models.get(id)
    return footage.get(id)
  })
  const model = ask!.result
  if (!kept || !model) throw new MediaError(trouble.gone)
  const { name, anchor, rev } = model
  // An anchor outside of the footage would keep it from ever opening again. Without one it is found anew.
  return { clip: fileClip({ ...kept, pictures: kept.pictures.map(p => new Blob([p], { type: 'image/jpeg' })) }), name, anchor: anchor !== undefined && inside(kept.track, anchor) ? anchor : undefined, rev }
}

/** `shown`: the clip that came from it, if it is on show. */
export async function remove(id: number, shown?: FileClip) {
  if (shown) await detach(shown)
  await use('readwrite', (models, footage) => {
    footage.delete(id)
    return models.delete(id)
  })
}
