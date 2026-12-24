import { CUSTOMER_PHONE, PHONE_NUMBER_ID, WABA_ID } from '../helpers.js'

export const BUSINESS_PHONE = '15550001111'
export const ENTRY_TIME = 1767268900

const metadata = { display_phone_number: BUSINESS_PHONE, phone_number_id: PHONE_NUMBER_ID }
const contacts = [{ profile: { name: 'Maria Example' }, wa_id: CUSTOMER_PHONE }]

export function change(
  field: string,
  value: Record<string, unknown>,
  time: number | null = ENTRY_TIME,
) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: WABA_ID, ...(time === null ? {} : { time }), changes: [{ field, value }] }],
  }
}

export function inbound(message: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return change('messages', {
    messaging_product: 'whatsapp',
    metadata,
    contacts,
    messages: [{ from: CUSTOMER_PHONE, id: 'wamid.TEST0001', timestamp: '1767268800', ...message }],
    ...extra,
  })
}

export function statusUpdate(status: Record<string, unknown>) {
  return change('messages', {
    messaging_product: 'whatsapp',
    metadata,
    statuses: [
      { id: 'wamid.OUT0001', timestamp: '1767268850', recipient_id: CUSTOMER_PHONE, ...status },
    ],
  })
}

export const messages = {
  text: { type: 'text', text: { body: '  Hello, is it still available?  ' } },
  image: {
    type: 'image',
    image: {
      id: '700000000000001',
      mime_type: 'image/jpeg',
      sha256: 'SHA256_PLACEHOLDER',
      caption: 'The receipt',
    },
  },
  video: {
    type: 'video',
    video: { id: '700000000000002', mime_type: 'video/mp4', sha256: 'SHA256_PLACEHOLDER' },
  },
  voice: {
    type: 'audio',
    audio: { id: '700000000000003', mime_type: 'audio/ogg; codecs=opus', voice: true },
  },
  document: {
    type: 'document',
    document: {
      id: '700000000000004',
      mime_type: 'application/pdf',
      filename: 'contract.pdf',
      caption: 'Signed',
    },
  },
  sticker: {
    type: 'sticker',
    sticker: { id: '700000000000005', mime_type: 'image/webp', animated: true },
  },
  location: {
    type: 'location',
    location: {
      latitude: -25.0945,
      longitude: -50.1633,
      name: 'Central Park',
      address: 'Main Street, 100',
    },
  },
  contacts: {
    type: 'contacts',
    contacts: [
      {
        name: { formatted_name: 'John Example', first_name: 'John' },
        phones: [
          { phone: '+1 (555) 987-6543', wa_id: '15559876543', type: 'CELL' },
          { phone: '+1 555 000 2222' },
        ],
        emails: [{ email: 'john@example.com', type: 'WORK' }],
        org: { company: 'Example Inc' },
      },
      { name: { first_name: 'OnlyFirst' } },
    ],
  },
  templateButton: {
    type: 'button',
    button: { payload: 'CONFIRM_VISIT', text: 'Confirm' },
    context: { from: BUSINESS_PHONE, id: 'wamid.OUT0001' },
  },
  buttonReply: {
    type: 'interactive',
    interactive: { type: 'button_reply', button_reply: { id: 'opt_yes', title: 'Yes' } },
  },
  listReply: {
    type: 'interactive',
    interactive: {
      type: 'list_reply',
      list_reply: { id: 'plan_basic', title: 'Basic', description: 'Up to 3 users' },
    },
  },
  flowReply: {
    type: 'interactive',
    interactive: {
      type: 'nfm_reply',
      nfm_reply: {
        name: 'flow',
        body: 'Sent',
        response_json: '{"flow_token":"TOKEN","city":"Example City"}',
      },
    },
  },
  flowReplyBroken: {
    type: 'interactive',
    interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', response_json: '{broken' } },
  },
  interactiveUnknown: {
    type: 'interactive',
    interactive: { type: 'call_permission_reply', call_permission_reply: { response: 'accept' } },
  },
  order: {
    type: 'order',
    order: {
      catalog_id: '800000000000001',
      text: 'Please deliver in the morning',
      product_items: [
        { product_retailer_id: 'SKU-1', quantity: 2, item_price: 49.9, currency: 'BRL' },
      ],
    },
  },
  reaction: { type: 'reaction', reaction: { message_id: 'wamid.OUT0001', emoji: '\u{1F44D}' } },
  reactionRemoved: { type: 'reaction', reaction: { message_id: 'wamid.OUT0001', emoji: '' } },
  album: {
    type: 'unsupported',
    errors: [
      {
        code: 131051,
        title: 'Message type unknown',
        message: 'Message type unknown',
        error_data: { details: 'Message type is currently not supported.' },
      },
    ],
    unsupported: { type: 'album' },
  },
  unsupportedPoll: {
    type: 'unsupported',
    errors: [{ code: 131051, title: 'Message type unknown' }],
  },
  futureType: { type: 'hologram', hologram: { id: '1' } },
  numberChange: {
    type: 'system',
    system: {
      body: 'User A changed from 15551234567 to 15557654321',
      wa_id: '15557654321',
      user_id: 'US.NEWUSERID0002',
      previous_user_id: 'US.OLDUSERID0001',
      type: 'user_changed_number',
    },
  },
  userIdChange: {
    type: 'system',
    system: {
      body: 'User changed from US.OLDUSERID0001 to US.NEWUSERID0002',
      user_id: 'US.NEWUSERID0002',
      previous_user_id: 'US.OLDUSERID0001',
      type: 'user_changed_user_id',
    },
  },
  systemOther: {
    type: 'system',
    system: { body: 'Something else', type: 'customer_identity_changed' },
  },
} as const

export const adReferral = {
  source_url: 'https://fb.me/EXAMPLE',
  source_id: '600000000000001',
  source_type: 'ad',
  headline: 'Summer offer',
  body: 'Talk to us',
  media_type: 'image',
  image_url: 'https://scontent.example.com/ad.jpg',
  thumbnail_url: 'https://scontent.example.com/thumb.jpg',
  ctwa_clid: 'CLICK_ID_PLACEHOLDER',
}
