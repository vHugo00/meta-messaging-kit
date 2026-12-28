[Português](../15-erros.md) · English

# 15. Common Graph errors

## How to read an error

The error response has this format:

```json
{
  "error": {
    "message": "(#131030) Recipient phone number not in allowed list",
    "type": "OAuthException",
    "code": 131030,
    "error_subcode": 0,
    "error_data": { "details": "..." },
    "error_user_title": "...",
    "error_user_msg": "...",
    "fbtrace_id": "..."
  }
}
```

Rules we learned:

1. **The useful text is usually in `error_user_msg` or in `error_data.details`**, not in `message`. The `message` is often just "Invalid parameter".
2. **The key to interpreting an error is channel, operation, `code` and `error_subcode` together.** Code `10` is a permission problem on WhatsApp and, almost always, a closed window on Instagram and Messenger. `133015` changes meaning depending on the operation. `100` is generic: only the subcode says what happened.
3. **Unknown code: do not invent an explanation.** Show a neutral message, with the code and the `fbtrace_id` for support. Translating by guesswork has already made us give a customer the wrong instructions.
4. **The response may not be JSON.** During instability, Meta or an intermediary returns HTML. Treat the parse failure as a temporary error.
5. **Store the `fbtrace_id`.** It is what Meta support asks for.
6. **On WhatsApp, many send failures do not come back in the call.** They come later, in the webhook, in `statuses[].errors[]` ([chapter 09](09-whatsapp-messages.md)).
7. **Clean it before you store it.** The error message may repeat a token or a code ([chapter 14](14-tokens.md)).

**What this kit does.** The classification is the function `classifyMetaError`, on top of the table `META_ERROR_CATALOGUE`, in [`packages/core/src/errors.ts`](../../packages/core/src/errors.ts). It takes the error and the context (channel and operation) and returns a stable reason, a sentence written by us and one of five actions:

| Action | What the `server` send queue does |
|---|---|
| `retry` | Tries again with a growing interval |
| `retry_later` | Tries again, waiting at least 15 minutes |
| `fail` | Marks the message as failed and does not repeat it |
| `suspend` | Marks the message as failed and the connection as `blocked`: the problem belongs to the sending account, and the next message would fail the same way |
| `reauthorize` | Marks the message as failed and the connection as `needs_reauth` |

What links the classification to the queue is `classifySendFailure`, in [`packages/server/src/outbox/sender.ts`](../../packages/server/src/outbox/sender.ts). The typed error, with `code`, `subcode`, `fbtraceId` and Meta's texts already cleaned, is the class `GraphApiError`, in [`packages/core/src/graph.ts`](../../packages/core/src/graph.ts). Timeouts and network failures become `GraphNetworkError`, and a 5xx response or a success response that is not JSON comes out marked as temporary (`isTransient`).

Two differences between the kit and the tables in this chapter, which tell what we did in production:

- **An unknown code is retried** until the attempts run out. The choice was not to lose a message out of ignorance. The explanation shown is still neutral.
- **A payment problem does not silence customer service.** With `131042`, or `141006` in the number's health, the kit holds templates and lets ordinary replies go out, because Meta still delivers them while the monthly allowance lasts ([chapter 10](10-whatsapp-templates-and-pricing.md)).

A `blocked` connection does not come back by itself. Someone fixes the cause and calls `POST /connections/:id/check`, which asks Meta (`checkConnection`, in [`packages/server/src/connections/check.ts`](../../packages/server/src/connections/check.ts)). The same refusal counts when it arrives through the status webhook, which is how `131042` usually comes.

## Three classes of error

| Class | What to do | Examples |
|---|---|---|
| Temporary | Try again with a growing interval | `130429`, 5xx, network failure, response that is not JSON |
| Final for the message | Mark the message as failed. Do not repeat | `131047`, `131026`, template errors, media format |
| Connection | Stop that connection's queue and notify the customer | `190`, `102`, `133010`, `131042`, `131031`, `368` |

The most expensive mistake we made was treating a final error as temporary: a message with a rejected audio format was retried for 17 hours.

## WhatsApp: sending

| Code | Real meaning | What to do |
|---|---|---|
| `131047` | More than 24 hours have passed since the person's last message | Send a template. Do not repeat |
| `131026` | The message could not be delivered: number without WhatsApp, old app version, or the person has not accepted the terms | Final. Check the number |
| `131030` | Test number: the recipient is not on the allowed list | Add the number to the list in the dashboard, or use a production number |
| `131042` | Payment problem on the account | Stop the queue. The customer needs to fix the payment method |
| `131049` | Meta decided not to deliver this marketing template to this person right now | Do not insist. Wait at least 24 hours |
| `131050` | The person asked not to receive marketing | Final for marketing. Flag the contact |
| `131051` | Unsupported message type | On the way in, show a notice, except for albums ([chapter 09](09-whatsapp-messages.md)). On the way out, fix the type |
| `131060` | Incoming only: the person's message could not be read. Expected in coexistence, on someone's first message | Show a notice and check on the phone ([chapter 09](09-whatsapp-messages.md)) |
| `131053` | Media upload failed: size, format or download | Check the limits. Only repeat if the cause was the download |
| `131056` | Too many messages to the same recipient in a short time | Wait at least 15 minutes for that pair |
| `130429` | Throughput above the number's limit | Slow down and repeat with an interval |
| `130472` | The recipient's number is in a Meta experiment and will not receive it | Not your error. You can try at another time |
| `133010` | The number is not registered on the Cloud API | Register again with the same PIN ([chapter 08](08-whatsapp-connection.md)) |
| `100`, subcode `33` (HTTP 400) | The object does not exist or the token cannot reach it | Check the ID and which account the token belongs to |
| `#100` when sending | Invalid parameter. Includes sending to the number itself | Read `error_data.details` |
| `10` | The app does not have the permission for this call | Check advanced access and the token's assets |
| `200` | Missing permission. We saw it when trying to reach another company's WABA without advanced access | Check the access level ([chapter 03](03-verification-and-advanced-access.md)) |

