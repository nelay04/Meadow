/** A closed feed asks about the session late, because asking spends the cookie. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ASK_DELAY_MS, recoverFeed } from './feedRecovery'

type State = 'active' | 'none' | 'unknown'

const start = (state: State) => {
  const ask = vi.fn(() => Promise.resolve(state))
  const reopen = vi.fn()
  return { ask, reopen, cancel: recoverFeed({ ask, reopen, backoff: () => 2_000 }) }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('recoverFeed', () => {
  it('does not ask while the page may be on its way out', async () => {
    const { ask } = start('active')
    await vi.advanceTimersByTimeAsync(ASK_DELAY_MS - 1)
    expect(ask).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it.each(['active', 'unknown'] as const)('reopens after the backoff when %s', async (state) => {
    const { reopen } = start(state)
    await vi.advanceTimersByTimeAsync(ASK_DELAY_MS + 1_999)
    expect(reopen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(reopen).toHaveBeenCalledTimes(1)
  })

  it('stays closed when the session is over', async () => {
    const { reopen } = start('none')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reopen).not.toHaveBeenCalled()
  })

  it('never asks once cancelled', async () => {
    const { ask, cancel } = start('active')
    cancel()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ask).not.toHaveBeenCalled()
  })

  it('does not reopen when cancelled with the question in flight', async () => {
    let answer: (state: State) => void = () => {}
    const reopen = vi.fn()
    const cancel = recoverFeed({
      ask: () => new Promise((resolve) => (answer = resolve)),
      reopen,
      backoff: () => 0,
    })
    await vi.advanceTimersByTimeAsync(ASK_DELAY_MS)
    cancel()
    answer('active')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reopen).not.toHaveBeenCalled()
  })
})
