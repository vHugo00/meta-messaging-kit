import { describe, expect, it } from 'vitest'
import type { EventOfKind, MessagingEvent, MessagingEventKind } from '../src/events.js'
import * as instagramApi from '../src/instagram.js'
import * as messengerApi from '../src/messenger.js'
import {
  CDN,
  CUSTOMER_IGSID,
  CUSTOMER_PSID,
  ENTRY_TIME_MS,
  instagram,
  items,
  messenger,
  SENT_AT_MS,
} from './fixtures/pages.js'
import { IG_ACCOUNT_ID, PAGE_ID } from './helpers.js'

function only<K extends MessagingEventKind>(events: MessagingEvent[], kind: K): EventOfKind<K> {
  expect(events).toHaveLength(1)
  expect(events[0]?.kind).toBe(kind)
  return events[0] as EventOfKind<K>
}
const ig = <K extends MessagingEventKind>(item: Record<string, unknown>, kind: K) =>
  only(instagramApi.parseWebhook(instagram(item)), kind)
const ms = <K extends MessagingEventKind>(item: Record<string, unknown>, kind: K) =>
  only(messengerApi.parseWebhook(messenger(item)), kind)

describe('comments', () => {
  const time = ENTRY_TIME_MS / 1000
  const change = (object: string, id: string, field: string, value: Record<string, unknown>) => ({
    object,
    entry: [{ id, time, changes: [{ field, value }] }],
  })
  const feed = (value: Record<string, unknown>) =>
    messengerApi.parseWebhook(
      change('page', PAGE_ID, 'feed', {
        item: 'comment',
        verb: 'add',
        from: { id: CUSTOMER_PSID, name: 'Maria Example' },
        post_id: `${PAGE_ID}_10`,
        comment_id: '10_20',
        parent_id: `${PAGE_ID}_10`,
        created_time: SENT_AT_MS / 1000,
        message: 'How much?',
        ...value,
      }),
    )
  const onInstagram = (field: string, value: Record<string, unknown> = {}) =>
    instagramApi.parseWebhook(
      change('instagram', IG_ACCOUNT_ID, field, {
        from: { id: CUSTOMER_IGSID, username: 'maria.example' },
        comment_id: '17800000000000001',
        text: 'How much?',
        media: { id: '17900000000000001', ad_id: '120000000000001' },
        ...value,
      }),
    )

  it('reads a comment on a post of the Page', () => {
    expect(only(feed({}), 'comment')).toMatchObject({
      channel: 'messenger',
      accountId: PAGE_ID,
      from: { id: CUSTOMER_PSID, name: 'Maria Example' },
      timestamp: SENT_AT_MS,
      dedupeKey: 'messenger:comment:added:10_20',
      comment: {
        id: '10_20',
        action: 'added',
        parentId: `${PAGE_ID}_10`,
        postId: `${PAGE_ID}_10`,
        text: 'How much?',
        own: false,
        live: false,
        createdAt: SENT_AT_MS,
      },
    })
  })

  it('tells edits and removals apart, by the time of the webhook', () => {
    expect(only(feed({ verb: 'edited', message: 'How much is it?' }), 'comment')).toMatchObject({
      timestamp: ENTRY_TIME_MS,
      dedupeKey: `messenger:comment:edited:10_20:${ENTRY_TIME_MS}`,
      comment: { action: 'edited', text: 'How much is it?', createdAt: SENT_AT_MS },
    })
    expect(only(feed({ verb: 'remove' }), 'comment').comment).toMatchObject({
      action: 'removed',
      text: null,
    })
  })

  it('knows its own comments, on both channels', () => {
    expect(only(feed({ from: { id: PAGE_ID } }), 'comment').comment.own).toBe(true)
    const reply = onInstagram('comments', { from: { id: IG_ACCOUNT_ID } })
    expect(only(reply, 'comment').comment.own).toBe(true)
  })

  it('reads Instagram comments, with either name for the id', () => {
    const event = only(onInstagram('comments', { parent_id: '178' }), 'comment')
    expect(event).toMatchObject({
      from: { id: CUSTOMER_IGSID, username: 'maria.example' },
      timestamp: ENTRY_TIME_MS,
      comment: {
        id: '17800000000000001',
        parentId: '178',
        postId: '17900000000000001',
        adId: '120000000000001',
        live: false,
      },
    })
    const other = onInstagram('live_comments', { comment_id: undefined, id: '17800000000000002' })
    expect(only(other, 'comment').comment).toMatchObject({ id: '17800000000000002', live: true })
  })

  it.each([
    ['a like', { item: 'reaction' }],
    ['a hidden comment', { verb: 'hide' }],
    ['a comment without an id', { comment_id: undefined }],
  ])('leaves %s as unknown', (_what, value) => {
    expect(only(feed(value), 'unknown').unknown).toEqual({
      reason: 'unhandled_field',
      field: 'feed',
    })
  })
})