> **From the documentation.** The kit also handles these, and we have not seen them happen ([error codes](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/)):
>
> | Code | Meaning | What to do |
> |---|---|---|
> | `0` | The API could not authenticate | Treat as a dead token |
> | `33` | The sending number was deleted | Stop the queue |
> | `130403` | The company itself blocked this person on WhatsApp | Do not insist. Unblock to write to them again |
> | `130497` | The account cannot send to the recipient's country. It mentions Brazil: compare the country in the portfolio's address with the customer's | Do not insist with this number |
> | `131005` | Permission not granted or removed | Check the token's permissions |
> | `131031` | Account restricted or disabled for a policy reason. Also appears when a piece of data does not match, such as the PIN | Stop the queue. Look up the reason in the account |
> | `131037` | The sending number needs an approved display name. Happens with the `555` numbers Meta offers during signup | Stop the queue until the name is approved |
> | `131045` | Problem with the number's registration | Register again |
> | `131048` | Number held back because of blocks or spam reports | Check the quality before going back to bulk sends |
> | `131057` | Account in maintenance, sometimes because of a throughput upgrade | Wait |
> | `131062` | The message cannot go to a `BSUID`. This is the case for the authentication template ([chapter 09](09-whatsapp-messages.md)) | Send to the phone number |
> | `131063` | The company turned off Cloud API marketing templates on this account | Turn that option back on in the account, or send through the marketing messages API |
> | `131064` | Account limited for classifying a template in the wrong category. The restriction lifts by itself | Review the categories. Do not insist |
> | `131066` | From March 2027: marketing template not delivered because of its quality or its maximum price. Today these cases come as `131049` | Improve the template. Do not insist |

## WhatsApp: templates

| Code | Real meaning | What to do |
|---|---|---|
| `132000` | Number of parameters different from the number of variables | Fix the send |
| `132001` | The template does not exist with this name and language, or is not approved | Check the name, the language code and the status |
| `132005` | With the variables filled in, the text went over the limit | Shorten the value |
| `132007` | The content violated a policy | Review the text |
| `132012` | Wrong parameter format (type, or media missing from the header) | Fix the component |
| `132015` | Template paused for low quality | Edit it to improve the text and use it again once approved |
| `132016` | Template disabled for good, after being paused too many times | Create another one, with different content |
| `132018` | Problem in the template's parameters | Read `error_data.details` and fix it |
| `2388026` | A template with this name and category exists or existed before | Use another name |
| `2388024` | A template with this name already exists in this language (from the documentation) | Use another name, or edit the existing one |
| `10`, subcode `2388184` | Cost not available for an account billed through the partner | Remove `metric_types` from the query ([chapter 10](10-whatsapp-templates-and-pricing.md)) |

The meanings of `132001` through `132018` are the ones in the documentation. We treat the whole range as "template error, final": repeating solves none of them.

## WhatsApp: connection and number

| Code | Real meaning | What to do |
|---|---|---|
| `133005` | The PIN given is not the number's PIN | Use the stored PIN. Without it, the customer resets it in the dashboard |
| `133008` | Wrong PIN too many times (from the documentation) | Wait for the time given in `error_data.details` |
| `133016` | The number was registered 10 times in 72 hours (from the documentation) | Stop. Meta refuses registration for the next 72 hours |
| `133015` | Depends on the operation. On registration right after the SMS code: too early | Wait a few minutes and repeat |
| `141000` | Appears in `health_status`: the number was deregistered. It is not in Meta's public list | Register again. Notify the customer |
| `141006` | Appears in `health_status`: the account's payment method has a problem. Also not in the public list | Same as `131042` |
| `136024`, subcode `2388091` | Number unreachable when requesting the code. In our case, the number was typed without `55`, Brazil's country code, and the area code turned into another country's code | Normalize the number first |
| `136025` | Display name outside the guidelines | Adjust the name |
| `136026` | The SMS code expired | Request another one |
| `2388001`, `2388103` | The number is in use in the WhatsApp app | Coexistence, or delete the account in the app |
| `100`, subcode `2388362` | Display name verification already in progress | Wait. In our case, it was stuck for more than a week |
| `2388386` | The account's number limit was reached | Verify the business or request an increase |
| `200000`, subcode `3095008` | The number does not belong to this account | Check the WABA |
| `2593109` | The customer did not share the history in coexistence | Go on without history |
| `migrate_phone_number must be false` | Migration parameter sent outside a migration | Remove the parameter |
| `138024`, `138025` | Warnings in `health_status` that, in our case, did not block anything | Ignore |

