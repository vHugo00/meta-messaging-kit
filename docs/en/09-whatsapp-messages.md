[Português](../09-whatsapp-mensagens.md) · English

# 09. WhatsApp: messages, media, limits and quality

## Sending

Every message goes out through one call:

```
POST /vXX.0/PHONE_NUMBER_ID/messages
Authorization: Bearer CONNECTION_TOKEN
```

```json
{
  "messaging_product": "whatsapp",
  "recipient_type": "individual",
  "to": "15551234567",
  "type": "text",
  "text": { "body": "Hello" }
}
```

The response brings the message ID (`wamid`) in `messages[0].id`.

### 2xx means "I accepted it", not "I delivered it"

The success response only says that Meta accepted the request. Delivery, reading and **most failures** arrive later, through the webhook, in `statuses`.

Consequences:

1. Store the `wamid` right away, to match it with the status that comes later.
2. The reason for a failure is in `statuses[].errors[0]`: `code`, `title` and, with luck, `error_data.details`. Store all three.
3. Do not show "delivered" based on the response to the send.

The `wamid` has `.`, `=` and `/`. Do not use it in a URL path or in a file name without encoding it.

### Free-form text only inside the window

A message that is not a template is only accepted up to 24 hours after the last message **from the customer**. Outside that, only an approved template. Details in [chapter 13](13-24-hour-window.md).

### Replying with a quoted message

Send `context: { "message_id": "ORIGINAL_WAMID" }`. Only a real `wamid` works. An internal ID from your database makes the call fail.

### Marking as read

```json
{ "messaging_product": "whatsapp", "status": "read", "message_id": "RECEIVED_WAMID" }
```

Mark it when a human opens the conversation, not on receipt. Marking one message also marks the earlier ones.

### Sending gotchas

| Situation | What happens |
|---|---|
| Sending to the connection's own number | Error `#100` |
| Sending a media `link` and `id` together | Refused. It is one or the other |
| Sending to someone who never talked to you, without a template | `131047` |
| Recipient without WhatsApp, or wrong number | `131026`, through the webhook |

## Receiving

Messages arrive in `entry[].changes[].value.messages[]`. The contact's name comes in `value.contacts[]`.

### Types we handle

| `type` | Content |
|---|---|
| `text` | `text.body` |
| `image`, `video`, `audio`, `document`, `sticker` | Media ID, type and, when there is one, caption |
| `location` | Latitude, longitude, name and address |
| `contacts` | One or more contact cards |
| `button` | Click on a template button |
| `interactive` | Reply to a list or button (`button_reply`, `list_reply`) |
| `reaction` | Emoji and the `wamid` of the message reacted to. An empty emoji is a removed reaction |
| `edit`, `revoke` | The person edited or deleted a message. The `wamid` of the original comes in `original_message_id`. Only in coexistence ([chapter 08](08-whatsapp-connection.md)) |
| `system` | System notice, for example a number change |
| `unsupported` | The API does not deliver the content. Comes with error `131051` or `131060` |

### When `unsupported` arrives

Not every `unsupported` is a lost message. In `131051`, the `unsupported.type` field says what it was:

- **`album`**: the person sent several photos at once. This envelope arrives first, empty, and the photos arrive later, as normal messages. Show nothing. We used to show a notice, and the agents thought the photos had been refused.
- **`edit` and `revoke`**: the person edited or deleted a message, and Meta does not say which one. That is how it is outside coexistence. There is nothing to show here either.
- **The rest** (`unknown`, in what we saw: poll and view once): show "unsupported message, check it on the phone" instead of making it disappear. The person wrote, and the 24 hour window counts from there.

In `131060` the type is supported, but the message could not be read. We saw this with the encryption between the two numbers broken: the person's messages arrived like this, and ours stayed in `sent`, without ever moving to `delivered`. Show the same notice, and be suspicious of a message stuck in `sent`.

