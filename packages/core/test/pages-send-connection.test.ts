import { describe, expect, it } from 'vitest'
import { createGraphClient, type FetchLike } from '../src/graph.js'
import * as core from '../src/index.js'
import * as instagram from '../src/instagram.js'
import * as messenger from '../src/messenger.js'
import {
  getLinkedInstagramAccount,
  getPageAccessToken,
  INSTAGRAM_SCOPES,
  invalidSubscriptionFields,
  listGrantedPages,
  MESSENGER_SCOPES,
  subscribePageToApp,
  unsubscribePageFromApp,
} from '../src/pages/connection.js'
import { buildSenderAction, textSize } from '../src/pages/send.js'
import {
  APP_ID,
  APP_SECRET,
  graphError,
  IG_ACCOUNT_ID,
  json,
  mockFetch,
  PAGE_ID,
  type RecordedCall,
  TOKEN,
} from './helpers.js'

const PSID = '520000000000001'
const PAGE_TOKEN = 'EAAPAGETOKENPLACEHOLDER000000000'
const BUSINESS_ID = '210000000000001'
const client = (fetch: FetchLike, token = PAGE_TOKEN) =>
  createGraphClient({ accessToken: token, fetch })
const route = (handlers: Record<string, (call: RecordedCall) => Response>) =>
  mockFetch((call) => {
    const path = call.url.pathname.replace('/v25.0/', '')
    const handler = handlers[`${call.method} ${path}`]
    return handler
      ? handler(call)
      : graphError(100, { message: `Unsupported get request for ${path}` })
  })

describe('text', () => {
  it('builds a response inside the window', () => {
    expect(messenger.buildText({ recipientId: PSID, text: 'Hello' })).toEqual({
      recipient: { id: PSID },
      messaging_type: 'RESPONSE',
      message: { text: 'Hello' },
    })
  })

  it.each([
    ['instagram', instagram],
    ['messenger', messenger],
  ])('adds the HUMAN_AGENT tag for answers after 24 hours on %s', (_name, channel) => {
    expect(
      channel.buildText({ recipientId: PSID, text: 'Hello', tag: 'HUMAN_AGENT' }),
    ).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
  })

  it.each([
    ['instagram', instagram],
    ['messenger', messenger],
  ])('quotes a message on %s next to the message, where Meta reads it', (_name, channel) => {
    const quote = { recipientId: PSID, replyToMid: 'mid.TEST0001' }
    expect(channel.buildText({ ...quote, text: 'Hi' })).toEqual({
      recipient: { id: PSID },
      messaging_type: 'RESPONSE',
      message: { text: 'Hi' },
      reply_to: { mid: 'mid.TEST0001' },
    })
    expect(
      channel.buildAttachment({ ...quote, type: 'image', attachmentId: '540000000000001' }),
    ).toMatchObject({ reply_to: { mid: 'mid.TEST0001' } })
  })

  it('refuses empty text, oversized text and odd recipients', () => {
    expect(() => messenger.buildText({ recipientId: PSID, text: ' ' })).toThrow(TypeError)
    expect(() => messenger.buildText({ recipientId: PSID, text: 'x'.repeat(2001) })).toThrow(
      'splitText',
    )
    expect(() => instagram.buildText({ recipientId: PSID, text: '\u00e9'.repeat(501) })).toThrow(
      'splitText',
    )
    expect(() => messenger.buildText({ recipientId: 'me', text: 'Hi' })).toThrow(TypeError)
  })

  it('counts bytes on Instagram and characters on Messenger', () => {
    expect(textSize('instagram', 'a\u00e9\u{1F600}')).toBe(7)
    expect(textSize('messenger', 'a\u00e9\u{1F600}')).toBe(4)
    expect(instagram.TEXT_LIMITS.instagram).toEqual({ max: 1000, unit: 'bytes' })
  })

  it('splits long text at natural breaks within each limit', () => {
    expect(messenger.splitText('Short')).toEqual(['Short'])
    expect(messenger.splitText(null)).toEqual([])
    expect(messenger.splitText('   ')).toEqual([])

    const paragraphs = `${'First paragraph. '.repeat(70)}\n\n${'Second paragraph. '.repeat(70)}`
    const parts = messenger.splitText(paragraphs)
    expect(parts).toHaveLength(2)
    expect(parts[0]?.endsWith('First paragraph.')).toBe(true)
    expect(parts[1]?.startsWith('Second paragraph.')).toBe(true)

    const accented = 'Ol\u00e1, tudo bem? '.repeat(100)
    const igParts = instagram.splitText(accented)
    expect(igParts.length).toBeGreaterThan(1)
    for (const part of igParts) expect(textSize('instagram', part)).toBeLessThanOrEqual(1000)
    expect(igParts.join(' ').replace(/\s+/g, ' ').trim()).toBe(accented.trim())

    const lines = `${'line one '.repeat(150)}\n${'line two '.repeat(150)}`
    expect(messenger.splitText(lines)[0]?.endsWith('line one')).toBe(true)
    const words = 'word '.repeat(450)
    for (const part of messenger.splitText(words)) expect(part.length).toBeLessThanOrEqual(2000)

    const solid = '\u{1F600}'.repeat(300)
    const emoji = instagram.splitText(solid)
    expect(emoji).toHaveLength(2)
    expect(emoji[0]).toBe('\u{1F600}'.repeat(250))
    expect(emoji.join('')).toBe(solid)
  })
})

