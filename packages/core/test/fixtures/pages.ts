import { IG_ACCOUNT_ID, PAGE_ID } from '../helpers.js'

export const CUSTOMER_IGSID = '510000000000001'
export const CUSTOMER_PSID = '520000000000001'
export const ENTRY_TIME_MS = 1767268900000
export const SENT_AT_MS = 1767268800000

export function instagram(item: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    object: 'instagram',
    entry: [
      {
        id: IG_ACCOUNT_ID,
        time: ENTRY_TIME_MS,
        messaging: [
          {
            sender: { id: CUSTOMER_IGSID },
            recipient: { id: IG_ACCOUNT_ID },
            timestamp: SENT_AT_MS,
            ...item,
          },
        ],
        ...extra,
      },
    ],
  }
}

export function messenger(item: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    object: 'page',
    entry: [
      {
        id: PAGE_ID,
        time: ENTRY_TIME_MS,
        messaging: [
          {
            sender: { id: CUSTOMER_PSID },
            recipient: { id: PAGE_ID },
            timestamp: SENT_AT_MS,
            ...item,
          },
        ],
        ...extra,
      },
    ],
  }
}

export const CDN = 'https://scontent.xx.fbcdn.net/v/t1/PLACEHOLDER'

export const items = {
  text: { message: { mid: 'mid.TEST0001', text: 'Hi, do you ship abroad?' } },
  image: {
    message: {
      mid: 'mid.TEST0002',
      attachments: [{ type: 'image', payload: { url: `${CDN}/photo.jpg` } }],
    },
  },
  album: {
    message: {
      mid: 'mid.TEST0003',
      attachments: [
        { type: 'image', payload: { url: `${CDN}/1.jpg` } },
        { type: 'video', payload: { url: `${CDN}/2.mp4` } },
        { type: 'audio', payload: { url: `${CDN}/3.mp4` } },
        { type: 'file', payload: { url: `${CDN}/4.pdf`, name: 'quote.pdf' } },
      ],
    },
  },
  storyMention: {
    message: {
      mid: 'mid.TEST0004',
      attachments: [{ type: 'story_mention', payload: { url: `${CDN}/story.jpg` } }],
    },
  },
  storyReply: {
    message: {
      mid: 'mid.TEST0005',
      text: 'Love this one!',
      reply_to: { story: { id: '530000000000001', url: `${CDN}/story.jpg` } },
    },
  },
  storyReplyNoText: {
    message: {
      mid: 'mid.TEST0006',
      reply_to: { story: { id: '530000000000001', url: `${CDN}/story.jpg` } },
    },
  },
  quote: {
    message: { mid: 'mid.TEST0007', text: 'About this one', reply_to: { mid: 'mid.OUT0001' } },
  },
  share: {
    message: {
      mid: 'mid.TEST0008',
      attachments: [{ type: 'share', payload: { url: 'https://www.example.com/post/1' } }],
    },
  },
  reel: {
    message: {
      mid: 'mid.TEST0009',
      attachments: [{ type: 'ig_reel', payload: { url: `${CDN}/reel.mp4`, title: 'A reel' } }],
    },
  },
  igSticker: {
    message: {
      mid: 'mid.TEST0010',
      attachments: [{ type: 'sticker', payload: { url: `${CDN}/sticker.webp` } }],
    },
  },
  emptyTemplate: {
    message: { mid: 'mid.TEST0011', attachments: [{ type: 'template', payload: {} }] },
  },
  template: {
    message: {
      mid: 'mid.TEST0012',
      attachments: [
        {
          type: 'template',
          payload: {
            template_type: 'generic',
            elements: [{ title: 'Product', subtitle: 'In stock' }],
          },
        },
      ],
    },
  },
  unknownAttachment: {
    message: { mid: 'mid.TEST0013', attachments: [{ type: 'hologram', payload: {} }] },
  },
  deleted: { message: { mid: 'mid.TEST0001', is_deleted: true } },
  unsupported: { message: { mid: 'mid.TEST0014', is_unsupported: true } },
  quickReply: {
    message: { mid: 'mid.TEST0015', text: 'Yes', quick_reply: { payload: 'CONFIRM_YES' } },
  },
  messengerSticker: {
    message: {
      mid: 'mid.TEST0016',
      attachments: [
        { type: 'sticker', payload: { url: `${CDN}/like.png`, sticker_id: 369239263222822 } },
      ],
    },
  },
  messengerStickerAsImage: {
    message: {
      mid: 'mid.TEST0016',
      sticker_id: 369239263222822,
      attachments: [
        { type: 'image', payload: { url: `${CDN}/like.png`, sticker_id: 369239263222822 } },
      ],
    },
  },
  stickerIdOnly: { message: { mid: 'mid.TEST0017', sticker_id: '369239263222822' } },
  sharedPost: (type: 'post' | 'ig_post') => ({
    message: {
      mid: 'mid.TEST0040',
      attachments: [
        {
          type,
          payload: { url: 'https://www.example.com/post/2', title: 'A post', id: 530000000000002 },
        },
      ],
    },
  }),
  sharedProduct: {
    message: {
      mid: 'mid.TEST0041',
      attachments: [
        {
          type: 'template',
          payload: { product: { elements: [{ id: '1', title: 'Blue mug', subtitle: '$40' }] } },
        },
      ],
    },
  },
  location: {
    message: {
      mid: 'mid.TEST0018',
      attachments: [
        {
          type: 'location',
          title: 'Pinned place',
          url: 'https://maps.example.com/p',
          payload: { coordinates: { lat: -25.09, long: -50.16 } },
        },
      ],
    },
  },
  fallback: {
    message: {
      mid: 'mid.TEST0019',
      attachments: [
        { type: 'fallback', title: 'Shared link', url: 'https://www.example.com/a', payload: null },
      ],
    },
  },
  adMessage: {
    message: {
      mid: 'mid.TEST0020',
      text: 'I saw your ad',
      referral: {
        ref: 'promo',
        source: 'ADS',
        type: 'OPEN_THREAD',
        ad_id: '600000000000001',
        ads_context_data: { ad_title: 'Summer offer', photo_url: `${CDN}/ad.jpg` },
      },
    },
  },
  read: { read: { watermark: 1767268850000 } },
  igRead: { read: { mid: 'mid.OUT0001' } },
  delivery: { delivery: { mids: ['mid.OUT0001', 'mid.OUT0002'], watermark: 1767268840000 } },
  reaction: {
    reaction: { mid: 'mid.OUT0001', action: 'react', reaction: 'love', emoji: '\u2764\uFE0F' },
  },
  reactionNameOnly: { reaction: { mid: 'mid.OUT0001', action: 'react', reaction: 'love' } },
  unreact: { reaction: { mid: 'mid.OUT0001', action: 'unreact' } },
  postback: {
    postback: {
      mid: 'mid.TEST0021',
      title: 'Get started',
      payload: 'GET_STARTED',
      referral: { ref: 'landing', source: 'SHORTLINK', type: 'OPEN_THREAD' },
    },
  },
  referral: {
    referral: {
      ref: 'campaign-1',
      source: 'SHORTLINK',
      type: 'OPEN_THREAD',
      referer_uri: 'https://www.example.com/landing',
    },
  },
  edit: { message_edit: { mid: 'mid.TEST0001', text: 'Hi, do you ship overseas?', num_edit: 1 } },
  optin: { optin: { ref: 'newsletter' } },
  handover: { pass_thread_control: { new_owner_app_id: '900000000000002' } },
  handoffNotice: {
    message: { admin_text: 'Wants to buy a blue mug', handoff_reason: 'purchase_intent' },
  },
  handoffWithMessage: {
    message: { mid: 'mid.TEST0042', text: 'I want to buy', admin_text: 'Wants to buy a blue mug' },
  },
  nothing: {},
} as const
