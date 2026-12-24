import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FacebookSdk, SdkState } from '../src/lib/fbSdk.ts'

/** Just enough of a browser: the SDK is one script tag and one global callback. */
function fakeBrowser() {
  const scripts: { src: string; onerror: (() => void) | null }[] = []
  const window: { FB?: FacebookSdk; fbAsyncInit?: () => void } = {}
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', {
    createElement: () => ({ src: '', onerror: null }),
    head: { append: (script: (typeof scripts)[number]) => void scripts.push(script) },
  })
  return { window, scripts }
}

const fakeSdk = () => ({ init: vi.fn(), login: vi.fn() }) satisfies FacebookSdk

let browser: ReturnType<typeof fakeBrowser>
let states: SdkState[]
let watch: () => () => void

function sdkLoads() {
  const sdk = fakeSdk()
  browser.window.FB = sdk
  browser.window.fbAsyncInit?.()
  return sdk
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  browser = fakeBrowser()
  states = []
  const { watchFacebookSdk } = await import('../src/lib/fbSdk.ts')
  watch = () => watchFacebookSdk('100', 'v25.0', (state) => void states.push(state))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('watchFacebookSdk', () => {
  it('is ready only when the SDK calls back, not when `window.FB` shows up', async () => {
    watch()
    // The first file only leaves a stub in `window.FB`, whose login opens nothing.
    browser.window.FB = fakeSdk()
    await vi.advanceTimersByTimeAsync(100)
    expect(states).toEqual([])

    const sdk = sdkLoads()
    await vi.advanceTimersByTimeAsync(0)
    expect(states).toEqual([{ status: 'ready', sdk }])
  })

  it('neither asks Facebook who is visiting the page nor logs the visit', () => {
    watch()
    expect(sdkLoads().init).toHaveBeenCalledWith({
      appId: '100',
      version: 'v25.0',
      status: false,
      cookie: false,
      xfbml: false,
      autoLogAppEvents: false,
    })
  })

  it('loads the script once, however many times it is watched', async () => {
    watch()
    watch()
    expect(browser.scripts.map((script) => script.src)).toEqual([
      'https://connect.facebook.net/en_US/sdk.js',
    ])
    sdkLoads()
    await vi.advanceTimersByTimeAsync(0)
    expect(states.map((state) => state.status)).toEqual(['ready', 'ready'])
  })

  it('says so when the script is blocked', async () => {
    watch()
    browser.scripts[0]?.onerror?.()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(states).toEqual([{ status: 'failed', code: 'sdk_blocked' }])
  })

  it('stops waiting after eight seconds, but still takes a script that comes late', async () => {
    watch()
    await vi.advanceTimersByTimeAsync(7999)
    expect(states).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(states).toEqual([{ status: 'failed', code: 'sdk_timeout' }])

    const sdk = sdkLoads()
    await vi.advanceTimersByTimeAsync(0)
    expect(states.at(-1)).toEqual({ status: 'ready', sdk })
  })

  it('does not report to a page that is gone', async () => {
    watch()()
    sdkLoads()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(states).toEqual([])
  })
})