describe('Instagram messages', () => {
  it('normalizes a text message', () => {
    const event = ig(items.text, 'message')
    expect(event).toMatchObject({
      channel: 'instagram',
      accountId: IG_ACCOUNT_ID,
      entryId: IG_ACCOUNT_ID,
      externalId: 'mid.TEST0001',
      timestamp: SENT_AT_MS,
      dedupeKey: 'instagram:message:mid.TEST0001',
      from: { id: CUSTOMER_IGSID, phone: null, userId: null, username: null, name: null },
    })
    expect(event.message).toEqual({
      content: { type: 'text', text: 'Hi, do you ship abroad?' },
      moreContent: [],
      replyTo: null,
      referral: null,
      forwarded: false,
    })
  })

  it('accepts timestamps in seconds as well as milliseconds', () => {
    expect(ig({ ...items.text, timestamp: SENT_AT_MS / 1000 }, 'message').timestamp).toBe(
      SENT_AT_MS,
    )
    expect(ig({ ...items.text, timestamp: undefined }, 'message').timestamp).toBe(ENTRY_TIME_MS)
  })

  it('reads an image attachment by URL', () => {
    expect(ig(items.image, 'message').message.content).toEqual({
      type: 'image',
      media: { id: null, url: `${CDN}/photo.jpg`, mimeType: null, sha256: null, filename: null },
      caption: null,
      voice: false,
      animated: false,
    })
  })

  it('keeps every attachment of a message, not only the first', () => {
    const { message } = ig(items.album, 'message')
    expect(message.content.type).toBe('image')
    expect(message.moreContent.map((c) => c.type)).toEqual(['video', 'audio', 'document'])
    expect(message.moreContent[2]).toMatchObject({ media: { filename: 'quote.pdf' } })
  })

  it('reads a story mention', () => {
    expect(ig(items.storyMention, 'message').message.content).toEqual({
      type: 'story_mention',
      url: `${CDN}/story.jpg`,
    })
  })

  it('reads a story reply with and without text', () => {
    const withText = ig(items.storyReply, 'message')
    expect(withText.message.content).toEqual({ type: 'text', text: 'Love this one!' })
    expect(withText.message.replyTo).toEqual({
      messageId: null,
      story: { id: '530000000000001', url: `${CDN}/story.jpg` },
    })
    const bare = ig(items.storyReplyNoText, 'message')
    expect(bare.message.content).toEqual({ type: 'share', url: `${CDN}/story.jpg`, title: null })
    expect(bare.message.replyTo?.story?.id).toBe('530000000000001')
  })

  it('reads a quoted message, shares, reels and stickers', () => {
    expect(ig(items.quote, 'message').message.replyTo).toEqual({
      messageId: 'mid.OUT0001',
      story: null,
    })
    expect(ig(items.share, 'message').message.content).toEqual({
      type: 'share',
      url: 'https://www.example.com/post/1',
      title: null,
    })
    expect(ig(items.reel, 'message').message.content).toEqual({
      type: 'share',
      url: `${CDN}/reel.mp4`,
      title: 'A reel',
    })
    expect(ig(items.igSticker, 'message').message.content).toMatchObject({
      type: 'sticker',
      media: { url: `${CDN}/sticker.webp` },
    })
  })

  it('flags the empty template Instagram sends after a typed phone number as ignorable', () => {
    const event = ig(items.emptyTemplate, 'unsupported')
    expect(event.unsupported).toEqual({ type: 'template', ignorable: true, errors: [] })
    expect(ig(items.template, 'message').message.content).toMatchObject({
      type: 'template',
      text: 'Product\nIn stock',
    })
  })

  it('reports unknown attachments and unsupported messages with the raw payload', () => {
    const event = ig(items.unknownAttachment, 'unsupported')
    expect(event.unsupported).toEqual({ type: 'hologram', ignorable: false, errors: [] })
    expect(event.raw).toMatchObject({ message: { mid: 'mid.TEST0013' } })
    expect(ig(items.unsupported, 'unsupported').unsupported.type).toBeNull()
    expect(ig({ message: { mid: 'mid.TEST0099' } }, 'unsupported').dedupeKey).toBe(
      'instagram:message:mid.TEST0099',
    )
    const mixed = ig(
      {
        message: { mid: 'mid.TEST0098', text: 'see this', attachments: [{ type: 'hologram' }, {}] },
      },
      'message',
    )
    expect(mixed.message.content.type).toBe('text')
  })

  it('reads a deleted (unsent) message', () => {
    expect(ig(items.deleted, 'deleted')).toMatchObject({
      externalId: 'mid.TEST0001',
      dedupeKey: 'instagram:deleted:mid.TEST0001',
      deleted: { messageId: 'mid.TEST0001' },
    })
  })

  it('reads the ad referral that comes inside a message', () => {
    expect(ig(items.adMessage, 'message').message.referral).toEqual({
      source: 'ADS',
      sourceId: '600000000000001',
      sourceUrl: null,
      type: 'OPEN_THREAD',
      ref: 'promo',
      headline: 'Summer offer',
      body: null,
      mediaType: null,
      mediaUrl: `${CDN}/ad.jpg`,
      thumbnailUrl: null,
      clickId: null,
      adId: '600000000000001',
    })
  })

  it('turns echoes into echo events addressed to the customer', () => {
    const echo = {
      sender: { id: IG_ACCOUNT_ID },
      recipient: { id: CUSTOMER_IGSID },
      message: { mid: 'mid.OUT0009', text: 'Sent from the app', is_echo: true },
    }
    const event = ig(echo, 'echo')
    expect(event).toMatchObject({
      from: { id: IG_ACCOUNT_ID },
      to: { id: CUSTOMER_IGSID },
      dedupeKey: 'instagram:echo:mid.OUT0009',
    })
    const unflagged = { ...echo, message: { mid: 'mid.OUT0010', text: 'No flag' } }
    expect(ig(unflagged, 'echo').externalId).toBe('mid.OUT0010')
  })

  it('knows its own reply to a story, even with nothing else in it', () => {
    const reply = {
      sender: { id: IG_ACCOUNT_ID },
      recipient: { id: CUSTOMER_IGSID },
      message: { mid: 'mid.OUT0013', is_echo: true, reply_to: { story: { url: `${CDN}/s.jpg` } } },
    }
    expect(ig(reply, 'echo')).toMatchObject({
      to: { id: CUSTOMER_IGSID },
      dedupeKey: 'instagram:echo:mid.OUT0013',
      message: { content: { type: 'share', url: `${CDN}/s.jpg` } },
    })
  })

  it('puts an echo that names nobody in no conversation, unless it is a deletion', () => {
    const echo = (message: Record<string, unknown>) => ({
      sender: { id: IG_ACCOUNT_ID },
      recipient: {},
      message: { mid: 'mid.OUT0014', is_echo: true, ...message },
    })
    for (const message of [{ text: 'Hi' }, { is_unsupported: true }]) {
      expect(ig(echo(message), 'unknown').unknown.reason).toBe('echo_without_recipient')
    }
    expect(ig(echo({ is_deleted: true }), 'deleted').deleted.messageId).toBe('mid.OUT0014')
  })

  it('names the customer in whatever the account did, and in nothing they did themselves', () => {
    const byAccount = { sender: { id: IG_ACCOUNT_ID }, recipient: { id: CUSTOMER_IGSID } }
    const done = [
      ['deleted', { message: { mid: 'mid.OUT0011', is_echo: true, is_deleted: true } }],
      ['unsupported', { message: { mid: 'mid.OUT0012', is_echo: true, is_unsupported: true } }],
      ['reaction', { reaction: { mid: 'mid.TEST0001', action: 'react', emoji: '\u2764' } }],
    ] as const
    for (const [kind, item] of done) {
      expect(ig({ ...byAccount, ...item }, kind).to?.id).toBe(CUSTOMER_IGSID)
    }
    expect(ig(items.deleted, 'deleted').to).toBeNull()
    expect(ig(items.reaction, 'reaction').to).toBeNull()
  })
})

