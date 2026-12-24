import { describe, expect, it } from 'vitest'
import type { EventOfKind } from '../src/events.js'
import { parseWhatsAppWebhook, readHistory } from '../src/whatsapp/index.js'

const BUSINESS = '15550001111'
const CUSTOMER = '15551234567'
const USER_ID = 'US.USERID000000001'

function historyEvents(value: Record<string, unknown>) {
  const events = parseWhatsAppWebhook({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '300000000000001',
        time: 1767268800,
        changes: [
          {
            field: 'history',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '+1 555-000-1111', phone_number_id: '200' },
              ...value,
            },
          },
        ],
      },
    ],
  })
  return events as EventOfKind<'history'>[]
}

const text = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  timestamp: '1767200000',
  type: 'text',
  text: { body: 'Hello' },
  ...extra,
})

describe('readHistory', () => {
  it('tells who wrote each message and how far the ones of the business got', () => {
    const [conversation] = readHistory([
      {
        id: CUSTOMER,
        context: { wa_id: CUSTOMER, user_id: USER_ID, username: 'maria.example' },
        messages: [
          text('wamid.1', { from: CUSTOMER, from_user_id: USER_ID }),
          text('wamid.2', { from: BUSINESS, history_context: { status: 'PLAYED' } }),
          text('wamid.3', { from: BUSINESS, history_context: { status: 'ERROR' } }),
          text('wamid.4', { from: CUSTOMER }),
        ],
      },
    ])
    expect(conversation?.contact).toEqual({
      id: CUSTOMER,
      phone: CUSTOMER,
      userId: USER_ID,
      username: 'maria.example',
      name: null,
    })
    expect(conversation?.messages.map((m) => [m.direction, m.state])).toEqual([
      ['inbound', null],
      ['outbound', 'read'],
      ['outbound', 'failed'],
      ['inbound', null],
    ])
    expect(conversation?.messages[0]).toMatchObject({
      externalId: 'wamid.1',
      timestamp: 1767200000000,
      message: { content: { type: 'text', text: 'Hello' } },
    })
  })

  it('recognizes a person who hides the phone number', () => {
    const [conversation] = readHistory([
      {
        context: { user_id: USER_ID },
        messages: [text('wamid.1', { from_user_id: USER_ID }), text('wamid.2', { from: BUSINESS })],
      },
    ])
    expect(conversation?.contact).toMatchObject({ id: USER_ID, phone: null })
    expect(conversation?.messages.map((m) => m.direction)).toEqual(['inbound', 'outbound'])
  })

  it('does not take a Brazilian customer for the business over the ninth digit', () => {
    const [conversation] = readHistory([
      { id: '5542999990000', messages: [text('wamid.1', { from: '554299990000' })] },
    ])
    expect(conversation?.messages[0]?.direction).toBe('inbound')
  })

  it('keeps a placeholder without content and drops what has no id or time', () => {
    const conversations = readHistory([
      {
        id: CUSTOMER,
        messages: [
          { id: 'wamid.1', from: CUSTOMER, timestamp: '1767200000', type: 'media_placeholder' },
          text('wamid.2', { timestamp: undefined }),
          { type: 'text' },
          null,
        ],
      },
      { id: '15559876543', messages: [] },
      'garbage',
    ])
    expect(conversations).toHaveLength(1)
    expect(conversations[0]?.messages).toEqual([
      expect.objectContaining({ externalId: 'wamid.1', type: 'media_placeholder', message: null }),
    ])
  })
})

describe('media files of the history', () => {
  const image = (extra: Record<string, unknown>) => ({
    id: 'wamid.IMG',
    timestamp: '1767200000',
    type: 'image',
    image: { id: '900', mime_type: 'image/jpeg', caption: 'Receipt' },
    ...extra,
  })

  it('become history events of their own, and never new messages', () => {
    const [event, ...rest] = historyEvents({
      messages: [image({ from: CUSTOMER, from_user_id: USER_ID })],
    })
    expect(rest).toEqual([])
    expect(event).toMatchObject({
      kind: 'history',
      dedupeKey: 'whatsapp:history_media:wamid.IMG',
      history: { progress: null, declined: false },
    })
    expect(readHistory(event?.history.threads ?? [])).toEqual([
      {
        contact: expect.objectContaining({ id: CUSTOMER, userId: USER_ID }),
        messages: [
          expect.objectContaining({
            direction: 'inbound',
            message: expect.objectContaining({
              content: expect.objectContaining({ type: 'image', caption: 'Receipt' }),
            }),
          }),
        ],
      },
    ])
  })

  it('name the customer when the business sent them, in either list', () => {
    const [echo] = historyEvents({
      message_echoes: [image({ from: BUSINESS, to: CUSTOMER, to_user_id: USER_ID })],
    })
    expect(readHistory(echo?.history.threads ?? [])[0]).toMatchObject({
      contact: { id: CUSTOMER },
      messages: [{ direction: 'outbound' }],
    })

    // Nobody else is named here. It must not open a conversation of the business with itself.
    const [unnamed] = historyEvents({ messages: [image({ from: BUSINESS })] })
    expect(readHistory(unnamed?.history.threads ?? [])[0]).toMatchObject({
      contact: null,
      messages: [{ direction: 'outbound' }],
    })
  })
})
