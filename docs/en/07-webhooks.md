[Português](../07-webhooks.md) · English

# 07. Webhooks

The webhook is the only way in. The Cloud API has no endpoint to read messages again: whatever you answered with 200 and did not store is lost forever. This chapter is about never losing, never duplicating and never trusting anyone who is not Meta.

## The two routes

Each product calls the same URL in two ways.

| Method | When | What you do |
|---|---|---|
| `GET` | Once, when you save the URL in the dashboard | Check the verify token and return the challenge |
| `POST` | On every event | Check the signature, store and answer 200 |

Use one route per product (WhatsApp, Messenger, Instagram), each with its own verify token.

## Verification (GET)

Meta calls your URL with three parameters.

| Parameter | Value |
|---|---|
| `hub.mode` | `subscribe` |
| `hub.verify_token` | The text you typed in the dashboard |
| `hub.challenge` | A value that you return |

Rules:

1. If `hub.mode` is `subscribe` and the token matches, answer 200 with the `hub.challenge` in plain text, without JSON and without quotes.
2. Otherwise, answer 403.
3. Never accept because of missing configuration. An empty token on the server must not turn into "any token will do".
4. Compare the token in constant time.
5. Do not log the received token. If the dashboard sends the right token with another `hub.mode`, the real token ends up in the log.

**What this kit does.** The check is the `verifySubscription` function, in [`packages/core/src/signature.ts`](../../packages/core/src/signature.ts): it compares in constant time and never returns the received token in the result, so there is no way for it to end up in a log. The `GET /webhooks/:channel` route is in [`packages/server/src/routes/webhooks.ts`](../../packages/server/src/routes/webhooks.ts) and answers 403 with no body when the challenge does not check out.

Missing configuration is handled earlier, at startup: the variables `WHATSAPP_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN` and `MESSENGER_VERIFY_TOKEN` are required, with at least 16 characters, and without them the server refuses to start (`loadEnv`, in [`packages/server/src/env.ts`](../../packages/server/src/env.ts)). There is no 503 "token not configured" answer at request time, because the process never even starts listening.

Test before saving in the dashboard:

```bash
curl -s "https://api.example.com/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=YOUR_VERIFY_TOKEN&hub.challenge=test123"
# expected: test123, with HTTP 200
```

| Response | Most likely cause |
|---|---|
| 403 | The server token and the dashboard token are different, or `hub.mode` is not `subscribe` |
| Connection refused | The server did not start. Read the startup error: it lists the names of the missing variables, never the values |

## Signature (POST)

Every POST from Meta carries the `X-Hub-Signature-256` header, in the format `sha256=<hex>`. It is an HMAC-SHA256 of the body, with the app secret as the key.

Rules:

1. **Compute it over the raw bytes of the body.** Read the body as bytes before any JSON parsing. If the framework converts to text and you convert back, one unusual character changes the bytes and the signature stops matching. The mistake passes the tests, because Meta usually sends valid UTF-8, and shows up on the worst day.
2. **Compare in constant time.**
3. **Signature required, with no plan B.** Without the app secret configured, nothing can be processed. Never accept an unsigned event "just in development".
4. **Invalid signature: 401, with an empty body.** The same answer for a missing, malformed or wrong header, with no detail that helps someone who is trying to guess.
5. **Do not log any piece of the computed signature.** It is material derived from the secret. Not even the first characters, which is what people usually log for debugging.
6. **Limit the body size** before reading everything into memory. Above the limit, the answer is 413.
7. **Rate limit, if there is one, after the signature.** Meta calls from few addresses. A limit per IP before the signature can refuse a real event during a peak.

In Fastify and in other frameworks, ask for the raw body explicitly.

**What this kit does.** The `verifySignature` function, in [`packages/core/src/signature.ts`](../../packages/core/src/signature.ts), computes the HMAC over the received bytes and compares in constant time. The three `POST /webhooks/:channel` routes come from the `webhookRoutes` function, in [`packages/server/src/routes/webhooks.ts`](../../packages/server/src/routes/webhooks.ts):

