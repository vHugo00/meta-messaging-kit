[Português](../01-visao-geral.md) · English

# 01. Overview and which API to choose

## What the three channels are

The three channels use the same Graph API and the same Meta app, but each one has its own account, identifier and rules.

| Channel | API | What the "account" is | How the end customer appears | Send endpoint |
|---|---|---|---|---|
| WhatsApp | WhatsApp Cloud API | A phone number inside a WhatsApp Business account (the `WABA`) | Phone number, or a `BSUID` identifier when they hide the number | `POST /{PHONE_NUMBER_ID}/messages` |
| Messenger | Messenger Platform | A Facebook Page | `PSID`, an identifier for the person that is valid only for that Page | `POST /me/messages` with the Page token |
| Instagram | Instagram Messaging through the Page | An Instagram professional account linked to a Page | `IGSID`, an identifier for the person that is valid only for that account | `POST /me/messages` with the Page token |

Some names that appear throughout the guide:

- **WABA** (`WhatsApp Business Account`): the WhatsApp Business account at Meta. Templates and billing belong to the WABA, not to the number.
- **`phone_number_id`**: the number's identifier in the API. It is not the phone number. It changes when the number moves to another WABA.
- **Business portfolio** (formerly Business Manager): the "company" at Meta, which owns Pages, WABAs and apps.
- **App Secret**: the app's secret. It signs webhooks and exchanges codes for tokens. It never goes to the browser.

### The WABA became two accounts

> **From the documentation.** Since September 23, 2026, Meta splits the WABA in two ([new model](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)):
>
> - **WhatsApp account** (`WhatsApp account`, or WAAC): holds one number and its profile. It always belongs to the company that owns the number.
> - **Messaging account** (`Messaging account`): holds the templates, the payment method and the webhook subscription. It keeps the ID of the old WABA.
>
> Today's IDs, routes and tokens remain valid. Where this guide says WABA, read messaging account.

What changes for those who build, also according to the documentation:

- **One number can have several providers**, each with its own messaging account. By default, all of them receive all customer messages and can reply. The company decides who handles what, in its own dashboard ([routing](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/overview)).
- **First half of 2027:** a new API version starts requiring `messaging_account_id` when sending, if your token reaches more than one messaging account on the same number.
- **First half of 2028:** the requirement applies to all versions, and the routes that take the `phone_number_id` start taking the WhatsApp account ID.

## Official API or unofficial library

In Brazil it is common to connect WhatsApp through libraries that imitate WhatsApp Web by reading a QR code. They are not Meta's API.

| Point | Official API (Cloud API) | Unofficial library (QR code) |
|---|---|---|
| Who can speak first | Only the customer opens the conversation. Beyond 24 hours from their last message, only an approved template goes out | Sends whenever it wants |
| Cost per message | Meta charges (chapter 10) | No charge from Meta |
| Phone | Does not depend on a device being on. With coexistence, the app keeps working alongside it | Depends on the device session |
| History | There is no endpoint to read messages again: lose the webhook, lose the message | Varies |
| Approval | Business verification and App Review | None |
| Stability and risk | A contract with Meta, with clear rules | No contract. It violates WhatsApp's terms and the number can be banned |
| Features | Templates, buttons, badge, quality metrics, several agents without a device | What the regular app does |

Three practical consequences, worth telling the customer before migrating:

1. **A reactive team barely feels the 24 hour window.** Support replies to people who wrote in. For active prospecting the rule changes the game, because each approach becomes a paid template.
2. **The official API refuses more sends, and that is not instability.** Free-form text outside the 24 hour window always fails, because that is the rule. People coming from an unofficial library find this strange: warn them beforehand and handle it on screen (chapter 13).
3. **Leaving the app has a cost.** Without coexistence, the number stops existing in the phone app and the customer loses the history on that device.

This kit covers only the official APIs.

## Coexistence in one sentence

Coexistence is the number working at the same time in the WhatsApp Business app on the phone and in the Cloud API. The team keeps replying from the phone and your system sees everything. It has its own limits and a 24 hour deadline to request the history. It is covered in chapter 08.

## Instagram: through the Page or through Instagram Login

Meta offers two paths for Instagram messages.

| Path | Login | Token | Host | Permissions |
|---|---|---|---|---|
| Through the Facebook Page (the one in this kit) | Facebook Login for Business | Page token | `graph.facebook.com` | `instagram_basic`, `instagram_manage_messages` and the `pages_*` ones |
| Instagram Login | Instagram's own login | Instagram account token | `graph.instagram.com` | `instagram_business_basic`, `instagram_business_manage_messages` |

We use the path through the Page because it shares everything with Messenger: the same login, the same token, the same send endpoint and almost the same webhook. One connection flow serves both channels.

The price is requiring the Instagram account to be professional and linked to a Page that the person manages. Someone without a Page cannot connect.

> **From the documentation.** Meta now highlights Instagram Login, which does not need the Page. We have not evaluated it or used it in production, and this kit does not cover it. If your audience has Instagram without a Facebook Page, read the documentation for that path before deciding.

**What the dashboard says.** In December 2026, on the screen of the Instagram use case, the path through the Facebook login shows a notice that it still works but is obsolete. The recommended one there is the "unified login", which requires a business portfolio and is the only one getting new features. We saw no end date for the path through the Page, which is the one in this kit. Check the notice in your dashboard before starting a new project.

## WhatsApp: where the customer's number will live

This is the decision that costs the most if it is made late.

| Model | How it works | What happens |
|---|---|---|
| Number in your WABA | You add the customer's number to your company's WhatsApp account, with your own token | Meta charges you for everything the customer sends. Meta refuses a display name with the customer's brand in an account that is yours. The customer depends on you to leave |
| Number in the customer's WABA, with Embedded Signup | The customer creates their own WABA in a Meta window opened from inside your system, and authorizes your app | Meta charges the customer on their own card. The number is theirs. It requires being a Tech Provider (chapter 04) |
| Shared account (plan B) | The customer creates the WABA and shares it with your portfolio as a partner | It works without Meta's window. Your token reaches all shared accounts, so isolation between customers now depends only on your code |

We started with the first model, and not by choice: with standard access, the Cloud API only acts on the company's own assets. It lasted a few months and caused the three pains in the table. After we became a Tech Provider, getting the numbers out of there was hard work (chapter 08, migration section).

If you are going to serve more than one company, plan for the second model from the start.

## How long it takes

These were our timelines. Use them as an order of magnitude.

| Step | In our case |
|---|---|
| Audit of permissions and dashboard configuration | May 2026 |
| First App Review submission (Messenger and others) | Rejected in July 2026 |
| Re-recording the videos and new package | August 2026 |
| WhatsApp App Review as a Tech Provider | Submitted in the third week of August, approved in the second week of September 2026 |
| Embedded Signup built | October 2026 |
| Extra permissions for a Page in a business portfolio | Submitted in mid-November, approved in early December 2026 |

Each round of review took from 5 days to a little over 3 weeks. What delayed us most was not Meta: it was submitting something wrong and having to go back.

## What this kit does not cover

- AI agents, automations, sales funnels and plan billing.
- Conversions API and Marketing API (ads).
- Any unofficial WhatsApp library.
- Voice calls, catalog, payments and WhatsApp Flows. The webhook parser understands a catalog order and the response to a Flow, but the kit does not send either of them.
- WhatsApp groups.

## Next step

Create the app and the products: [chapter 02](02-create-the-app.md).
