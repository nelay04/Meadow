import { describe, expect, it } from 'vitest'

import { shouldReload } from './staleBuild'

const NOW = 1_800_000_000_000
const MINUTE = 60_000

describe('shouldReload', () => {
  it('reloads the first time', () => {
    expect(shouldReload(NOW, null, true)).toBe(true)
  })

  it('does not reload again straight after', () => {
    expect(shouldReload(NOW, String(NOW), true)).toBe(false)
    expect(shouldReload(NOW, String(NOW - 4 * MINUTE), true)).toBe(false)
  })

  it('reloads for a later deploy in the same tab', () => {
    expect(shouldReload(NOW, String(NOW - 5 * MINUTE), true)).toBe(true)
  })

  it('never reloads offline', () => {
    expect(shouldReload(NOW, null, false)).toBe(false)
  })

  it('treats a time it cannot trust as recent', () => {
    expect(shouldReload(NOW, String(NOW + 60 * MINUTE), true)).toBe(false)
    expect(shouldReload(NOW, 'garbage', true)).toBe(false)
  })
})
