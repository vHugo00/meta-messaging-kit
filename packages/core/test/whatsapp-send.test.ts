import { describe, expect, it } from 'vitest'
import { createGraphClient } from '../src/graph.js'
import {
  brazilianNumberVariants,
  isBsuid,
  normalizeRecipient,
  partyFromAddress,
  recipientField,
  samePhoneLine,
} from '../src/whatsapp/identity.js'
import {
  buildButtons,
  buildCtaUrl,
  buildList,
  buildMarkAsRead,
  buildMedia,
  buildReaction,
  buildTemplate,
  buildText,
  exceedsMediaLimit,
  sendMessage,
  WHATSAPP_MEDIA_LIMITS,
} from '../src/whatsapp/send.js'
import { CUSTOMER_PHONE, json, mockFetch, PHONE_NUMBER_ID, TOKEN } from './helpers.js'

const to = CUSTOMER_PHONE

describe('text', () => {
  it('builds a text message and cleans the phone number', () => {
    expect(buildText({ to: '+1 (555) 123-4567', body: 'Hello' })).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: CUSTOMER_PHONE,
      type: 'text',
      text: { body: 'Hello', preview_url: false },
    })
  })

  it('addresses a business scoped user id through `recipient`', () => {
    const payload = buildText({ to: 'US.USERID000000001', body: 'Hello', previewUrl: true })
    expect(payload).toMatchObject({ recipient: 'US.USERID000000001', text: { preview_url: true } })
    expect(payload).not.toHaveProperty('to')
  })

  it('quotes only real Meta message ids', () => {
    expect(buildText({ to, body: 'Hi', replyTo: 'wamid.TEST0001' })).toMatchObject({
      context: { message_id: 'wamid.TEST0001' },
    })
    expect(
      buildText({ to, body: 'Hi', replyTo: '6f1c2a34-0000-4000-8000-000000000000' }),
    ).not.toHaveProperty('context')
    expect(buildText({ to, body: 'Hi', replyTo: null })).not.toHaveProperty('context')
  })

  it('refuses an empty body or recipient', () => {
    expect(() => buildText({ to, body: '   ' })).toThrow(TypeError)
    expect(() => buildText({ to: ' - ', body: 'Hi' })).toThrow(TypeError)
  })
})

describe('media', () => {
  it('sends by id or by link, never both', () => {
    expect(buildMedia({ to, type: 'image', id: '700000000000001', caption: 'Look' })).toMatchObject(
      {
        type: 'image',
        image: { id: '700000000000001', caption: 'Look' },
      },
    )
    expect(
      buildMedia({ to, type: 'video', link: 'https://files.example.com/a.mp4' }),
    ).toMatchObject({ video: { link: 'https://files.example.com/a.mp4' } })
    expect(() =>
      buildMedia({ to, type: 'image', id: '1', link: 'https://files.example.com/a.jpg' }),
    ).toThrow(TypeError)
    expect(() => buildMedia({ to, type: 'image' })).toThrow(TypeError)
  })

  it('drops captions where Meta refuses them and never sends an empty one', () => {
    expect(buildMedia({ to, type: 'sticker', id: '1', caption: 'nope' }).sticker).toEqual({
      id: '1',
    })
    expect(buildMedia({ to, type: 'audio', id: '1', caption: 'nope' }).audio).toEqual({ id: '1' })
    expect(buildMedia({ to, type: 'image', id: '1', caption: '  ' }).image).toEqual({ id: '1' })
    expect(buildMedia({ to, type: 'image', id: '1', caption: null }).image).toEqual({ id: '1' })
  })

  it('adds filename to documents and voice to audio only', () => {
    expect(
      buildMedia({ to, type: 'document', id: '1', filename: 'contract.pdf', voice: true }).document,
    ).toEqual({ id: '1', filename: 'contract.pdf' })
    expect(
      buildMedia({ to, type: 'audio', id: '1', voice: true, filename: 'a.ogg' }).audio,
    ).toEqual({ id: '1', voice: true })
    expect(buildMedia({ to, type: 'audio', id: '1', replyTo: 'wamid.X' })).toMatchObject({
      context: { message_id: 'wamid.X' },
      audio: { id: '1' },
    })
  })

  it('knows the size caps', () => {
    expect(WHATSAPP_MEDIA_LIMITS.video).toBe(16 * 1024 * 1024)
    expect(exceedsMediaLimit('image', 5 * 1024 * 1024)).toBe(false)
    expect(exceedsMediaLimit('image', 5 * 1024 * 1024 + 1)).toBe(true)
  })
})

