# @meta-messaging-kit/server

A runnable example of the server side of the official Meta messaging APIs (WhatsApp Cloud API,
Instagram messaging and Messenger), built on
[`@meta-messaging-kit/core`](../core/README.md) with Fastify 5 and PostgreSQL.

It is an example to read and adapt, not a product. What it shows is the part that usually goes
wrong: webhooks that are stored before they are answered, a worker that keeps one conversation
in order, an outbox that does not send twice, tokens that are encrypted and renewed, and the
compliance callbacks.

The step by step guides (creating the app, permissions, App Review, each channel) are in
[English](../../docs/en/README.md) and [Portuguese](../../docs/README.md).

## Run it locally

Requirements: Node 22.12 or newer (an even version), pnpm, Docker.

```sh
pnpm install
pnpm --filter @meta-messaging-kit/core build      # the server imports the built core

cd packages/server
cp .env.example .env                              # fill in the values, see the comments
docker compose up -d --wait                       # PostgreSQL on 127.0.0.1:54329
pnpm migrate                                      # applies migrations/*.sql
pnpm dev                                          # API and workers in one process
```

`curl http://127.0.0.1:3000/health` answers `{"ok":true}`.

Stop the database with `docker compose down` (add `-v` to also delete its data).

## Expose the webhook

Meta only calls public HTTPS addresses. In development, open a tunnel to port 3000 with the
tool you prefer, for example:

```sh
cloudflared tunnel --url http://127.0.0.1:3000
# or
ngrok http 3000
```

Put the tunnel address in `PUBLIC_URL`, restart, and register in the app dashboard:

| Where in the dashboard | Value |
|---|---|
| WhatsApp > Configuration > Callback URL | `PUBLIC_URL/webhooks/whatsapp` with `WHATSAPP_VERIFY_TOKEN` |
| Messenger > Webhooks > Callback URL | `PUBLIC_URL/webhooks/messenger` with `MESSENGER_VERIFY_TOKEN` |
| Instagram > Webhooks > Callback URL | `PUBLIC_URL/webhooks/instagram` with `INSTAGRAM_VERIFY_TOKEN` |
| Facebook Login > Valid OAuth Redirect URIs | `PUBLIC_URL/oauth/pages/callback` |
| Facebook Login > Deauthorize callback URL (optional) | `PUBLIC_URL/compliance/deauthorize` |
| App settings > Data deletion request URL (optional) | `PUBLIC_URL/compliance/data-deletion` |

Check the handshake before saving it in the dashboard:

```sh
curl -s "http://127.0.0.1:3000/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=$WHATSAPP_VERIFY_TOKEN&hub.challenge=test123"
# test123
```

## Routes

Called by Meta or by the browser coming back from Facebook. No API key: each has its own proof.

| Method and path | What it does | Proof |
|---|---|---|
| `GET /health` | Liveness | none |
| `GET /webhooks/{whatsapp,instagram,messenger}` | Subscription challenge. 403 when the token is wrong | verify token, constant time |
| `POST /webhooks/{whatsapp,instagram,messenger}` | Stores the events, then 200. 401 on a bad signature, 413 over the size cap, 503 with `Retry-After` when nothing could be stored | `X-Hub-Signature-256` over the raw bytes |
| `GET /oauth/pages/callback` | End of the Page login. Sets aside what the person granted and redirects to `WEB_ORIGIN` with `selection=ID` or `error=code` | signed state with a single use nonce |
| `POST /compliance/deauthorize` | Revokes the connections of that person and drops their tokens | `signed_request` |
| `POST /compliance/data-deletion` | Deletes the connections of that person with their conversations, messages and queued events. Answers `{ url, confirmation_code }` | `signed_request` |
| `GET /compliance/data-deletion/:code` | Status of a deletion request, without personal data | the code |

Behind `Authorization: Bearer $API_KEY`, with CORS limited to `WEB_ORIGIN`:

| Method and path | What it does |
|---|---|
| `GET /connections` | Lists connections. Tokens are never selected |
| `POST /connections/whatsapp/embedded-signup` | Body `{ code, wabaId, phoneNumberId? }`. Exchanges the code, confirms the number with Meta, subscribes the app to the WABA, registers the number, stores the token encrypted. A number that stays in the WhatsApp Business app is never registered: its contacts and chat history are requested instead |
| `POST /connections/pages/login` | Body `{ channel: "instagram" \| "messenger" }`. Answers `{ url }`, the Facebook login address with a signed state |
| `GET /connections/pages/selections/:id` | What the person granted in that login, without the tokens: each Page, whether it can be chosen and the status of the connection it already has. 404 after 15 minutes, or once everything chosen is connected |
| `POST /connections/pages/selections/:id` | Body `{ pageIds }`. Subscribes and connects the chosen Pages, answers `{ connected, failed }`. 502 when all of them failed. What failed can be tried again |
| `POST /connections/:id/check` | Asks Meta whether a blocked connection can send again. A number that lost its registration is registered here. Answers `{ status, statusReason }` |
| `DELETE /connections/:id` | Disconnects. Removes the app subscription when no other connection uses the same Page or WABA |
| `POST /messages` | Queues a send. Needs an `Idempotency-Key` header. 202 when queued, 200 with `replayed: true` for a repeated key, 409 for a key reused with another body or a connection that cannot send, 422 when the 24 hour window refuses it |
| `POST /comments/:id/private-reply` | Body `{ text }`, where `:id` is the one of the `comments` table. Queues the private reply to a comment. 202 when queued, 200 with `replayed: true` for the same text again, 409 `already_replied`, 422 `own_comment`, `comment_deleted` or `comment_too_old` |
| `GET /messages/:id` | Status of a message |
| `POST /admin/tokens/refresh` | Runs the token refresh job now |

Sending a message:

```sh
curl -s http://127.0.0.1:3000/messages \
  -H "Authorization: Bearer $API_KEY" \
  -H "Idempotency-Key: order-1001-confirmation" \
  -H "Content-Type: application/json" \
  -d '{"connectionId":"CONNECTION_ID","to":"15551234567","message":{"type":"text","text":"Hello"}}'
```

`message.type` is one of:

| Type | Fields | Channels |
|---|---|---|
| `text` | `text` | all |
| `media` | `mediaType`, `link`, `caption` | all |
| `reaction` | `messageId`, `emoji` | all. Only the heart on Instagram |
| `buttons` | `text`, `buttons` | all. A button is `{ type: "reply", id, title }`, `{ type: "url", title, url }` or, on Messenger, `{ type: "call", title, phoneNumber }`. WhatsApp takes up to 3 `reply` or a single `url` |
| `list` | `text`, `button`, `sections` (`title`, `rows` with `id`, `title`, `description`) | WhatsApp |
| `quick_replies` | `text`, `replies` (`id`, `title`) | Instagram, Messenger |
| `cards` | `cards` (`title`, `subtitle`, `imageUrl`, `url`, `buttons`) | Instagram, Messenger |
| `template` | `name`, `language`, `body` | WhatsApp |

The `id` comes back in the webhook when the person taps. What a channel does not have is
refused with 422 `not_supported`, and what is above its limits with 400 `invalid_message`.

One request can become several messages. On Instagram and Messenger a text above the limit goes
in pieces, and a caption goes as a text after the file, as it does for audio on WhatsApp. The
answer has the first one, and all of them in `parts`. They leave in order, and when Meta
does not take one the next ones fail with `earlier_part_failed`. A refusal that comes later, by
webhook, does not hold the rest.

On Instagram and Messenger, `"humanAgent": true` sends with the `HUMAN_AGENT` tag, for a person answering
between 24 hours and 7 days after the last customer message.

Errors are always `{ "error": "stable_code" }`, sometimes with a sentence written here. The
text Meta sends is never passed on to the caller.

## Architecture

