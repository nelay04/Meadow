/**
 * The glade view, loaded when it is wanted.
 *
 * It carries the renderer, the text editor and the canvas, which is most of the app by
 * size and none of it any use to the login page or the glade list. So it is a separate
 * file, fetched ahead of time once somebody is signed in, and this is what stands in for
 * it until it is here.
 *
 * This is the only module that may import BoardPage. A second static import anywhere puts
 * all of it back in the first download, which `pnpm e2e:loading` would report.
 */

import { type ComponentProps, type ComponentType, lazy, Suspense, useState } from 'react'

import { fetchAhead, recoverFromStaleBuild } from '../../lib/staleBuild'
import { Wordmark } from '../../ui/Brand'
import { LoaderScreen } from '../../ui/LoaderScreen'
import { ThemeToggle } from '../../ui/ThemeToggle'
import type BoardPage from './BoardPage'

type Props = ComponentProps<typeof BoardPage>

let ready: ComponentType<Props> | null = null

const LazyBoardPage = lazy(async (): Promise<{ default: ComponentType<Props> }> => {
  try {
    const page = await import('./BoardPage')
    ready = page.default
    return page
  } catch (error) {
    // Never settles: the page is about to be replaced, and an error shown for the moment
    // before that happens is an error nobody can act on.
    if (recoverFromStaleBuild()) return new Promise(() => undefined)
    console.error('the glade view did not load', error)
    return { default: BoardLoadFailed }
  }
})

/** Fetch the glade view before it is asked for. Safe to call at any time, and to fail. */
export function preloadBoardPage() {
  if (ready !== null) return
  void fetchAhead(() => import('./BoardPage')).then((page) => {
    if (page !== null) ready = page.default
  })
}

export function BoardRoute(props: Props) {
  // Chosen once per mount. A lazy component shows its fallback for a moment even when the
  // file is already here, and swapping one for the other later would remount the glade.
  const [Page] = useState<ComponentType<Props>>(() => ready ?? LazyBoardPage)
  return (
    <Suspense fallback={<LoaderScreen />}>
      <Page {...props} />
    </Suspense>
  )
}

function BoardLoadFailed({ onBack }: Props) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="brand">
          <Wordmark />
          <span style={{ flex: 1 }} />
          <ThemeToggle />
        </div>

        <h1 className="join-title">This did not load</h1>
        <p className="join-body">
          Part of Meadow could not be fetched, so there is nothing to open this with yet.
          What is written here is safe. Check the connection, then try again.
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={() => location.reload()}>
            Try again
          </button>
          <button type="button" className="ghost" onClick={onBack}>
            Go to Meadow
          </button>
        </div>
      </div>
    </main>
  )
}