describe('template', () => {
  it('leaves components out when there is nothing to fill', () => {
    expect(buildTemplate({ to, name: 'hello_world', language: 'en_US', body: [] })).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: { name: 'hello_world', language: { code: 'en_US' } },
    })
  })

  it('builds header, body and button components with every parameter type', () => {
    const payload = buildTemplate({
      to,
      name: 'order_update',
      language: 'pt_BR',
      header: {
        type: 'document',
        link: 'https://files.example.com/invoice.pdf',
        filename: 'invoice.pdf',
      },
      body: ['Maria', '#1234'],
      buttons: [
        { subType: 'url', index: 0, parameters: [{ type: 'text', text: 'track/1234' }] },
        { subType: 'quick_reply', index: 1, parameters: [{ type: 'payload', payload: 'STOP' }] },
        {
          subType: 'copy_code',
          index: 2,
          parameters: [{ type: 'coupon_code', couponCode: 'SAVE10' }],
        },
      ],
    })
    expect(payload.template).toEqual({
      name: 'order_update',
      language: { code: 'pt_BR' },
      components: [
        {
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: { link: 'https://files.example.com/invoice.pdf', filename: 'invoice.pdf' },
            },
          ],
        },
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Maria' },
            { type: 'text', text: '#1234' },
          ],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: 'track/1234' }],
        },
        {
          type: 'button',
          sub_type: 'quick_reply',
          index: '1',
          parameters: [{ type: 'payload', payload: 'STOP' }],
        },
        {
          type: 'button',
          sub_type: 'copy_code',
          index: '2',
          parameters: [{ type: 'coupon_code', coupon_code: 'SAVE10' }],
        },
      ],
    })
  })

  it('supports media by id, text headers, currency and date parameters', () => {
    const image = buildTemplate({
      to,
      name: 't',
      language: 'pt_BR',
      header: { type: 'image', id: '700000000000001', filename: 'ignored.jpg' },
    })
    expect(image.template).toMatchObject({
      components: [
        { type: 'header', parameters: [{ type: 'image', image: { id: '700000000000001' } }] },
      ],
    })
    const textHeader = buildTemplate({
      to,
      name: 't',
      language: 'pt_BR',
      header: { type: 'text', text: 'Maria' },
    })
    expect(textHeader.template).toMatchObject({
      components: [{ parameters: [{ type: 'text', text: 'Maria' }] }],
    })
    const money = buildTemplate({
      to,
      name: 't',
      language: 'pt_BR',
      buttons: [
        {
          subType: 'flow',
          index: 0,
          parameters: [
            { type: 'currency', fallbackValue: 'R$ 10,00', code: 'BRL', amount1000: 10000 },
            { type: 'date_time', fallbackValue: 'January 1' },
          ],
        },
      ],
    })
    expect(money.template).toMatchObject({
      components: [
        {
          parameters: [
            {
              type: 'currency',
              currency: { fallback_value: 'R$ 10,00', code: 'BRL', amount_1000: 10000 },
            },
            { type: 'date_time', date_time: { fallback_value: 'January 1' } },
          ],
        },
      ],
    })
  })
})