```
 Meta ──POST──▶ /webhooks/:channel
                  1. HMAC over the raw bytes        (401, nothing stored)
                  2. JSON.parse, core parser
                  3. INSERT inbox + lane, COMMIT    (503 + Retry-After if it fails)
                  4. 200
                        │ NOTIFY queue_inbox
                        ▼
              ┌───────────────────┐   claim: lane row FOR UPDATE SKIP LOCKED,
              │   inbox worker    │   oldest pending event of that lane
              └─────────┬─────────┘   done | retry with backoff | dead
                        ▼
        conversations (last_inbound_at)   messages (status ladder)
                        ▲
 client ─POST /messages─┤ Idempotency-Key, 24h window check, core builder
                        ▼
                     outbox ──NOTIFY──▶ outbox worker ──▶ Graph API
                                          retry | retry_later | fail
                                          suspend | reauthorize
                                          (decided by classifyMetaError)

 token vault (AES-256-GCM) ◀── connections ◀── Embedded Signup, Page login
 every day: token refresh, retention
 every 15 seconds: names of Instagram and Messenger contacts
 every minute: Page choices nobody finished
```

The decisions behind it:

- **200 means stored.** The route answers after the transaction commits. Meta has no endpoint
  to read a message again, so a 200 without a row is a lost message.
- **Idempotent by key.** One inbox row per event, unique on `(account_id, channel,
  dedupe_key)`. A redelivery, even with the batch in another order, inserts nothing. Events
  without a stable id fall back to a hash of the delivered bytes.
