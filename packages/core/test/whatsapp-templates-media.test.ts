import { describe, expect, it } from 'vitest'
import { createGraphClient, type FetchLike } from '../src/graph.js'
import {
  canSendAsVoiceNote,
  downloadMedia,
  getMediaUrl,
  isAllowedMediaUrl,
  MediaError,
  uploadMedia,
} from '../src/whatsapp/media.js'
import {
  canPruneLocalTemplates,
  createTemplate,
  deleteTemplate,
  findTemplates,
  getTemplate,
  listTemplates,
  templateVariables,
  uploadHeaderExample,
  validateTemplateDraft,
  withBodyExamples,
} from '../src/whatsapp/templates.js'
import { APP_ID, json, mockFetch, PHONE_NUMBER_ID, TOKEN, WABA_ID } from './helpers.js'

const MEDIA_URL =
  'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=700000000000001&ext=1767268800&hash=HASH_PLACEHOLDER'
const client = (fetch: FetchLike) => createGraphClient({ accessToken: TOKEN, fetch })

describe('templates', () => {
  const approved = {
    id: '900000000000123',
    name: 'order_update',
    language: 'pt_BR',
    status: 'APPROVED',
    category: 'UTILITY',
    quality_score: { score: 'GREEN' },
    rejected_reason: 'NONE',
    components: [{ type: 'BODY', text: 'Hi {{1}}' }],
  }

  it('lists templates, filters the reason NONE and says whether the list is complete', async () => {
    const { fetch, calls } = mockFetch([
      json({
        data: [
          approved,
          {
            id: '900000000000124',
            name: 'promo',
            status: 'REJECTED',
            rejected_reason: 'INVALID_FORMAT',
          },
        ],
      }),
    ])
    const result = await listTemplates(client(fetch), WABA_ID)
    expect(result.complete).toBe(true)
    expect(result.items[0]).toMatchObject({
      id: '900000000000123',
      name: 'order_update',
      qualityScore: 'GREEN',
      rejectedReason: null,
    })
    expect(result.items[0]?.components).toHaveLength(1)
    expect(result.items[1]).toMatchObject({
      rejectedReason: 'INVALID_FORMAT',
      components: [],
      qualityScore: null,
    })
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${WABA_ID}/message_templates`)
    expect(calls[0]?.url.searchParams.get('limit')).toBe('200')
  })

  it('finds by exact name, because the name filter matches by prefix', async () => {
    const { fetch, calls } = mockFetch([
      json({
        data: [
          { id: '1', name: 'access_fem' },
          { id: '2', name: 'access_female' },
        ],
      }),
    ])
    const found = await findTemplates(client(fetch), WABA_ID, 'access_fem')
    expect(found.map((t) => t.id)).toEqual(['1'])
    expect(calls[0]?.url.searchParams.get('name')).toBe('access_fem')
  })

  it('only prunes local rows with a complete, non empty remote list', () => {
    expect(canPruneLocalTemplates({ items: [1], complete: true }, 5)).toBe(true)
    expect(canPruneLocalTemplates({ items: [1], complete: false }, 5)).toBe(false)
    expect(canPruneLocalTemplates({ items: [], complete: true }, 5)).toBe(false)
    expect(canPruneLocalTemplates({ items: [], complete: true }, 0)).toBe(true)
  })

  it('counts a repeated variable once', () => {
    expect(templateVariables('Hi {{1}}, order {{2}} for {{ 1 }}')).toEqual(['1', '2'])
    expect(templateVariables('No variables')).toEqual([])
  })

  it('accepts a well formed draft', () => {
    expect(
      validateTemplateDraft({
        name: 'order_update',
        category: 'UTILITY',
        body: 'Hi {{1}}, your order {{2}} shipped.',
        headerText: 'Update',
        footer: 'Thanks',
        buttonTexts: ['Track', 'x'.repeat(40)],
      }),
    ).toEqual([])
  })

  it.each([
    [{ name: 'Order-Update' }, 'invalid_name'],
    [{ category: 'PROMO' }, 'invalid_category'],
    [{ body: '   ' }, 'empty_body'],
    [{ body: `Hi ${'x'.repeat(1030)}.` }, 'body_too_long'],
    [{ body: 'Hi {{first_name}}, welcome.' }, 'named_variable'],
    [{ body: 'Hi {{1}}, order {{3}} shipped.' }, 'variables_not_sequential'],
    [{ body: 'Hi {{2}}, welcome.' }, 'variables_not_sequential'],
    [{ body: '{{1}}, your order shipped.' }, 'variable_at_edge'],
    [{ body: 'Your order shipped, {{1}}' }, 'variable_at_edge'],
    [{ headerText: 'x'.repeat(61) }, 'header_too_long'],
    [{ footer: 'x'.repeat(61) }, 'footer_too_long'],
    [{ footer: 'Bye {{1}}' }, 'footer_with_variable'],
    [{ buttonTexts: Array.from({ length: 11 }, () => 'ok') }, 'too_many_buttons'],
    [{ buttonTexts: ['x'.repeat(41)] }, 'button_text_too_long'],
  ] as const)('flags %j as %s', (override, problem) => {
    const draft = {
      name: 'order_update',
      category: 'UTILITY',
      body: 'Hi {{1}}, your order shipped.',
      ...override,
    }
    expect(validateTemplateDraft(draft)).toContain(problem)
  })

  it('adds body examples only where they are missing', () => {
    const components = [
      { type: 'HEADER', format: 'TEXT', text: 'Update' },
      { type: 'BODY', text: 'Hi {{1}}, order {{2}}.' },
      { type: 'body', text: 'Hi {{1}}.', example: { body_text: [['Maria']] } },
      { type: 'BODY', text: 'No variables.' },
    ]
    const out = withBodyExamples(components, ['Maria'])
    expect(out[0]).toBe(components[0])
    expect(out[1]).toEqual({
      type: 'BODY',
      text: 'Hi {{1}}, order {{2}}.',
      example: { body_text: [['Maria', 'sample 2']] },
    })
    expect(out[2]).toBe(components[2])
    expect(out[3]).toBe(components[3])
  })

  it('creates, reads and deletes', async () => {
    const { fetch, calls } = mockFetch([
      json({ id: '900000000000125', status: 'PENDING', category: 'UTILITY' }),
      json(approved),
      json({ success: true }),
      json({ success: true }),
    ])
    const created = await createTemplate(client(fetch), WABA_ID, {
      name: 'order_update',
      category: 'UTILITY',
      components: [{ type: 'BODY', text: 'Hi {{1}}.' }],
    })
    expect(created).toEqual({ id: '900000000000125', status: 'PENDING', category: 'UTILITY' })
    expect(calls[0]?.body).toEqual({
      name: 'order_update',
      language: 'pt_BR',
      category: 'UTILITY',
      components: [{ type: 'BODY', text: 'Hi {{1}}.', example: { body_text: [['sample 1']] } }],
    })
    expect((await getTemplate(client(fetch), '900000000000123')).status).toBe('APPROVED')
    await deleteTemplate(client(fetch), WABA_ID, {
      name: 'order_update',
      templateId: '900000000000123',
    })
    await deleteTemplate(client(fetch), WABA_ID, { name: 'order_update' })
    expect(calls[2]?.method).toBe('DELETE')
    expect(calls[2]?.url.searchParams.get('hsm_id')).toBe('900000000000123')
    expect(calls[3]?.url.searchParams.has('hsm_id')).toBe(false)
  })

  it('uploads a header sample through the resumable upload API', async () => {
    const { fetch, calls } = mockFetch([
      json({ id: 'upload:SESSION_PLACEHOLDER?sig=SIG_PLACEHOLDER' }),
      json({ h: 'HANDLE_PLACEHOLDER' }),
    ])
    const data = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const handle = await uploadHeaderExample(client(fetch), {
      appId: APP_ID,
      data,
      mimeType: 'image/jpeg',
      filename: 'sample.jpg',
    })
    expect(handle).toBe('HANDLE_PLACEHOLDER')
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${APP_ID}/uploads`)
    expect(calls[0]?.url.searchParams.get('file_length')).toBe('4')
    expect(calls[0]?.url.searchParams.get('file_type')).toBe('image/jpeg')
    // The session id is used raw: its own "?sig=" must reach Meta untouched.
    expect(calls[1]?.url.toString()).toBe(
      'https://graph.facebook.com/v25.0/upload:SESSION_PLACEHOLDER?sig=SIG_PLACEHOLDER',
    )
    expect(calls[1]?.headers.authorization).toBe(`OAuth ${TOKEN}`)
    expect(calls[1]?.headers.file_offset).toBe('0')
    expect(calls[1]?.init.body).toBe(data)
  })

  it('refuses header samples of the wrong type or size, and bad answers', async () => {
    const data = new ArrayBuffer(8)
    for (const mimeType of ['image/gif', 'video/3gpp']) {
      await expect(
        uploadHeaderExample(client(mockFetch([]).fetch), {
          appId: APP_ID,
          data,
          mimeType,
          filename: 'a',
        }),
      ).rejects.toThrow('unsupported file type')
    }
    const big = new Uint8Array(5 * 1024 * 1024 + 1)
    await expect(
      uploadHeaderExample(client(mockFetch([]).fetch), {
        appId: APP_ID,
        data: big,
        mimeType: 'image/png',
        filename: 'a.png',
      }),
    ).rejects.toThrow('size limit')
    await expect(
      uploadHeaderExample(
        client(mockFetch([json({ id: 'https://attacker.example.com/x' })]).fetch),
        { appId: APP_ID, data, mimeType: 'image/png', filename: 'a.png' },
      ),
    ).rejects.toThrow('upload session')
    await expect(
      uploadHeaderExample(client(mockFetch([json({ id: 'upload:SESSION' }), json({})]).fetch), {
        appId: APP_ID,
        data,
        mimeType: 'application/pdf',
        filename: 'a.pdf',
      }),
    ).rejects.toThrow('handle')
  })
})