## Instagram and Messenger

| Code | Real meaning | What to do |
|---|---|---|
| `10` | Outside the 24 hour window, or missing permission. Read the subcode and the message | Final. Do not repeat |
| `100`, subcode `2534038` | Text above 1,000 bytes (Instagram) | Split the text |
| `100`, subcode `2534080` | Audio format not accepted (Instagram) | Convert. Final |
| `551` | The person cannot receive messages right now | Final for that message |
| `2018047` | Meta could not download the media from the URL | Check that the URL is public and has not expired |
| `2018007` | Media type not accepted | Convert |
| `10900` | The comment already got its private reply | Final ([chapter 12](12-messenger.md)) |
| `10903` | Meta takes no private reply to this comment, for example one from a Page | Final |
| `100`, subcode `1893060` | The comment does not exist | Final |
| `200` | Missing permission or missing messaging role on the Page | Reconnect with an admin |
| "Application does not have the capability" | Call to the wrong endpoint (`/INSTAGRAM_ID/messages`) or without advanced access | Use `/me/messages` with the Page token |

> **From the documentation.** Only the subcode separates a closed window from an account problem ([error codes](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). The kit's catalogue classifies all of these:
>
> | Code | Meaning | What to do |
> |---|---|---|
> | `10`, subcodes `2534022` (Instagram) and `2018278` (Messenger) | Outside the 24 hour window | Final. Do not repeat |
> | `10`, subcode `1893063` | Sending from the Page is restricted for a while, because of its messages | Stop the queue. The Page's `page_status` says until when ([chapter 12](12-messenger.md)) |
> | `100`, subcode `2534029` | The company is barred from sending on Instagram | Stop the queue. Resolve the policy violation |
> | `10`, subcode `2018300` (Messenger), and `100`, subcode `2534037` (Instagram) | Another app has the conversation, for example Meta's AI agent | Do not repeat. Wait for the conversation to come back ([chapter 12](12-messenger.md)) |
> | `10`, subcode `2534077`, and `100`, subcode `2534013` | The Page is not linked to the Instagram account, or two-step verification is missing | The customer checks the link |
> | `200`, subcode `2534041` | The owner of the Instagram account turned off access to messages | The customer turns the option back on ([chapter 11](11-instagram.md)) |
> | `10`, subcode `2018108`, and `200`, subcode `1545041` | The person cannot receive messages right now | Final for that message |
> | `100`, subcodes `2018001` (Messenger) and `2534014` (Instagram) | Meta found nobody with this ID | Check that the ID belongs to that Page or account |
> | `100`, subcodes `2018008`, `2018109` and `2018294` | Meta did not download the file, it is over the size limit, or the video took too long or is corrupted | Check the URL and the file |

## Token (all channels)

| Code | Real meaning | What to do |
|---|---|---|
| `190` (HTTP 401) | Invalid or expired token | Mark as "needs to reconnect". Stop the queue |
| `190`, subcode `460` | The person changed their password. A removed app is `458` ([chapter 14](14-tokens.md)) | Reconnect |
| `102` | The login session behind the token ended | Reconnect |
| `4`, `17`, `32`, `613` | App, user or Page rate limit | Wait and repeat with an interval |
| `1`, `2` | Internal error or service unavailable | Temporary |
| `368` | The account was temporarily blocked for a policy reason | Stop. Read the notice in the dashboard |

The rate limit row and the rows for `102`, `1`, `2` and `368` are from the documentation. We have not seen them in production.

## Embedded Signup

These do not come from the Graph API, they come from the signup window ([chapter 08](08-whatsapp-connection.md)).

| Signal | Meaning | What to do |
|---|---|---|
| `CANCEL` event with `current_step` | The customer closed the window at that step | Store the step. Offer help |
| `ERROR` event | The window failed | Store the message and show it to support |
| The SDK never responds | Ad blocker or CSP | Your own timeout and a notice |
| The `FB.login` callback never comes | The browser blocked the window, and the SDK does not say so | Cancel button always visible. Open the window directly from the click |
| The IDs arrive and the code does not | The person closed the last screen with the X | Ask them to open it again and finish with the button |
| The code exchange fails | Expired code (valid for 5 minutes) or `redirect_uri` sent when it should not be | Exchange it right away, without `redirect_uri` |

## How to show an error to the customer

What worked for us:

1. A sentence that says what happened, in Portuguese (our customers' language), without a code.
2. A sentence that says what to do.
3. The code and the reference (`fbtrace_id`) in small print, for support.

And what did not work: showing Meta's `message` in English, or one generic sentence for every error. The customer cannot tell whether the problem is theirs, yours or Meta's.

## Next step

Compliance: [chapter 16](16-compliance.md).
