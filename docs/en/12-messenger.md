[Português](../12-messenger.md) · English

# 12. Messenger

Messenger uses the same app, the same login and the same Page token as Instagram. Read [chapter 11](11-instagram.md) first: the connection (login, `state`, finding the Pages, choosing, subscribing the webhook) is identical. Only what changes is here.

## What the customer needs first

1. A Facebook Page.
2. The person who connects with full access to the Page.

App permissions: `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement` and `business_management` ([chapter 05](05-permissions.md)).

## Connect

Follow steps 1 to 8 of chapter 11, without reading `instagram_business_account`. In the webhook subscription, the list changes:

```
POST /vXX.0/PAGE_ID/subscribed_apps
subscribed_fields=messages,messaging_postbacks,messaging_referrals,messaging_optins,message_reads,message_deliveries,message_reactions,message_echoes,message_edits
```

A reminder from [chapter 07](07-webhooks.md): one invalid name brings down the whole call. `messaging_seen` and `messaging_reactions` do not exist here.

**What this kit does.** The list above is the one the kit subscribes to by default, the `MESSENGER_DEFAULT_FIELDS` constant, in [`packages/core/src/pages/connection.ts`](../../packages/core/src/pages/connection.ts). The source system subscribed to less: no `messaging_referrals`, `message_deliveries`, `message_echoes` or `message_edits`. Anyone who connected the Page with an earlier version of the kit has to connect again to receive edits. The call is `subscribePageToApp`, which checks the names before sending. The scopes requested when there is no Configuration are `MESSENGER_SCOPES`.

The step of choosing the Pages is the same as Instagram's ([chapter 11](11-instagram.md), step 7).

> **From the documentation.** If the customer connects Messenger and Instagram on the same Page, there is only one Page subscription per app. Send the union of the fields of both channels and check the result with `GET /PAGE_ID/subscribed_apps`, so that one call does not erase the other's fields.

In the kit, the union is the Messenger list itself, which contains the Instagram one. Connecting Messenger always subscribes with it. So does connecting Instagram on a Page that is already on Messenger (`subscribedFields`, in [`packages/server/src/connections/pages.ts`](../../packages/server/src/connections/pages.ts)). The example does not do the check with `GET`.

## Disconnect

The subscription belongs to the Page, not to the channel. That is what makes disconnecting delicate when Instagram and Messenger use the same Page.

**What this kit does.** `DELETE /connections/:id`, in [`packages/server/src/routes/connections.ts`](../../packages/server/src/routes/connections.ts), does this, in order:

1. **Checks whether the other channel still uses the same Page.** Instagram and Messenger on the same Page share a single subscription. If there is another connection still on (Instagram or Messenger) pointing to that Page, the subscription stays where it is, and only the requested connection is turned off.
2. **If it was the last channel of the Page, removes the subscription** with `DELETE /PAGE_ID/subscribed_apps`, using the Page token.
3. **Checks `success` in the response.** A 200 is not enough: Meta can answer `success: false`, and then the subscription is still there. The route returns `unsubscribed: true` only when `success: true` came back.
4. **Turns the connection off**: status `disconnected` and token deleted. The conversation history stays.

Removing the subscription is best effort. If the token is already dead and the call fails, the failure goes to the log and the disconnection goes on: a dead token cannot stop anyone from disconnecting. In that case `unsubscribed` comes back false, and the subscription may have been left behind at Meta.

A limit of the example: when the subscription stays because the other channel still uses the Page, the field list is not reduced. Turning Messenger off and keeping Instagram leaves the Page subscribed with the larger list, Messenger's.

## Receive

The webhook arrives with `object: "page"`. The events are in `entry[].messaging[]`.

| Event | How to recognize it |
|---|---|
| Text message | `message.text` |
| Attachment | `message.attachments[]` |
| Button click | `postback`, with `payload` and `title` |
| Quick reply | `message.quick_reply.payload` |
| Read | `read.watermark`. Everything up to that mark was read |
| Reaction | `reaction`, with `action`, `emoji` and `mid` |
| Opt-in | `optin` |
| Source | `referral`, or `postback.referral` |
| Echo | `message.is_echo: true` |

Watch out for:

- `sender.id` is the person's identifier **for that Page** (PSID). The same person has another identifier on another Page.
- A read event brings no message ID, only the watermark. Mark as read the messages sent up to that instant, **by Meta's clock**, not yours. What brings that time is the echo. Comparing with the time you started sending marks as read a message that was still going out when the person read the previous one.
- After the person types their phone number into a Messenger form, an empty attachment of type `template` may arrive. Ignore it instead of saving a blank message.
- The `timestamp` comes in milliseconds, but handle both formats.

