/** After one visit the site opens and works without a connection. vite.config.ts writes the worker. */
export async function goOffline(busy: () => boolean): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const { serviceWorker } = navigator
  try {
    const { waiting } = await serviceWorker.register('./sw.js')
    if (waiting && !busy()) {
      // A new version came in during an earlier visit. It takes over now, unless another tab still runs the old one. The files of this page are gone then, so it has to load again.
      serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
      return waiting.postMessage('start')
    }
    const { active } = await serviceWorker.ready
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
    // Safari does not know requestIdleCallback.
    const idle = window.requestIdleCallback ?? setTimeout
    idle(() => active!.postMessage('model'))
  } catch {
    // Private windows may forbid it. The site works all the same while there is a connection.
  }
}