describe('Instagram and Messenger events', () => {
  it('reads read receipts by watermark and by message id', () => {
    const byWatermark = ms(items.read, 'read')
    expect(byWatermark.read).toEqual({ watermark: 1767268850000, messageId: null })
    expect(byWatermark.dedupeKey).toBe(`messenger:read:${CUSTOMER_PSID}:1767268850000`)
    const byMid = ig(items.igRead, 'read')
    expect(byMid.read).toEqual({ watermark: null, messageId: 'mid.OUT0001' })
    expect(byMid.dedupeKey).toBe(`instagram:read:${CUSTOMER_IGSID}:mid.OUT0001`)
    expect(ms({ read: {} }, 'read').dedupeKey).toBeNull()
  })

  it('reads delivery receipts', () => {
    const event = ms(items.delivery, 'delivery')
    expect(event.delivery).toEqual({
      watermark: 1767268840000,
      messageIds: ['mid.OUT0001', 'mid.OUT0002'],
    })
    expect(event.dedupeKey).toBe(`messenger:delivery:${CUSTOMER_PSID}:1767268840000`)
    expect(ms({ delivery: {} }, 'delivery').dedupeKey).toBeNull()
  })

  it('reads reactions and their removal', () => {
    const event = ig(items.reaction, 'reaction')
    expect(event.reaction).toEqual({
      messageId: 'mid.OUT0001',
      emoji: '\u2764\uFE0F',
      action: 'react',
      name: 'love',
    })
    expect(event.dedupeKey).toBe(
      `instagram:reaction:mid.OUT0001:${CUSTOMER_IGSID}:react:${SENT_AT_MS}`,
    )
    expect(ig(items.reactionNameOnly, 'reaction').reaction.emoji).toBe('\u2764\uFE0F')
    expect(ms(items.unreact, 'reaction').reaction).toEqual({
      messageId: 'mid.OUT0001',
      emoji: null,
      action: 'unreact',
      name: null,
    })
    expect(ms({ reaction: { action: 'react', reaction: 'wow' } }, 'reaction')).toMatchObject({
      dedupeKey: null,
      reaction: { emoji: null, name: 'wow' },
    })
  })

  it('reads postbacks, standalone referrals and edits', () => {
    const postback = ms(items.postback, 'postback')
    expect(postback.postback).toMatchObject({
      title: 'Get started',
      payload: 'GET_STARTED',
      referral: { ref: 'landing', source: 'SHORTLINK' },
    })
    expect(postback.dedupeKey).toBe('messenger:postback:mid.TEST0021')
    expect(ms({ postback: { payload: 'X' } }, 'postback').dedupeKey).toBeNull()
    const referral = ms(items.referral, 'referral')
    expect(referral.referral).toMatchObject({
      ref: 'campaign-1',
      sourceUrl: 'https://www.example.com/landing',
    })
    expect(referral.dedupeKey).toBe(`messenger:referral:${CUSTOMER_PSID}:${SENT_AT_MS}`)
    const edited = ms(items.edit, 'edited')
    expect(edited.edited).toEqual({ messageId: 'mid.TEST0001', text: 'Hi, do you ship overseas?' })
    expect(edited.dedupeKey).toBe('messenger:edited:mid.TEST0001:1')
  })

  it('reports events it does not handle as unknown, naming them', () => {
    expect(ms(items.optin, 'unknown').unknown).toEqual({
      reason: 'unhandled_optin',
      field: 'messaging',
    })
    expect(ms(items.handover, 'unknown').unknown.reason).toBe('unhandled_pass_thread_control')
    expect(ms(items.nothing, 'unknown').unknown.reason).toBe('unhandled_event')
  })

  it('does not take the note of the AI agent of Meta for something the customer wrote', () => {
    expect(ms(items.handoffNotice, 'unknown').unknown.reason).toBe('unhandled_admin_text')
    expect(ms(items.handoffWithMessage, 'message').message.content).toEqual({
      type: 'text',
      text: 'I want to buy',
    })
  })
})