The reader is `parsePageWebhook`, in [`packages/core/src/pages/webhook.ts`](../../packages/core/src/pages/webhook.ts), the same as Instagram's. In the server, the watermark read and the delivery confirmation (`message_deliveries`) update the status of the sent messages (`handleInboxEvent`, in [`packages/server/src/inbox/handlers.ts`](../../packages/server/src/inbox/handlers.ts)). Opt-in (`optin`) and source (`referral`) are read and saved in the `inbox`, with no handling.

### Name of who wrote

```
GET /vXX.0/PERSON_ID?fields=first_name,last_name,profile_pic
```

In development mode it fails for anyone who is not a tester. Handle the failure.

In the kit, `getUserProfile` tries this query and, if Meta refuses, tries to find the name in the conversation's participants (`GET /me/conversations`). If both fail, it returns empty. It does the same when Meta answers with no error and no name. The example server asks outside the webhook, as on Instagram ([chapter 11](11-instagram.md)).

## Send

```
POST /vXX.0/me/messages
Authorization: Bearer PAGE_TOKEN
```

```json
{
  "recipient": { "id": "PSID" },
  "messaging_type": "RESPONSE",
  "message": { "text": "Hello" }
}
```

> **From the documentation.** The `messaging_type` field accepts `RESPONSE` (a reply inside the window), `UPDATE` and `MESSAGE_TAG` (outside the window, with a `tag`).

What happened in production: the source system did not send this field, and replies inside the window worked.

**What this kit does.** The text and attachment builders (`buildText` and `buildAttachment` of the `messenger` module, which call `buildPageText` and `buildPageAttachment` in [`packages/core/src/pages/send.ts`](../../packages/core/src/pages/send.ts)) always send the field, with one of two values:

| Situation | What goes in the body |
|---|---|
| Without a tag | `"messaging_type": "RESPONSE"` |
| With a tag (`tag`) | `"messaging_type": "MESSAGE_TAG"` and `"tag"` with the tag |

`UPDATE` is never sent. A reaction is a `sender_action` and carries no `messaging_type`. In the example server, the only tag that ever gets used is `HUMAN_AGENT`, and only outside the window ([chapter 13](13-24-hour-window.md)).

### Differences from Instagram

| Point | Messenger | Instagram |
|---|---|---|
| Text | Up to 2,000 characters | Up to 1,000 bytes |
| Media caption | Does not exist | Does not exist |
| Quoting a message when sending | `reply_to` next to `message` | Same |
| Reaction | Any emoji, according to the documentation. We do not send it | Only the heart |
| Audio | We have no account of a refusal because of format | Does not accept OGG/Opus |

Media and text go in two messages, in this order: media, then text.

**The place of `reply_to` fooled us.** We tested with the quote inside `message`, the way it comes in the webhook. Messenger refused the whole send with error `100` (`Invalid keys "reply_to" were found in param "message"`), and we concluded that the channel did not accept quotes. The mistake was ours: when sending, the field goes next to `message`, on both channels ([Messenger](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages), [Instagram](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/send-message)).

```json
{
  "recipient": { "id": "PSID" },
  "messaging_type": "RESPONSE",
  "message": { "text": "Hello" },
  "reply_to": { "mid": "QUOTED_MESSAGE_ID" }
}
```

In the kit, `replyToMid` builds this body. The format comes from the documentation and has no proof in production yet: handle the refusal and resend without the quote.

Reactions exist in the builder (`buildReaction`, with any emoji) and in the example's send route, but since we did not send reactions on Messenger, this path has no proof in production. In `POST /messages`, media with a `caption` on Messenger or Instagram becomes two messages, the file and then the text. Text above the channel's limit is split. The parts go out in order and, if one is refused, the following ones do not go out (`earlier_part_failed`).

### Quick replies, buttons and cards

The source system sent none of this. What is here comes from the documentation, and the kit has no proof in production yet.

| Feature | Builder | Limits | The tap arrives as |
|---|---|---|---|
| Quick replies | `buildQuickReplies` | Up to 13, title up to 20 characters, `payload` up to 1,000 | `message.quick_reply.payload` |
| Text with buttons | `buildButtons` | Text up to 640 characters, 1 to 3 buttons | `postback`, for a button of that type |
| Cards | `buildCards` | Up to 10 cards and 3 buttons on each. Title and subtitle up to 80 characters | `postback`, for a button of that type |

The quick reply disappears after the tap. The button stays in the conversation.

Instagram accepts all three, with fewer options:

