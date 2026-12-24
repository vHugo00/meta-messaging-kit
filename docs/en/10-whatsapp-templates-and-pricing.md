[Português](../10-whatsapp-templates-e-precos.md) · English

# 10. WhatsApp: templates and pricing

## What a template is

A template is a message with fixed text and variables, approved by Meta before use. It is the only way to write to someone outside the 24 hour window.

Templates belong to the WhatsApp Business account (WABA), not to the number. All the numbers in the WABA use the same ones.

## Categories

| Category | What for | Example |
|---|---|---|
| `MARKETING` | Promotion, news, invitation, win-back | "We are back with 20% off" |
| `UTILITY` | Something tied to an action the person already took | "Your order is out for delivery" |
| `AUTHENTICATION` | Access code | "Your code is 123456" |

The category defines the price. And Meta is the one who decides: if you register as `UTILITY` a text that it reads as a promotion, it changes the category. The notice arrives through the `template_category_update` webhook.

> **From the documentation.** For a template that is already approved, this webhook usually arrives twice ([reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/template_category_update)). One day before the change it brings `correct_category`, the category that will apply, and `category_update_timestamp`. **In this first notice, `new_category` is still the current category.** After the change it brings `previous_category` and `new_category`. Anyone who has already been warned for getting categories wrong does not receive the first notice.

In the kit, the first notice comes out in `upcomingCategory` and `upcomingAt`, and `newCategory` is only filled in when the change is already in effect.

In our case, 8 templates that were utility were registered as `MARKETING`, paying more with no need. Review the category when you create one. Utility text has no sales pitch, no coupon and no "don't miss out".

## Creation rules

We found each one of these by being refused.

| Rule | Detail |
|---|---|
| Name | Only lowercase letters, numbers and underscore: `^[a-z0-9_]+$` |
| Variables | Numbered, `{{1}}`, `{{2}}`, in sequence and without skipping. With a name, `{{first_name}}`, the template comes back with `INVALID_FORMAT` |
| Body | Cannot start or end with a variable |
| Examples | Required for each variable (`example`) |
| Text header | Up to 60 characters |
| Body | Up to 1,024 characters |
| Footer | Up to 60 characters |
| Buttons | Up to 10. Text of each button up to 40 characters |
| Language | A code such as `pt_BR`. Each language is a separate template with the same name |

The limits are the ones in the documentation ([components](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components)) and they change: the one for button text was 25 when we put our list together. Check before hardcoding them in your validation.

