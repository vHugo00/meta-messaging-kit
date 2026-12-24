export interface FacebookLoginResponse {
  status?: string
  authResponse?: { code?: string } | null
}

export interface FacebookSdk {
  init(options: {
    appId: string
    version: string
    status: boolean
    cookie: boolean
    xfbml: boolean
    autoLogAppEvents: boolean
  }): void
  login(callback: (response: FacebookLoginResponse) => void, options: Record<string, unknown>): void
}

declare global {
  interface Window {
    FB?: FacebookSdk
    fbAsyncInit?: () => void
  }
}

export type SdkState =
  | { status: 'loading' }
  | { status: 'ready'; sdk: FacebookSdk }
  | { status: 'failed'; code: 'sdk_blocked' | 'sdk_timeout' }

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js'
export const SDK_TIMEOUT_MS = 8000

let loading: Promise<FacebookSdk> | null = null

/** Loads the Facebook JavaScript SDK, once per page. */
function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  loading ??= new Promise<FacebookSdk>((resolve, reject) => {
    // `window.FB` shows up earlier than this, as a stub that only queues the calls. A login
    // queued there would run outside the click and the browser would block its popup.
    window.fbAsyncInit = () => {
      const sdk = window.FB as FacebookSdk
      // Without these two the SDK asks Facebook who is visiting and may log the visit.
      sdk.init({
        appId,
        version,
        status: false,
        cookie: false,
        xfbml: false,
        autoLogAppEvents: false,
      })
      resolve(sdk)
    }
    const script = document.createElement('script')
    script.src = SDK_URL
    script.async = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => reject(new Error('sdk_blocked'))
    document.head.append(script)
  })
  return loading
}

/**
 * Loads the SDK and reports how it goes. Call it when the page opens, not when the button is
 * clicked: a click that waits for a download is no longer allowed to open a popup.
 */
export function watchFacebookSdk(
  appId: string,
  version: string,
  onChange: (state: SdkState) => void,
): () => void {
  let watching = true
  const report = (state: SdkState) => {
    if (watching) onChange(state)
  }
  // This script loads a second one. When only that one is blocked, no error event ever comes.
  const timer = setTimeout(() => report({ status: 'failed', code: 'sdk_timeout' }), SDK_TIMEOUT_MS)
  loadFacebookSdk(appId, version)
    .then(
      // Also after the limit: a slow script is still a good one.
      (sdk) => report({ status: 'ready', sdk }),
      () => report({ status: 'failed', code: 'sdk_blocked' }),
    )
    .finally(() => clearTimeout(timer))
  return () => {
    watching = false
    clearTimeout(timer)
  }
}