describe('attachments, reactions and sender actions', () => {
  it('builds an attachment by URL or by id', () => {
    expect(
      messenger.buildAttachment({
        recipientId: PSID,
        type: 'image',
        url: 'https://files.example.com/a.jpg',
      }),
    ).toEqual({
      recipient: { id: PSID },
      messaging_type: 'RESPONSE',
      message: {
        attachment: {
          type: 'image',
          payload: { url: 'https://files.example.com/a.jpg', is_reusable: true },
        },
      },
    })
    expect(
      instagram.buildAttachment({
        recipientId: PSID,
        type: 'audio',
        attachmentId: '540000000000001',
        tag: 'HUMAN_AGENT',
      }),
    ).toMatchObject({
      tag: 'HUMAN_AGENT',
      message: { attachment: { type: 'audio', payload: { attachment_id: '540000000000001' } } },
    })
    expect(
      messenger.buildAttachment({
        recipientId: PSID,
        type: 'file',
        url: 'https://files.example.com/a.pdf',
        reusable: false,
      }),
    ).toMatchObject({
      message: { attachment: { payload: { is_reusable: false } } },
    })
  })

  it('refuses both, neither, or a URL that is not https', () => {
    expect(() => messenger.buildAttachment({ recipientId: PSID, type: 'image' })).toThrow(TypeError)
    expect(() =>
      messenger.buildAttachment({
        recipientId: PSID,
        type: 'image',
        url: 'https://files.example.com/a.jpg',
        attachmentId: '1',
      }),
    ).toThrow(TypeError)
    expect(() =>
      messenger.buildAttachment({
        recipientId: PSID,
        type: 'image',
        url: 'http://files.example.com/a.jpg',
      }),
    ).toThrow('https')
  })

  it('reacts with any emoji on Messenger and only with love on Instagram', () => {
    expect(
      messenger.buildReaction({ recipientId: PSID, messageId: 'mid.TEST0001', emoji: '\u{1F44D}' }),
    ).toEqual({
      recipient: { id: PSID },
      sender_action: 'react',
      payload: { message_id: 'mid.TEST0001', reaction: '\u{1F44D}' },
    })
    expect(
      instagram.buildReaction({
        recipientId: PSID,
        messageId: 'mid.TEST0001',
        emoji: '\u2764\uFE0F',
      }),
    ).toMatchObject({ payload: { reaction: 'love' } })
    expect(
      instagram.buildReaction({ recipientId: PSID, messageId: 'mid.TEST0001', emoji: '\u{1F44D}' }),
    ).toBeNull()
    expect(
      instagram.buildReaction({ recipientId: PSID, messageId: 'mid.TEST0001', emoji: null }),
    ).toEqual({
      recipient: { id: PSID },
      sender_action: 'unreact',
      payload: { message_id: 'mid.TEST0001' },
    })
    expect(() => messenger.buildReaction({ recipientId: 'x', messageId: 'm', emoji: '' })).toThrow(
      TypeError,
    )
  })

  it('builds sender actions', () => {
    expect(buildSenderAction(PSID, 'typing_on')).toEqual({
      recipient: { id: PSID },
      sender_action: 'typing_on',
    })
    expect(() => messenger.buildSenderAction('x', 'mark_seen')).toThrow(TypeError)
  })

  it('knows which audio Instagram plays', () => {
    expect(instagram.instagramPlaysAudio('audio/mp4')).toBe(true)
    expect(instagram.instagramPlaysAudio('audio/wav; rate=16000')).toBe(true)
    expect(instagram.instagramPlaysAudio('audio/ogg; codecs=opus')).toBe(false)
  })
})