| Point | Messenger | Instagram |
|---|---|---|
| Quick reply that asks for phone or email | Yes | No |
| Image in the quick reply | Yes | Not documented |
| Call button | Yes | Not documented |
| Where it appears | No documented limitation | Only in the mobile app. Not in the web version |

> **From the documentation.** Limits read in December 2026: quick replies ([Messenger](https://developers.facebook.com/docs/messenger-platform/send-messages/quick-replies), [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/quick-replies)), buttons ([Messenger](https://developers.facebook.com/docs/messenger-platform/send-messages/template/button), [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/button-template)) and cards ([Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/generic-template)). The Messenger cards page did not open for us: the kit applies the Instagram limits there. The 1,000 limit on `payload` is only written for the Messenger quick reply, and the kit uses it in every case. For the button title Meta recommends fewer than 20 characters, without saying it refuses more, and the kit does not block it.

**What this kit does.** The builders are in [`packages/core/src/pages/interactive.ts`](../../packages/core/src/pages/interactive.ts) and refuse, before sending, whatever goes over the limits or does not exist on the channel. The example server's `POST /messages` route accepts all three (`quick_replies`, `buttons` and `cards`) and answers 422 `not_supported` for what the channel does not have. The body of each one is in [`packages/server/README.md`](../../packages/server/README.md). The image in the quick reply and the request for phone or email are only in `core`.

### Reply to a comment in private

Someone who comments on a post can receive a private message, even if they have never written to the Page. The rules are narrow:

- **One message per comment**, within 7 days. On an Instagram live broadcast, only during the broadcast.
- **It does not open the 24 hour window.** The window only opens when the person replies.
- **The documented address is a different one:** `POST /PAGE_ID/messages`, on both channels. We did not test `/me/messages` here.

```json
{
  "recipient": { "comment_id": "COMMENT_ID" },
  "message": { "text": "Hi! I sent you the price here." }
}
```

On Messenger you can also reply to a visitor post, with `post_id` in place of `comment_id`.

> **From the documentation.** Sources: [Messenger](https://developers.facebook.com/docs/messenger-platform/discovery/private-replies) and [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/private-replies). On Instagram, the page also asks for the `instagram_manage_comments` permission ([chapter 05](05-permissions.md)).

**What we tested.** In December 2026, with a test Page and a comment from the app administrator, the private reply was delivered. We have not tested Instagram yet.

**How the comment arrives.** It does not come in `messaging[]` but in `changes[]`, and each channel is subscribed in its own way:

| | Page | Instagram |
|---|---|---|
| Field | `feed`, with `item` equal to `comment` | `comments` and, on live broadcasts, `live_comments` |
| Where to subscribe | `POST /PAGE_ID/subscribed_apps`, and also in the App Dashboard | Only in the App Dashboard. Meta does not accept these fields in `subscribed_apps` |
| What else comes along | Posts, likes, reactions and shares | Nothing |
| Edit and removal | Yes, in `verb` | Not documented |
| Time of the comment | `created_time` | Does not come. Use the delivery's `time` |
| Permission beyond the messaging ones | None, according to the private reply page. In our test the text and the author came without `pages_read_user_content`, but the person commenting was an app administrator | `instagram_manage_comments` |

> **From the documentation.** Fields read in December 2026: [`feed`](https://developers.facebook.com/docs/graph-api/webhooks/reference/page/), [Instagram examples](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples), [Instagram permissions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields) and [`subscribed_apps`](https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps/). Meta does not publish an example of a comment in `feed`.

**The app has to be published.** Without that `feed` does not arrive, even while messages do ([chapter 02](02-create-the-app.md)).

The comment in `feed` came like this. The Page's own comes the same way, with its ID in `from`:

```json
{
  "field": "feed",
  "value": {
    "item": "comment",
    "verb": "add",
    "from": { "id": "PSID", "name": "Maria" },
    "message": "How much is it?",
    "post_id": "PAGE_ID_POST_ID",
    "parent_id": "PAGE_ID_POST_ID",
    "comment_id": "POST_ID_COMMENT_ID",
    "created_time": 1700000000
  }
}
```

And Meta refused the private reply with these errors. Codes `10900` and `10903` are in the [reference](https://developers.facebook.com/docs/graph-api/reference/page/messages/). The subcodes we only saw in the test:

| Situation | Code | Reason in the kit |
|---|---|---|
| Comment already replied to | `10900` | `comment_already_replied` |
| Comment written by a Page | `10903`, subcode `1893062` | `comment_not_repliable` |
| Comment that does not exist | `100`, subcode `1893060` | `comment_not_found` |

We did not test a comment more than 7 days old.

**What this kit does.** In `core`, `parseWebhook` returns the comment as a `comment` event, with `own` on when the author was the Page or account itself. `buildPrivateReply` builds the body, text only, and `sendPrivateReply` sends it.

In the example server, the path from comment to conversation is this:

1. `PAGE_COMMENTS=true` subscribes to `feed` on the Messenger Pages and requests `instagram_manage_comments` in the Instagram login. With a Configuration (`config_id`), the permission is ticked there. The app needs the permission added first: without it the Instagram login stops at `Invalid Scopes: instagram_manage_comments` (the screen itself says only developers of the app see the error, and everyone else gets in without the permission). Anyone already connected has to connect again.
2. The comment goes to the `comments` table. An edit updates the text and a removal deletes the text and the name from there, in whatever order they arrive. The original event stays in the `inbox` until the cleanup (`INBOX_RETENTION_DAYS`), like the messages' events. Whatever arrives is saved even without `PAGE_COMMENTS`: on Instagram, it is the App Dashboard that turns it on. No conversation is created yet.
3. `POST /comments/ID/private-reply`, with `{ "text": "..." }`, puts the reply in the queue. The `ID` is the one in the table. A comment that is your own, removed or more than 7 days old is refused before calling Meta, and there is room for only one reply per comment. If it fails, you can try again. The reason `unconfirmed` means that there was an earlier attempt and the next one was refused. If the earlier one got no response, it may have arrived, so look at the conversation first.
4. Meta answers with the person's ID (`recipient_id`). That is when the conversation is created, with the name that came in the comment, because on Instagram the profile of someone who only commented cannot be queried.
5. The 24 hour window stays closed until the person replies.

The server does not reply to any comment on its own: whoever calls the route decides.

### Media by URL

Meta downloads the file. The same rules as Instagram apply: public or signed URL, errors `2018047` and `2018007` when it cannot.

## Window and tag

Outside the 24 hour window, the response is error `10`, with a message saying "outside the allowed window". See [chapter 13](13-24-hour-window.md).

> **From the documentation.** The subcode for this case is `2018278` on Messenger and `2534022` on Instagram ([error codes](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). Not every `10` is the window: the same table uses the code for a Page with restricted sending (`1893063`) and for a conversation controlled by another app (`2018300`). Read the subcode before telling the agent that time ran out.

## What we do not use

So you know it exists and that this guide does not cover it:

| Feature | Status |
|---|---|
| `message_echoes` | We did not subscribe to it. Messages sent directly from the Page's inbox did not show up in the system. The kit subscribes by default and saves the echo as a sent message |
| `messaging_handovers` | We do not subscribe to it. If another app (a bot, for example) also serves the Page, both reply |
| Meta's AI agent | From the documentation. While it is serving, the conversation belongs to it: the customer's message does not arrive in `messages`, only in `standby` (with a subscription and the *Access standby channel* permission on the Page), and your app's send may be refused (`10` with `2018300` on Messenger, `100` with `2534037` on Instagram). The turn comes back with `pass_thread_control`, in `messaging_handovers`, or just with a notice in `messages`, which brings `admin_text` and no message ([agent and other apps](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversation-routing/meta-business-agent-partner-apps)). The kit stores these events without handling them and does not subscribe to `standby` or `messaging_handovers` |
| Page status | From the documentation, since January 2026: `GET /PAGE_ID/page_status` and the `business_integrity` webhook say whether the Page is restricted, and until when ([integrity](https://developers.facebook.com/docs/pages-api/integrity-webhook)). The kit does not query it: when checking a blocked Page, it only confirms the token |
| Marketing and utility templates | Out of scope. From the documentation: marketing is paid, goes only to people who agreed to receive it and requires being a Tech Provider, with `ads_management` and `paid_marketing_messages` or `marketing_messages_messenger` ([marketing messages](https://developers.facebook.com/documentation/business-messaging/messenger-platform/marketing-messages-on-messenger)). Utility templates require `pages_utility_messaging` |

## Errors we saw the most

| Code | Real meaning |
|---|---|
| `10` | Outside the 24 hour window, almost always. Read the subcode |
| `190` | Invalid token |
| `190` / `460` | The customer changed the password. A removed app is `458` ([chapter 14](14-tokens.md)) |
| `551` | The person cannot receive messages right now |
| `100` | Invalid parameter. Read `error_user_msg` |
| `200` | Missing permission, or the Page did not give the user the messaging role |

## Next step

The 24 hour window: [chapter 13](13-24-hour-window.md).
