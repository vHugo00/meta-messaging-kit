import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  type Busy,
  ChannelBoard,
  type Notice,
  type SignupReadiness,
} from '../src/components/ChannelBoard.tsx'
import type { Connection } from '../src/lib/api.ts'

const READY: SignupReadiness = { status: 'ready', sdk: { init: vi.fn(), login: vi.fn() } }

function connection(input: Partial<Connection> = {}): Connection {
  return {
    id: 'c1',
    channel: 'whatsapp',
    externalAccountId: '200000000000001',
    displayName: 'Example Store',
    status: 'active',
    statusReason: null,
    coexistence: false,
    history: null,
    ...input,
  }
}

interface Scene {
  connections?: Connection[]
  signup?: SignupReadiness
  busy?: Busy | null
  notice?: Notice | null
}

function render({ connections = [], signup = READY, busy = null, notice = null }: Scene): string {
  const actions = {
    connectWhatsApp: vi.fn(),
    logIn: vi.fn(),
    cancelSignup: vi.fn(),
    check: vi.fn(),
    reload: vi.fn(),
  }
  const board: ReactNode = (
    <ChannelBoard {...{ connections, signup, busy, notice, actions }} fresh={new Set()} />
  )
  return renderToStaticMarkup(board)
}

/** Every button of the page, with whether it can be used. */
function buttons(html: string): Record<string, boolean> {
  const found = html.matchAll(/<button[^>]*aria-disabled="(true|false)"[^>]*>([^<]*)</g)
  return Object.fromEntries([...found].map(([, off, label]) => [label, off === 'false']))
}

describe('ChannelBoard', () => {
  it('offers the three channels when nothing is connected', () => {
    expect(buttons(render({}))).toEqual({
      'Connect WhatsApp': true,
      'Connect Instagram': true,
      'Connect Messenger': true,
    })
  })

  it('does not take a WhatsApp click before the script is ready', () => {
    const waiting = buttons(render({ signup: { status: 'loading' } }))
    expect(waiting).toMatchObject({ 'Loading…': false, 'Connect Instagram': true })
    expect(buttons(render({ signup: null }))).toMatchObject({ 'Connect WhatsApp': false })
  })

  it('says why WhatsApp cannot be connected, and leaves the other channels alone', () => {
    const html = render({ signup: { status: 'failed', code: 'sdk_blocked' } })
    expect(html).toMatch(/Facebook script was blocked/)
    expect(buttons(html)).toEqual({
      'Reload the page': true,
      'Connect Instagram': true,
      'Connect Messenger': true,
    })
  })

  it('always has a way out of a window that may never have opened', () => {
    const html = render({ busy: { kind: 'popup' } })
    expect(html).toMatch(/If none opened, the browser blocked it/)
    expect(buttons(html)).toEqual({
      Cancel: true,
      'Waiting for Facebook…': false,
      'Connect Instagram': false,
      'Connect Messenger': false,
    })
  })

  it('shows the id when there is no name, and does not repeat it', () => {
    const html = render({ connections: [connection({ displayName: null })] })
    expect(html.match(/200000000000001/g)).toHaveLength(1)
  })

  it('tells the state of an account in words, not only in the drawing', () => {
    const html = render({
      connections: [
        connection({ id: 'a', status: 'blocked', statusReason: 'account_restricted' }),
        connection({ id: 'b', channel: 'instagram', status: 'needs_reauth' }),
      ],
    })
    expect(html).toMatch(/Not sending/)
    expect(html).toMatch(/Needs a new login/)
    expect(buttons(html)).toMatchObject({ 'Check again': true, 'Connect again': true })
  })

  it('says what happens with the chats of a number that stays on the phone', () => {
    const importing = (history: Connection['history'], input: Partial<Connection> = {}) =>
      render({ connections: [connection({ coexistence: true, history, ...input })] })
    expect(importing({ status: 'requested', progress: 55 })).toMatch(/Importing past chats: 55%/)
    expect(importing({ status: 'declined', progress: null })).toMatch(/were not shared/)
    expect(importing({ status: 'failed', progress: null })).toMatch(/could not be imported/)
    expect(importing(null, { status: 'disconnected' })).not.toMatch(/on the phone/)
    expect(render({ connections: [connection()] })).not.toMatch(/on the phone/)
  })

  it('puts a notice in the channel it is about', () => {
    const notice: Notice = {
      channel: 'messenger',
      tone: 'good',
      text: 'Example Page is connected.',
    }
    const [, , messenger] = render({ notice }).split('<section').slice(1)
    expect(messenger).toMatch(/Example Page is connected\./)
  })
})