describe('sending', () => {
  it('posts to me/messages with the Page token in the header', async () => {
    const { fetch, calls } = mockFetch([json({ recipient_id: PSID, message_id: 'mid.OUT0001' })])
    const result = await messenger.sendMessage(
      client(fetch),
      messenger.buildText({ recipientId: PSID, text: 'Hello' }),
    )
    expect(result).toMatchObject({ messageId: 'mid.OUT0001', recipientId: PSID })
    expect(calls[0]?.url.toString()).toBe('https://graph.facebook.com/v25.0/me/messages')
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${PAGE_TOKEN}`)
  })

  it('uploads an attachment, on the Instagram platform when needed', async () => {
    const { fetch, calls } = mockFetch([
      json({ attachment_id: '540000000000001' }),
      json({ attachment_id: '540000000000002' }),
      json({}),
    ])
    const input = {
      type: 'audio' as const,
      data: new Uint8Array([1]),
      mimeType: 'audio/wav',
      filename: 'voice.wav',
    }
    expect(await instagram.uploadAttachment(client(fetch), input)).toBe('540000000000001')
    expect(calls[0]?.url.searchParams.get('platform')).toBe('instagram')
    const form = calls[0]?.init.body as FormData
    expect(JSON.parse(String(form.get('message')))).toEqual({
      attachment: { type: 'audio', payload: { is_reusable: true } },
    })
    expect((form.get('filedata') as File).name).toBe('voice.wav')
    expect(
      await messenger.uploadAttachment(client(fetch), { ...input, data: new Blob(['x']) }),
    ).toBe('540000000000002')
    expect(calls[1]?.url.searchParams.has('platform')).toBe(false)
    await expect(messenger.uploadAttachment(client(fetch), input)).rejects.toThrow('attachment id')
  })
})

describe('listing granted Pages', () => {
  const page = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: `Page ${id}`,
    access_token: PAGE_TOKEN,
    category: 'Shopping',
    ...extra,
  })

  it('reads me/accounts with the linked Instagram account', async () => {
    const { fetch, calls } = route({
      'GET me/accounts': () =>
        json({
          data: [
            page(PAGE_ID, {
              instagram_business_account: {
                id: IG_ACCOUNT_ID,
                username: 'example.store',
                name: 'Example Store',
              },
            }),
          ],
        }),
      'GET me/businesses': () => json({ data: [] }),
    })
    const result = await listGrantedPages(client(fetch, TOKEN))
    expect(result.pages).toEqual([
      {
        id: PAGE_ID,
        name: `Page ${PAGE_ID}`,
        accessToken: PAGE_TOKEN,
        category: 'Shopping',
        instagram: {
          id: IG_ACCOUNT_ID,
          username: 'example.store',
          name: 'Example Store',
          profilePictureUrl: null,
        },
        via: 'accounts',
      },
    ])
    expect(result.withoutToken).toEqual([])
    expect(result.problems).toEqual([])
    expect(result.complete).toBe(true)
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(calls[0]?.url.toString()).not.toContain(TOKEN)
  })

  it('finds Pages of a business portfolio when me/accounts answers an empty list', async () => {
    const { fetch } = route({
      'GET me/accounts': () => json({ data: [] }),
      'GET me/businesses': () =>
        json({ data: [{ id: BUSINESS_ID, name: 'Example Holding' }, { id: 'not-an-id' }] }),
      [`GET ${BUSINESS_ID}/owned_pages`]: () => json({ data: [page(PAGE_ID)] }),
      [`GET ${BUSINESS_ID}/client_pages`]: () =>
        json({
          data: [page(PAGE_ID), page('300000000000002', { instagram_business_account: {} })],
        }),
    })
    const result = await listGrantedPages(client(fetch, TOKEN))
    expect(result.pages.map((p) => [p.id, p.via, p.instagram])).toEqual([
      [PAGE_ID, 'business', null],
      ['300000000000002', 'business', null],
    ])
  })

  it('names Pages that come without a token instead of dropping them', async () => {
    const { fetch } = route({
      'GET me/accounts': () =>
        json({ data: [{ id: PAGE_ID, name: 'No role here' }, { name: 'no id' }, 'junk'] }),
      'GET me/businesses': () => graphError(100, { message: 'requires business_management' }),
    })
    const result = await listGrantedPages(client(fetch, TOKEN))
    expect(result.pages).toEqual([])
    expect(result.withoutToken).toEqual([PAGE_ID])
    expect(result.problems).toEqual([{ step: 'me/businesses', code: 100, subcode: null }])
    // The missing business_management permission is expected: the list is still whole.
    expect(result.complete).toBe(true)
  })

  it.each([
    ['me/accounts', graphError(2, {}, 500)],
    ['me/businesses', graphError(4)],
    [`${BUSINESS_ID}/owned_pages`, graphError(1, {}, 500)],
  ])('says the list is not complete when %s fails on the Meta side', async (path, answer) => {
    const { fetch } = route({
      'GET me/accounts': () => json({ data: [] }),
      'GET me/businesses': () => json({ data: [{ id: BUSINESS_ID }] }),
      [`GET ${BUSINESS_ID}/owned_pages`]: () => json({ data: [] }),
      [`GET ${BUSINESS_ID}/client_pages`]: () => json({ data: [] }),
      [`GET ${path}`]: () => answer.clone(),
    })
    const result = await listGrantedPages(client(fetch, TOKEN))
    expect(result).toMatchObject({ pages: [], withoutToken: [], complete: false })
  })

  it('says the list is not complete when it was cut short', async () => {
    const { fetch } = route({
      'GET me/accounts': () => json({ data: [page(PAGE_ID)] }),
      'GET me/businesses': () =>
        json({ data: [{ id: BUSINESS_ID }, { id: '600000000000002' }, { id: '600000000000003' }] }),
      [`GET ${BUSINESS_ID}/owned_pages`]: () => json({ data: [] }),
      [`GET ${BUSINESS_ID}/client_pages`]: () => json({ data: [] }),
    })
    const cut = await listGrantedPages(client(fetch, TOKEN), { maxBusinesses: 1 })
    expect(cut.pages.map((p) => p.id)).toEqual([PAGE_ID])
    expect(cut.complete).toBe(false)

    // A next link that leaves the Graph origin is refused, so the rest was never read.
    const { fetch: paged } = route({
      'GET me/accounts': () =>
        json({ data: [page(PAGE_ID)], paging: { next: 'https://elsewhere.example.com/next' } }),
      'GET me/businesses': () => json({ data: [] }),
    })
    expect((await listGrantedPages(client(paged, TOKEN))).complete).toBe(false)
  })

  it('prefers a token found later for a Page first listed without one', async () => {
    const { fetch } = route({
      'GET me/accounts': () => json({ data: [{ id: PAGE_ID }] }),
      'GET me/businesses': () => json({ data: [{ id: BUSINESS_ID }] }),
      [`GET ${BUSINESS_ID}/owned_pages`]: () => json({ data: [page(PAGE_ID)] }),
    })
    const result = await listGrantedPages(client(fetch, TOKEN))
    expect(result.pages.map((p) => p.id)).toEqual([PAGE_ID])
    expect(result.withoutToken).toEqual([])
    expect(result.problems).toEqual([{ step: 'business/client_pages', code: 100, subcode: null }])
  })

  it('falls back to the Pages named in the granular scopes of the token', async () => {
    const { fetch, calls } = route({
      'GET me/accounts': () => json({ data: [] }),
      'GET me/businesses': () => json({ data: [] }),
      'GET debug_token': () =>
        json({
          data: {
            app_id: APP_ID,
            is_valid: true,
            granular_scopes: [
              { scope: 'pages_show_list', target_ids: [PAGE_ID, '300000000000002', 'bad id'] },
            ],
          },
        }),
      [`GET ${PAGE_ID}`]: () => json(page(PAGE_ID)),
    })
    const result = await listGrantedPages(client(fetch, TOKEN), {
      appId: APP_ID,
      appSecret: APP_SECRET,
      userToken: TOKEN,
      fetch,
    })
    expect(result.pages.map((p) => [p.id, p.via])).toEqual([[PAGE_ID, 'granular_scope']])
    expect(result.problems).toEqual([{ step: 'page_node', code: 100, subcode: null }])
    // The token names this Page and Meta refuses to hand it over: not the same as "no Pages".
    expect(result.withoutToken).toEqual(['300000000000002'])
    expect(result.complete).toBe(true)
    expect(calls.find((c) => c.url.pathname.endsWith('debug_token'))?.headers.authorization).toBe(
      `Bearer ${APP_ID}|${APP_SECRET}`,
    )
  })

  it('records every failure without throwing', async () => {
    const failing: FetchLike = async () => {
      throw new TypeError('network down')
    }
    const result = await listGrantedPages(client(failing, TOKEN), {
      appId: APP_ID,
      appSecret: APP_SECRET,
      userToken: TOKEN,
      fetch: failing,
    })
    expect(result.pages).toEqual([])
    expect(result.problems.map((p) => p.step)).toEqual([
      'me/accounts',
      'me/businesses',
      'debug_token',
    ])
    expect(result.problems[0]).toEqual({ step: 'me/accounts', code: null, subcode: null })
    expect(result.complete).toBe(false)
  })

  it('lists the scopes each channel needs', () => {
    expect(MESSENGER_SCOPES).toContain('pages_messaging')
    expect(MESSENGER_SCOPES).toContain('business_management')
    expect(INSTAGRAM_SCOPES).toContain('instagram_manage_messages')
  })
})

describe('Page tokens, subscription and profiles', () => {
  it('reads the token of one Page and its Instagram account', async () => {
    const { fetch } = mockFetch([
      json({ access_token: PAGE_TOKEN, id: PAGE_ID }),
      json({ id: PAGE_ID }),
      json({
        id: PAGE_ID,
        instagram_business_account: {
          id: IG_ACCOUNT_ID,
          username: 'example.store',
          profile_picture_url: 'https://scontent.example.com/p.jpg',
        },
      }),
      json({ id: PAGE_ID }),
    ])
    expect(await getPageAccessToken(client(fetch, TOKEN), PAGE_ID)).toBe(PAGE_TOKEN)
    await expect(getPageAccessToken(client(fetch, TOKEN), PAGE_ID)).rejects.toThrow('no role')
    expect(await getLinkedInstagramAccount(client(fetch), PAGE_ID)).toEqual({
      id: IG_ACCOUNT_ID,
      username: 'example.store',
      name: null,
      profilePictureUrl: 'https://scontent.example.com/p.jpg',
    })
    expect(await getLinkedInstagramAccount(client(fetch), PAGE_ID)).toBeNull()
  })

  it('subscribes the app to the Page with valid field names', async () => {
    const { fetch, calls } = mockFetch(() => json({ success: true }))
    await subscribePageToApp(client(fetch), PAGE_ID, messenger.DEFAULT_SUBSCRIBED_FIELDS)
    await subscribePageToApp(client(fetch), PAGE_ID, instagram.DEFAULT_SUBSCRIBED_FIELDS)
    await subscribePageToApp(client(fetch), PAGE_ID, ['messages', 'mention'], {
      allowUnlisted: true,
    })
    await unsubscribePageFromApp(client(fetch), PAGE_ID)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${PAGE_ID}/subscribed_apps`)
    expect(calls[0]?.url.searchParams.get('subscribed_fields')).toBe(
      messenger.DEFAULT_SUBSCRIBED_FIELDS.join(','),
    )
    expect(calls[2]?.url.searchParams.get('subscribed_fields')).toBe('messages,mention')
    expect(calls[3]?.method).toBe('DELETE')
  })

  it.each([{ success: false }, {}])(
    'does not take a 200 for a yes when Meta answers %j',
    async (answer) => {
      const { fetch } = mockFetch(() => json(answer))
      for (const call of [
        subscribePageToApp(client(fetch), PAGE_ID, messenger.DEFAULT_SUBSCRIBED_FIELDS),
        unsubscribePageFromApp(client(fetch), PAGE_ID),
      ]) {
        await expect(call).rejects.toMatchObject({ name: 'GraphApiError', status: 200, code: null })
      }
    },
  )

  it('refuses invalid names before calling Meta, which would reject the whole call', async () => {
    const { fetch, calls } = mockFetch([])
    expect(
      invalidSubscriptionFields(['messages', 'messaging_seen', 'messaging_reactions', 'mention']),
    ).toEqual([
      { field: 'messaging_seen', suggestion: 'message_reads' },
      { field: 'messaging_reactions', suggestion: 'message_reactions' },
      { field: 'mention', suggestion: null },
    ])
    expect(invalidSubscriptionFields(['standby', 'business_integrity', 'feed'])).toEqual([])
    await expect(
      subscribePageToApp(client(fetch), PAGE_ID, ['messages', 'messaging_seen']),
    ).rejects.toThrow('messaging_seen (use message_reads)')
    await expect(
      subscribePageToApp(client(fetch), PAGE_ID, ['messages', 'mention']),
    ).rejects.toThrow('mention')
    await expect(
      subscribePageToApp(client(fetch), PAGE_ID, ['messaging_seen'], { allowUnlisted: true }),
    ).rejects.toThrow(TypeError)
    await expect(subscribePageToApp(client(fetch), PAGE_ID, [])).rejects.toThrow('none given')
    expect(calls).toHaveLength(0)
  })

  it('looks up Instagram and Messenger profiles', async () => {
    const { fetch, calls } = mockFetch([
      json({
        name: 'Maria Example',
        username: 'maria.example',
        profile_pic: 'https://scontent.example.com/m.jpg',
        id: PSID,
      }),
      json({ first_name: 'Maria', last_name: 'Example', id: PSID }),
      json({ id: PSID }),
    ])
    expect(await instagram.getUserProfile(client(fetch), PSID)).toEqual({
      id: PSID,
      name: 'Maria Example',
      username: 'maria.example',
      profilePictureUrl: 'https://scontent.example.com/m.jpg',
    })
    expect(await messenger.getUserProfile(client(fetch), PSID)).toEqual({
      id: PSID,
      name: 'Maria Example',
      username: null,
      profilePictureUrl: null,
    })
    expect((await messenger.getUserProfile(client(fetch), PSID))?.name).toBeNull()
    expect(calls[1]?.url.searchParams.get('fields')).toBe('first_name,last_name,profile_pic')
  })

  it('looks for the participants when Meta answers a profile without a name', async () => {
    const participants = { data: [{ id: PSID, name: 'Maria Example' }] }
    const { fetch } = mockFetch([json({ id: PSID }), json({ data: [{ participants }] })])
    expect((await messenger.getUserProfile(client(fetch), PSID))?.name).toBe('Maria Example')
  })

  it('falls back to the conversation participants on Messenger and never throws', async () => {
    const participants = {
      data: [
        {
          participants: {
            data: [
              { id: PAGE_ID, name: 'Example Store' },
              { id: PSID, name: 'Maria Example' },
            ],
          },
        },
      ],
    }
    const found = mockFetch([graphError(100, { error_subcode: 33 }), json(participants)])
    expect(await messenger.getUserProfile(client(found.fetch), PSID)).toEqual({
      id: PSID,
      name: 'Maria Example',
      username: null,
      profilePictureUrl: null,
    })
    expect(found.calls[1]?.url.searchParams.get('user_id')).toBe(PSID)
    expect(
      await messenger.getUserProfile(
        client(mockFetch([graphError(100), json({ data: [] })]).fetch),
        PSID,
      ),
    ).toBeNull()
    expect(
      await messenger.getUserProfile(
        client(mockFetch([graphError(100), graphError(190, {}, 401)]).fetch),
        PSID,
      ),
    ).toBeNull()
    const igCalls = mockFetch([graphError(100)])
    expect(await instagram.getUserProfile(client(igCalls.fetch), PSID)).toBeNull()
    expect(igCalls.calls).toHaveLength(1)
    expect(await instagram.getUserProfile(client(mockFetch([]).fetch), 'me?fields=x')).toBeNull()
  })
})

describe('package entry point', () => {
  it('exposes every module the spec lists', () => {
    const modules = [
      core.signature,
      core.oauth,
      core.graph,
      core.errors,
      core.whatsapp,
      core.instagram,
      core.messenger,
      core.window,
      core.tokens,
      core.compliance,
    ]
    for (const module of modules) expect(typeof module).toBe('object')
    expect(core.GRAPH_API_VERSION).toMatch(/^v\d+\.\d+$/)
    expect(core.whatsapp.parseWebhook).toBe(core.whatsapp.parseWhatsAppWebhook)
    expect(typeof core.instagram.parseWebhook).toBe('function')
    expect(typeof core.messenger.sendMessage).toBe('function')
    expect(typeof core.verifySignature).toBe('function')
    expect(typeof core.classifyMetaError).toBe('function')
    expect(typeof core.canSend).toBe('function')
    expect(typeof core.batchDedupeKey).toBe('function')
    expect(new core.GraphClient({ fetch: async () => json({}) })).toBeInstanceOf(core.GraphClient)
  })
})
