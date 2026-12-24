[Português](../04-provedor-de-tecnologia.md) · English

# 04. Become a Tech Provider

`Tech Provider` is the name Meta gives to an app that operates WhatsApp for other companies. If your system only serves your own company's numbers, skip this chapter.

## Why it matters

Without this status, your customer's number has to live in your WABA. With it, the customer creates the WABA in their own account, pays Meta with their own card and authorizes your app in a window from Meta itself, Embedded Signup.

What we gained by becoming a provider:

| Before | After |
|---|---|
| Meta charged us for every message the customer sent | Meta charges the customer directly |
| The display name with the customer's brand was refused in our account | The name is reviewed in the customer's own account |
| Adding a number was manual, in WhatsApp Manager, by someone on our team | The customer does it alone in the popup |
| Leaving depended on us releasing the number | The number belongs to the customer |

## What Meta required

The App Dashboard shows the progress in two steps. On the day of approval, in September 2026, the message congratulated us on becoming a Tech Provider, with 2 of 2 steps completed:

1. **Business verification** (chapter 03).
2. **App Review** with advanced access to two permissions:

| Permission | What it is for in the provider role |
|---|---|
| `whatsapp_business_messaging` | Send and receive messages on behalf of customers |
| `whatsapp_business_management` | Access customers' WABAs: numbers, templates, webhook subscription |

We submitted the review as an independent provider, without a solution partner. It was submitted in the third week of August 2026 and approved in the second week of September, a little over 3 weeks later.

> **From the documentation.** Access verification, a separate step, stopped being required from those who want to become a Tech Provider on October 3, 2025 ([WhatsApp changes](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog)).

This guide has no first-hand account of the step by step in the dashboard: where to click to start and which forms appear.

Chapter 06 has a video script for these two permissions, written from what we planned. It is marked as unconfirmed.

## What changes in your obligations

> **From the documentation.** A customer who came in through the provider needs to add a payment method to their account ([customer onboarding, step 6](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)). Without it, the WABA does not send charged messages. To check: `GET /WABA_ID?fields=primary_funding_id`. If the field does not come back, the payment method is missing ([messaging accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/messaging)).

Say this on the connection success screen. In our case, a customer's WABA went weeks without a payment method and nobody noticed, and the sign was indirect: the Graph did not return the account's currency.

## What changes in the code

The change of model hit four points in our system. It is worth getting them right from the start.

1. **Token per connection, never global.** The provider's system user token does not reach the WABA of a customer who came in through the popup. Sending, templates, number health and price reading use the token stored on that connection. We had one forgotten path that still read the global token and failed only for new customers.
2. **WABA per connection.** No "the system's WABA" in an environment variable.
3. **Subscribe the app to each WABA.** `POST /WABA_ID/subscribed_apps` with the customer's token. Without this the number connects and receives nothing.
4. **Token renewal.** If the Embedded Signup Configuration generates a 60 day token, someone needs to renew it (chapter 14).

**What this kit does.** The server side of Embedded Signup is the `completeEmbeddedSignup` function, in [`packages/core/src/whatsapp/signup.ts`](../../packages/core/src/whatsapp/signup.ts), called by the `POST /connections/whatsapp/embedded-signup` route in [`packages/server/src/routes/connections.ts`](../../packages/server/src/routes/connections.ts). It subscribes the app to the WABA with `subscribeAppToWaba` and returns that customer's token, which the server stores encrypted in the connection row (`saveConnection`, in [`packages/server/src/connections/store.ts`](../../packages/server/src/connections/store.ts)). There is no global token and no WABA in an environment variable. What opens Meta's window in the browser is `runEmbeddedSignup`, in [`packages/web/src/lib/signup.ts`](../../packages/web/src/lib/signup.ts). The renewal is `refreshTokens`, in [`packages/server/src/connections/refresh.ts`](../../packages/server/src/connections/refresh.ts).

## Plan B: shared account

Before building the popup, we moved customers out of our WABA by another path, which is still useful when Embedded Signup does not fit.

1. The customer creates the WhatsApp account in their company: `Business settings` › `Accounts` › `WhatsApp accounts` › `Add`.
2. The customer registers the card in WhatsApp Manager for that account, under `Payment settings`.
3. The customer opens the account, goes to `Partners` › `Assign partner`, enters the provider's portfolio ID and gives full control.
4. The provider grants the system user access to the account: `Business settings` › `Users` › `System users` › the user › `Assign assets` › `WhatsApp accounts` › the customer's account › full control.
5. The system finds the number by listing the shared accounts: `GET /PORTFOLIO_ID/client_whatsapp_business_accounts`, and then the numbers in each one.

> **From the documentation.** These steps are from before the WABA became two accounts ([chapter 01](01-overview.md)). Today the dashboard has `WhatsApp accounts` and `Messaging accounts`, and the customer needs to create and assign **both** to you. With only one, sending does not work ([accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts)).

Two warnings about this model:

- **The provider's token now reaches all shared accounts.** Without a guard, any administrator of any customer could connect another company's number just by typing the phone number. Anyone going this way needs to write guards per company. The kit does not implement this model: it always uses the customer's own token.
- **An account of the "WhatsApp Business app" type does not accept a partner.** The button is disabled. For a number that lives in the phone app, the path is coexistence (chapter 08).

The list of shared accounts is paginated. Follow the pagination: with a fixed limit of 100, account 101 is invisible.

## Next step

The permissions, one by one: [chapter 05](05-permissions.md).