> **From the documentation.** In coexistence, `131060` is expected on someone's first message, especially from people who came from a click-to-WhatsApp ad, and in a conversation with a linked device that has no support. It usually resolves itself in seconds, and the message is in the phone app ([coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), [reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/unsupported)). The pages do not say whether it is delivered again, whole, with the same ID.

**What this kit does.** `core` marks the empty envelopes with `ignorable: true`. The example server does not save those, and saves the others as a message of type `unsupported`, with what Meta reported. If the whole message arrives later with the same ID, it takes the place of the notice.

### Origin and opt-out request

The `referral` field appears when the conversation started from a click-to-WhatsApp ad. Store it, even if you do not use it now.

The "Stop promotions" button of a marketing template arrives as `button_reply`. Treat it as an opt-out request, not as an ordinary reply. People who stop through WhatsApp's own options do not press any button: that notice comes in the `user_preferences` field ([chapter 07](07-webhooks.md)).

### Username and the new identifier

The customer can create a username on WhatsApp and talk to the business without showing their phone number. For that, Meta created another identifier, the `BSUID`, in the format `BR.` followed by letters and numbers.

- Every message brings the `BSUID` in `from_user_id`, with or without a username. `from`, which is the phone number, may be missing.
- The `BSUID` is unique per pair of business portfolio and user. It cannot be used to find the same person at another company.
- For someone who uses a username, the phone number only keeps coming if that business number exchanged messages with the person in the last 30 days, or if they are in the address book Meta keeps for the portfolio (`contact book`).
- To reply, send the `BSUID` in `recipient`, in place of `to`. An authentication template does not accept it and returns error `131062`: it requires the phone number.
- Someone who changes numbers also gets a new `BSUID`. The notice is a system message: `user_changed_number`, or `user_changed_user_id` when Meta cannot show the phone number. The previous one comes in `previous_user_id`.

Practical effect: do not use the phone number as the contact's single required key. Store both identifiers from the first message, so you recognize the person on the day the phone number stops coming.

> **From the documentation.** The `BSUID` has been arriving in webhooks since April 2026, and you can send to it since July. Usernames are being rolled out gradually, and the page warns that the format may still change ([business-scoped identifier](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids)).

**What this kit does.** `core` reads both identifiers, sends to either of them and returns the change as `identity_change`, with the before and after of each one. The example server stores **one** identifier per conversation: the phone number, or the `BSUID` when it is missing. It does not join the two and does not handle `identity_change`. When the person changes numbers, or the phone number stops coming, another conversation is created.

## Media

### Sending

Two ways: by `link` (public URL) or by `id` (uploading the file to Meta beforehand). We prefer `id`.

```
POST /vXX.0/PHONE_NUMBER_ID/media
Content-Type: multipart/form-data
fields: messaging_product=whatsapp, type=<mime>, file=<file>
```

- Do not set the multipart `Content-Type` header by hand. Let the library generate it, otherwise the `boundary` is missing and Meta refuses it.
- The returned `id` is valid for 30 days.

Limits we use, from the documentation at the time:

| Type | Limit |
|---|---|
| Image | 5 MB |
| Video | 16 MB |
| Audio | 16 MB |
| Document | 100 MB |
| Sticker | WEBP, 512 x 512, no caption |

**Validate the size before sending.** A file above the limit can be accepted in the call and fail later, through the webhook, with `131053`.

### Voice note

To appear as recorded audio (with the waveform and the photo), the file must be OGG with the Opus codec, mono, and the send needs `"voice": true` inside `audio`.

Chrome's recorder (`MediaRecorder`) can produce MP4, which Meta refuses as a voice note. Convert it on the server.

### Downloading

There are two steps.

1. `GET /vXX.0/MEDIA_ID` returns a temporary `url`, the type and the size.
2. `GET` on that `url`, **with the same `Authorization: Bearer` header**. Without the token, the response is an error.

