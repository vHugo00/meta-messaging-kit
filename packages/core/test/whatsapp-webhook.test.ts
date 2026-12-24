import { describe, expect, it } from 'vitest'
import type { EventOfKind, MessagingEvent, MessagingEventKind } from '../src/events.js'
import { batchDedupeKey, shouldApplyState } from '../src/events.js'
import { parseWhatsAppWebhook, WHATSAPP_WEBHOOK_FIELDS } from '../src/whatsapp/webhook.js'
import {
  adReferral,
  BUSINESS_PHONE,
  change,
  ENTRY_TIME,
  inbound,
  messages,
  statusUpdate,
} from './fixtures/whatsapp.js'
import { CUSTOMER_PHONE, PHONE_NUMBER_ID, WABA_ID } from './helpers.js'

function only<K extends MessagingEventKind>(body: unknown, kind: K): EventOfKind<K> {
  const events = parseWhatsAppWebhook(body)
  expect(events).toHaveLength(1)
  const event = events[0] as MessagingEvent
  expect(event.kind).toBe(kind)
  return event as EventOfKind<K>
}

describe('inbound messages', () => {
  it('normalizes a text message with sender, account and Meta timestamp', () => {
    const event = only(inbound(messages.text), 'message')
    expect(event).toMatchObject({
      channel: 'whatsapp',
      accountId: PHONE_NUMBER_ID,
      entryId: WABA_ID,
      externalId: 'wamid.TEST0001',
      timestamp: 1767268800000,
      dedupeKey: 'whatsapp:message:wamid.TEST0001',
      from: {
        id: CUSTOMER_PHONE,
        phone: CUSTOMER_PHONE,
        userId: null,
        username: null,
        name: 'Maria Example',
      },
    })
    expect(event.message).toEqual({
      content: { type: 'text', text: '  Hello, is it still available?  ' },
      moreContent: [],
      replyTo: null,
      referral: null,
      forwarded: false,
    })
    expect(event.raw).toMatchObject({ id: 'wamid.TEST0001' })
  })

  it.each([
    [
      'image',
      {
        type: 'image',
        caption: 'The receipt',
        voice: false,
        animated: false,
        media: { id: '700000000000001', mimeType: 'image/jpeg' },
      },
    ],
    [
      'video',
      { type: 'video', caption: null, media: { id: '700000000000002', mimeType: 'video/mp4' } },
    ],
    [
      'voice',
      {
        type: 'audio',
        voice: true,
        media: { id: '700000000000003', mimeType: 'audio/ogg; codecs=opus' },
      },
    ],
    [
      'document',
      {
        type: 'document',
        caption: 'Signed',
        media: { id: '700000000000004', filename: 'contract.pdf' },
      },
    ],
    [
      'sticker',
      { type: 'sticker', animated: true, media: { id: '700000000000005', mimeType: 'image/webp' } },
    ],
  ] as const)('reads %s media', (name, expected) => {
    expect(only(inbound(messages[name]), 'message').message.content).toMatchObject(expected)
  })

  it('reads a location', () => {
    expect(only(inbound(messages.location), 'message').message.content).toEqual({
      type: 'location',
      latitude: -25.0945,
      longitude: -50.1633,
      name: 'Central Park',
      address: 'Main Street, 100',
      url: null,
    })
  })

  it('reads shared contacts, keeping wa_id apart from the typed phone', () => {
    expect(only(inbound(messages.contacts), 'message').message.content).toEqual({
      type: 'contacts',
      contacts: [
        {
          name: 'John Example',
          phones: [
            { phone: '+1 (555) 987-6543', waId: '15559876543', type: 'CELL' },
            { phone: '+1 555 000 2222', waId: null, type: null },
          ],
          emails: ['john@example.com'],
          organization: 'Example Inc',
        },
        { name: 'OnlyFirst', phones: [], emails: [], organization: null },
      ],
    })
  })

  it('reads a template quick reply button together with the quoted message', () => {
    const event = only(inbound(messages.templateButton), 'message')
    expect(event.message.content).toEqual({
      type: 'reply',
      source: 'template_button',
      id: 'CONFIRM_VISIT',
      title: 'Confirm',
      description: null,
      data: null,
    })
    expect(event.message.replyTo).toEqual({ messageId: 'wamid.OUT0001', story: null })
  })

  it('reads interactive replies: button, list and flow', () => {
    expect(only(inbound(messages.buttonReply), 'message').message.content).toMatchObject({
      type: 'reply',
      source: 'button',
      id: 'opt_yes',
      title: 'Yes',
    })
    expect(only(inbound(messages.listReply), 'message').message.content).toMatchObject({
      type: 'reply',
      source: 'list',
      id: 'plan_basic',
      description: 'Up to 3 users',
    })
    expect(only(inbound(messages.flowReply), 'message').message.content).toMatchObject({
      type: 'reply',
      source: 'flow',
      data: { flow_token: 'TOKEN', city: 'Example City' },
    })
    expect(only(inbound(messages.flowReplyBroken), 'message').message.content).toMatchObject({
      source: 'flow',
      data: '{broken',
    })
  })

  it('reads an order', () => {
    expect(only(inbound(messages.order), 'message').message.content).toEqual({
      type: 'order',
      catalogId: '800000000000001',
      text: 'Please deliver in the morning',
      items: [{ productId: 'SKU-1', quantity: 2, price: 49.9, currency: 'BRL' }],
    })
  })

  it('reads the ad referral of a Click to WhatsApp message and the forwarded flag', () => {
    const event = only(
      inbound({ ...messages.text, referral: adReferral, context: { forwarded: true } }),
      'message',
    )
    expect(event.message.referral).toEqual({
      source: 'ad',
      sourceId: '600000000000001',
      sourceUrl: 'https://fb.me/EXAMPLE',
      type: 'ad',
      ref: null,
      headline: 'Summer offer',
      body: 'Talk to us',
      mediaType: 'image',
      mediaUrl: 'https://scontent.example.com/ad.jpg',
      thumbnailUrl: 'https://scontent.example.com/thumb.jpg',
      clickId: 'CLICK_ID_PLACEHOLDER',
      adId: '600000000000001',
    })
    expect(event.message.forwarded).toBe(true)
    expect(event.message.replyTo).toBeNull()
    const post = only(
      inbound({
        ...messages.text,
        referral: { source_type: 'post', source_id: '1', video_url: 'https://v.example.com/a.mp4' },
      }),
      'message',
    )
    expect(post.message.referral).toMatchObject({
      adId: null,
      mediaUrl: 'https://v.example.com/a.mp4',
    })
  })

  it('turns reactions into reaction events, with an empty emoji meaning removal', () => {
    expect(only(inbound(messages.reaction), 'reaction')).toMatchObject({
      dedupeKey: 'whatsapp:reaction:wamid.TEST0001',
      reaction: { messageId: 'wamid.OUT0001', emoji: '\u{1F44D}', action: 'react', name: null },
    })
    expect(only(inbound(messages.reactionRemoved), 'reaction').reaction).toMatchObject({
      emoji: null,
      action: 'unreact',
    })
  })

  it('marks album, edit and revoke envelopes as ignorable unsupported events', () => {
    const event = only(inbound(messages.album), 'unsupported')
    expect(event.unsupported).toEqual({
      type: 'album',
      ignorable: true,
      errors: [
        {
          code: 131051,
          title: 'Message type unknown',
          message: 'Message type unknown',
          details: 'Message type is currently not supported.',
        },
      ],
    })
    expect(event.from?.phone).toBe(CUSTOMER_PHONE)
    for (const type of ['edit', 'revoke']) {
      expect(
        only(inbound({ type: 'unsupported', unsupported: { type } }), 'unsupported').unsupported
          .ignorable,
      ).toBe(true)
    }
  })

  it('keeps other unsupported and unknown types visible', () => {
    const poll = only(inbound(messages.unsupportedPoll), 'unsupported')
    expect(poll.unsupported).toMatchObject({ type: null, ignorable: false })
    // Not the key of the message, which may still come with the same id.
    expect(poll.dedupeKey).toBe('whatsapp:unsupported:wamid.TEST0001')
    const future = only(inbound(messages.futureType), 'unsupported')
    expect(future.unsupported).toEqual({ type: 'hologram', ignorable: false, errors: [] })
    expect(future.raw).toMatchObject({ hologram: { id: '1' } })
    expect(only(inbound(messages.interactiveUnknown), 'unsupported').unsupported.type).toBe(
      'interactive',
    )
    expect(only(inbound({ type: undefined }), 'unsupported').unsupported.type).toBeNull()
  })
})

