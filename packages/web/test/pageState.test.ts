import { describe, expect, it } from 'vitest'
import { accountsOf, describeAccount, lastOnTheLine, summarize } from '../src/lib/accounts.ts'
import { ApiError, type Connection, type GrantedPage } from '../src/lib/api.ts'
import { afterFailure, connectedSentence, initialChoice, sortedPages } from '../src/lib/choice.ts'
import { readSignupConfig } from '../src/lib/config.ts'
import { readLoginReturn } from '../src/lib/loginReturn.ts'
import { explain, explainError, explainReason } from '../src/lib/messages.ts'

const SELECTION = '11111111-1111-4111-8111-111111111111'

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

describe('readLoginReturn', () => {
  it('reads the choice that is waiting', () => {
    expect(readLoginReturn(`?channel=instagram&selection=${SELECTION}`)).toEqual({
      kind: 'choose',
      channel: 'instagram',
      selectionId: SELECTION,
    })
  })

  it('reads an error, with or without the channel', () => {
    expect(readLoginReturn('?channel=messenger&error=no_pages')).toEqual({
      kind: 'failed',
      channel: 'messenger',
      code: 'no_pages',
    })
    expect(readLoginReturn('?error=invalid_state')).toMatchObject({ channel: null })
  })

  it('does not repeat text that someone wrote in a link', () => {
    expect(readLoginReturn('?error=Call+15551234567+to+unlock')).toEqual({
      kind: 'failed',
      channel: null,
      code: 'unexpected_error',
    })
    expect(readLoginReturn('?channel=instagram&selection=../../connections')).toBeNull()
  })

  it('does not open a choice without knowing what is being chosen', () => {
    expect(readLoginReturn(`?selection=${SELECTION}`)).toBeNull()
    expect(readLoginReturn(`?channel=whatsapp&selection=${SELECTION}`)).toBeNull()
  })

  it('is nothing on a normal visit', () => {
    expect(readLoginReturn('')).toBeNull()
    expect(readLoginReturn('?utm_source=newsletter')).toBeNull()
  })
})

describe('readSignupConfig', () => {
  const env = { VITE_META_APP_ID: '100', VITE_WHATSAPP_CONFIG_ID: '500' }

  it('has a default Graph version', () => {
    const expected = { appId: '100', configId: '500', version: 'v25.0' }
    expect(readSignupConfig(env)).toEqual(expected)
    expect(readSignupConfig({ ...env, VITE_GRAPH_VERSION: '' })).toEqual(expected)
  })

  it('refuses the placeholders and values the SDK would choke on', () => {
    expect(readSignupConfig({})).toBeNull()
    expect(readSignupConfig({ ...env, VITE_META_APP_ID: 'YOUR_APP_ID' })).toBeNull()
    expect(readSignupConfig({ ...env, VITE_WHATSAPP_CONFIG_ID: 'YOUR_CONFIG_ID' })).toBeNull()
    expect(readSignupConfig({ ...env, VITE_GRAPH_VERSION: '25.0' })).toBeNull()
  })
})

describe('describeAccount', () => {
  it('asks for nothing while the account works', () => {
    expect(describeAccount(connection())).toEqual({
      label: 'Connected',
      line: 'whole',
      help: null,
      action: null,
    })
  })

  it('does not call an account stopped when only its templates are', () => {
    const state = describeAccount(connection({ status: 'blocked', statusReason: 'payment_issue' }))
    expect(state.label).toBe('Templates on hold')
    expect(state.help).toMatch(/payment method/)
    expect(state.action).toEqual({ kind: 'check', label: 'Check again', solves: false })
  })

  it('says on the button that checking registers the number', () => {
    const state = describeAccount(
      connection({ status: 'blocked', statusReason: 'phone_not_registered' }),
    )
    expect(state.action).toEqual({ kind: 'check', label: 'Register again', solves: true })
  })

  it('has something to say about every reason, known or not', () => {
    for (const statusReason of ['account_restricted', 'sending_blocked', 'brand_new', null]) {
      for (const channel of ['whatsapp', 'messenger'] as const) {
        const state = describeAccount(connection({ channel, status: 'blocked', statusReason }))
        expect(state).toMatchObject({ label: 'Not sending', line: 'cut' })
        expect(state.help).toBeTruthy()
        expect(state.help).not.toMatch(channel === 'whatsapp' ? /undefined/ : /WhatsApp/)
      }
    }
  })

  it('sends a dead login and an ended connection to a new login', () => {
    for (const status of ['needs_reauth', 'revoked', 'disconnected'] as const) {
      expect(describeAccount(connection({ status })).action?.kind).toBe('reconnect')
    }
  })

  it('tells who disconnected', () => {
    const help = (statusReason: string) =>
      describeAccount(connection({ status: 'disconnected', statusReason })).help
    expect(help('disconnected_by_owner')).toBeNull()
    expect(help('PARTNER_REMOVED')).toMatch(/WhatsApp side/)
  })
})

