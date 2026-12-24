[Português](../17-checklist-de-producao.md) · English

# 17. Production checklist

Each item points to the chapter that explains it. The ones marked (happened to us) are things that broke on us in production.

The list is what a system in production needs, not what the example server delivers. What the example leaves undone is at the end, in [What the example server does not do yet](#what-the-example-server-does-not-do-yet).

## App and dashboard

- [ ] App in live mode, with icon, category, privacy policy and terms online ([02](02-create-the-app.md), [16](16-compliance.md)).
- [ ] Business verified ([03](03-verification-and-advanced-access.md)).
- [ ] Advanced access approved on **all** the permissions the code uses. Checked with `GET /YOUR_APP_ID/permissions`, not on the screen ([03](03-verification-and-advanced-access.md)).
- [ ] No permission requested that the product does not use ([05](05-permissions.md)). (happened to us)
- [ ] Approval as a Tech Provider, if you use Embedded Signup ([04](04-tech-provider.md)).
- [ ] OAuth redirect URIs and SDK domains registered for production, with no test address ([02](02-create-the-app.md)).
- [ ] Graph version in a single constant (`GRAPH_API_VERSION`), with a reminder of the date the version is retired.

## Webhooks

- [ ] One verify token per product, random, compared in constant time ([07](07-webhooks.md)).
- [ ] Signature checked over the raw bytes, in constant time, with no plan B ([07](07-webhooks.md)).
- [ ] Without an app secret or verify token configured, the server does not even start. It never accepts because configuration is missing.
- [ ] An invalid signature gets a 401 with an empty body.
- [ ] 200 only after writing. A write failure responds 503 with `Retry-After`. (happened to us)
- [ ] Stable idempotency key: one per event, or one per batch with all the IDs sorted. Never the current time. (happened to us)
- [ ] An event without a stable ID still has a key (hash of the raw bytes of the body).
- [ ] Unique index on message ID **per account**, not global.
- [ ] Fields subscribed in the dashboard checked with `GET /YOUR_APP_ID/subscriptions`. (happened to us)
- [ ] `subscribed_apps` called on each WABA and each Page, and its failure keeps the connection from becoming active. (happened to us)
- [ ] Valid field names in `subscribed_fields`. (happened to us)
- [ ] Status only moves up, and `failed` overwrites. Unknown status is ignored.
- [ ] `messages` and `statuses` read from the same event. (happened to us)
- [ ] A deleted message loses its content in your database, even when the notice arrives before the message ([07](07-webhooks.md)).
- [ ] Worker with retries, a final failure state and recovery of stuck items.
- [ ] Body size limit, with a 413 response.

## WhatsApp

- [ ] The SDK loads when the screen opens, with a timeout, and the screen has a way to cancel when Meta's window does not respond ([08](08-whatsapp-connection.md)).
- [ ] The server lists the numbers again with the new token before saving the connection ([08](08-whatsapp-connection.md)).
- [ ] `is_on_biz_app` queried before any `/register`. A number in coexistence is never registered.
- [ ] PIN generated per connection and stored encrypted.
- [ ] `health_status` queried periodically and on receiving `133010`. (happened to us)
- [ ] `account_update` handled: `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED`, `ACCOUNT_OFFBOARDED`, `ACCOUNT_DELETED`.
- [ ] An event from a number nobody connected does not land on another number of the same WABA ([07](07-webhooks.md)).
- [ ] Numbers normalized: with `55`, Brazil's country code, and compared with and without the ninth digit. (happened to us)
- [ ] Media size validated before sending ([09](09-whatsapp-messages.md)).
- [ ] Media downloaded only from Meta domains, with a size limit and without following redirects to a private address.
- [ ] Failure reason from `statuses[].errors[]` stored on the message.
- [ ] An `unsupported` message appears on the screen as a notice and opens the window. The envelope of an album does not ([09](09-whatsapp-messages.md)). (happened to us)
- [ ] Template categories reviewed ([10](10-whatsapp-templates-and-pricing.md)). (happened to us)
- [ ] Template sync only deletes orphans when the list is complete and not empty.
- [ ] `131042` stops the account's bulk sends and notifies the customer. (happened to us)
- [ ] Unknown cost appears as unknown, not as zero.
- [ ] Marketing opt-out respected (stop button and `131050`).

## Instagram and Messenger

- [ ] `state` signed, with a single-use value, an expiry and tied to whoever started it ([11](11-instagram.md)).
- [ ] The public callback URL does not create a connection. What finishes it is an authenticated route, for the same person who started.
- [ ] Pages looked up through the three paths, with the cause of an empty list told apart. (happened to us)
- [ ] A Graph error never becomes an empty list. (happened to us)
- [ ] A Page active in one account only.
- [ ] A step to choose the Page when the person grants more than one.
- [ ] Disconnecting checks whether the other channel still uses the same Page, calls `DELETE subscribed_apps` only when the last channel leaves and checks the `success` in the response.
- [ ] Page token in the header, never in the URL.
- [ ] Instagram text split by bytes. Audio converted. (happened to us)
- [ ] All attachments read, not just the first.
- [ ] Media sent by a public or signed URL.

## Window and errors

- [ ] Window clock based on the `timestamp` of the received message, and it only moves forward ([13](13-24-hour-window.md)).
- [ ] The screen prevents free text when the window is closed.
- [ ] Error classified as temporary, final or connection before any retry ([15](15-errors.md)). (happened to us)
- [ ] An unknown code shows a neutral message with the code and the `fbtrace_id`.
- [ ] A response that is not JSON is handled.

## Tokens and secrets

- [ ] Tokens encrypted at rest, with the key outside the database ([14](14-tokens.md)).
- [ ] Decryption that fails throws an error.
- [ ] Expiry read with `debug_token`. `expires_at` in seconds, `0` is "does not expire".
- [ ] Daily renewal, which only deactivates the connection on the invalid token codes (`190` and `102`). Any other error keeps the connection and tries again. (happened to us)
- [ ] `190` marks "needs to reconnect", stops the queue and notifies the customer.
- [ ] `190` on a call made with the app token (`debug_token`) is a wrong secret on the server: it alerts you and does not touch any connection.
- [ ] No token, key, signature, phone number or message text in logs. Meta's error messages cleaned before they are stored.
- [ ] The URL of the `oauth/access_token` and `debug_token` calls is never logged, not even inside a network error message.
- [ ] No raw error message returned to the browser. Only a stable code and a sentence written by you.
- [ ] App secret only on the server.

## Isolation between accounts

- [ ] Every read and every write filtered by the owning account.
- [ ] A webhook event finds the account by the asset ID (number, WABA, Page) before writing.
- [ ] An update that found no row is detected.
- [ ] Automated test that tries to read and write another account's data and expects failure.

## Compliance

- [ ] Data deletion: the instructions URL **or** the automatic callback online. One of the two is required ([16](16-compliance.md)).
- [ ] Deauthorize callback, if you decided to have it (it is optional at Meta), validating `signed_request`.
- [ ] You can say what each callback does: deauthorization turns off and keeps the history, data deletion deletes.
- [ ] Cleanup time limit for the raw event defined and running.
- [ ] A way to delete a contact's data on request.
- [ ] Privacy policy describes what the app really does.

## Monitoring

- [ ] Alert for a growing incoming queue and for items in the final failure state.
- [ ] Alert for the send error rate per connection.
- [ ] Alert for a connection that has gone too long without an event for its usual pattern.
- [ ] A screen, for the customer, with the real state of the connection: registered, quality, limit, token expiry.
- [ ] An end-to-end test script with a real number and a real Page before each big change.

## Before you turn on the first customer

1. Connect a number and a Page of your own, in production.
2. Receive and send each type of message: text, image, audio, document, reaction.
3. Let the window close and check the screen and the error.
4. Take the database down for a minute and check that no message was lost.
5. Remove the app from the Meta account and check that the screen stops showing "Connected".
6. Only then invite the customer.

## What the example server does not do yet

The `server` package is an example to read and adapt. These are the known limits, stated plainly. Each one is your work before you put a customer on top of it. A shorter list is at the end of [`packages/server/README.md`](../../packages/server/README.md).

### Sending

- [ ] **Sending is "at least once", not "exactly once".** The Graph API has no idempotency key for sending. If the process dies after Meta accepts the message and before the database confirms the write, the job goes back to the queue after 5 minutes and the same message **is sent again**. The `Idempotency-Key` key of `POST /messages` protects against your client repeating the request, not against this crash. Decide what to do: accept the rare duplicate, or check through the echo before resending.
- [ ] **No pacing.** The queue reacts to Meta's throughput errors (`130429`, `131056`), but does not hold back beforehand.
- [ ] **Comments only have a private reply, one, in text.** There is no public reply, no moderation and no screen. With `PAGE_COMMENTS`, `feed` also brings posts and likes, which stay in the `inbox` until the cleanup ([12](12-messenger.md)).
- [ ] **Long text is only split on Instagram and Messenger.** On WhatsApp, above 4,096 characters the request is refused.

### Connection

- [ ] **Whoever finishes a Page login is whoever has the API key.** The public callback connects nothing, but, without users, there is also no way to check that the person choosing the Pages is the one who started. Once you have login, tie the `state` and the choice to the person ([11](11-instagram.md)).
- [ ] **One account only.** Every row has `account_id`, but there is no way to create another account and no lock for "one Page active in one account at a time".
- [ ] **The number's health is only checked when someone asks.** A refused send blocks the connection, and `POST /connections/:id/check` queries Meta and registers the number again. There is no periodic query: without a send, the example does not notice that the number went down ([08](08-whatsapp-connection.md)).
- [ ] **Nobody is notified.** The screen in the `web` package shows which connection stopped and why, to whoever opens it. There is no alert and no metric, and a job in the final failure state is just a row in the database.
- [ ] **The send does not carry `messaging_account_id`.** It matters if a customer shares with you two messaging accounts of the same number: Meta may bill the wrong account or refuse the send ([01](01-overview.md)).
- [ ] **Coexistence has never run with a real SIM card.** The signup, the request for contacts and history and the import follow the documentation and are tested against a simulated Meta. Test with a number of your own before you offer it ([08](08-whatsapp-connection.md)).
- [ ] **Reactions and edits from the history are not imported**, and the media file is not downloaded: only its reference is stored.

### Contact

- [ ] **One identifier per conversation.** On WhatsApp the conversation is found by phone number, or by `BSUID` when the phone number does not come. Someone who changes numbers, or starts hiding theirs, opens another conversation. The `core` delivers the before and after in `identity_change`, and the example does not handle it ([09](09-whatsapp-messages.md)).

### Access and secrets

- [ ] **The example's API key ends up in the browser.** The `web` package reads `VITE_API_KEY`, and everything that starts with `VITE_` goes into the JavaScript bundle, where anyone can read it. **It is for local use only.** In a product, the browser talks to your server using the user's session, and the key never leaves the server.
- [ ] **No users, sessions or roles.** `API_KEY` is only a stand-in for your access layer.
- [ ] **No rate limit** on the routes.

### What has no route

- [ ] **Media download.** There is no route and no storage. The media reference is stored as it came and the URL expires. The functions are in `core` ([09](09-whatsapp-messages.md)).
- [ ] **Template management.** There is no route to create, list, delete or sync a template, and the status update that arrives by webhook is stored and closed without being handled. Sending a template does exist. The management functions are in [`packages/core/src/whatsapp/templates.ts`](../../packages/core/src/whatsapp/templates.ts) ([10](10-whatsapp-templates-and-pricing.md)).
- [ ] **Fetching the name and photo** of the person who wrote ([11](11-instagram.md), [12](12-messenger.md)).
- [ ] **Deleting a contact's data** on request, and a cleanup time limit for conversations and messages ([16](16-compliance.md)).

No item on this list guarantees approval or stability. It is the list of what cost us time.
