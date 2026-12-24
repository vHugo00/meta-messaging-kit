import { assertGraphId, type FetchLike, type GraphClient } from '../graph.js'
import { num, str } from '../internal/guards.js'
import type { WhatsAppMediaType } from './send.js'

/** Hosts Meta serves media from. The access token is only ever sent to these. */
export const META_MEDIA_HOSTS = [
  'whatsapp.net',
  'fbcdn.net',
  'cdninstagram.com',
  'fbsbx.com',
] as const

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

/** `true` for an https URL on a Meta media host. IP literals and other schemes are refused. */
export function isAllowedMediaUrl(
  value: string,
  allowedHosts: readonly string[] = META_MEDIA_HOSTS,
): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase()
  if (IPV4.test(host) || host.includes(':') || host.startsWith('[')) return false
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

export class MediaError extends Error {
  override readonly name = 'MediaError'
  constructor(
    readonly reason: 'host_not_allowed' | 'too_large' | 'download_failed' | 'too_many_redirects',
  ) {
    super(`Media download refused: ${reason}`)
  }
}

export interface MediaInfo {
  /** Temporary URL. It expires within minutes: download right away. */
  url: string | null
  mimeType: string | null
  sha256: string | null
  fileSize: number | null
}

/** First step of a WhatsApp media download: turns the media id of a webhook into a URL. */
export async function getMediaUrl(client: GraphClient, mediaId: string): Promise<MediaInfo> {
  const raw = await client.get(assertGraphId(mediaId, 'mediaId'))
  return {
    url: str(raw.url),
    mimeType: str(raw.mime_type),
    sha256: str(raw.sha256),
    fileSize: num(raw.file_size),
  }
}

export interface DownloadMediaInput {
  url: string
  /** Required for WhatsApp media URLs. Leave out for Instagram and Messenger CDN links. */
  accessToken?: string | undefined
  /** Hard cap in bytes. The download is aborted as soon as it is exceeded. */
  maxBytes: number
  fetch?: FetchLike | undefined
  allowedHosts?: readonly string[] | undefined
  timeoutMs?: number | undefined
}

export interface DownloadedMedia {
  data: Uint8Array
  mimeType: string | null
}

const MAX_REDIRECTS = 3

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) throw new MediaError('too_large')
    return buffer
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new MediaError('too_large')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/**
 * Downloads media sent by a customer. The host is validated before the token is attached and
 * again on every redirect, so the token cannot be steered to another server, and the body is
 * read with a size cap instead of being buffered whole.
 */
export async function downloadMedia(input: DownloadMediaInput): Promise<DownloadedMedia> {
  const fetchImpl =
    input.fetch ?? ((url: string, init?: RequestInit) => globalThis.fetch(url, init))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 30_000)
  try {
    let url = input.url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedMediaUrl(url, input.allowedHosts)) throw new MediaError('host_not_allowed')
      const headers: Record<string, string> = {}
      if (input.accessToken) headers.Authorization = `Bearer ${input.accessToken}`
      let response: Response
      try {
        response = await fetchImpl(url, { headers, redirect: 'manual', signal: controller.signal })
      } catch {
        throw new MediaError('download_failed')
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (location === null) throw new MediaError('download_failed')
        url = new URL(location, url).toString()
        continue
      }
      if (!response.ok) throw new MediaError('download_failed')
      const declared = num(response.headers.get('content-length'))
      if (declared !== null && declared > input.maxBytes) throw new MediaError('too_large')
      let data: Uint8Array
      try {
        data = await readCapped(response, input.maxBytes)
      } catch (error) {
        throw error instanceof MediaError ? error : new MediaError('download_failed')
      }
      return {
        data,
        mimeType: str(response.headers.get('content-type'))?.split(';')[0]?.trim() ?? null,
      }
    }
    throw new MediaError('too_many_redirects')
  } finally {
    clearTimeout(timer)
  }
}

export interface UploadMediaInput {
  data: Uint8Array | ArrayBuffer | Blob
  /** The real type of the file. A name whose extension disagrees with the content gets the message accepted and never delivered. */
  mimeType: string
  filename: string
  type?: WhatsAppMediaType | undefined
}

/**
 * Uploads a file and returns a media id to send with. Prefer ids over links: with a link Meta
 * fetches the file at send time and a slow storage kills a message already shown as sent.
 * Media ids expire after 30 days.
 */
export async function uploadMedia(
  client: GraphClient,
  phoneNumberId: string,
  input: UploadMediaInput,
): Promise<string> {
  const blob =
    input.data instanceof Blob
      ? input.data
      : new Blob([input.data as BlobPart], { type: input.mimeType })
  const form = new FormData()
  form.set('messaging_product', 'whatsapp')
  form.set('type', input.mimeType)
  form.set('file', blob, input.filename)
  // No manual Content-Type: the runtime has to write the multipart boundary.
  const response = await client.post(`${assertGraphId(phoneNumberId, 'phoneNumberId')}/media`, {
    form,
  })
  const id = str(response.id)
  if (id === null) throw new TypeError('uploadMedia: Meta answered without a media id')
  return id
}

/** Voice notes must be Ogg/Opus. `voice: true` on mp3 or m4a is an invalid payload. */
export function canSendAsVoiceNote(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().replace(/\s/g, '')
  return (
    normalized === 'audio/ogg' || normalized.startsWith('audio/ogg;') || normalized === 'audio/opus'
  )
}