describe('reaction, interactive and read receipts', () => {
  it('builds a reaction and its removal', () => {
    expect(buildReaction({ to, messageId: 'wamid.TEST0001', emoji: '\u{1F44D}' })).toMatchObject({
      type: 'reaction',
      reaction: { message_id: 'wamid.TEST0001', emoji: '\u{1F44D}' },
    })
    expect(buildReaction({ to, messageId: 'wamid.TEST0001', emoji: null }).reaction).toEqual({
      message_id: 'wamid.TEST0001',
      emoji: '',
    })
  })

  it('builds reply buttons within the limits', () => {
    const payload = buildButtons({
      to,
      body: 'Confirm?',
      header: 'Visit',
      footer: 'Reply below',
      buttons: [
        { id: 'yes', title: 'Yes' },
        { id: 'no', title: 'No' },
      ],
    })
    expect(payload.interactive).toEqual({
      type: 'button',
      header: { type: 'text', text: 'Visit' },
      footer: { text: 'Reply below' },
      body: { text: 'Confirm?' },
      action: {
        buttons: [
          { type: 'reply', reply: { id: 'yes', title: 'Yes' } },
          { type: 'reply', reply: { id: 'no', title: 'No' } },
        ],
      },
    })
    expect(() => buildButtons({ to, body: 'x', buttons: [] })).toThrow(TypeError)
    const four = [1, 2, 3, 4].map((n) => ({ id: String(n), title: String(n) }))
    expect(() => buildButtons({ to, body: 'x', buttons: four })).toThrow(TypeError)
    expect(() =>
      buildButtons({ to, body: 'x', buttons: [{ id: '1', title: 'x'.repeat(21) }] }),
    ).toThrow(TypeError)
  })

  it.each([
    ['an id twice', { body: 'x', buttons: [1, 2].map((n) => ({ id: 'a', title: `${n}` })) }],
    ['a title twice', { body: 'x', buttons: ['a', 'b'].map((id) => ({ id, title: 'Yes' })) }],
    ['an id above 256', { body: 'x', buttons: [{ id: 'x'.repeat(257), title: 'Yes' }] }],
    [
      'a header above 60',
      { body: 'x', header: 'x'.repeat(61), buttons: [{ id: 'a', title: 'A' }] },
    ],
    [
      'a footer above 60',
      { body: 'x', footer: 'x'.repeat(61), buttons: [{ id: 'a', title: 'A' }] },
    ],
    ['a text above 1024', { body: 'x'.repeat(1025), buttons: [{ id: 'a', title: 'Yes' }] }],
  ])('refuses buttons with %s', (_what, input) => {
    expect(() => buildButtons({ to, ...input })).toThrow(TypeError)
  })

  it.each([
    ['two sections and one without a title', [{ title: 'A', rows: [1] }, { rows: [2] }]],
    ['a section title above 24', [{ title: 'x'.repeat(25), rows: [1] }]],
    ['an id twice', [{ rows: [1, 1] }]],
  ])('refuses a list with %s', (_what, sections) => {
    expect(() =>
      buildList({
        to,
        body: 'x',
        button: 'Open',
        sections: sections.map(({ rows, ...section }) => ({
          ...section,
          rows: rows.map((n) => ({ id: `${n}`, title: `${n}` })),
        })),
      }),
    ).toThrow(TypeError)
  })

  it('refuses a list row above the limits', () => {
    for (const extra of [{ title: 'x'.repeat(25) }, { description: 'x'.repeat(73) }]) {
      const rows = [{ id: 'a', title: 'A', ...extra }]
      expect(() => buildList({ to, body: 'x', button: 'Open', sections: [{ rows }] })).toThrow(
        TypeError,
      )
    }
  })

  it('refuses a URL button that does not open a page', () => {
    const button = { to, body: 'x', displayText: 'Open', url: 'javascript:1' }
    expect(() => buildCtaUrl(button)).toThrow(TypeError)
  })

  it('builds a list and a URL button', () => {
    const list = buildList({
      to,
      body: 'Pick a plan',
      button: 'Plans',
      sections: [
        { title: 'Monthly', rows: [{ id: 'basic', title: 'Basic', description: 'Up to 3 users' }] },
        { title: 'Yearly', rows: [{ id: 'pro', title: 'Pro' }] },
      ],
    })
    expect(list.interactive).toEqual({
      type: 'list',
      body: { text: 'Pick a plan' },
      action: {
        button: 'Plans',
        sections: [
          {
            title: 'Monthly',
            rows: [{ id: 'basic', title: 'Basic', description: 'Up to 3 users' }],
          },
          { title: 'Yearly', rows: [{ id: 'pro', title: 'Pro' }] },
        ],
      },
    })
    expect(() => buildList({ to, body: 'x', button: 'Plans', sections: [] })).toThrow(TypeError)
    expect(() =>
      buildList({
        to,
        body: 'x',
        button: 'x'.repeat(21),
        sections: [{ rows: [{ id: '1', title: '1' }] }],
      }),
    ).toThrow(TypeError)
    expect(
      buildCtaUrl({
        to,
        body: 'Track it',
        displayText: 'Open',
        url: 'https://shop.example.com/t/1',
      }).interactive,
    ).toEqual({
      type: 'cta_url',
      body: { text: 'Track it' },
      action: {
        name: 'cta_url',
        parameters: { display_text: 'Open', url: 'https://shop.example.com/t/1' },
      },
    })
  })

  it('marks as read, optionally with the typing indicator', () => {
    expect(buildMarkAsRead({ messageId: 'wamid.TEST0001' })).toEqual({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: 'wamid.TEST0001',
    })
    expect(buildMarkAsRead({ messageId: 'wamid.TEST0001', typing: true })).toMatchObject({
      typing_indicator: { type: 'text' },
    })
  })
})