describe('identity', () => {
  it('uses the business scoped user id when the phone is hidden behind a username', () => {
    const body = inbound(
      { ...messages.text, from: undefined, from_user_id: 'US.USERID000000001' },
      {
        contacts: [
          {
            profile: { name: 'Maria Example', username: 'maria.example' },
            user_id: 'US.USERID000000001',
          },
        ],
      },
    )
    expect(only(body, 'message').from).toEqual({
      id: 'US.USERID000000001',
      phone: null,
      userId: 'US.USERID000000001',
      username: 'maria.example',
      name: 'Maria Example',
    })
  })

  it('keeps both identities when the phone still comes along', () => {
    const body = inbound(messages.text, {
      contacts: [
        {
          profile: { name: 'Maria Example' },
          wa_id: CUSTOMER_PHONE,
          user_id: 'US.USERID000000001',
        },
      ],
    })
    expect(only(body, 'message').from).toMatchObject({
      id: CUSTOMER_PHONE,
      phone: CUSTOMER_PHONE,
      userId: 'US.USERID000000001',
    })
  })

  it('ignores parent ids and contacts that belong to someone else', () => {
    const parent = inbound(
      { ...messages.text, from_user_id: 'US.ENT.PARENT01' },
      { contacts: [{ wa_id: CUSTOMER_PHONE, user_id: 'US.ENT.PARENT01' }] },
    )
    expect(only(parent, 'message').from).toMatchObject({ userId: null, phone: CUSTOMER_PHONE })
    const other = inbound(messages.text, {
      contacts: [{ profile: { name: 'Somebody Else' }, wa_id: '15550009999' }],
    })
    expect(only(other, 'message').from).toMatchObject({ phone: CUSTOMER_PHONE, name: null })
    const many = inbound(messages.text, {
      contacts: [
        { profile: { name: 'Somebody Else' }, wa_id: '15550009999' },
        { profile: { name: 'Maria Example' }, wa_id: CUSTOMER_PHONE },
      ],
    })
    expect(only(many, 'message').from?.name).toBe('Maria Example')
  })

  it('has no sender when Meta sends neither phone nor user id', () => {
    expect(
      only(inbound({ ...messages.text, from: undefined }, { contacts: [] }), 'message').from,
    ).toBeNull()
  })

  it('reports both ids of a customer who changed number: the user id changes too', () => {
    const event = only(inbound(messages.numberChange, { contacts: undefined }), 'identity_change')
    expect(event.change).toEqual({
      phone: { previous: CUSTOMER_PHONE, current: '15557654321' },
      userId: { previous: 'US.OLDUSERID0001', current: 'US.NEWUSERID0002' },
    })
    expect(event.dedupeKey).toBe('whatsapp:identity:wamid.TEST0001')
  })

  it('reports only the user id when Meta cannot share the number', () => {
    const event = only(
      inbound({ ...messages.userIdChange, from: undefined }, { contacts: undefined }),
      'identity_change',
    )
    expect(event.from).toBeNull()
    expect(event.change).toEqual({
      phone: null,
      userId: { previous: 'US.OLDUSERID0001', current: 'US.NEWUSERID0002' },
    })
  })

  it('keeps the new id when Meta does not tell the previous one', () => {
    const system = { type: 'user_changed_user_id', user_id: 'US.NEWUSERID0002' }
    expect(only(inbound({ type: 'system', system }), 'identity_change').change).toEqual({
      phone: null,
      userId: { previous: null, current: 'US.NEWUSERID0002' },
    })
  })

  it('leaves other system messages as unknown instead of treating them as text', () => {
    expect(only(inbound(messages.systemOther), 'unknown').unknown.reason).toBe(
      'unhandled_system_message',
    )
    const sameNumber = inbound({
      type: 'system',
      system: { type: 'user_changed_number', wa_id: CUSTOMER_PHONE },
    })
    expect(only(sameNumber, 'unknown').dedupeKey).toBe('whatsapp:system:wamid.TEST0001')
    const badUserId = inbound({
      type: 'system',
      system: { type: 'user_changed_user_id', user_id: 'not-an-id' },
    })
    expect(only(badUserId, 'unknown').kind).toBe('unknown')
  })
})