> **From the documentation.** A named variable is accepted when the creation sends `parameter_format: "named"`, and then the send carries `parameter_name` in each parameter ([formats](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview#parameter-formats)). We do not use it, and the kit only creates and sends templates with numbered variables.

Creation:

```
POST /vXX.0/WABA_ID/message_templates
```

```json
{
  "name": "appointment_reminder",
  "language": "en_US",
  "category": "UTILITY",
  "components": [
    {
      "type": "BODY",
      "text": "Hello, {{1}}. Your appointment is on {{2}}. Reply to confirm.",
      "example": { "body_text": [["Maria", "March 10 at 2 pm"]] }
    }
  ]
}
```

### Header with image, video or document

The media example for the header does not accept a URL. It asks for an identifier (`header_handle`) obtained through Graph's resumable upload. It takes two calls.

1. Open the session:
   ```
   POST /vXX.0/YOUR_APP_ID/uploads?file_name=NAME&file_length=BYTES&file_type=MIME
   ```
   Returns a session `id`, in the format `upload:...`.
2. Send the bytes:
   ```
   POST /vXX.0/SESSION_ID
   Authorization: OAuth TOKEN
   file_offset: 0
   ```
   Returns `h`, which is the `header_handle`.

Three details that cost us time:

- The authorization header here is `OAuth TOKEN`, not `Bearer TOKEN`.
- The session `id` goes raw in the path, with the colon. Encoding it breaks the call.
- The `header_handle` is only good for the review example. **When sending each message, the header media must be sent again**, by `id` or `link`, in the parameters of the `header` component.

## Review

| `status` | Meaning |
|---|---|
| `PENDING` | Under review |
| `APPROVED` | You can use it |
| `REJECTED` | Refused. The reason comes in `rejected_reason` |
| `PAUSED` | Paused by Meta because of low quality |
| `DISABLED` | Disabled |

In our case the review took from minutes to a few hours. The documentation says up to 24 hours.

The result arrives through the `message_template_status_update` webhook. If the field is not subscribed in the dashboard, you only find out by querying ([chapter 07](07-webhooks.md)).

Gotcha: an approved template comes with `rejected_reason: "NONE"`. It is text, it is not empty. Do not show "NONE" as a rejection reason.

> **From the documentation.** An approved template can still stop on its own:
>
> - **Quality pause** ([rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing)): 3 hours the first time, 6 the second, disabled the third. The pause ends on its own.
> - **Held sending** ([pacing](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pacing)): with a template that is new or has no good rating, Meta delivers one part and holds the rest until it sees how people react. The response to the send brings `message_status: "held_for_quality_assessment"`. If the assessment is bad, what was held fails later, in the webhook, with `132015`.
> - **Archiving** ([rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-archival)): 12 months without use archive the template, and 28 days later it is deleted. You can unarchive it within that period. The notice is the same status webhook, with `ARCHIVED`.

## Listing, editing and deleting

```
GET /vXX.0/WABA_ID/message_templates?fields=name,language,status,category,components,rejected_reason,quality_score
```

- The list is paginated. Follow `paging.next` to the end.
- The `name` filter matches by **prefix**, not by equality. Searching for `appointment` returns `appointment_reminder` too. Compare the exact name in your code.
- If you sync the list with your database and delete the orphans, only do it with a list that is **complete and not empty**. A page that failed halfway cannot turn into "delete all".

> **From the documentation.** Editing is `POST /TEMPLATE_ID` with the **whole** list of components: whatever is missing is removed ([management](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management)). It only works for a template that is approved, rejected or paused. An approved one does not change category and accepts 1 edit per day, up to 10 in 30 days. The kit has no edit function.

Deleting:

| Call | Effect |
|---|---|
| `DELETE /WABA_ID/message_templates?name=NAME` | Deletes **all the languages** of that name |
| `DELETE /WABA_ID/message_templates?hsm_id=ID&name=NAME` | Deletes only that language |

Meta keeps the name after deletion: 30 days, per the documentation, if the template was approved. Recreating it with the same name gives error `2388026`. Change the name (for example, with a version suffix).

If the `DELETE` answers `(#100) Need permission on WhatsApp Business Account`, the system user that owns the token does not have the WABA as an assigned asset. It is not a missing app permission.

## Sending a template

```json
{
  "messaging_product": "whatsapp",
  "to": "15551234567",
  "type": "template",
  "template": {
    "name": "appointment_reminder",
    "language": { "code": "en_US" },
    "components": [
      {
        "type": "body",
        "parameters": [
          { "type": "text", "text": "Maria" },
          { "type": "text", "text": "March 10 at 2 pm" }
        ]
      }
    ]
  }
}
```

- The number of parameters must match the number of variables. Otherwise, `132000`.
- An empty parameter is refused. Validate first: a blank name in your records becomes a send error.
- Template with no variable: omit `components`. Sending an empty parameter list is refused.
- A line break, a tab and more than four spaces in a row inside a parameter are refused.

Template errors are in the range `132000` to `132018`. The table is in [chapter 15](15-errors.md).

## Pricing

What counts in this guide is what we measured in our account. Price changes by country, by category and by date.

> **From the documentation.** Charging is per delivered message, and what is free changed on October 1, 2026 ([pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)):
>
> | Message | From July 1, 2025 to September 30, 2026 | Since October 1, 2026 |
> |---|---|---|
> | Ordinary reply inside the window (service) | Free | Free up to 1,000 per month on each number. From there on, charged. What is left over does not accumulate |
> | Utility template inside the window | Free | Charged. Not part of the free allowance |
>
> Two exceptions for service messages: public agencies and nonprofit organizations, if Meta approves the request, keep paying nothing above the free allowance until December 31, 2027; and AI providers have [their own policy](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers).
>
> Check the official price table for your country and currency.

### What we measured

| Item | Measured value |
|---|---|
| Account currency | Dollar (`currency` field of the WABA) |
| Marketing, Brazil | US$ 0.0625 per message |
| Utility and service, Brazil | US$ 0.0068 per message |
| Free allowance | About 1,000 per number per month. We measured 1,009 in one month |

What we measured matches the new rule: from October 2026 on, support replies and utility inside the window started to show up as charged after the free allowance. Many tutorials still say that replying inside the window is always free. It no longer is. Measure it in your account.

### Reading the cost through the API

```
GET /vXX.0/WABA_ID?fields=pricing_analytics.start(START).end(END).granularity(DAILY).dimensions(["PHONE","PRICING_CATEGORY","PRICING_TYPE"])
```

`START` and `END` are timestamps in seconds.

| Dimension | Values seen |
|---|---|
| `PRICING_CATEGORY` | `SERVICE`, `UTILITY`, `MARKETING` (and `AUTHENTICATION`) |
| `PRICING_TYPE` | `REGULAR` (charged), `FREE_CUSTOMER_SERVICE` (within the free allowance) |

Gotchas:

1. **Do not send `metric_types`.** On a WABA billed through the partner, it returns error `10` with subcode `2388184`.
2. **The day starts at 03:00 UTC**, which is midnight in Brasília, our account's time zone. Per the documentation, the free allowance month also turns over at midnight in the account's time zone.
3. **The numbers change afterwards.** Read the last 3 days again on every collection.
4. **With no data, the key is omitted.** It does not come as zero. Handle its absence.
5. **Unknown cost is null, never zero.** Showing "R$ 0.00" (zero Brazilian reais) when you do not know is worse than showing a dash.
6. **A WABA without a payment method does not return `currency`.**

### The cost per message, in the webhook

The delivery statuses carry a `pricing` block, with `type`, `category` and `billable`. Store it with the message. It is the simplest way to show "this message was charged as marketing".

> **From the documentation.** `type` says whether the message is charged: `regular` yes, `free_customer_service` and `free_entry_point` no. `category` says the rate. In a free service message, `subtype` says the reason, and `free_tier` is the month's free allowance. The `billable` field will be removed in a future version of the API: decide by `type` and `category` ([status](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status), [pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

### When payment fails

Without a valid payment method, the send is accepted and fails later with `131042`, through the status webhook. In our case it was 1,065 refusals in 1 hour and 24 minutes before anyone noticed, because the send call was answering success.

When you see `131042`, stop that account's bulk sends and tell the customer. Trying again does not solve it.

> **From the documentation.** Without a payment method, Meta still delivers service messages while the month's free allowance lasts, and stops delivering when it runs out ([pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

**What this kit does.** A `131042`, in the response to the send or in the status webhook, marks the connection as `blocked`, with the reason `payment_issue`. From then on the server refuses templates and lets ordinary replies go out, so that a card problem does not leave the people who wrote without an answer. The rule is `sendRefusal`, in [`packages/server/src/connections/state.ts`](../../packages/server/src/connections/state.ts). After the customer sorts it out, `POST /connections/:id/check` asks Meta and unblocks it: no webhook tells you that the problem is over.

## Next step

Instagram: [chapter 11](11-instagram.md).
