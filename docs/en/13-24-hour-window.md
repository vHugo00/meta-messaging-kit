[Português](../13-janela-de-24h.md) · English

# 13. The 24 hour window and tags

## The rule

On all three channels, the company can only write freely to a person for 24 hours after the **last message the person sent**. Each new message from the person reopens the window.

| Channel | Inside the window | Outside the window |
|---|---|---|
| WhatsApp | Any type of message | Only an approved template |
| Instagram | Any type of message | Only with the human agent tag, up to 7 days |
| Messenger | Any type of message | Only with a tag, according to the policy |

What counts is a **received** message. A message sent by you does not open or extend the window. A reaction and a button click, in our reading, count as a message from the person, but do not depend on that without testing.

## How to calculate it

Store, per conversation, the time of the last message received. Use the event's `timestamp`, not the time your server processed it. We have received a message 2 and a half hours late: by the server's time the window would look open, and by the real time it had already closed.

The field only moves forward. A late event cannot turn the clock back.

**What this kit does.** The two questions are pure functions in [`packages/core/src/window.ts`](../../packages/core/src/window.ts): `canSend` answers "can I send now?" (and, when you cannot, what the way out would be: template or human agent) and `messagingWindow` answers "how long until it closes?". In the `server` package, the clock is the `conversations.last_inbound_at` column, which only moves forward (`upsertConversation`, in [`packages/server/src/messages.ts`](../../packages/server/src/messages.ts)), and the check happens in `enqueueMessage`, in [`packages/server/src/outbox/enqueue.ts`](../../packages/server/src/outbox/enqueue.ts), before anything is stored or sent. A send refused because of the window answers 422 on `POST /messages`.

Two details of the example: the window is treated as closed 2 minutes early, because the message still goes through a queue, and only received messages and button clicks move the clock, including a message that arrives without its content (`unsupported`, [chapter 09](09-whatsapp-messages.md)). A received reaction does not move it.

## What to show the agent

The closed window error only appears after the attempt. It is better not to let them try.

1. Show in the conversation how much time is left.
2. With the window closed, replace the text box with a template picker (WhatsApp) or a notice (Instagram and Messenger).
3. Handle the error anyway. Your clock and Meta's are not the same.

## How Meta answers outside the window

| Channel | Response |
|---|---|
| WhatsApp | `131047`. It arrives through the status webhook, not in the send call |
| Instagram | Error `10`, in the call. Documented subcode: `2534022` |
| Messenger | Error `10`, in the call. Documented subcode: `2018278` |

The same code `10` on WhatsApp means missing permission. The key to interpreting an error is the channel, the operation, the code and the subcode together ([chapter 15](15-errors.md)).

A window error is **final**. Do not put it in the retry queue.

## WhatsApp: a template reopens the conversation, not the window

A template sent outside the window arrives, but it does not open the free-form text window. That only opens when the person replies.

That is why a reactivation template needs to invite a reply. "Can I help you with anything else?" works better than a notice with no question.

## Instagram and Messenger: human agent tag

> **From the documentation.** Outside the window, you can send with `messaging_type: "MESSAGE_TAG"` and `tag: "HUMAN_AGENT"`. The tag allows a reply written by a person within 7 days after the user's last message. Using it in an automatic or bot message is forbidden. Its use requires the human agent permission or feature approved in App Review. Check the current policy, because the tags change often.

```json
{
  "recipient": { "id": "PERSON_ID" },
  "messaging_type": "MESSAGE_TAG",
  "tag": "HUMAN_AGENT",
  "message": { "text": "Hi, this is customer service. Sorry for the delay." }
}
```

This guide has no first-hand account of this step. The source system did not use a tag: outside the window, the send simply failed and the screen said so.

**What this kit does.** The example implements the tag, from the documentation and without proof in production. In `POST /messages`, the field `"humanAgent": true` says that a person is writing. Between 24 hours and 7 days after the user's last message, `canSend` allows the send and the builder adds `messaging_type: "MESSAGE_TAG"` and `tag: "HUMAN_AGENT"`. Inside the window the tag is not used, and on WhatsApp the request is refused. The server trusts the field: making sure that only an agent can set it, and recording who sent it, is your system's job.

If you implement it:

1. Allow it only on a message typed by an agent. Never in automation.
2. Control the 7 days in your code, with the same clock as the window.
3. Record who sent it. If Meta questions the use, you need to show that it was a person.

> **From the documentation.** `CONFIRMED_EVENT_UPDATE`, `POST_PURCHASE_UPDATE` and `ACCOUNT_UPDATE` are gone: since April 27, 2026, Meta refuses them with error `100` ([messages](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)). To notify about an order, appointment or account outside the Messenger window, it points to [utility templates](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/utility-messages). The kit only knows `HUMAN_AGENT`.

## Click-to-chat ads

> **From the documentation.** On WhatsApp, when the conversation starts from a click-to-WhatsApp ad or a Page button, there is a window in which nothing is charged, not even a template (`free entry point`). It can stay open for up to 7 days ([pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

What we saw: the event carries `referral` in the first message. Store it. Even without handling the extended window, the source of the contact is the piece of data customers ask for most.

## Summary for the code

| Question | Answer |
|---|---|
| Where does the clock come from? | From the `timestamp` of the last message received |
| Does the clock go back? | Never |
| Does my own send open a window? | No |
| Does a window error get retried in the queue? | No. It is final |
| Can I rely only on my own calculation? | No. Handle Meta's error too |

## Next step

Tokens: [chapter 14](14-tokens.md).
