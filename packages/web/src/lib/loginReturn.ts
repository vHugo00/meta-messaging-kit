import type { PageChannel } from './api.ts'

/** What the server wrote in the URL when it sent the browser back from the Facebook login. */
export type LoginReturn =
  | { kind: 'choose'; channel: PageChannel; selectionId: string }
  | { kind: 'failed'; channel: PageChannel | null; code: string }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const ERROR_CODE = /^[a-z_]{1,40}$/

export function readLoginReturn(search: string): LoginReturn | null {
  const params = new URLSearchParams(search)
  const named = params.get('channel')
  const channel = named === 'instagram' || named === 'messenger' ? named : null
  const error = params.get('error')
  if (error !== null) {
    // Anyone can write a link to this page, and an unknown code ends up on the screen.
    return { kind: 'failed', channel, code: ERROR_CODE.test(error) ? error : 'unexpected_error' }
  }
  const selectionId = params.get('selection')
  if (channel === null || selectionId === null || !UUID.test(selectionId)) return null
  return { kind: 'choose', channel, selectionId }
}