- **One conversation, one lane.** `queue_lanes` has a row per conversation. A worker takes
  free lanes with `FOR UPDATE SKIP LOCKED`, marks them busy and picks the oldest event of
  each (by Meta's timestamp). Different conversations run in parallel; two events of the same
  conversation never do. An event waiting for its retry holds the later ones of its lane.
- **Writes commit with the job.** The handler returns its database writes and they run in the
  transaction that marks the job as done, so a crash never leaves half an event applied.
- **Retries.** Exponential backoff with jitter, `QUEUE_MAX_ATTEMPTS`, then `dead` with the
  reason in `last_error`. Jobs of a worker that died are returned to the queue after 5 minutes.
- **Status only goes up.** `sent`, `delivered`, `read`; `failed` overrides. A receipt that
  arrives before its message waits in `pending_statuses`. The answer of a send, its echo and
  its receipts can come in any order and end in the same state.
- **A deletion wins in any order.** The content is erased when the news arrives. If the message
  is not stored yet, the news waits for it in `pending_statuses` for 8 days.
- **Edits and reactions wait too.** For the same 8 days. An older edit never replaces a newer one,
  and none brings a deleted message back.
- **A message does not wait for a name.** Instagram and Messenger webhooks bring only an id. A
  job asks for the names every 15 seconds, and gives up after 4 failures until the account is
  connected again.
- **A comment becomes a conversation when it is answered.** Comments are stored
  apart, and nothing answers them by itself. `PAGE_COMMENTS=true` is what asks Meta for them. Meta takes one private reply per comment, so
  the comment itself is the idempotency key. The answer of Meta brings the id of the person, and
  only then there is a conversation, still outside the 24 hour window until they write.
- **A refusal about the account stops the account.** Billing, a lost registration or a
  restriction would refuse the next message too, so the connection turns `blocked` and
  `POST /messages` answers 409 `connection_blocked`. Webhooks are still stored. With a billing
  problem only templates stop: Meta still delivers answers while the free messages of the month
  last. No webhook says that a problem was solved, so someone asks for the check.
- **An old refusal does not undo a new login.** A send takes seconds and a webhook can be hours
  late. Both only count against the connection they are about: one that was not activated since.
- **Nothing is connected without being chosen.** The Page login of an agency reaches dozens of
  Pages. The list waits encrypted for 15 minutes, and only the chosen Pages are subscribed.
- **The phone's data is asked for once, and not forgotten.** With coexistence Meta takes each
  request (contacts, history) a single time, within 24 hours. The connection is stored first,
  because what arrives without one is dropped, and what could not be asked is tried again until the time runs out.
- **History is not news.** Imported messages never open the 24 hour window. Each batch of 200
  commits on its own and can run again without repeating anything.
- **Tokens.** Encrypted as `v1.<key id>.<iv>.<ciphertext>`, bound to the connection row.
  Decryption throws on a missing key or a changed value: it never returns its input. A new
  login is asked for when Meta says that the token is dead or its expiry has passed. Any other
  failure of the refresh job, the app credentials included, is tried again on the next run.
- **Logs.** Ids, kinds and codes. No query strings, tokens, signatures or payloads.

### Tables

| Table | Holds |
|---|---|
| `accounts` | The tenant. One row; every other table has `account_id` |
| `connections` | Channel, external account id, encrypted token and PIN, expiry, status and its reason: `active`, `blocked`, `needs_reauth`, `disconnected` or `revoked` |
| `app_syncs` | Coexistence: whether contacts and history were requested, and how far the history got |
| `contacts` | Coexistence: the address book of the phone. `full_name` is what the business calls the person |
| `oauth_nonces` | Nonces of issued OAuth states, to refuse a replay |
| `page_selections` | What a person granted in the Page login, encrypted, until they choose. Valid for 15 minutes, and deleted by the worker within a minute after that |
| `inbox` | Normalized webhook events with the raw payload, state, attempts, `next_attempt_at` |
| `outbox` | Sends waiting for Meta, with the idempotency key and, when a request became several messages, the part |
| `queue_lanes` | The per conversation lock of both queues |
| `conversations` | Contact, name and `last_inbound_at`, the start of the 24 hour window |
| `messages` | Inbound and outbound messages with the delivery status |
| `comments` | Comments on posts, with the private reply each one got |
| `pending_statuses` | Receipts, deletions, edits and reactions that arrived before their message |
| `deletion_requests` | Confirmation codes of data deletion requests |

## Compliance callbacks

Both are optional on Meta's side: the deauthorize callback does not have to be configured, and
the data deletion callback can be replaced by a URL with instructions. They are implemented
here because the automatic path is better for the person asking.

What the code does, and nothing more:

- **Deauthorize**: marks the connections created by that Facebook user as `revoked` and
  erases their stored tokens. Conversations and messages stay.
- **Data deletion**: deletes those connections and everything that hangs from them.
- **WhatsApp**: the token belongs to the customer's business, not to the person who logged in,
  and what Meta documents for a removal is the `account_update` webhook. `PARTNER_REMOVED`,
  `PARTNER_APP_UNINSTALLED`, `ACCOUNT_OFFBOARDED` and `ACCOUNT_DELETED` disconnect every number
  of that WABA and erase its tokens. The connection also keeps the user id that `debug_token` reports, so the two
  callbacks above reach it if Meta calls them.

These callbacks identify the person who logged in with Facebook. A request from a consumer who
wrote to the business comes through the business, and deleting one contact is not implemented.

## Tests

The integration tests run against a real PostgreSQL and a fake Graph API (an injected `fetch`).

```sh
cd packages/server
docker compose up -d --wait
DATABASE_URL_TEST=postgres://kit:kit@127.0.0.1:54329/meta_messaging_kit_test pnpm test
docker compose down
```

Without `DATABASE_URL_TEST` the integration tests are skipped with a message and only the unit
tests run. On CI it is required. The suite drops the public schema of the test database, so it
refuses a database whose name does not contain `test`.

## Intentionally left out

- Users, sessions and roles. `API_KEY` stands in for your auth layer.
- Multi tenancy. Every row has `account_id` and every query filters by it, but there is one
  account and no way to create another.
- Watching the health of the numbers. A connection turns `blocked` when Meta refuses a message,
  not before.
- Joining the two ids of a WhatsApp customer. A conversation is found by the phone number, or by
  the business scoped user id when Meta sends no number. Someone who changes number, or starts to
  hide it, opens another conversation.
- Reactions and edits inside the imported history. Coexistence as a whole follows the
  documentation and was not tried with a real phone yet.
- Public replies to comments, hiding and removing them. Only the private reply is here.
- Dropping what else `feed` brings. Posts, likes and shares stay in the inbox until the cleanup.
- Media download and storage, templates management, contact pictures. The
  core has the functions; the inbox handler has the place to call them.
- Rate limiting, metrics and alerting. A `dead` job is a row to look at, nothing pages you.
- Exactly once delivery to Meta. The Graph API has no idempotency key for sends, so a worker
  that dies after Meta accepted a message and before recording it sends that message again.
- Proactive throughput control. The outbox reacts to Meta's pace errors, it does not pace.
- Deleting the data of one consumer, and a retention period for conversations and messages.
