[Português](../11-instagram.md) · English

# 11. Instagram

This chapter covers the path we used: Instagram linked to a Facebook Page, with the Page token. The alternative (Instagram Login, without a Page) is compared in [chapter 01](01-overview.md) and has no first-hand account here.

## What the customer needs first

1. An Instagram professional account (business or creator).
2. The account linked to a Facebook Page.
3. The person who connects needs full access to the Page.
4. In the Instagram app, the option that lets connected tools access messages has to be on.

> **From the documentation.** The path to the option is *Settings › Messages and story replies › Message controls › Connected tools › Allow access to messages* ([get started](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/get-started)). If the account owner turns it off, Meta answers `200` with subcode `2534041`.

App permissions: `instagram_basic`, `instagram_manage_messages`, `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement` and `business_management`. The reason for each one is in [chapter 05](05-permissions.md).

## Connect

The login is the same as Messenger's. The only difference is what you read from the Page at the end.

### 1. Open the login

```
https://www.facebook.com/vXX.0/dialog/oauth?client_id=YOUR_APP_ID&redirect_uri=REDIRECT_URL&config_id=CONFIGURATION_ID&response_type=code&state=SIGNED_STATE
```

With `config_id`, `scope` is ignored. The permissions come from the Configuration.

### 2. The `state`

The `state` protects against someone pasting another person's code into the victim's session. In the kit it:

- has a random single-use value;
- expires in 10 minutes;
- is signed with HMAC, with a secret of its own;
- is bound to who started the login and to the channel.

**What this kit does.** `createState` and `verifyState`, in [`packages/core/src/oauth.ts`](../../packages/core/src/oauth.ts), generate and check the signature, the expiry and the binding. Single use is up to the caller: the `state` itself stores nothing. In the `server` package ([`packages/server/src/routes/pages.ts`](../../packages/server/src/routes/pages.ts)), the `POST /connections/pages/login` route writes the random value to the `oauth_nonces` table, and the callback consumes it before anything else (`consumeNonce`). A `state` seen once is never accepted again, even if the person cancelled the login. The secret is `OAUTH_STATE_SECRET`, and the server refuses to start if it is the same as the app secret. The URL in step 1 comes from `buildLoginUrl`.

Since the example has no users, the `state` is bound to the server's single account, not to a person. In a product with login, bind it to the user or the session (`boundTo`).

### 3. The callback does not finish anything

The callback URL is public. Anyone can call it with a code. That is why it **creates no connection at all**: it only sends the person back into the system. What finishes the job is an authenticated route, which checks that the session belongs to the same person who started.

Finishing in the public callback opens the classic CSRF attack on OAuth (RFC 6749, section 10.12): someone starts the login and gets another person to finish it, and the wrong account ends up connected.

**What this kit does.** The callback is `GET /oauth/pages/callback` (`oauthCallbackRoutes`, in the same file). It checks the `state`, exchanges the code, stores what the person granted, encrypted, and sends the browser back with an identifier in the URL (`selection=ID`). No connection is created there. What finishes is `POST /connections/pages/selections/:id`, which requires the API key, after the choice in step 7. Without the key, the identifier opens nothing.

What is missing, because the example has no users: whoever has the key can finish, and nothing checks that it is the same person who started. In a product with login, bind the `state` and the selection to the user and check at both ends.

### 4. Exchange the code

```
GET /vXX.0/oauth/access_token?client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&redirect_uri=REDIRECT_URL&code=CODE
```

Here `redirect_uri` is required and has to be identical to the one in step 1. It is the opposite of Embedded Signup.

Then exchange the short-lived token for the long-lived one ([chapter 14](14-tokens.md)).

### 5. Find the Pages

This was the step that gave us the most trouble. Between October and November 2026, 15 customer connection attempts failed here.

`GET /me/accounts` only lists the Pages where the person has a direct role. A Page that belongs to a business portfolio may not show up, even when the person is an admin of the portfolio.

What we started doing, in this order:

1. `GET /me/accounts?fields=id,name,access_token,instagram_business_account`
2. `GET /me/businesses`, and for each business, `owned_pages` and `client_pages`. It requires `business_management`.
3. `debug_token`, reading `granular_scopes[].target_ids`. These are the IDs of the Pages the person ticked in the login window.

We merge the three results, without duplicates.

**What this kit does.** The search is `listGrantedPages`, in [`packages/core/src/pages/connection.ts`](../../packages/core/src/pages/connection.ts). It reads `me/accounts`, then `me/businesses` with `owned_pages` and `client_pages` (up to 25 businesses by default, with pagination), and only falls back to `debug_token` when the first two paths found no Page. The result separates `pages` (with a token), `withoutToken` (Pages without the messaging role) and `problems` (the calls that failed, codes only). The `complete` field says whether the search ran to the end: when it is false, a Page may be missing.