describe('statuses', () => {
  it.each([
    ['sent', 'sent'],
    ['delivered', 'delivered'],
    ['read', 'read'],
    ['played', 'read'],
  ] as const)('maps %s to %s', (raw, state) => {
    const event = only(statusUpdate({ status: raw }), 'status')
    expect(event.status.state).toBe(state)
    expect(event.status.rawState).toBe(raw)
    expect(event.externalId).toBe('wamid.OUT0001')
    expect(event.dedupeKey).toBe(`whatsapp:status:wamid.OUT0001:${raw}`)
    expect(event.timestamp).toBe(1767268850000)
    expect(event.status.recipient).toMatchObject({ id: CUSTOMER_PHONE, phone: CUSTOMER_PHONE })
  })

  it('carries conversation and pricing data', () => {
    const event = only(
      statusUpdate({
        status: 'sent',
        conversation: { id: 'CONVERSATION_ID', origin: { type: 'marketing' } },
        pricing: { billable: true, pricing_model: 'PMP', category: 'marketing', type: 'regular' },
        biz_opaque_callback_data: 'outbox-42',
      }),
      'status',
    )
    expect(event.status).toMatchObject({
      conversationId: 'CONVERSATION_ID',
      conversationOrigin: 'marketing',
      pricingCategory: 'marketing',
      pricingType: 'regular',
      billable: true,
      callbackData: 'outbox-42',
    })
    // The model says how Meta charges, not whether this message was charged.
    const untyped = only(
      statusUpdate({ status: 'sent', pricing: { pricing_model: 'PMP', category: 'marketing' } }),
      'status',
    )
    expect(untyped.status.pricingType).toBeNull()
  })

  it('keeps the refusal reason of a failed message', () => {
    const event = only(
      statusUpdate({
        status: 'failed',
        recipient_id: undefined,
        recipient_user_id: 'US.USERID000000001',
        errors: [
          {
            code: 131047,
            title: 'Re-engagement message',
            message: 'Re-engagement message',
            error_data: {
              details:
                'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
            },
          },
        ],
      }),
      'status',
    )
    expect(event.status.state).toBe('failed')
    expect(event.status.errors[0]).toMatchObject({ code: 131047, title: 'Re-engagement message' })
    expect(event.status.recipient).toMatchObject({
      id: 'US.USERID000000001',
      phone: null,
      userId: 'US.USERID000000001',
    })
    expect(event.status.billable).toBeNull()
  })

  it('does not invent a state for a status it does not know', () => {
    const event = only(statusUpdate({ status: 'teleported' }), 'unknown')
    expect(event.unknown.reason).toBe('unknown_status')
    expect(event.externalId).toBe('wamid.OUT0001')
    expect(only(change('messages', { statuses: ['nope'] }), 'unknown').unknown.reason).toBe(
      'malformed_status',
    )
  })

  it('reads messages and statuses that arrive in the same change', () => {
    const body = inbound(messages.text, {
      statuses: [
        {
          id: 'wamid.OUT0001',
          status: 'delivered',
          timestamp: '1767268850',
          recipient_id: CUSTOMER_PHONE,
        },
      ],
    })
    expect(parseWhatsAppWebhook(body).map((e) => e.kind)).toEqual(['message', 'status'])
  })

  it('only lets a delivery state move forward', () => {
    expect(shouldApplyState(null, 'sent')).toBe(true)
    expect(shouldApplyState('sent', 'delivered')).toBe(true)
    expect(shouldApplyState('delivered', 'sent')).toBe(false)
    expect(shouldApplyState('read', 'delivered')).toBe(false)
    expect(shouldApplyState('read', 'read')).toBe(false)
    expect(shouldApplyState('read', 'failed')).toBe(true)
    expect(shouldApplyState('failed', 'read')).toBe(false)
  })
})

