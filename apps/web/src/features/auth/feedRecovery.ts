/**
 * What to do once the sessions feed has closed for good.
 *
 * Ask the server whether there is still a session, and reopen the feed unless it says
 * no. The part worth a module is that the question waits a moment first.
 *
 * Asking is `/auth/refresh`, and a refresh spends the cookie. Reloading a page closes its
 * feed, and the browser reports that as an error while the page can still send requests.
 * Asked at once, the page being thrown away rotated the cookie, was gone before the new
 * one arrived, and left its replacement holding a spent one: the server's grace answers
 * such a cookie but never replaces it, and the feed refuses it, so every retry failed
 * until the grace ran out. `pagehide` cannot tell the two apart, because it fires after
 * the error. A timer can: a page that is going away does not live to run it.
 */

/** Long enough for a page being replaced to be gone, short enough not to matter. */
export const ASK_DELAY_MS = 1_000

type Options = {
  ask: () => Promise<'active' | 'none' | 'unknown'>
  /** How long to wait before reopening, read only when it is needed. */
  backoff: () => number
  reopen: () => void
}

/** Returns a cancel, which holds at any point, including while `ask` is in flight. */
export function recoverFeed({ ask, backoff, reopen }: Options): () => void {
  let cancelled = false
  let timer = setTimeout(() => {
    void ask().then((state) => {
      // Signed in, or no way to tell. Either way this browser now has no feed, and
      // without one it would not hear about a real termination until a reload. So
      // reopen, backing off, rather than going deaf.
      if (cancelled || state === 'none') return
      timer = setTimeout(reopen, backoff())
    })
  }, ASK_DELAY_MS)

  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}