And when the list comes back empty, we tell the causes apart. A generic "no Page found" message helps nobody.

| Cause | How to recognize it | What to tell the customer |
|---|---|---|
| Meta error | The response has `error` | Try again. Keep the code |
| No permission | The person unticked permissions in the window | Log in again and accept all of them |
| No Page | The person ticked no Page | Do it again and select the Page |
| Page in a portfolio | There are IDs in `target_ids`, but the Page comes without a token | Ask for full access to the Page inside the portfolio |

In the example server, the cause goes back to the screen as a code in the URL, and the screen has a sentence for each one:

| Code | What happened |
|---|---|
| `pages_lookup_failed` | Meta failed in the middle of the search and no usable Page showed up. It is not "no Page": it is try again |
| `missing_permissions` | The person unticked a permission the channel needs |
| `no_pages` | The search ran to the end and the person ticked no Page |
| `no_page_role` | There is a Page, but Meta did not hand over the token of any |
| `no_instagram_account` | None of the Pages has a linked Instagram account |
| `invalid_token`, `meta_error` | The token is from another app, or Meta refused the code exchange |
| `login_cancelled`, `invalid_state`, `state_already_used` | The person gave up, or the `state` does not match, expired or was already used |

If the search failed midway but found some Page, the login goes on, and the screen warns that one may be missing.

Two code traps:

- The Graph error response has no `data`. Writing `response.data || []` turns an error into "no Page" and hides the cause. Check `error` first.
- A Page that comes without `access_token` means the person does not have the messaging role on that Page.

### 6. Read the Instagram account

In the Page item, the `instagram_business_account.id` field is the ID of the Instagram account. If it does not come, the account is not linked to the Page or is not a professional one.

### 7. Choosing the Page

Show the list for the person to choose from, even when there is only one Page: it is the click the App Review reviewer looks for ([chapter 06](06-app-review.md)). Connecting everything the person granted also subscribes Pages nobody asked for, and an agency's login reaches dozens. Between listing and choosing, we keep the tokens in an encrypted temporary record, valid for 15 minutes. The tokens do not go to the browser.

**What this kit does.** The same design, in [`packages/server/src/connections/pages.ts`](../../packages/server/src/connections/pages.ts):

- `startPageSelection` writes the list to the `page_selections` table, encrypted, for 15 minutes.
- `GET /connections/pages/selections/:id` returns the name of each Page, the Instagram account linked to it and whether it is already connected. The token does not leave the server.
- `POST` on the same route receives the chosen `pageIds` and connects only those (`connectSelectedPages`). Each Page is independent: one that failed comes back in `failed`, with the reason, and does not take the others down.
- The list is deleted when all the requested ones succeeded. While there is a failure, you can try again without logging in again.
- An abandoned selection is also deleted, not just refused: `forgetExpiredSelections` runs every minute in the workers process. The row holds the token of every Page the person granted, including the ones they were not going to connect.

The screen is the `PagePicker` component, in [`packages/web/src/components/PagePicker.tsx`](../../packages/web/src/components/PagePicker.tsx).

### 8. Subscribe the webhook and save

```
POST /vXX.0/PAGE_ID/subscribed_apps
subscribed_fields=messages,message_reads,message_reactions,messaging_postbacks,messaging_referrals
```

With the Page token. If this call fails, do not mark the connection as active ([chapter 07](07-webhooks.md)).

Save the Page ID, the Instagram ID and, encrypted, the Page token.

**What this kit does.** The subscription is `subscribePageToApp`, and the default Instagram list is `INSTAGRAM_DEFAULT_FIELDS`, the same as above. Since `subscribed_apps` **replaces** the Page's list, the server first checks whether that Page is already connected on Messenger: if it is, it subscribes with the Messenger list, which contains the Instagram one, so that one call does not erase the other's fields (`subscribedFields`, in [`packages/server/src/connections/pages.ts`](../../packages/server/src/connections/pages.ts)). A Page whose subscription fails is not saved. The connection keeps the Instagram ID in `external_account_id`, the Page ID in `external_parent_id` and the encrypted token. The IDs are stored in the clear, because they are how the webhook finds the owner.

### The same Page in two accounts

If the same Page is connected in two accounts of your system, the event arrives only once and needs an owner. Without a lock, the message can land in the wrong account.

The kit does not solve this, it just does not have the problem: the example server has a single account. The uniqueness that exists is per account (`account_id`, channel and asset ID), and the webhook finds the connection by the asset ID, without looking at the account. When you move to several companies, create the lock: one Page active in one account at a time.

### Disconnect