- The body arrives as a `Buffer` (Fastify's content parser is replaced with one that does not parse), and the JSON is only read after the signature checks out.
- Missing, malformed or wrong signature: 401 with an empty body. Nothing is stored.
- Body above `WEBHOOK_BODY_LIMIT_BYTES` (3 MB by default): 413, before reading everything.
- `META_APP_SECRET` is required at startup. Without it the server does not start, so the "no app secret" path does not exist at request time.
- The example has no rate limit. If you add one, put it after the signature.

## The object type

The body carries the `object` field. Each route only accepts its own.

| Route | Expected `object` | `entry[].id` |
|---|---|---|
| WhatsApp | `whatsapp_business_account` | Normally the WABA ID (there are exceptions, see below) |
| Messenger | `page` | Page ID |
| Instagram | `instagram` | Instagram account ID |

Another object: answer 200 and ignore it.

## Fields per product

There are two places to subscribe, and both are necessary.

1. **In the App Dashboard**, the fields the app wants to receive.
2. **On the asset**, the link between the app and that WABA or that Page, with `subscribed_apps`.

Without the second one, the connection is "born mute": it appears active and receives nothing. It happened to us on both channels.

### WhatsApp

In the dashboard: `WhatsApp` › `Configuration`, callback URL, verify token and the fields.

| Field | What it carries | Do you need it? |
|---|---|---|
| `messages` | Received messages and the statuses of the sent ones (`sent`, `delivered`, `read`, `failed`) | Always |
| `message_template_status_update` | Template approved, rejected, paused | If you use templates |
| `message_template_quality_update` | Change in the template's quality | If you use templates |
| `template_category_update` | Meta changed the template's category | If you use templates |
| `phone_number_quality_update` | Change in the number's throughput and in the messaging limit | Recommended |
| `business_capability_update` | Change in the messaging limit and in how many numbers the portfolio can have | From the documentation, we did not subscribe to it. The kit stores it without handling it |
| `user_preferences` | The person stopped accepting marketing, or started accepting it again | If you send marketing. From the [documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/user_preferences), we did not subscribe to it. The kit stores it without handling it |
| `phone_number_name_update` | Result of the display name review | Recommended. We did not handle it, and the reason for a name refusal was lost |
| `business_username_updates` | Change in the business username | If you use a username |
| `account_update` | Account disconnected by the customer, partner removed | Required with Embedded Signup |
| `smb_message_echoes` | What the team sent from the phone app | Required in coexistence |
| `history` | Conversation history from the app | Coexistence, before the first signup |
| `smb_app_state_sync` | Contacts from the app's address book | Coexistence, before the first signup |

In May 2026 we discovered that the three template fields were **unsubscribed** in the dashboard, even though the code handled them. Nobody notices until a template changes status.

On the asset: `POST /WABA_ID/subscribed_apps`, with no body, with the token that reaches the WABA. Repeating the call does no harm.

### Messenger

In the dashboard: `Messenger` › `Webhooks`, in the Page section.

On the asset: `POST /PAGE_ID/subscribed_apps` with the list in `subscribed_fields`.

| Field | What it carries | Do we use it |
|---|---|---|
| `messages` | Received messages | Yes |
| `messaging_postbacks` | Button click | Yes |
| `message_reads` | Read receipt | Yes |
| `message_reactions` | Reaction | Yes |
| `messaging_optins` | Opt-in to receive messages | Yes |
| `messaging_referrals` | Origin (ad, link) | We handled the event, but the Page subscription did not ask for it |
| `message_echoes` | Messages sent by the Page itself | We do not subscribe |
| `feed` | Comments, and also posts, likes and reactions ([chapter 12](12-messenger.md)) | We do not subscribe |
| `messaging_handovers` | Change of control between apps | We do not subscribe |
| `standby` | Messages from a conversation that is with another app, for example Meta's AI agent ([chapter 12](12-messenger.md)) | We do not subscribe |

### Instagram

In the dashboard: `Instagram` › `Webhooks`.

In an app built from use cases, seen in December 2026, the webhook of the Facebook Login path is under `Use cases` › `Messenger` › `Instagram settings`. If the list of fields does not open, subscribe through the API, with the app token: `POST /YOUR_APP_ID/subscriptions` with `object=instagram`, `callback_url`, `verify_token` and `fields`. Meta calls the address right away, so the server has to be up.

On the asset: the same `POST /PAGE_ID/subscribed_apps`, on the Page linked to the account.

| Field in the Page's `subscribed_fields` | What it carries |
|---|---|
| `messages` | Received messages, including story mentions and replies. According to the documentation, also the echo of the sent ones ([chapter 11](11-instagram.md)) |
| `message_reads` | Read receipt |
| `message_reactions` | Reaction |
| `messaging_postbacks` | Button click |
| `messaging_referrals` | Origin (ad, link) |

Comments (`comments`, `live_comments`) are not in this list: you subscribe to them only in the dashboard ([chapter 12](12-messenger.md)).

**Be careful with the names.** On the webhooks screen of the Instagram product, in May 2026, the active fields appeared with a different spelling: `messaging_seen`, `messaging_referral` (singular) and `message_edit`. In the Page's `subscribed_apps` call, the valid names are the ones in the table. Do not copy from one screen to the other.

### The invalid name trap

`subscribed_apps` **refuses the entire call** if a single field name is invalid. It does not subscribe to the others.

We were sending `messaging_seen` and `messaging_reactions` in the Messenger list. Those names do not exist there: the right ones are `message_reads` and `message_reactions`. The Page went months without any subscription, and since the failure only produced a warning, nobody saw it.

Treat a `subscribed_apps` refusal as a real error: do not mark the connection as active if the subscription failed.

**What this kit does.** The list of valid names is the constant `PAGE_SUBSCRIPTION_FIELDS`, in [`packages/core/src/pages/connection.ts`](../../packages/core/src/pages/connection.ts), exported by the `messenger` and `instagram` modules. The `subscribePageToApp` function, in the same file, checks the names with `invalidSubscriptionFields` before calling Meta and throws an error saying which name to replace (`messaging_seen` becomes `message_reads`, for example). In the `server` package, a Page whose subscription fails is not stored as a connection (`connectSelectedPages`, in [`packages/server/src/connections/pages.ts`](../../packages/server/src/connections/pages.ts)).

The lists the kit subscribes to by default are not the ones from the source system:

| Constant | Fields |
|---|---|
| `MESSENGER_DEFAULT_FIELDS` | `messages`, `messaging_postbacks`, `messaging_referrals`, `messaging_optins`, `message_reads`, `message_deliveries`, `message_reactions`, `message_echoes`, `message_edits` |
| `INSTAGRAM_DEFAULT_FIELDS` | `messages`, `messaging_postbacks`, `messaging_referrals`, `message_reads`, `message_reactions` |

For WhatsApp, the constant `WHATSAPP_WEBHOOK_FIELDS`, in [`packages/core/src/whatsapp/webhook.ts`](../../packages/core/src/whatsapp/webhook.ts), lists the fields to turn on in the dashboard. It does not include `phone_number_name_update` or `business_username_updates`, although the webhook reader understands both. If you use those fields, turn them on in the dashboard yourself.

### Checking what is subscribed

```bash
curl -s "https://graph.facebook.com/vXX.0/YOUR_APP_ID/subscriptions" \
  -H "Authorization: Bearer YOUR_APP_ID|YOUR_APP_SECRET"
```

> **From the documentation.** `GET /PAGE_ID/subscribed_apps`, with the Page token, lists the apps and the fields subscribed on that Page. Use it to check after connecting.

## Answer fast and process later

The design that works:

1. The route checks the signature.
2. It stores the event in an inbox table, with an idempotency key.
3. It answers 200.
4. A separate worker processes it.

**What this kit does.** The storing is done by the `storeDelivery` function, in [`packages/server/src/inbox/ingest.ts`](../../packages/server/src/inbox/ingest.ts). It writes to the `inbox` table **one row per event**, not one row per delivery: a POST with three messages becomes three rows, all in the same transaction. What goes in the `payload` column is the event already normalized by `core`, with Meta's raw content inside it (the `raw` field). The table is in [`packages/server/migrations/001_init.sql`](../../packages/server/migrations/001_init.sql).

### The 200 rule

**200 means "I received it and stored it".** Only answer 200 after the write has succeeded.

| Situation | Response in the `server` package |
|---|---|
| Missing or invalid signature | 401, empty body |
| Body above the limit | 413 |
| Stored in the queue | 200 |
| Repeated event (the key already exists) | 200 |
| `object` from another product | 200, nothing stored |
| Event from an asset nobody connected on this server | 200, nothing stored (counted as `unowned` in the log) |
| Failure to store (database down, for example) | 503, with `Retry-After`, so that Meta redelivers |
| Unreadable body after the signature checks out | 503, with `Retry-After`, never 200 |

Until August 2026 our three webhooks did the opposite: if the write failed, they logged the error and answered 200, with the idea of avoiding "infinite retry". The premise was false. Meta redelivers at growing intervals for a limited time ([up to 7 days on WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)) and gives up on its own. Answering 200 on a failure was throwing the message away without anyone knowing.

### Do not process in the route

Downloading media, transcribing audio and calling other services inside the route holds up the response and invites redelivery. In our case, downloading and transcribing before storing held each message for 3 to 6 seconds. The rule became: store the row first, enrich later.

## Duplicates

Meta redelivers. Treat every event as possibly repeated.

### First barrier: the queue's idempotency key

What happened in production: we stored one row per delivery, with a key built from **all** the identifiers in the batch, **sorted**, because a redelivered batch can come with the items in another order. At first the key only existed when the batch had one item, and larger batches were duplicated.

**What this kit does.** Since the `inbox` table stores one row per event, the key is also per event (`dedupeKey`, computed by the `core` readers), and the order of the batch no longer matters. The column is unique by `(account_id, channel, dedupe_key)` and the `insert` uses `on conflict do nothing`: a repetition is not an error, it is only counted as a duplicate.

- For statuses, the key includes the message ID and the status. Otherwise `sent`, `delivered` and `read` of the same message cancel each other out.
- Instagram and Messenger read receipts: the key comes from the `mid`, when it is there, or from the watermark (`watermark`).
- `account_update` and the template and number updates do not carry an ID of their own: the key uses the event type, the asset and the `time` of the entry.
- **Event without a stable identifier, or with one that is too large:** a sync with hundreds of contacts does not fit in a PostgreSQL index, which refuses keys above roughly 2.7 KB. The reader returns an empty key on purpose, and the server builds one from the SHA-256 hash of the **raw bytes of the body** plus the position of the event in the batch. An identical redelivery, byte for byte, is still discarded. If Meta redelivers the same fact with different bytes, that event goes in twice: that is the limit of this solution.
- Never use the current time in the key. It creates a different key on every redelivery.

For those who prefer to store one row per delivery, `core` has `batchDedupeKey`, in [`packages/core/src/events.ts`](../../packages/core/src/events.ts): it joins the keys of all the events, sorted, and returns empty if any event has no key. The `server` package does not use this function.

### Second barrier: the message ID

The WhatsApp `wamid` and the Instagram and Messenger `mid` go in a column with a unique index **per account**, not global. In the kit it is the `messages_external_id` index, on `(account_id, channel, external_id)`.

With a global index, one company's message can be discarded as a duplicate of another company's message. Every index and every lookup by external ID needs the account identifier alongside it.

## The order in which things arrive

Nothing arrives in the order you expect. All of this was seen in production.

| What happens | What to do |
|---|---|
| The same `value` carries `messages` and `statuses` together | Always read both. Classifying the event by "does it have a message?" discarded the statuses |
| `delivered` arrives before `sent` (165 ms apart in one measured case) | The status only goes up: `sent`, then `delivered`, then `read`. `failed` overwrites any of them |
| The status arrives before the message exists in the database (about 25 ms) | Store the pending receipt and apply it later |
| The echo of the sent message arrives before the send response is stored | The collision on the unique index is not an error: store only the status |
| Message delivered hours late (2 and a half hours in one case) | Use the message's `timestamp`. The conversation preview only moves forward |
| A new status you do not know (`played`, voice note listened to) | Treat `played` as `read`. Whatever is unknown, ignore it, do not store it |
| Instagram sends `timestamp` in seconds or in milliseconds | A value below 1e12 is in seconds |
| The same field comes as a number in one event and as text in another | Normalize when reading |

The source system did not order by conversation: events from the same batch ran in parallel.

**What this kit does.**

- **Order per conversation.** Each conversation has a row in the `queue_lanes` table. The `claim` function, inside `createQueueWorker` in [`packages/server/src/queue/worker.ts`](../../packages/server/src/queue/worker.ts), takes free lanes with `FOR UPDATE SKIP LOCKED`, marks them as busy and pulls the oldest event from each one, by Meta's time (`order_at`). Different conversations run in parallel. Two events from the same conversation, never. An event waiting for a new attempt holds back the following ones in the same lane.
- **One at a time, per message.** The send response, the echo, the receipt and the reaction for the same message can be in different workers at the same time. A lock on Meta's ID (`lockMessages`, in [`packages/server/src/receipts.ts`](../../packages/server/src/receipts.ts)) makes one wait for the other. That is what guarantees the same result in any order.
- **Status only goes up.** The rule is `shouldApplyState`, in [`packages/core/src/events.ts`](../../packages/core/src/events.ts), applied by `applyReceipt`, in [`packages/server/src/receipts.ts`](../../packages/server/src/receipts.ts).
- **Receipt that arrives before the message.** It does not go back to the queue to be tried again. `applyReceipt` stores the receipt in the `pending_statuses` table, and `applyEarlyReceipts` applies it when the message gets its Meta ID: when the send is recorded or when the echo arrives. A receipt that is stored and never claimed is deleted after one day.
- **Deletion that arrives before the message.** It happens when the delivery of the message fails and the delivery of the notice does not. `eraseMessage`, in the same file, stores the notice in `pending_statuses` for 8 days, because Meta tries to redeliver for up to 7 on WhatsApp. When the message arrives, it loses its content in the same transaction in which it is stored.
- **Edit and reaction that arrive before the message.** `applyChange`, in the same file, stores both in `pending_statuses`, also for 8 days. The edit replaces the text (or the caption) and fills in `messages.edited_at`. An older edit that arrives late does not undo the newer one, and none of them brings back a deleted message.
- **Echo that arrives before the send response.** The echo stores a row of its own. When the send is recorded, `recordSent`, in [`packages/server/src/outbox/sender.ts`](../../packages/server/src/outbox/sender.ts), deletes that duplicate row and keeps the one from the send, with what the other already had: state, time, reaction, edit and deletion.
- **A read applies backwards.** On Instagram and Messenger, a read receipt covers everything that was sent before it. The Messenger delivery confirmation that comes without the IDs works the same way. The conversation stores how far it has been read and delivered (columns `read_until` and `delivered_until`), so a message recorded after the receipt also changes state. The comparison uses Meta's time, which arrives in the echo: until then, the sent message keeps the time of the send response. If the echo does not come, it keeps that time forever. On Instagram this does not get in the way: the read receipt there says which message was read.
- **Handlers.** `handleInboxEvent`, in [`packages/server/src/inbox/handlers.ts`](../../packages/server/src/inbox/handlers.ts), handles messages (including the ones the API does not deliver), button clicks, echoes, statuses, reads, deliveries, reactions, edited or deleted messages, comments, coexistence history and contacts, and `account_update`. The other types (template and number updates, for example) are stored in `inbox` and closed with no effect: that is where you plug in your own handling.

## The worker

The design we recommend, on PostgreSQL:

- Batch claiming with `FOR UPDATE SKIP LOCKED`.
- `LISTEN/NOTIFY` to wake up, with a periodic query as a backup.
- Attempts at growing intervals.
- A final failure state (`dead letter`) with the last error stored.
- A recovery routine for whatever got stuck in processing. Without it, a process that dies halfway leaves the event locked forever. We used 5 minutes.

A performance lesson: starting a new process for each event set a floor of 2 to 5 seconds per message. A worker that is always on solved it.

**What this kit does.** The generic worker is `createQueueWorker`, in [`packages/server/src/queue/worker.ts`](../../packages/server/src/queue/worker.ts), used by the inbox queue ([`packages/server/src/inbox/worker.ts`](../../packages/server/src/inbox/worker.ts)) and by the outbox queue. The example's numbers:

| Item | Value | Where to change it |
|---|---|---|
| Attempts before the `dead` state | 6 | `QUEUE_MAX_ATTEMPTS` |
| Interval between attempts | Doubles each time, from 2 seconds up to 10 minutes, with random jitter | `backoffDelay`, in [`packages/server/src/queue/backoff.ts`](../../packages/server/src/queue/backoff.ts) |
| Periodic backup query | 2 seconds | `WORKER_POLL_MS` |
| Jobs at the same time | 8 | `WORKER_CONCURRENCY` |
| Item stuck in processing | Goes back to the queue after 5 minutes | `stuckAfterMs` |
| Cleanup of already processed events | 30 days | `INBOX_RETENTION_DAYS` |

The writes of an event run in the same transaction that marks the job as done. A process that dies halfway does not leave half an event applied.

## Events that do not carry what you expect

- **`phone_number_quality_update`, `business_username_updates` and some `account_update` events do not carry `phone_number_id`.** Only `display_phone_number`. Compare the digits.
- **`entry.id` is not always the WABA.** In `account_update` it can be the partner business. When the event carries `waba_info.waba_id`, that is the one that counts.
- **An update that finds no row returns without an error.** Ask for the changed rows to be returned, so you know whether it wrote anything.
- **The subscription is for the whole WABA.** Events arrive from every number in that account, including the ones nobody connected in your system. If you do not know the number in the event, do not look it up by the WABA as a second option: one number's message would end up in another's conversation. In the kit, `findConnection`, in [`packages/server/src/inbox/ingest.ts`](../../packages/server/src/inbox/ingest.ts), looks up by a single ID, and an event with no owner is not stored.
- **Every event must find the account that owns it before writing.** A template update that looks up only by name, when the ID is missing, hits the templates with the same name in every company. In the kit, every write carries the account identifier.

## What does not go in the log

- The body of the event (it has people's phone numbers, names and text).
- Tokens, the app secret and the signature.
- The received verify token.

Store the raw event in the queue table, with restricted access and a cleanup deadline, and put only identifiers and codes in the log.

**What this kit does.** The log configuration is in `loggerOptions`, in [`packages/server/src/logger.ts`](../../packages/server/src/logger.ts): the URL is logged without the query (where the verify token and the OAuth code travel), only the name, code and reason come out of an error, and there is a list of redacted fields as a safety net.

A trap on the other side: the reason for a refusal from Meta needs to be somewhere that persists. In our case it went to a log level that was not kept, and the diagnosis evaporated.

## Next step

Connecting the WhatsApp number: [chapter 08](08-whatsapp-connection.md).