describe('template and account callbacks', () => {
  it('reads a template approval and filters the reason NONE', () => {
    const event = only(
      change('message_template_status_update', {
        event: 'APPROVED',
        message_template_id: 900000000000123,
        message_template_name: 'order_update',
        message_template_language: 'pt_BR',
        reason: 'NONE',
      }),
      'template_update',
    )
    expect(event.accountId).toBe(WABA_ID)
    expect(event.template).toEqual({
      id: '900000000000123',
      name: 'order_update',
      language: 'pt_BR',
      update: 'status',
      status: 'APPROVED',
      reason: null,
      previousCategory: null,
      newCategory: null,
      upcomingCategory: null,
      upcomingAt: null,
      previousQuality: null,
      newQuality: null,
    })
    expect(event.dedupeKey).toBe(
      `whatsapp:template:900000000000123:status:APPROVED:${ENTRY_TIME * 1000}`,
    )
  })

  it('reads a rejection reason, a category change and a quality change', () => {
    const rejected = only(
      change(
        'message_template_status_update',
        {
          event: 'REJECTED',
          message_template_id: 1,
          message_template_name: 'promo',
          reason: 'INVALID_FORMAT',
        },
        null,
      ),
      'template_update',
    )
    expect(rejected.template).toMatchObject({ status: 'REJECTED', reason: 'INVALID_FORMAT' })
    expect(rejected.dedupeKey).toBeNull()
    const category = only(
      change('template_category_update', {
        message_template_id: 1,
        message_template_name: 'promo',
        previous_category: 'UTILITY',
        new_category: 'MARKETING',
      }),
      'template_update',
    )
    expect(category.template).toMatchObject({
      update: 'category',
      status: null,
      previousCategory: 'UTILITY',
      newCategory: 'MARKETING',
      upcomingCategory: null,
    })
    const quality = only(
      change('message_template_quality_update', {
        message_template_id: 1,
        previous_quality_score: 'GREEN',
        new_quality_score: 'YELLOW',
      }),
      'template_update',
    )
    expect(quality.template).toMatchObject({
      update: 'quality',
      previousQuality: 'GREEN',
      newQuality: 'YELLOW',
      newCategory: null,
    })
  })

  it('takes the notice of a category change for a plan, not for the change', () => {
    const at = ENTRY_TIME + 86_400
    const notice = only(
      change('template_category_update', {
        message_template_id: 1,
        message_template_name: 'promo',
        // In a notice this is the category the template still has.
        new_category: 'UTILITY',
        correct_category: 'MARKETING',
        category_update_timestamp: at,
      }),
      'template_update',
    )
    expect(notice.template).toMatchObject({
      update: 'category',
      previousCategory: null,
      newCategory: null,
      upcomingCategory: 'MARKETING',
      upcomingAt: at * 1000,
    })
    expect(notice.dedupeKey).toBe(`whatsapp:template:1:category:MARKETING:${ENTRY_TIME * 1000}`)
  })

  it('reads phone number quality and username updates, which bring no phone_number_id', () => {
    const quality = only(
      change('phone_number_quality_update', {
        display_phone_number: '+1 555-000-1111',
        event: 'FLAGGED',
        current_limit: 'TIER_1K',
      }),
      'phone_number_update',
    )
    expect(quality.accountId).toBe(WABA_ID)
    expect(quality.phoneNumber).toEqual({
      update: 'quality',
      displayPhoneNumber: BUSINESS_PHONE,
      event: 'FLAGGED',
      currentLimit: 'TIER_1K',
      username: null,
      status: null,
    })
    // The name of the field changed in 2026.
    const throughput = only(
      change('phone_number_quality_update', {
        display_phone_number: BUSINESS_PHONE,
        event: 'THROUGHPUT_UPGRADE',
        max_daily_conversations_per_business: 'TIER_UNLIMITED',
      }),
      'phone_number_update',
    )
    expect(throughput.phoneNumber.currentLimit).toBe('TIER_UNLIMITED')
    const username = only(
      change('business_username_updates', {
        display_phone_number: BUSINESS_PHONE,
        username: 'example.store',
        status: 'approved',
      }),
      'phone_number_update',
    )
    expect(username.phoneNumber).toMatchObject({
      update: 'username',
      username: 'example.store',
      status: 'approved',
    })
    const deleted = only(
      change('business_username_updates', {
        display_phone_number: BUSINESS_PHONE,
        username: 'example.store',
        status: 'deleted',
      }),
      'phone_number_update',
    )
    expect(deleted.phoneNumber.username).toBeNull()
    const name = only(
      change(
        'phone_number_name_update',
        { display_phone_number: BUSINESS_PHONE, decision: 'APPROVED' },
        null,
      ),
      'phone_number_update',
    )
    expect(name.phoneNumber).toMatchObject({ update: 'name', event: 'APPROVED' })
    expect(name.dedupeKey).toBeNull()
  })

  it('reads both documented shapes of account_update PARTNER_REMOVED', () => {
    const nested = only(
      change('account_update', {
        event: 'PARTNER_REMOVED',
        waba_info: { waba_id: WABA_ID, owner_business_id: '210000000000001' },
        disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' },
      }),
      'account_update',
    )
    expect(nested.account).toEqual({
      event: 'PARTNER_REMOVED',
      wabaId: WABA_ID,
      phoneNumber: null,
      reason: 'PRIMARY_INACTIVITY',
      initiatedBy: 'SYSTEM',
    })
    expect(nested.dedupeKey).toBe(
      `whatsapp:account:PARTNER_REMOVED:${WABA_ID}:-:${ENTRY_TIME * 1000}`,
    )
    const flat = only(
      change(
        'account_update',
        {
          event: 'PARTNER_REMOVED',
          phone_number: BUSINESS_PHONE,
          disconnection_info: { reason: 'ACCOUNT_DISCONNECTED', initiated_by: 'USER' },
        },
        null,
      ),
      'account_update',
    )
    expect(flat.account).toMatchObject({
      wabaId: null,
      phoneNumber: BUSINESS_PHONE,
      initiatedBy: 'USER',
    })
    expect(flat.accountId).toBe(WABA_ID)
    expect(flat.dedupeKey).toBeNull()
    const banned = only(
      change('account_update', {
        event: 'DISABLED_UPDATE',
        ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE' },
      }),
      'account_update',
    )
    expect(banned.account.reason).toBe('SCHEDULE_FOR_DISABLE')
  })
})

