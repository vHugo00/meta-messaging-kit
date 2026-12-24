import { describe, expect, it } from 'vitest'
import { createGraphClient } from '../src/graph.js'
import * as instagram from '../src/instagram.js'
import * as messenger from '../src/messenger.js'
import { json, mockFetch, PAGE_ID, TOKEN } from './helpers.js'

const recipientId = '520000000000001'
const channels = [
  ['instagram', instagram],
  ['messenger', messenger],
] as const
const reply = { title: 'Yes', payload: 'YES' }
const link = { type: 'url', title: 'Open', url: 'https://example.com' } as const
const call = { type: 'phone', title: 'Call', phoneNumber: '+15551234567' } as const

describe.each(channels)('%s', (_name, channel) => {
  it('builds quick replies next to the text', () => {
    expect(channel.buildQuickReplies({ recipientId, text: 'Sure?', replies: [reply] })).toEqual({
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: {
        text: 'Sure?',
        quick_replies: [{ content_type: 'text', title: 'Yes', payload: 'YES' }],
      },
    })
  })

  it('keeps the tag and the quoted message', () => {
    const options = { recipientId, tag: 'HUMAN_AGENT', replyToMid: 'mid.1' } as const
    const expected = {
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
      reply_to: { mid: 'mid.1' },
    }
    expect(
      channel.buildQuickReplies({ ...options, text: 'Sure?', replies: [reply] }),
    ).toMatchObject(expected)
    expect(channel.buildButtons({ ...options, text: 'Hi', buttons: [link] })).toMatchObject(
      expected,
    )
    expect(
      channel.buildCards({ ...options, cards: [{ title: 'A', subtitle: 'B' }] }),
    ).toMatchObject(expected)
  })

  it('accepts 13 quick replies with titles and payloads at the limit', () => {
    const replies = Array.from({ length: 13 }, () => ({
      title: 'a'.repeat(20),
      payload: 'p'.repeat(1000),
    }))
    expect(() => channel.buildQuickReplies({ recipientId, text: 'x', replies })).not.toThrow()
  })

  it.each([
    ['none', []],
    ['14 replies', Array.from({ length: 14 }, () => reply)],
    ['an empty title', [{ ...reply, title: ' ' }]],
    ['a title of 21 characters', [{ ...reply, title: 'a'.repeat(21) }]],
    ['an empty payload', [{ ...reply, payload: '' }]],
    ['a payload of 1001 characters', [{ ...reply, payload: 'p'.repeat(1001) }]],
  ])('refuses quick replies with %s', (_case, replies) => {
    expect(() => channel.buildQuickReplies({ recipientId, text: 'x', replies })).toThrow(TypeError)
  })

  it('refuses quick replies without text', () => {
    expect(() => channel.buildQuickReplies({ recipientId, text: ' ', replies: [reply] })).toThrow(
      'empty',
    )
  })

  it('builds a text with buttons', () => {
    const payload = channel.buildButtons({
      recipientId,
      text: 'How can we help?',
      buttons: [link, { type: 'postback', title: 'Talk', payload: 'TALK' }],
    })
    expect(payload.message).toEqual({
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text: 'How can we help?',
          buttons: [
            { type: 'web_url', title: 'Open', url: 'https://example.com' },
            { type: 'postback', title: 'Talk', payload: 'TALK' },
          ],
        },
      },
    })
  })

  it.each([
    ['no buttons', 'x', []],
    ['4 buttons', 'x', [link, link, link, link]],
    ['an empty text', ' ', [link]],
    ['a text of 641 characters', 'a'.repeat(641), [link]],
    ['an empty title', 'x', [{ ...link, title: '' }]],
    ['a url that is not http', 'x', [{ ...link, url: 'javascript:alert(1)' }]],
    ['an empty payload', 'x', [{ type: 'postback' as const, title: 'A', payload: '' }]],
    [
      'a payload of 1001 characters',
      'x',
      [{ type: 'postback' as const, title: 'A', payload: 'p'.repeat(1001) }],
    ],
  ])('refuses buttons with %s', (_case, text, buttons) => {
    expect(() => channel.buildButtons({ recipientId, text, buttons })).toThrow(TypeError)
  })

  it('builds cards', () => {
    const payload = channel.buildCards({
      recipientId,
      cards: [
        {
          title: 'Blue shirt',
          subtitle: 'Cotton',
          imageUrl: 'https://example.com/a.png',
          url: 'https://example.com/a',
          buttons: [link],
        },
        { title: 'Red shirt', subtitle: 'Linen' },
      ],
    })
    expect(payload.message).toEqual({
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: [
            {
              title: 'Blue shirt',
              subtitle: 'Cotton',
              image_url: 'https://example.com/a.png',
              default_action: { type: 'web_url', url: 'https://example.com/a' },
              buttons: [{ type: 'web_url', title: 'Open', url: 'https://example.com' }],
            },
            { title: 'Red shirt', subtitle: 'Linen' },
          ],
        },
      },
    })
  })

  it.each([
    ['no cards', []],
    ['11 cards', Array.from({ length: 11 }, () => ({ title: 'A', subtitle: 'B' }))],
    ['only a title', [{ title: 'A' }]],
    ['a title of 81 characters', [{ title: 'a'.repeat(81), subtitle: 'B' }]],
    ['a subtitle of 81 characters', [{ title: 'A', subtitle: 'b'.repeat(81) }]],
    ['an image that is not http', [{ title: 'A', imageUrl: 'ftp://example.com/a.png' }]],
    ['a url that is not http', [{ title: 'A', url: 'javascript:alert(1)' }]],
    ['4 buttons', [{ title: 'A', buttons: [link, link, link, link] }]],
  ])('refuses cards with %s', (_case, cards) => {
    expect(() => channel.buildCards({ recipientId, cards })).toThrow(TypeError)
  })

  it.each([
    ['an image', { imageUrl: 'https://example.com/a.png' }],
    ['a url', { url: 'https://example.com' }],
    ['a button', { buttons: [link] }],
  ])('accepts a card with the title and only %s', (_case, extra) => {
    expect(() =>
      channel.buildCards({ recipientId, cards: [{ title: 'A', ...extra }] }),
    ).not.toThrow()
  })

  it('sends a private reply to the Page edge, without messaging_type', async () => {
    const { fetch, calls } = mockFetch([
      json({ recipient_id: recipientId, message_id: 'mid.OUT0001' }),
    ])
    const payload = channel.buildPrivateReply({ commentId: '17900000000000001', text: 'Hello' })
    expect(payload).toEqual({
      recipient: { comment_id: '17900000000000001' },
      message: { text: 'Hello' },
    })
    const result = await channel.sendPrivateReply(
      createGraphClient({ accessToken: TOKEN, fetch }),
      PAGE_ID,
      payload,
    )
    expect(result).toMatchObject({ messageId: 'mid.OUT0001', recipientId })
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${PAGE_ID}/messages`)
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(payload)
    await expect(
      channel.sendPrivateReply(createGraphClient({ accessToken: TOKEN, fetch }), '1/../2', payload),
    ).rejects.toThrow('pageId')
  })

  it.each([
    ['no target', { text: 'x' }],
    ['two targets', { commentId: '1', postId: '1_2', text: 'x' }],
    ['a malformed id', { commentId: '1/../2', text: 'x' }],
    ['an empty text', { commentId: '1', text: '' }],
  ])('refuses a private reply with %s', (_case, input) => {
    expect(() => channel.buildPrivateReply(input)).toThrow(TypeError)
  })
})

describe('what only Messenger has', () => {
  it('asks for the phone and the email, and shows an image', () => {
    const replies = [
      { type: 'phone' as const },
      { type: 'email' as const },
      { ...reply, imageUrl: 'https://example.com/i.png' },
    ]
    const payload = messenger.buildQuickReplies({ recipientId, text: 'x', replies })
    expect(payload.message).toMatchObject({
      quick_replies: [
        { content_type: 'user_phone_number' },
        { content_type: 'user_email' },
        { content_type: 'text', image_url: 'https://example.com/i.png' },
      ],
    })
    for (const only of replies) {
      expect(() =>
        instagram.buildQuickReplies({ recipientId, text: 'x', replies: [only] }),
      ).toThrow('Instagram')
    }
  })

  it('refuses a quick reply image that is not http', () => {
    const replies = [{ ...reply, imageUrl: 'ftp://example.com/i.png' }]
    expect(() => messenger.buildQuickReplies({ recipientId, text: 'x', replies })).toThrow('http')
  })

  it('has a call button', () => {
    const input = { recipientId, text: 'x', buttons: [call] }
    expect(messenger.buildButtons(input).message).toMatchObject({
      attachment: {
        payload: { buttons: [{ type: 'phone_number', title: 'Call', payload: '+15551234567' }] },
      },
    })
    expect(() => instagram.buildButtons(input)).toThrow('Instagram')
    for (const phoneNumber of ['15551234567', '+1', '+abcdefgh']) {
      expect(() =>
        messenger.buildButtons({ ...input, buttons: [{ ...call, phoneNumber }] }),
      ).toThrow('international')
    }
  })

  it('answers a post in private', () => {
    const input = { postId: '1000_2000', text: 'x' }
    expect(messenger.buildPrivateReply(input).recipient).toEqual({ post_id: '1000_2000' })
    expect(() => instagram.buildPrivateReply(input)).toThrow('Instagram')
  })
})
