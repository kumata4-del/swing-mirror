import { MediaError, trouble } from './errors.ts'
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

/** Keeps a clip, in place of an earlier one when `model` has its id. Resolves to the id. */
export async function save({ id, ...model }: Omit<Model, 'id'> & { id?: number }, clip: FileClip): Promise<number> {
  if (id) await detach(clip)
  const { name, file, slow, at, track, pictures } = clip
  const kept: Kept = { name, file, slow, at, track, pictures: await Promise.all(pictures.map(p => p.arrayBuffer())) }
  const saved = await use('readwrite', (models, footage) => {
    const ask = models.put(id ? { ...model, id } : model)
    ask.onsuccess = () => footage.put(kept, ask.result)
    return ask
  })
  // Browsers clear out what they were not asked to keep.
  navigator.storage?.persist?.().catch(() => {})
  return saved as number
}

/** Another name or anchor. One that was removed, maybe in another tab, does not come back by it. */
export const change = (id: number, part: Partial<Omit<Model, 'id'>>) => use<Model | undefined>('readwrite', models => {
  const ask = models.get(id)
  ask.onsuccess = () => ask.result && models.put({ ...ask.result, ...part })
  return ask
})

/** With the name and the anchor of this moment: another tab may have changed them since the list was read. */
export async function open(id: number): Promise<{ clip: FileClip; name: string; anchor?: number }> {
  let ask: IDBRequest<Model | undefined>
  const kept = await use<Kept | undefined>('readonly', (models, footage) => {
    ask = models.get(id)
    return footage.get(id)
  })
  const model = ask!.result
  if (!kept || !model) throw new MediaError(trouble.gone)
  return { clip: fileClip({ ...kept, pictures: kept.pictures.map(p => new Blob([p], { type: 'image/jpeg' })) }), name: model.name, anchor: model.anchor }
}

/** `shown`: the clip that came from it, if it is on show. */
export async function remove(id: number, shown?: FileClip) {
  if (shown) await detach(shown)
  await use('readwrite', (models, footage) => {
    footage.delete(id)
    return models.delete(id)
  })
}