describe('coexistence', () => {
  const echoes = (list: unknown[]) =>
    change('smb_message_echoes', {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: PHONE_NUMBER_ID },
      message_echoes: list,
    })

  it('turns messages sent from the phone app into echo events', () => {
    const event = only(
      echoes([
        {
          from: BUSINESS_PHONE,
          to: CUSTOMER_PHONE,
          id: 'wamid.ECHO0001',
          timestamp: '1767268800',
          type: 'text',
          text: { body: 'Sent from the phone' },
        },
      ]),
      'echo',
    )
    expect(event).toMatchObject({
      accountId: PHONE_NUMBER_ID,
      externalId: 'wamid.ECHO0001',
      from: { phone: BUSINESS_PHONE },
      to: { phone: CUSTOMER_PHONE },
      dedupeKey: 'whatsapp:echo:wamid.ECHO0001:text',
      message: { content: { type: 'text', text: 'Sent from the phone' } },
    })
    const toUser = only(
      echoes([
        {
          id: 'wamid.ECHO0002',
          to_user_id: 'US.USERID000000001',
          type: 'image',
          image: { id: '700000000000009' },
        },
      ]),
      'echo',
    )
    expect(toUser.to).toMatchObject({ userId: 'US.USERID000000001', phone: null })
  })

  it('reads edits and deletions made on the phone, which quote the original id', () => {
    const edited = only(
      echoes([
        {
          id: 'wamid.ECHO0003',
          type: 'edit',
          edit: {
            original_message_id: 'wamid.ECHO0001',
            message: { type: 'text', text: { body: 'Fixed text' } },
          },
        },
      ]),
      'edited',
    )
    expect(edited.edited).toEqual({ messageId: 'wamid.ECHO0001', text: 'Fixed text' })
    expect(edited.dedupeKey).toBe('whatsapp:echo:wamid.ECHO0003:edit')
    const caption = only(
      echoes([
        {
          id: 'wamid.ECHO0004',
          type: 'edit',
          original_message_id: 'wamid.ECHO0001',
          message: { type: 'image', image: { caption: 'New caption' } },
        },
      ]),
      'edited',
    )
    expect(caption.edited.text).toBe('New caption')
    const revoked = only(
      echoes([
        { id: 'wamid.ECHO0005', type: 'revoke', revoke: { original_message_id: 'wamid.ECHO0001' } },
      ]),
      'deleted',
    )
    expect(revoked.deleted).toEqual({ messageId: 'wamid.ECHO0001' })
    expect(
      only(echoes([{ id: 'wamid.ECHO0006', type: 'revoke' }]), 'deleted').deleted.messageId,
    ).toBe('wamid.ECHO0006')
  })

  it('reads the edits and deletions of the customer, which are not messages', () => {
    const edited = only(
      inbound({
        id: 'wamid.TEST0031',
        type: 'edit',
        edit: {
          original_message_id: 'wamid.TEST0001',
          message: {
            context: { id: 'M0' },
            type: 'image',
            image: { id: '700000000000001', caption: 'New caption' },
          },
        },
      }),
      'edited',
    )
    expect(edited).toMatchObject({
      externalId: 'wamid.TEST0031',
      from: { phone: CUSTOMER_PHONE },
      to: null,
      dedupeKey: 'whatsapp:message:wamid.TEST0031:edit',
      edited: { messageId: 'wamid.TEST0001', text: 'New caption' },
    })
    const deleted = only(
      inbound({
        id: 'wamid.TEST0032',
        type: 'revoke',
        revoke: { original_message_id: 'wamid.TEST0001' },
      }),
      'deleted',
    )
    expect(deleted).toMatchObject({
      from: { phone: CUSTOMER_PHONE },
      to: null,
      dedupeKey: 'whatsapp:message:wamid.TEST0032:revoke',
      deleted: { messageId: 'wamid.TEST0001' },
    })
  })

  it('names the customer in everything done on the phone, not only in messages', () => {
    const done = [
      { type: 'text', text: { body: 'Sent from the phone' } },
      { type: 'revoke', revoke: { original_message_id: 'wamid.ECHO0001' } },
      { type: 'edit', edit: { original_message_id: 'wamid.ECHO0001' } },
      { type: 'reaction', reaction: { message_id: 'wamid.TEST0001', emoji: '\u2764' } },
      { type: 'poll' },
    ]
    const events = parseWhatsAppWebhook(
      echoes(
        done.map((item, index) => ({
          from: BUSINESS_PHONE,
          to: CUSTOMER_PHONE,
          id: `wamid.ECHO002${index}`,
          ...item,
        })),
      ),
    )
    expect(events.map((event) => [event.kind, event.to?.phone])).toEqual([
      ['echo', CUSTOMER_PHONE],
      ['deleted', CUSTOMER_PHONE],
      ['edited', CUSTOMER_PHONE],
      ['reaction', CUSTOMER_PHONE],
      ['unsupported', CUSTOMER_PHONE],
    ])
    expect(only(inbound(messages.text), 'message').to).toBeNull()
  })

  it('handles echo reactions, unknown echo types and malformed items', () => {
    expect(
      only(
        echoes([
          {
            id: 'wamid.ECHO0007',
            to: CUSTOMER_PHONE,
            type: 'reaction',
            reaction: { message_id: 'wamid.TEST0001', emoji: '\u2764' },
          },
        ]),
        'reaction',
      ).reaction.action,
    ).toBe('react')
    expect(
      only(
        echoes([
          {
            id: 'wamid.ECHO0008',
            to: CUSTOMER_PHONE,
            type: 'reaction',
            reaction: { message_id: 'wamid.TEST0001' },
          },
        ]),
        'reaction',
      ).reaction.action,
    ).toBe('unreact')
    expect(
      only(echoes([{ id: 'wamid.ECHO0009', to: CUSTOMER_PHONE, type: 'poll' }]), 'unsupported')
        .unsupported.type,
    ).toBe('poll')
    expect(
      only(echoes([{ id: 'wamid.ECHO0010', to: CUSTOMER_PHONE }]), 'unsupported').dedupeKey,
    ).toBe('whatsapp:echo:wamid.ECHO0010:unknown')
    const album = { type: 'unsupported', unsupported: { type: 'album' } }
    expect(
      only(echoes([{ id: 'wamid.ECHO0011', to: CUSTOMER_PHONE, ...album }]), 'unsupported')
        .unsupported,
    ).toEqual({ type: 'album', ignorable: true, errors: [] })
    expect(only(echoes(['nope']), 'unknown').unknown.reason).toBe('malformed_echo')
    // Without the customer it belongs to no conversation, but a deletion names its message.
    const nobody = { from: BUSINESS_PHONE, id: 'wamid.ECHO0012' }
    for (const item of [{ type: 'text', text: { body: 'Hi' } }, { type: 'poll' }]) {
      expect(only(echoes([{ ...nobody, ...item }]), 'unknown').unknown.reason).toBe(
        'echo_without_recipient',
      )
    }
    const revoke = { original_message_id: 'wamid.ECHO0001' }
    expect(only(echoes([{ ...nobody, type: 'revoke', revoke }]), 'deleted').deleted).toEqual({
      messageId: 'wamid.ECHO0001',
    })
    expect(only(echoes([]), 'unknown').unknown.reason).toBe('empty_change')
  })

  it('reads history chunks and the refusal to share history', () => {
    const body = change('history', {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: BUSINESS_PHONE, phone_number_id: PHONE_NUMBER_ID },
      history: [
        {
          metadata: { phase: 0, chunk_order: 1, progress: 55 },
          threads: [
            {
              id: CUSTOMER_PHONE,
              messages: [
                { id: 'wamid.HIST0002', type: 'text' },
                { id: 'wamid.HIST0001', type: 'text' },
                {},
              ],
            },
          ],
        },
        { errors: [{ code: 2593109, title: 'History sharing declined' }] },
        { metadata: { phase: 1 }, threads: [] },
      ],
    })
    const [chunk, declined, empty] = parseWhatsAppWebhook(body) as [
      EventOfKind<'history'>,
      EventOfKind<'history'>,
      EventOfKind<'history'>,
    ]
    expect(chunk.history).toMatchObject({
      phase: 0,
      chunkOrder: 1,
      progress: 55,
      declined: false,
      errorCode: null,
    })
    expect(chunk.history.threads).toHaveLength(1)
    expect(chunk.dedupeKey).toBe(
      `whatsapp:history:${PHONE_NUMBER_ID}:0:1:55:2:wamid.HIST0001:wamid.HIST0002`,
    )
    expect(declined.history).toMatchObject({ declined: true, errorCode: 2593109 })
    expect(declined.dedupeKey).toBe(
      `whatsapp:history:${PHONE_NUMBER_ID}:error:2593109:${ENTRY_TIME * 1000}`,
    )
    expect(empty.dedupeKey).toBeNull()
    expect(only(change('history', { history: [] }), 'unknown').unknown.field).toBe('history')
  })

  it('reads the contact sync of the phone app', () => {
    const event = only(
      change('smb_app_state_sync', {
        metadata: { phone_number_id: PHONE_NUMBER_ID },
        state_sync: [
          {
            type: 'contact',
            contact: { full_name: 'Maria Example', first_name: 'Maria', phone_number: 15551234567 },
            action: 'add',
            metadata: { timestamp: '1767268800' },
          },
          {
            type: 'contact',
            contact: { phone_number: '+1 555 987 6543' },
            action: 'remove',
            metadata: {},
          },
        ],
      }),
      'contact_sync',
    )
    expect(event.contacts).toEqual([
      {
        action: 'add',
        phone: CUSTOMER_PHONE,
        userId: null,
        username: null,
        fullName: 'Maria Example',
        firstName: 'Maria',
        timestamp: 1767268800000,
      },
      {
        action: 'remove',
        phone: '15559876543',
        userId: null,
        username: null,
        fullName: null,
        firstName: null,
        timestamp: null,
      },
    ])
    expect(event.dedupeKey).toContain(`whatsapp:contacts:${PHONE_NUMBER_ID}:`)
    expect(only(change('smb_app_state_sync', { state_sync: [] }), 'unknown').unknown.reason).toBe(
      'empty_change',
    )
  })

  it('tells who a synced contact is when the phone number is hidden', () => {
    const sync = (userId: string) =>
      only(
        change('smb_app_state_sync', {
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          state_sync: [
            {
              type: 'contact',
              contact: { full_name: 'Ana Example', user_id: userId, username: 'ana.example' },
              action: 'add',
              metadata: { timestamp: '1767268800' },
            },
          ],
        }),
        'contact_sync',
      )
    expect(sync('BR.USERID000000001').contacts).toEqual([
      expect.objectContaining({
        phone: null,
        userId: 'BR.USERID000000001',
        username: 'ana.example',
        fullName: 'Ana Example',
      }),
    ])
    expect(sync('BR.USERID000000001').dedupeKey).not.toBe(sync('BR.USERID000000002').dedupeKey)
  })

  it('gives a key to a contact sync only when it can name every contact', () => {
    const contact = (index: number) => ({
      type: 'contact',
      contact: { phone_number: String(15550000000 + index) },
      action: 'add',
      metadata: { timestamp: '1767268800' },
    })
    const key = (contacts: ReturnType<typeof contact>[]) =>
      only(
        change('smb_app_state_sync', {
          metadata: { phone_number_id: PHONE_NUMBER_ID },
          state_sync: contacts,
        }),
        'contact_sync',
      ).dedupeKey
    expect(key([contact(1), contact(2), contact(9)])).toBe(
      key([contact(9), contact(2), contact(1)]),
    )
    expect(key([contact(1), contact(2), contact(9)])).not.toBe(
      key([contact(1), contact(3), contact(9)]),
    )
    // The index of a database takes no key of this size, and half a key would mix batches.
    expect(key(Array.from({ length: 500 }, (_, index) => contact(index)))).toBeNull()
  })
})