describe('media', () => {
  it('accepts only https URLs on Meta media hosts', () => {
    expect(isAllowedMediaUrl(MEDIA_URL)).toBe(true)
    expect(isAllowedMediaUrl('https://scontent.xx.fbcdn.net/v/file.jpg')).toBe(true)
    expect(isAllowedMediaUrl('https://mmg.whatsapp.net/d/f/file.enc')).toBe(true)
    expect(isAllowedMediaUrl('https://scontent.cdninstagram.com/v/file.jpg')).toBe(true)
    for (const bad of [
      'http://lookaside.fbsbx.com/file',
      'https://fbsbx.com.attacker.example.com/file',
      'https://attackerfbsbx.com/file',
      'https://user:pass@lookaside.fbsbx.com/file',
      'https://127.0.0.1/file',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/file',
      'https://localhost/file',
      'ftp://lookaside.fbsbx.com/file',
      'not a url',
    ]) {
      expect(isAllowedMediaUrl(bad), bad).toBe(false)
    }
    expect(isAllowedMediaUrl('https://media.example.com/a', ['example.com'])).toBe(true)
  })

  it('resolves a media id to its temporary URL', async () => {
    const { fetch, calls } = mockFetch([
      json({
        url: MEDIA_URL,
        mime_type: 'image/jpeg',
        sha256: 'SHA256_PLACEHOLDER',
        file_size: 1024,
        id: '700000000000001',
      }),
    ])
    expect(await getMediaUrl(client(fetch), '700000000000001')).toEqual({
      url: MEDIA_URL,
      mimeType: 'image/jpeg',
      sha256: 'SHA256_PLACEHOLDER',
      fileSize: 1024,
    })
    expect(calls[0]?.url.pathname).toBe('/v25.0/700000000000001')
  })

  it('downloads with the token in the header and without following redirects blindly', async () => {
    const { fetch, calls } = mockFetch([
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/jpeg; charset=binary', 'content-length': '3' },
      }),
    ])
    const media = await downloadMedia({ url: MEDIA_URL, accessToken: TOKEN, maxBytes: 10, fetch })
    expect([...media.data]).toEqual([1, 2, 3])
    expect(media.mimeType).toBe('image/jpeg')
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(calls[0]?.init.redirect).toBe('manual')
    expect(calls[0]?.url.toString()).not.toContain(TOKEN)
  })

  it('downloads Instagram and Messenger links without a token', async () => {
    const { fetch, calls } = mockFetch([new Response(new Uint8Array([9]))])
    const media = await downloadMedia({
      url: 'https://scontent.xx.fbcdn.net/v/file.jpg',
      maxBytes: 10,
      fetch,
    })
    expect(media.mimeType).toBeNull()
    expect(calls[0]?.headers.authorization).toBeUndefined()
  })

  it('never sends the token to a host outside the allowlist', async () => {
    const { fetch, calls } = mockFetch([])
    const error = await downloadMedia({
      url: 'https://files.attacker.example.com/a.jpg',
      accessToken: TOKEN,
      maxBytes: 10,
      fetch,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(MediaError)
    expect(error.reason).toBe('host_not_allowed')
    expect(calls).toHaveLength(0)
  })

  it('follows a redirect to another Meta host and blocks one to a private address', async () => {
    const ok = mockFetch([
      new Response(null, {
        status: 302,
        headers: { location: 'https://scontent.xx.fbcdn.net/v/final.jpg' },
      }),
      new Response(new Uint8Array([7])),
    ])
    expect([
      ...(
        await downloadMedia({ url: MEDIA_URL, accessToken: TOKEN, maxBytes: 10, fetch: ok.fetch })
      ).data,
    ]).toEqual([7])
    expect(ok.calls[1]?.url.hostname).toBe('scontent.xx.fbcdn.net')

    const evil = mockFetch([
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      }),
    ])
    await expect(
      downloadMedia({ url: MEDIA_URL, accessToken: TOKEN, maxBytes: 10, fetch: evil.fetch }),
    ).rejects.toMatchObject({ reason: 'host_not_allowed' })
    expect(evil.calls).toHaveLength(1)

    const noLocation = mockFetch([new Response(null, { status: 302 })])
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 10, fetch: noLocation.fetch }),
    ).rejects.toMatchObject({ reason: 'download_failed' })

    const loop = mockFetch(
      () => new Response(null, { status: 302, headers: { location: MEDIA_URL } }),
    )
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 10, fetch: loop.fetch }),
    ).rejects.toMatchObject({ reason: 'too_many_redirects' })
    expect(loop.calls).toHaveLength(4)
  })

  it('enforces the size cap by header and while streaming', async () => {
    const declared = mockFetch([
      new Response(new Uint8Array(4), { headers: { 'content-length': '5000' } }),
    ])
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 100, fetch: declared.fetch }),
    ).rejects.toMatchObject({ reason: 'too_large' })

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60))
        controller.enqueue(new Uint8Array(60))
        controller.close()
      },
    })
    const streamed = mockFetch([new Response(stream)])
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 100, fetch: streamed.fetch }),
    ).rejects.toMatchObject({ reason: 'too_large' })

    const bodiless = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => new ArrayBuffer(200),
    } as unknown as Response
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 100, fetch: mockFetch([bodiless]).fetch }),
    ).rejects.toMatchObject({ reason: 'too_large' })
    const small = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => new ArrayBuffer(2),
    } as unknown as Response
    expect(
      (await downloadMedia({ url: MEDIA_URL, maxBytes: 100, fetch: mockFetch([small]).fetch })).data
        .byteLength,
    ).toBe(2)
  })

  it('reports HTTP and network failures without leaking the URL', async () => {
    const notFound = mockFetch([new Response('gone', { status: 404 })])
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 10, fetch: notFound.fetch }),
    ).rejects.toMatchObject({ reason: 'download_failed' })
    const failing = async () => {
      throw new TypeError(`fetch failed: ${MEDIA_URL}`)
    }
    const error = await downloadMedia({ url: MEDIA_URL, maxBytes: 10, fetch: failing }).catch(
      (e) => e,
    )
    expect(error.message).toBe('Media download refused: download_failed')
    const broken = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: async () => Promise.reject(new Error('reset')),
    } as unknown as Response
    await expect(
      downloadMedia({ url: MEDIA_URL, maxBytes: 10, fetch: mockFetch([broken]).fetch }),
    ).rejects.toMatchObject({ reason: 'download_failed' })
  })

  it('uploads media as multipart with the real type declared', async () => {
    const { fetch, calls } = mockFetch([
      json({ id: '700000000000010' }),
      json({ id: '700000000000011' }),
      json({}),
    ])
    const id = await uploadMedia(client(fetch), PHONE_NUMBER_ID, {
      data: new Uint8Array([1, 2]),
      mimeType: 'audio/ogg',
      filename: 'voice.ogg',
    })
    expect(id).toBe('700000000000010')
    const form = calls[0]?.init.body as FormData
    expect(form.get('messaging_product')).toBe('whatsapp')
    expect(form.get('type')).toBe('audio/ogg')
    expect((form.get('file') as File).name).toBe('voice.ogg')
    expect(calls[0]?.headers['content-type']).toBeUndefined()
    expect(calls[0]?.url.pathname).toBe(`/v25.0/${PHONE_NUMBER_ID}/media`)
    expect(
      await uploadMedia(client(fetch), PHONE_NUMBER_ID, {
        data: new Blob(['x']),
        mimeType: 'text/plain',
        filename: 'a.txt',
      }),
    ).toBe('700000000000011')
    await expect(
      uploadMedia(client(fetch), PHONE_NUMBER_ID, {
        data: new Uint8Array(1),
        mimeType: 'image/png',
        filename: 'a.png',
      }),
    ).rejects.toThrow('media id')
  })

  it('knows which audio can go as a voice note', () => {
    expect(canSendAsVoiceNote('audio/ogg; codecs=opus')).toBe(true)
    expect(canSendAsVoiceNote('audio/ogg')).toBe(true)
    expect(canSendAsVoiceNote('audio/opus')).toBe(true)
    expect(canSendAsVoiceNote('audio/mpeg')).toBe(false)
    expect(canSendAsVoiceNote('audio/mp4')).toBe(false)
  })
})