When disconnecting, call `DELETE /PAGE_ID/subscribed_apps` before deleting the token. Without that, Meta keeps sending events for a Page you no longer recognize.

But do not call it blindly. The subscription belongs to the Page, not to the channel: if Instagram and Messenger use the same Page, removing the subscription when you turn one of them off leaves the other one mute.

**What this kit does.** `DELETE /connections/:id`, in [`packages/server/src/routes/connections.ts`](../../packages/server/src/routes/connections.ts), does this, in order:

1. **Checks whether the other channel still uses the same Page.** Instagram and Messenger on the same Page share a single subscription. If there is another connection still on (Instagram or Messenger) pointing to that Page, the subscription stays where it is, and only the requested connection is turned off. On means active, blocked or waiting for a new login.
2. **If it was the last channel of the Page, removes the subscription** with `DELETE /PAGE_ID/subscribed_apps`, using the Page token.
3. **Checks `success` in the response.** A 200 is not enough: Meta can answer `success: false`, and then the subscription is still there. The route returns `unsubscribed: true` only when `success: true` came back.
4. **Turns the connection off**: status `disconnected` and token deleted. The conversation history stays.

Removing the subscription is best effort. If the token is already dead and the call fails, the failure goes to the log and the disconnection goes on: a dead token cannot stop anyone from disconnecting. In that case `unsubscribed` comes back false, and the subscription may have been left behind at Meta.

A limit of the example: when the subscription stays because the other channel still uses the Page, the field list is not reduced. Turning Messenger off and keeping Instagram leaves the Page subscribed with the larger list, Messenger's.

In `core`, the standalone call is `unsubscribePageFromApp`, in [`packages/core/src/pages/connection.ts`](../../packages/core/src/pages/connection.ts). It also checks `success` and throws an error if it does not come back true.

## Receive

The webhook arrives with `object: "instagram"`. The events are in `entry[].messaging[]`.

| Event | How to recognize it |
|---|---|
| Text message | `message.text` |
| Attachment | `message.attachments[]`, with `type` and `payload.url` |
| Story reply | `message.reply_to.story` |
| Story mention | Attachment with `type: "story_mention"` |
| Reaction | `reaction`, with `action` (`react` or `unreact`), `emoji` and `mid` |
| Read | `read`, with `mid` or a watermark |
| Deleted message | `message.is_deleted: true` |
| Media the API does not deliver | `message.is_unsupported: true`. Show a notice |
| Echo (sent by the account) | `message.is_echo: true` |
| Button click | `postback` |
| Source | `referral` |

Watch out for:

- `sender.id` is an ID of the person **valid only for that Instagram account**. It is not the username and does not work in another account.
- The `timestamp` can come in seconds or in milliseconds.
- Attachment URLs expire. Download the file and keep it in your own storage right away.
- We used to read only the first attachment of each message. A message with several photos lost the rest. Read all of them.
- A story mention brings a URL that disappears when the story expires.
- Echoes: ignore the ones your system sent (the `mid` is already in the database) and store the others as messages sent from the app. According to the [documentation](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks), on Instagram they come in the `messages` field itself, with no separate subscription. We used to discard echoes, so we have no proof of this. The kit reads them, whichever way they come.

**What this kit does.** The reader is `parsePageWebhook`, in [`packages/core/src/pages/webhook.ts`](../../packages/core/src/pages/webhook.ts), the same for Instagram and Messenger. It reads all attachments, accepts `timestamp` in seconds or milliseconds and never throws an error: what it does not recognize comes back as an `unknown` or `unsupported` event, with the raw content. The example server saves the attachment reference as it came. It does not download or store the file, so the URL expires ([chapter 17](17-production-checklist.md)).

**Edited message.** The kit only receives edits on Messenger and in WhatsApp coexistence. Instagram does not have this notification in the documentation's webhook list, so the saved text stays as it arrived.

### Name and photo of who wrote

```
GET /vXX.0/PERSON_ID?fields=name,username,profile_pic
```

With the app in development mode, this query fails for anyone who is not a tester of the app. It is not a defect: after advanced access it starts working. Handle the failure and show the contact without a name.

In the kit, `getUserProfile` returns empty instead of throwing an error when Meta refuses. The example server asks outside the webhook, so the message does not wait for the name: every 15 seconds, `lookupNames`, in [`packages/server/src/connections/names.ts`](../../packages/server/src/connections/names.ts), takes up to 20 conversations without a name and saves `contact_name` and `contact_username`. If Meta refuses, it tries again after 5 minutes, 1 hour and 1 day, and stops. Connecting the account again restarts the count, which is what you do after advanced access is granted. The photo is not saved, because the URL expires.

