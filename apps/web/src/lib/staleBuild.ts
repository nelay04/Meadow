/**
 * Getting out of the state where this tab is older than the server.
 *
 * Some of the app's code arrives when it is needed. File names carry a hash of their
 * contents, and a deploy replaces the whole set, so a tab opened before a deploy asks for
 * files that are gone. Nothing in the tab can fix that: it needs the new page, so it is
 * reloaded. The address keeps the glade, so the reload lands where the person was going.
 *
 * Once, and not again for a few minutes. If the new page cannot get its files either then
 * the cause is something else, and a page that reloads itself for ever is worse than one
 * that says what went wrong.
 */

const KEY = 'meadow.staleReload'
const QUIET_MS = 5 * 60 * 1000

let reloading = false
/** Fetches nobody is waiting for. Their failure is not worth a reload. */
let ahead = 0

/** Whether a missing file is worth a reload, given when this tab last tried one. */
export function shouldReload(now: number, last: string | null, online: boolean): boolean {
  // Offline, the reload would fetch nothing new and could lose the page that is here.
  if (!online) return false
  if (last === null) return true
  const elapsed = now - Number(last)
  // A clock that moved backwards, or a value that is not a time, counts as recent.
  return elapsed >= QUIET_MS
}

/** Reload if that might help. True when a reload is on its way, so the caller can wait. */
export function recoverFromStaleBuild(): boolean {
  if (reloading) return true
  try {
    if (!shouldReload(Date.now(), sessionStorage.getItem(KEY), navigator.onLine)) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    // Without storage there is no way to know it already reloaded, so it must not.
    return false
  }
  reloading = true
  location.reload()
  return true
}

/** Run a fetch nobody is waiting for. It failing is left for the one that matters. */
export async function fetchAhead<T>(load: () => Promise<T>): Promise<T | null> {
  ahead += 1
  try {
    return await load()
  } catch {
    return null
  } finally {
    ahead -= 1
  }
}

/**
 * Catch the files this app does not ask for itself.
 *
 * The renderer loads parts of its own on demand, from inside the library, and they go
 * stale in the same way. The build tool reports every such failure through this event.
 */
export function watchForStaleBuild() {
  window.addEventListener('vite:preloadError', () => {
    if (ahead === 0) recoverFromStaleBuild()
  })
}