describe('Messenger messages', () => {
  it('normalizes text with the Page as account', () => {
    expect(ms(items.text, 'message')).toMatchObject({
      channel: 'messenger',
      accountId: PAGE_ID,
      from: { id: CUSTOMER_PSID },
      dedupeKey: 'messenger:message:mid.TEST0001',
    })
  })

  it('reads a quick reply, keeping the label and the payload', () => {
    expect(ms(items.quickReply, 'message').message.content).toEqual({
      type: 'reply',
      source: 'quick_reply',
      id: 'CONFIRM_YES',
      title: 'Yes',
      description: null,
      data: null,
    })
  })

  it('recognizes stickers, also the ones that came as an image until August 2026', () => {
    for (const item of [items.messengerSticker, items.messengerStickerAsImage]) {
      expect(ms(item, 'message').message.content).toMatchObject({
        type: 'sticker',
        media: { id: '369239263222822', url: `${CDN}/like.png` },
      })
    }
    expect(ms(items.stickerIdOnly, 'message').message.content).toMatchObject({
      type: 'sticker',
      media: { id: '369239263222822', url: null },
    })
  })

  it.each(['post', 'ig_post'] as const)('reads a shared %s', (type) => {
    expect(ms(items.sharedPost(type), 'message').message.content).toEqual({
      type: 'share',
      url: 'https://www.example.com/post/2',
      title: 'A post',
    })
  })

  it('reads a product the customer shares, which is not an empty template', () => {
    expect(ms(items.sharedProduct, 'message').message.content).toMatchObject({
      type: 'template',
      text: 'Blue mug\n$40',
    })
  })

  it('reads location and fallback attachments', () => {
    expect(ms(items.location, 'message').message.content).toEqual({
      type: 'location',
      latitude: -25.09,
      longitude: -50.16,
      name: 'Pinned place',
      address: null,
      url: 'https://maps.example.com/p',
    })
    expect(ms(items.fallback, 'message').message.content).toEqual({
      type: 'share',
      url: 'https://www.example.com/a',
      title: 'Shared link',
    })
  })

  it('reads the Page echo and the referral of an ad at event level', () => {
    const echo = {
      sender: { id: PAGE_ID },
      recipient: { id: CUSTOMER_PSID },
      message: {
        mid: 'mid.OUT0009',
        text: 'From the inbox',
        is_echo: true,
        app_id: 900000000000002,
      },
    }
    expect(ms(echo, 'echo').to).toMatchObject({ id: CUSTOMER_PSID })
    const withReferral = ms(
      {
        ...items.text,
        referral: { ref: 'r', source: 'ADS', type: 'OPEN_THREAD', ad_id: '600000000000001' },
      },
      'message',
    )
    expect(withReferral.message.referral).toMatchObject({ adId: '600000000000001' })
  })
})