describe('sendMessage', () => {
  it('posts to the phone number and returns the message id', async () => {
    const { fetch, calls } = mockFetch([
      json({
        messaging_product: 'whatsapp',
        contacts: [{ input: CUSTOMER_PHONE, wa_id: CUSTOMER_PHONE }],
        messages: [{ id: 'wamid.OUT0001' }],
      }),
      json({ success: true }),
    ])
    const client = createGraphClient({ accessToken: TOKEN, fetch })
    const result = await sendMessage(client, PHONE_NUMBER_ID, buildText({ to, body: 'Hello' }))
    expect(result).toMatchObject({ messageId: 'wamid.OUT0001', recipientWaId: CUSTOMER_PHONE })
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${PHONE_NUMBER_ID}/messages`)
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(calls[0]?.body).toMatchObject({ type: 'text', to: CUSTOMER_PHONE })
    expect(
      await sendMessage(client, PHONE_NUMBER_ID, buildMarkAsRead({ messageId: 'wamid.TEST0001' })),
    ).toMatchObject({ messageId: null, recipientWaId: null })
    await expect(sendMessage(client, 'me/../x', {})).rejects.toThrow(TypeError)
  })
})

describe('identity helpers', () => {
  it('recognizes business scoped user ids', () => {
    expect(isBsuid('BR.A1b2C3')).toBe(true)
    expect(isBsuid('BR.ENT.A1b2C3')).toBe(false)
    expect(isBsuid('5511999998888')).toBe(false)
    expect(isBsuid(42)).toBe(false)
    expect(recipientField('BR.A1b2C3')).toEqual({ recipient: 'BR.A1b2C3' })
    expect(recipientField('5511999998888')).toEqual({ to: '5511999998888' })
    expect(normalizeRecipient(' BR.A1b2C3 ')).toBe('BR.A1b2C3')
    expect(normalizeRecipient('+55 (11) 99999-8888')).toBe('5511999998888')
    expect(normalizeRecipient(null)).toBeNull()
    expect(partyFromAddress('BR.A1b2C3')).toMatchObject({
      id: 'BR.A1b2C3',
      phone: null,
      userId: 'BR.A1b2C3',
    })
    expect(partyFromAddress(null)).toBeNull()
  })

  it('matches Brazilian mobile numbers with and without the ninth digit', () => {
    expect(brazilianNumberVariants('5511999998888')).toEqual(['5511999998888', '551199998888'])
    expect(brazilianNumberVariants('551199998888')).toEqual(['551199998888', '5511999998888'])
    expect(brazilianNumberVariants('551133334444')).toEqual(['551133334444'])
    expect(brazilianNumberVariants('+1 555 123 4567')).toEqual([CUSTOMER_PHONE])
    expect(samePhoneLine('+55 11 99999-8888', '551199998888')).toBe(true)
    expect(samePhoneLine('5511999998888', '5511999997777')).toBe(false)
  })
})