> **From the documentation.** Since October 2025 the webhook already brings the `url` along with the ID. It is valid for 5 minutes: if you download right away, you can skip the first step. The ID that arrives in the webhook is valid for **7 days**, not the 30 of the file you upload. After that, the customer's file is lost ([media](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)).

Precautions the kit applies:

- The `url` comes from outside. Only download from known Meta domains (`whatsapp.net`, `fbcdn.net`, `fbsbx.com`, `cdninstagram.com`).
- Do not follow a redirect to a private address.
- Limit the download size.
- Download soon: the `url` expires in minutes.

**What this kit does.** In `core`, in [`packages/core/src/whatsapp/media.ts`](../../packages/core/src/whatsapp/media.ts): `getMediaUrl` does the first step and `downloadMedia` the second. `isAllowedMediaUrl` checks the domain (constant `META_MEDIA_HOSTS`) before attaching the token and again at every redirect, which is followed by hand, three times at most. An address in the form of an IP is refused. The size is limited by `maxBytes`, which you provide, and the download is cut off as soon as it goes over. The send builders (`buildText`, `buildMedia`, `buildTemplate`, `buildButtons`, `buildList`, `buildCtaUrl`, `buildReaction`, `buildMarkAsRead`) and the limits per type (`WHATSAPP_MEDIA_LIMITS`) are in [`packages/core/src/whatsapp/send.ts`](../../packages/core/src/whatsapp/send.ts). Buttons, list and link button also go out through `POST /messages`, and whatever exceeds Meta's limits is refused before entering the queue.

The example server does **not** download media: it saves the reference that came in the event and stops there. There is no download route and no storage. The functions exist in `core` for you to call in your handler ([chapter 17](17-production-checklist.md)).

## Messaging limit (tiers)

There is a cap on how many different people the business can message outside the window every 24 hours. Replying to someone who wrote does not count.

> **From the documentation.** Since October 2025 the cap belongs to the **portfolio**, and all its numbers share the same quota: one can use up the others'. On a number with more than one provider, what the other one sends counts too. It starts at 250 and goes up to 2,000, 10,000, 100,000 and unlimited. The first increase requires the business to be verified, or 2,000 messages delivered in 30 days with a good quality template. The next ones are automatic ([messaging limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)).

What we saw in practice:

- In version v25.0, the number's `messaging_limit_tier` field started being omitted. The documentation says to request `whatsapp_business_manager_messaging_limit` instead.
- The `phone_number_quality_update` webhook brings the limit in its own vocabulary, which is not the one of the Graph field. Store the raw text and translate it on the screen. It used to come in `current_limit`. The documentation replaced it with `max_daily_conversations_per_business` in 2026, and the kit reads both (`currentLimit`).
- The `throughput` field brings the throughput: `STANDARD` is 80 messages per second. `HIGH` goes up to 1,000.

### Pace

- `130429`: you exceeded the throughput. Slow down and try again with increasing intervals.
- `131056`: too many messages to the same recipient in a short time. Do not insist. Wait at least 15 minutes before trying that pair again.
- `131049`: Meta decided not to deliver a marketing template to that person, to protect them from excess. It is not your error, and trying again soon makes it worse. Wait a day or more.

> **From the documentation.** `131048` looks like a pace problem and is not: Meta held the number back because earlier messages were blocked or reported as spam. Check the quality in WhatsApp Manager and review who you are sending to ([error codes](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/)).

## Quality

Each number has a quality rating, calculated from blocks and reports by the people who receive.

| `quality_rating` | Meaning |
|---|---|
| `GREEN` | High |
| `YELLOW` | Medium. Pay attention |
| `RED` | Low. The number can be moved down a tier or restricted |

```
GET /vXX.0/PHONE_NUMBER_ID?fields=quality_rating,status,health_status,throughput
```

What brings quality down, in our reading: marketing templates to people who did not ask, bought lists and high volume right after connecting.

Show the quality to the customer on your screen. They are the one who chooses who to send to.

## Next step

Templates and pricing: [chapter 10](10-whatsapp-templates-and-pricing.md).