describe('robustness', () => {
  it.each([
    [null, 'malformed_body'],
    [42, 'malformed_body'],
    [{ object: 'whatsapp_business_account', entry: [] }, 'unexpected_object'],
    [{ object: 'page' }, 'empty_body'],
    [{ object: 'page', entry: [{ id: PAGE_ID }] }, 'empty_body'],
  ] as const)('never throws on %j', (body, reason) => {
    expect(only(messengerApi.parseWebhook(body), 'unknown').unknown.reason).toBe(reason)
  })

  it('checks the object of each channel', () => {
    expect(instagramApi.WEBHOOK_OBJECT).toBe('instagram')
    expect(messengerApi.WEBHOOK_OBJECT).toBe('page')
    expect(only(instagramApi.parseWebhook(messenger(items.text)), 'unknown').unknown.reason).toBe(
      'unexpected_object',
    )
    expect(only(messengerApi.parseWebhook(instagram(items.text)), 'unknown').unknown.reason).toBe(
      'unexpected_object',
    )
  })

  it('reports malformed items, standby events and non messaging fields', () => {
    const body = {
      object: 'instagram',
      entry: [
        {
          id: IG_ACCOUNT_ID,
          time: 1767268900,
          messaging: ['nope'],
          standby: [{ sender: { id: CUSTOMER_IGSID } }],
          changes: [{ field: 'mentions', value: { comment_id: '1' } }],
        },
      ],
    }
    const events = instagramApi.parseWebhook(body)
    expect(events.map((e) => (e.kind === 'unknown' ? e.unknown.reason : e.kind))).toEqual([
      'malformed_item',
      'standby_event',
      'unhandled_field',
    ])
    expect(events[2]).toMatchObject({ unknown: { field: 'mentions' }, timestamp: 1767268900000 })
  })

  it('survives a payload whose getters throw', () => {
    const hostile = {
      object: 'page',
      get entry(): unknown {
        throw new Error('boom')
      },
    }
    expect(only(messengerApi.parseWebhook(hostile), 'unknown').unknown.reason).toBe(
      'parser_failure',
    )
  })

  it('has no key for events without ids', () => {
    expect(ms({ message: { text: 'no mid' } }, 'message').dedupeKey).toBeNull()
    expect(ms({ sender: undefined, referral: { ref: 'x' } }, 'referral').dedupeKey).toBeNull()
    expect(ms({ sender: undefined, read: { watermark: 1 } }, 'read').dedupeKey).toBeNull()
    expect(ms({ message_edit: { text: 'x' } }, 'edited').dedupeKey).toBeNull()
  })
})
