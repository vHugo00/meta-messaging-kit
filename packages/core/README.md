# @meta-messaging-kit/core

Typed building blocks for the official Meta messaging APIs: WhatsApp Cloud API, Instagram
messaging and Messenger. It covers the parts every integration has to write and usually gets
wrong at least once: webhook signature checks, OAuth state, Graph calls with typed errors,
webhook parsing into one event shape, payload builders, the 24 hour window, token lifetime and
the data deletion callback.

- Zero runtime dependencies. It only uses `fetch` (injectable) and Web Crypto.
- Runs on Node 22+, Cloudflare Workers, Deno and Bun. No `node:` imports.
- Parsers never throw: an unknown shape becomes an `unsupported` or `unknown` event that
  carries the raw payload.
- No token, signature or personal data ever goes into an error message.

The step by step guides (creating the app, permissions, App Review, each channel) are in
[English](https://github.com/vHugo00/meta-messaging-kit/blob/main/docs/en/README.md) and
[Portuguese](https://github.com/vHugo00/meta-messaging-kit/blob/main/docs/README.md).

## Install

```sh
npm install @meta-messaging-kit/core
# or: pnpm add / yarn add @meta-messaging-kit/core
```

Everything is exported from the root as namespaces (`whatsapp`, `instagram`, `messenger`,
`oauth`, ...), and every module is also a subpath (`@meta-messaging-kit/core/whatsapp`).

## signature

Verify the webhook before parsing it. The HMAC is computed over the raw request bytes, so read
the body as bytes or text and never re-serialize the parsed JSON.

```ts
import { verifySignature, verifySubscription } from '@meta-messaging-kit/core/signature'

// GET: the subscription handshake
const handshake = await verifySubscription({ query: url.searchParams, verifyToken })
if (handshake.ok) return new Response(handshake.challenge)

// POST: every delivery
const rawBody = new Uint8Array(await request.arrayBuffer())
const check = await verifySignature({
  rawBody,
  signatureHeader: request.headers.get('x-hub-signature-256'),
  appSecret,
})
if (!check.valid) return new Response(null, { status: 401 })
```

## oauth

State with nonce, expiry and its own secret, the login URL, the code exchange and token
inspection.

```ts
import { oauth } from '@meta-messaging-kit/core'

const { state } = await oauth.createState({
  secret: stateSecret,
  boundTo: userId,
  purpose: 'messenger',
})
const loginUrl = oauth.buildLoginUrl({ appId, redirectUri, state, scopes: ['pages_messaging'] })

// in the callback
const checked = await oauth.verifyState({
  state: query.state,
  secret: stateSecret,
  expectedBoundTo: userId,
})
if (!checked.ok) throw new Error(`state refused: ${checked.reason}`)
const short = await oauth.exchangeCode({ appId, appSecret, code: query.code, redirectUri })
const long = await oauth.exchangeLongLivedToken({
  appId,
  appSecret,
  accessToken: short.accessToken,
})
const info = await oauth.debugToken({ appId, appSecret, inputToken: long.accessToken })
```

The state is stateless: storing the nonce to refuse a replay is up to the caller.

`debugToken` throws `AppCredentialsError` when Meta refuses the app id or the app secret. The code
is 190, the same of a dead token, but no customer has to log in again.

## graph

A small Graph API client. The token always travels in the `Authorization` header, never in the
query string. Errors are typed and their messages carry only codes.

```ts
import { createGraphClient, GraphApiError } from '@meta-messaging-kit/core/graph'

const client = createGraphClient({ accessToken })
try {
  const page = await client.get('me', { query: { fields: 'id,name' } })
  const { items, complete } = await client.list('me/accounts', { maxPages: 5 })
} catch (error) {
  if (error instanceof GraphApiError) console.error(error.code, error.subcode, error.isTransient)
}
```

`list` follows `paging.next` only on the same origin and reports `complete: false` when it
stopped early.

## errors

Turns a Meta error code into a decision.

```ts
import { classifyMetaError } from '@meta-messaging-kit/core/errors'

const { reason, action, blame, summary } = classifyMetaError(error, { channel: 'whatsapp' })
// action: 'retry' | 'retry_later' | 'fail' | 'suspend' | 'reauthorize'
```

`fail` is about one message. `suspend` and `reauthorize` are about the connection: the first asks
you to stop sending until billing, registration or a restriction is fixed, the second needs a new
token.

## whatsapp

```ts
import { createGraphClient, whatsapp } from '@meta-messaging-kit/core'

// receive
for (const event of whatsapp.parseWebhook(JSON.parse(rawText))) {
  if (event.kind === 'message') console.log(event.from, event.dedupeKey)
}

// send
const client = createGraphClient({ accessToken })
await whatsapp.sendMessage(
  client,
  phoneNumberId,
  whatsapp.buildText({ to: '15551234567', body: 'Hello' }),
)
await whatsapp.sendMessage(
  client,
  phoneNumberId,
  whatsapp.buildTemplate({
    to: '15551234567',
    name: 'order_update',
    language: 'en_US',
    body: ['Maria', '1234'],
  }),
)

// Embedded Signup, server side
const connection = await whatsapp.completeEmbeddedSignup({
  appId,
  appSecret,
  code,
  wabaId,
  phoneNumberId,
})
// connection.tokenInfo is null when debug_token failed: inspect the token again later

// media sent by a customer: allowlisted hosts, size cap, redirects checked
const { url } = await whatsapp.getMediaUrl(client, mediaId)
if (url !== null) {
  const file = await whatsapp.downloadMedia({ url, accessToken, maxBytes: 16 * 1024 * 1024 })
}
```

Also here: interactive builders (`buildButtons`, `buildList`, `buildCtaUrl`), `buildReaction`,
`buildMarkAsRead`, template management (`listTemplates`, `validateTemplateDraft`,
`createTemplate`, `uploadHeaderExample`), number registration and health
(`decideRegistration`, `assessPhoneNumberHealth`) and identity helpers for business scoped user
ids (`resolveSender`, `normalizeRecipient`).

## instagram and messenger

Both channels speak the Messenger Platform with a Page access token, so the two modules share
one shape and differ in the limits each channel enforces.

```ts
import { createGraphClient, instagram, messenger } from '@meta-messaging-kit/core'

const events = instagram.parseWebhook(body)

const { pages, withoutToken, complete } = await messenger.listGrantedPages(
  createGraphClient({ accessToken: userToken }),
)
// complete: false means a call failed or was cut short, so an empty list is not "no Pages"
const client = createGraphClient({ accessToken: pageToken })
await messenger.subscribePageToApp(client, pageId, messenger.DEFAULT_SUBSCRIBED_FIELDS)

// Instagram limits text to 1000 bytes, Messenger to 2000 characters
for (const part of instagram.splitText(longText)) {
  await instagram.sendMessage(client, instagram.buildText({ recipientId, text: part }))
}
```

Quick replies, buttons, cards and the private answer to a comment:

```ts
await messenger.sendMessage(
  client,
  messenger.buildQuickReplies({
    recipientId,
    text: 'Do you want to go on?',
    replies: [{ title: 'Yes', payload: 'YES' }, { title: 'No', payload: 'NO' }],
  }),
)
await messenger.sendMessage(
  client,
  messenger.buildCards({
    recipientId,
    cards: [
      {
        title: 'Blue shirt',
        imageUrl: 'https://example.com/shirt.png',
        buttons: [{ type: 'postback', title: 'I want it', payload: 'BUY_BLUE' }],
      },
    ],
  }),
)

// one message per comment, within 7 days, through the Page edge
await instagram.sendPrivateReply(
  client,
  pageId,
  instagram.buildPrivateReply({ commentId, text: 'Hi! I sent you the price here.' }),
)
```

`buildButtons` sends a text with up to 3 buttons. Phone and email quick replies, images in quick
replies and the call button exist on Messenger only, and throw on Instagram. These builders
follow Meta's documentation and were not used in production yet.

A comment arrives as a `comment` event. Pages send it in the `feed` field, which
`subscribePageToApp` accepts; Instagram sends `comments` and `live_comments`, turned on in the app
dashboard only. Skip the ones with `comment.own`, or you will answer yourself.

## window

The 24 hour customer service window and the 7 day human agent window.

```ts
import { canSend, messagingWindow } from '@meta-messaging-kit/core/window'

const status = messagingWindow({ channel: 'instagram', lastInboundAt })
const decision = canSend({ channel: 'whatsapp', lastInboundAt, kind: 'free_form' })
if (!decision.allowed) console.log(decision.reason, decision.alternative) // 'outside_window', 'template'
```

## tokens

```ts
import { tokens } from '@meta-messaging-kit/core'

// info comes from oauth.debugToken; expiresAt null means the token never expires
const status = tokens.tokenStatus({ expiresAt: info.expiresAt })
if (tokens.shouldRefreshToken({ expiresAt: info.expiresAt })) {
  // exchange again; on failure only disconnect when the token is really dead
  // tokens.classifyRefreshFailure(error) === 'token_dead'
}
```

## compliance

The data deletion and deauthorize callbacks send a `signed_request`.

```ts
import { compliance } from '@meta-messaging-kit/core'

const signedRequest = compliance.signedRequestFromForm(await request.text())
const parsed = await compliance.parseSignedRequest({ signedRequest, appSecret })
if (!parsed.ok) return new Response(null, { status: 400 })
const confirmationCode = compliance.generateConfirmationCode()
return Response.json(compliance.buildDataDeletionResponse({ statusUrl, confirmationCode }))
```

## Events

Every parser returns the same discriminated union, `MessagingEvent`. All events carry
`channel`, `accountId`, `entryId`, `externalId`, `from`, `to`, `timestamp` (milliseconds),
`kind`, `dedupeKey` and `raw`. `to` is the customer when the business did something outside
your integration (phone app, Page inbox), and `null` in what the customer did.

Use `dedupeKey` (or `batchDedupeKey(events)` for a whole delivery) to make webhook handling
idempotent, since Meta redelivers. It is `null` when an event has no stable id of a usable
size: go by a hash of the raw body then. `shouldApplyState(current, incoming)` keeps a late
`delivered` from overwriting a `read`.

## Scripts

```sh
pnpm --filter @meta-messaging-kit/core typecheck
pnpm --filter @meta-messaging-kit/core test
pnpm --filter @meta-messaging-kit/core build
```

## License

See [`LICENSE`](https://github.com/vHugo00/meta-messaging-kit/blob/main/LICENSE).