describe('robustness', () => {
  it.each([
    [null, 'malformed_body'],
    ['text', 'malformed_body'],
    [[], 'malformed_body'],
    [{ object: 'page', entry: [] }, 'unexpected_object'],
    [{ object: 'whatsapp_business_account' }, 'empty_body'],
    [{ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [] }] }, 'empty_body'],
  ] as const)('never throws on %j', (body, reason) => {
    const event = only(body, 'unknown')
    expect(event.unknown.reason).toBe(reason)
    expect(event.raw).toBe(body)
  })

  it('reports unknown fields, empty changes and malformed items with the raw payload', () => {
    const field = only(change('flows', { event: 'FLOW_STATUS_CHANGE' }), 'unknown')
    expect(field.unknown).toEqual({ reason: 'unhandled_field', field: 'flows' })
    expect(field.raw).toMatchObject({ field: 'flows' })
    expect(only(change('messages', {}), 'unknown').unknown.reason).toBe('empty_change')
    expect(only(change('messages', { errors: [{ code: 130429 }] }), 'unknown').unknown.reason).toBe(
      'account_error',
    )
    expect(only(change('messages', { messages: [42] }), 'unknown').unknown.reason).toBe(
      'malformed_message',
    )
    expect(
      parseWhatsAppWebhook({
        object: 'whatsapp_business_account',
        entry: [null, { changes: [null, 'x'] }],
      }).every((e) => e.kind === 'unknown'),
    ).toBe(true)
  })

  it('falls back to the envelope time and to a null key when the message has no id', () => {
    const event = only(
      inbound({ ...messages.text, id: undefined, timestamp: undefined }),
      'message',
    )
    expect(event.timestamp).toBe(ENTRY_TIME * 1000)
    expect(event.dedupeKey).toBeNull()
    for (const message of [
      messages.reaction,
      messages.album,
      messages.futureType,
      messages.numberChange,
      messages.userIdChange,
      messages.systemOther,
    ]) {
      expect(parseWhatsAppWebhook(inbound({ ...message, id: undefined }))[0]?.dedupeKey).toBeNull()
    }
    expect(only(statusUpdate({ status: 'sent', id: undefined }), 'status').dedupeKey).toBeNull()
  })

  it('survives a payload whose getters throw', () => {
    const hostile = {
      object: 'whatsapp_business_account',
      get entry(): unknown {
        throw new Error('boom')
      },
    }
    expect(only(hostile, 'unknown').unknown.reason).toBe('parser_failure')
  })

  it('derives one batch key from every event, whatever the order', async () => {
    const a = parseWhatsAppWebhook(inbound(messages.text))
    const b = parseWhatsAppWebhook(statusUpdate({ status: 'sent' }))
    const forward = await batchDedupeKey([...a, ...b])
    expect(forward).toMatch(/^[0-9a-f]{64}$/)
    expect(await batchDedupeKey([...b, ...a])).toBe(forward)
    expect(await batchDedupeKey(a)).not.toBe(forward)
    expect(await batchDedupeKey([])).toBeNull()
    expect(await batchDedupeKey([...a, ...parseWhatsAppWebhook(change('flows', {}))])).toBeNull()
  })

  it('lists the webhook fields to subscribe', () => {
    expect(WHATSAPP_WEBHOOK_FIELDS).toContain('messages')
    expect(WHATSAPP_WEBHOOK_FIELDS).toContain('smb_message_echoes')
  })
})