describe('the list', () => {
  const all = [
    connection({ id: 'wa-ended', status: 'disconnected' }),
    connection({ id: 'wa' }),
    connection({ id: 'ms-ended', channel: 'messenger', status: 'revoked' }),
    connection({ id: 'ig', channel: 'instagram', status: 'needs_reauth' }),
  ]

  it('shows what ended after what still works', () => {
    expect(accountsOf(all, 'whatsapp').map(({ id }) => id)).toEqual(['wa', 'wa-ended'])
  })

  it('ends the line at the last account still attached to it', () => {
    expect(lastOnTheLine(all)).toBe('ig')
    expect(lastOnTheLine([connection({ status: 'revoked' })])).toBeNull()
    expect(lastOnTheLine([])).toBeNull()
  })

  it('counts what works and what needs someone', () => {
    const broken = connection({ id: 'x', status: 'blocked' })
    expect(summarize([])).toBe('Nothing is connected yet.')
    expect(summarize([connection({ status: 'disconnected' })])).toBe('Nothing is connected yet.')
    expect(summarize([connection()])).toBe('1 account connected.')
    expect(summarize([connection(), connection()])).toBe('2 accounts connected.')
    expect(summarize([broken])).toBe('1 account needs attention.')
    expect(summarize([broken, broken])).toBe('2 accounts need attention.')
    expect(summarize(all)).toBe('1 of 2 accounts needs attention.')
    expect(summarize([broken, broken, connection()])).toBe('2 of 3 accounts need attention.')
  })
})

describe('the choice', () => {
  const page = (id: string, input: Partial<GrantedPage> = {}): GrantedPage => ({
    id,
    name: `Page ${id}`,
    instagramUsername: null,
    selectable: true,
    connectionStatus: null,
    ...input,
  })
  const selection = (channel: 'instagram' | 'messenger', pages: GrantedPage[]) => ({
    id: SELECTION,
    channel,
    expiresAt: '2030-01-01T00:00:00.000Z',
    complete: true,
    withoutAccess: 0,
    pages,
  })

  it('orders by what the person reads, with what cannot be chosen at the end', () => {
    const pages = [
      page('1', { name: 'Zebra', instagramUsername: 'ana.store' }),
      page('2', { name: 'Alpha', selectable: false }),
      page('3', { name: 'Middle', instagramUsername: 'zoo.store' }),
    ]
    expect(sortedPages(selection('instagram', pages)).map(({ id }) => id)).toEqual(['1', '3', '2'])
    const all = pages.map((each) => ({ ...each, selectable: true }))
    expect(sortedPages(selection('messenger', all)).map(({ id }) => id)).toEqual(['2', '3', '1'])
  })

  it('starts with the only option there is', () => {
    const pages = [page('1'), page('2', { selectable: false })]
    expect([...initialChoice(selection('instagram', pages))]).toEqual(['1'])
  })

  it('starts with the accounts that were waiting for this login, and with nothing else', () => {
    const pages = [
      page('1', { connectionStatus: 'needs_reauth' }),
      page('2', { connectionStatus: 'active' }),
      page('3', { connectionStatus: 'blocked' }),
      page('4'),
    ]
    expect([...initialChoice(selection('messenger', pages))]).toEqual(['1'])
    expect(initialChoice(selection('messenger', pages.slice(1))).size).toBe(0)
  })

  it('leaves only what was refused to try again, with the reason', () => {
    const shown = selection('messenger', [
      page('1', { connectionStatus: 'needs_reauth' }),
      page('2'),
    ])
    const left = afterFailure(shown, {
      connected: [{ id: 'c1', pageId: '1', displayName: 'Page 1' }],
      failed: [{ pageId: '2', reason: 'permission_missing' }],
    })
    expect(left.selection.pages.map(({ connectionStatus }) => connectionStatus)).toEqual([
      'active',
      null,
    ])
    expect([...left.chosen]).toEqual(['2'])
    expect([...left.failures]).toEqual([['2', 'permission_missing']])
    expect(left.text).toBe('1 connected, 1 not. The reasons are below.')
  })

  it('does not count when nothing was connected', () => {
    const shown = selection('messenger', [page('1'), page('2')])
    const refused = (...ids: string[]) =>
      afterFailure(shown, {
        connected: [],
        failed: ids.map((pageId) => ({ pageId, reason: 'permission_missing' })),
      }).text
    expect(refused('1')).toBe(explain('subscription_failed'))
    expect(refused('1', '2')).toBe('None of them could be connected. The reasons are below.')
  })
})

describe('connectedSentence', () => {
  it('names what was connected, without turning into a list of dozens', () => {
    expect(connectedSentence(['Ana'])).toBe('Ana is connected.')
    expect(connectedSentence(['Ana', 'Bia'])).toBe('Ana and Bia are connected.')
    expect(connectedSentence(['Ana', 'Bia', 'Caio'])).toBe('Ana, Bia, and Caio are connected.')
    expect(connectedSentence(['Ana', 'Bia', 'Caio', 'Davi'])).toBe(
      'Ana, Bia, and 2 more are connected.',
    )
  })
})

describe('explain', () => {
  it('always answers with a sentence, whatever the code is', () => {
    expect(explain('no_pages')).toMatch(/no Facebook Page/)
    // These codes come from the address: a name every object inherits is not a sentence.
    for (const code of ['brand_new_code', 'constructor', '__proto__']) {
      expect(explain(code)).toBe(`Something went wrong (${code}). Please try again.`)
      expect(explainReason(code)).toBe(explain('meta_error'))
    }
  })

  it('prefers the reason Meta gave', () => {
    const refused = new ApiError('meta_error', 'two_step_pin_mismatch')
    expect(explainError(refused)).toBe(explainReason('two_step_pin_mismatch'))
    expect(explainError(new ApiError('meta_error'))).toBe(explain('meta_error'))
    expect(explainError(new TypeError('x is undefined'))).toBe(explain('unexpected_error'))
  })
})