> **From the documentation.** Meta only answers about someone who has already written to the account, or tapped an ice breaker or the menu ([Instagram profile](https://developers.facebook.com/docs/messenger-platform/instagram/features/user-profile)). A comment is not enough.

## Send

```
POST /vXX.0/me/messages
Authorization: Bearer PAGE_TOKEN
```

```json
{
  "recipient": { "id": "PERSON_ID" },
  "message": { "text": "Hello" }
}
```

**Use `/me/messages` with the Page token.** We tried `POST /INSTAGRAM_ID/messages` and the response was "Application does not have the capability to make this API call".

The token goes in the header, never in the URL. In the URL it shows up in server logs and in network error messages.

**What this kit does.** Sending is `sendPageMessage` (exported as `instagram.sendMessage`) and the builders are `buildPageText`, `buildPageAttachment` and `buildPageReaction`, in [`packages/core/src/pages/send.ts`](../../packages/core/src/pages/send.ts). The builders always add `messaging_type` to the body, on Instagram too: `RESPONSE` for a regular send and `MESSAGE_TAG` with `tag` when there is a tag. The body in the example above, without that field, is what the source system sent.

### Limits and differences

| Point | Instagram |
|---|---|
| Text | Up to 1,000 **bytes**, not characters. Accents and emoji count for more. Over that: error `100`, subcode `2534038` |
| Media caption | Does not exist. Send the media and the text in two messages |
| Audio | Does not accept OGG/Opus. Error `100`, subcode `2534080` |
| Reaction | Only the heart (`love`) |
| Quoted reply | `"reply_to": { "mid": "..." }` next to `message`, never inside it ([chapter 12](12-messenger.md)). If Meta refuses, resend without the quote |

Long text: cut by bytes while respecting character boundaries (do not break an emoji in half) and send it in parts, in order.

In the kit, the cut is `splitText` and the limits are `TEXT_LIMITS`. The text builder refuses what goes over the limit instead of cutting on its own, and the example server splits before calling the builder: `POST /messages` with text above 1,000 bytes on Instagram becomes several messages, sent in order ([chapter 12](12-messenger.md)). The quote (`replyToMid`) exists in the text and attachment builders, without the automatic resend without the quote. The example's send route does not expose it.

### Audio

Since OGG/Opus is refused, we convert to WAV on the server and send in two steps:

1. `POST /me/message_attachments?platform=instagram`, with the file. It returns `attachment_id`.
2. `POST /me/messages` with `attachment: { "type": "audio", "payload": { "attachment_id": "..." } }`.

A mistake of ours: `2534080` was treated as a temporary failure and the queue retried for 17 hours. A format error is permanent. Classify before you retry.

In the kit: `uploadAttachment` does the first step, `instagramPlaysAudio` says whether the type is accepted, and `2534080` is classified as permanent. Audio conversion is not in the kit.

### Media by URL

When you send media by URL, Meta is the one that downloads the file. So:

- The URL has to be public, or signed with a long enough validity. Private storage without a signature fails.
- Errors `2018047` and `2018007` mean that Meta could not download the file or did not accept the type. The kit's catalog treats both as temporary and retries up to the attempt limit.

### React

```json
{
  "recipient": { "id": "PERSON_ID" },
  "sender_action": "react",
  "payload": { "message_id": "MID", "reaction": "love" }
}
```

To remove it: `"sender_action": "unreact"`.

In the kit, `buildPageReaction` returns empty for any emoji other than the heart on Instagram, and the server answers 422 instead of sending something Meta would refuse.

### Quick replies, buttons, cards and comment replies

They work on Instagram with fewer options than on Messenger, and do not appear in the web version. The limits, the kit's builders and the private reply to a comment are in [chapter 12](12-messenger.md).

## The 24 hour window

On Instagram, outside the window the response is error `10`, and the documented subcode is `2534022` ([error codes](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). Our code looked for `2534015`, which in Meta's table is something else: content that does not fit the message type. Careful: on WhatsApp, code `10` means permission. The same number has different meanings per product.

The rules and the human agent tag are in [chapter 13](13-24-hour-window.md).

## Errors we saw the most

| Code | Real meaning |
|---|---|
| `10` | Outside the 24 hour window, almost always. The subcode confirms it: `2534022` |
| `100` / `2534038` | Text above 1,000 bytes |
| `100` / `2534080` | Audio format not accepted |
| `190` | Invalid token. The customer changed the password, removed the app or lost access to the Page |
| `551` | The person cannot receive messages right now (blocked you or deactivated the account) |
| `2018047`, `2018007` | Meta could not download or accept the media |

Full table in [chapter 15](15-errors.md).

## Next step

Messenger: [chapter 12](12-messenger.md).
