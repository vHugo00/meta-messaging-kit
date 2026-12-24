[Português](../08-whatsapp-conexao.md) · English

# 08. WhatsApp: connecting the number

This chapter covers `Embedded Signup`, registering the number, the PIN, coexistence with the phone app, and what happens when Meta or the customer undoes the connection.

Prerequisites: an app with advanced access and approval as a Tech Provider ([chapter 04](04-tech-provider.md)), a Facebook Login for Business Configuration ([chapter 02](02-create-the-app.md)) and a working webhook ([chapter 07](07-webhooks.md)).

## What Embedded Signup is

It is a Meta window that opens inside your system. In it the customer logs in with their own Facebook, and picks or creates the business portfolio, the WhatsApp Business account (WABA) and the number. At the end, you receive a code and the IDs of what they picked.

The account and the number belong to the customer. You receive a token that only reaches what they shared.

> **From the documentation.** Versions 2 and 3 of the signup were discontinued on October 15, 2026. Versions 4 and 5 are the valid ones, and a request for an old version, or with no version, is served as 4 ([versions](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions)). Check the date of any tutorial before you copy from it.

## In the browser

### Load the SDK

1. Load Meta's JavaScript SDK: `https://connect.facebook.net/en_US/sdk.js`. The locale in the address sets the language of the window; ours was `pt_BR`.
2. **Only enable the button after `window.fbAsyncInit`.** `sdk.js` is the first half: it creates a temporary `window.FB`, which only queues calls, and downloads a second file. The second one is what calls `fbAsyncInit`. An `FB.login` made before that goes into the queue, runs outside the click, and the browser blocks the window.
3. Inside `fbAsyncInit`, call `FB.init` with `appId`, `version`, `status: false` and `autoLogAppEvents: false`. Without `status: false`, the SDK asks Facebook who is visiting every time the page opens.
4. **Load the SDK when the screen opens, not on the click.** The browser only allows a window to open within the user's gesture. If you wait for the SDK to download after the click, the pop-up blocker stops it.
5. **Have your own time limit.** With an ad blocker or a badly configured content security policy (CSP), the SDK fails silently. The script's `onerror` event only covers the first file. We use 8 seconds, and after that we show a message asking the user to turn off the blocker.

The temporary `window.FB` and the second file are not in the documentation we read. They came from reading the SDK's public code, in December 2026.

> **From the documentation.** The page that opens the window must be on HTTPS, and its domain has to be listed in the allowed domains and in the login redirect URIs ([chapter 02](02-create-the-app.md)). Without that, Meta returns neither the code nor the IDs ([implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)). To test on your machine, use a tunnel with HTTPS.

If your site uses CSP, allow:

| Directive | Origin |
|---|---|
| Scripts | `connect.facebook.net` |
| Frames | `www.facebook.com`, `web.facebook.com`, `staticxx.facebook.com` |

### Open the window

Call `FB.login` with these options:

| Option | Value | Why |
|---|---|---|
| `config_id` | `CONFIGURATION_ID` | The Configuration defines the permissions. `scope` is ignored |
| `response_type` | `'code'` | You want a code, not a token in the browser |
| `override_default_response_type` | `true` | Without it the SDK returns a token |
| `extras` | `{ setup: {} }` | Picks the signup version and what it offers. Like this, with nothing else, it is version 4 |

> **From the documentation.** `extras` also decides whether the window offers coexistence ([versions](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions), [coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)):
>
> | Version | Without coexistence | With coexistence |
> |---|---|---|
> | 4 | `{ setup: {} }` | `{ setup: {}, featureType: 'whatsapp_business_app_onboarding' }` |
> | 5 | `{ version: 'v5', features: [{ name: 'whatsapp_business_app_onboarding', enabled: false }] }` | `{ version: 'v5' }` |
>
> The official coexistence example still carries `sessionInfoVersion: '3'`. In version 5 that field does not exist, and in version 4 the IDs come back in every flow.

### The two results

The result arrives through two paths, **in any order**.

| Path | What it brings | Note |
|---|---|---|
| `FB.login` callback | `authResponse.code` | The code is valid for 5 minutes, per the documentation. Exchange it right away |
| `message` event from the window | `waba_id`, `phone_number_id`, `business_id` | Comes as JSON with `type: 'WA_EMBEDDED_SIGNUP'` |

Rules for the `message` event:

1. Accept it only from `https://www.facebook.com` and `https://web.facebook.com`. Check the origin before reading.
2. Parse with care: other messages go through the same channel and not all of them are JSON.
3. Wait for both paths before calling your server. Do not assume which one comes first.

Events we saw on this channel:

| `event` | Meaning |
|---|---|
| `FINISH` and variations | Signup completed, with the IDs |
| `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` | Completed in coexistence. Brings only `waba_id`, without `phone_number_id` |
| `CANCEL` | The customer closed it. Brings `current_step`, which tells you on which screen they gave up |
| `ERROR` | The window failed. Brings `error_message`, `error_code`, `session_id` and `timestamp` |

Store the `current_step` of the people who give up. It is the best data for knowing where customers get stuck.

### When the window does not return what you expect

Two cases leave your screen waiting forever, or saying it worked when it did not.

**The window never opened.** If the browser blocks the pop-up, the SDK does not tell you: the `FB.login` callback is never called, not even with an error. We saw this while testing the real SDK, in December 2026. Leave a cancel button visible while you wait, with a sentence that teaches how to allow pop-ups.

**The person closed the last screen with the X.**

> **From the documentation.** On the last screen, clicking finish and closing the window both count as a completed signup, and the IDs arrive in both cases. But the code only comes for those who clicked finish ([implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)).

Without the code there is no token: for Meta the signup is over, and on your side nothing was connected. Ask the person to open it again and go all the way to the last button.

**What this kit does.** In the `web` package:

- `watchFacebookSdk`, in [`packages/web/src/lib/fbSdk.ts`](../../packages/web/src/lib/fbSdk.ts), loads the SDK when the page opens and enables the button after `fbAsyncInit`. If the file is blocked, or 8 seconds go by, the screen says why.
- `runEmbeddedSignup`, in [`packages/web/src/lib/signup.ts`](../../packages/web/src/lib/signup.ts), opens the window straight from the click and joins the two results, in any order. Before opening, the screen asks where the number will be used: on the phone and in the system, or only in the system. The answer picks the `extras` from the table, always in version 4. In coexistence, the `sessionInfoVersion: '3'` from the official example goes along too. Both cases above have a way out: the `Cancel` button stays on the screen while the window is open, and whoever closes the last screen with the X is told to go back and finish.
- `parseSignupMessage`, in [`packages/web/src/lib/embeddedSignup.ts`](../../packages/web/src/lib/embeddedSignup.ts), reads the `message` event. It checks the origin before looking at the content and accepts any event that starts with `FINISH`, because the names changed between versions.

The screen that uses all three is [`packages/web/src/App.tsx`](../../packages/web/src/App.tsx). Where it differs from the account above:

| Point | What we described above | What the `web` example does |
|---|---|---|
| SDK address | `pt_BR` | `en_US` |
| Accepted origin | Two fixed addresses | `https://facebook.com` and any subdomain of it |
| Giving up | Store the `current_step` | Reads the `current_step`, but does not store it |

## On the server

The sequence we use. The order matters.

1. **Validate the format.** `waba_id`, `phone_number_id` and `business_id` are digits only. Refuse anything else.
2. **Exchange the code for the token.**
   ```
   GET /vXX.0/oauth/access_token?client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&code=CODE
   ```
   **Without `redirect_uri`.** In the SDK flow it does not exist, and sending one makes the exchange fail.
3. **List the numbers with the new token.**
   ```
   GET /vXX.0/WABA_ID/phone_numbers?fields=id,display_phone_number,verified_name,last_onboarded_time
   ```
   Never trust the IDs that came from the browser. If the given WABA does not respond with that token, or the number is not in the list, refuse. That is what stops someone from linking another company's account to their own.
4. **Subscribe the webhook on the WABA.** `POST /WABA_ID/subscribed_apps`.
5. **Find out the mode.**
   ```
   GET /vXX.0/PHONE_NUMBER_ID?fields=is_on_biz_app,platform_type
   ```
   `is_on_biz_app` true means coexistence: the number stays in the phone app.
6. **Only if it is NOT coexistence, register the number.**
   ```
   POST /vXX.0/PHONE_NUMBER_ID/register
   { "messaging_product": "whatsapp", "pin": "6_DIGIT_PIN" }
   ```
7. **Check how long the token is valid** with `debug_token` and store the date ([chapter 14](14-tokens.md)).
8. **Save everything encrypted**, tied to the customer's account in your system.

**What this kit does.** The whole sequence is the function `completeEmbeddedSignup`, in [`packages/core/src/whatsapp/signup.ts`](../../packages/core/src/whatsapp/signup.ts). Each step is a function in the same file, which you can call on its own: `listPhoneNumbers`, `pickSignupPhoneNumber`, `subscribeAppToWaba`, `getPhoneNumber`, `decideRegistration`, `generatePin` and `registerPhoneNumber`. The code exchange is `exchangeCode` and the validity comes from `debugToken`, both in [`packages/core/src/oauth.ts`](../../packages/core/src/oauth.ts).

The route is `POST /connections/whatsapp/embedded-signup`, in [`packages/server/src/routes/connections.ts`](../../packages/server/src/routes/connections.ts). It receives `code`, `wabaId` and `phoneNumberId` (`business_id` is not used), and saves with `saveConnection`, in [`packages/server/src/connections/store.ts`](../../packages/server/src/connections/store.ts): token and PIN encrypted, each one tied to the connection's row.

Three details of the code that the list above does not mention:

- Without `phoneNumberId` (coexistence), the number is picked like this: the only one in the WABA, or the only one onboarded in the last 15 minutes. An ambiguous case is refused with 422.
- A number that is already `CONNECTED` and healthy is not registered again. Only one that is pending or was deregistered.
- If `debug_token` fails after everything else worked, the connection is saved anyway, with the validity that came in the code exchange, if any came. The renewal routine asks again on its next run ([chapter 14](14-tokens.md)).

### Never register a number in coexistence

Calling `/register` on a number in coexistence **removes the number from the phone app**. The customer loses WhatsApp Business on the device. That is why step 5 comes before step 6, always.

## The PIN

Registration asks for a 6 digit PIN. It is the number's two-step verification.

- Meta refuses sequences and repetitions (`123456`, `000000`).
- **Store the PIN, encrypted.** Meta does not give it back. If you register again with another PIN, you get error `133005`.
- **Save it before calling registration, not after.** If the response gets lost on the way, Meta may have accepted that PIN, and only that one works from then on.
- To set or change the PIN of a number that is already registered: `POST /PHONE_NUMBER_ID` with `{ "pin": "NEW_PIN" }`.
- There is no endpoint to turn off two-step verification. Only through the dashboard.
- Error `133015` right after confirming the SMS code means "wait". In our case, a few minutes solved it.

> **From the documentation.** Meta is retiring this PIN gradually, number by number. When a number's turn comes, the two-step verification tab disappears from the dashboard, and registration neither checks the PIN nor creates another one. Keep sending a valid PIN in `/register` until Meta says it changed, which is what the kit does ([new model](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).

Generate the PIN on the server, per connection, with a secure random generator. Do not use one fixed PIN for all customers.

In the kit: `generatePin` and `isAcceptablePin` (refuses sequence and repetition), and `setTwoStepPin` to change it, in [`packages/core/src/whatsapp/signup.ts`](../../packages/core/src/whatsapp/signup.ts). The server stores the encrypted PIN in the `connections.encrypted_pin` column. When registering again (`POST /connections/:id/check`), it saves before the call. On the first signup the connection does not exist yet, so the PIN is only saved afterwards: if Meta's response gets lost there, the number ends up registered with a PIN nobody has, and a future registration will require the customer to reset it in the dashboard.

## A number added directly in the dashboard

A number added through WhatsApp Manager arrives verified, but with status `PENDING`. It still needs `/register`. Without that, sending fails.

## Coexistence

Coexistence is the customer using the same number in the WhatsApp Business app on the phone and in the API at the same time.

What we found out, between documentation and testing:

| Point | Situation |
|---|---|
| Minimum app version | 2.24.17 |
| Throughput | 20 messages per second, against 80 in normal mode |
| What the customer loses in the app | Broadcast lists, disappearing messages, view once and live location |
| Groups | Do not sync with the API |
| Messages sent from the app | Arrive in the `smb_message_echoes` webhook. They are not charged |
| "WhatsApp Business app" type account without coexistence | Does not accept a partner |

Check the values in the official documentation, because this changes.

> **From the documentation.** Three warnings to give the customer before connecting ([coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)):
>
> - **Linked devices drop.** WhatsApp Web and the others are disconnected at the moment of connection. They can be linked again, except the Windows app and the watch app (WearOS).
> - **The phone must stay in use.** About 14 days idle bring the connection down. So does changing the number or registering the number in regular WhatsApp. The reason comes in `disconnection_info`, in the `PARTNER_REMOVED` notice.
> - **The customer is the one who disconnects, in the app:** `Settings` › `Account` › `Business Platform` › `Disconnect Account`. `/deregister` does not work for this number.

> **From the documentation.** Only in coexistence do the edit and the deletion of a message arrive with the ID of the original. The person's come in the `messages` field, with `type` equal to [`edit`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/edit) or [`revoke`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/revoke). The ones the business makes on the phone come in [`smb_message_echoes`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes). Outside coexistence, we saw both arrive empty, as `unsupported` ([chapter 09](09-whatsapp-messages.md)).

### Import contacts and history

After connecting in coexistence, you can request the sync:

```
POST /vXX.0/PHONE_NUMBER_ID/smb_app_data
{ "messaging_product": "whatsapp", "sync_type": "smb_app_state_sync" }
```

Then, the same call with `"sync_type": "history"`.

Rules we found:

1. Each type can only be requested **once**, and only in the first 24 hours after the connection. To request it again, the customer disconnects in the app and redoes the signup.
2. The `history` and `smb_app_state_sync` fields must be turned on in the App Dashboard ([chapter 07](07-webhooks.md)), the connection must be saved and the handlers for the `smb_app_state_sync` and `history` webhooks must be live, all **before** the request. What arrives and is not stored does not come back.
3. The customer can refuse to share the history in the window. Error `2593109` arrives through the `history` webhook, because the response to the call only says the request was accepted. It is not your failure: carry on without history.
4. The history can bring up to 180 days, in phases. In our system we cut it at 60 days, so as not to flood the inbox.

> **From the documentation.** In the contact sync, the phone number is missing when the person hides it behind a username. Identify the contact by `user_id`, which always comes ([reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_app_state_sync)).

> **From the documentation.** How the history arrives ([reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/history)):
>
> - In chunks, which can come out of order. `progress` equal to 100 means it is over. A phase with no conversation generates no notice.
> - Photo, audio and document come first as `media_placeholder`, with no content. The file arrives later, in another `history` webhook with a **different format**: the message comes directly in `messages` (or in `message_echoes`, if the business sent it), with the same ID. Only for media from the last 14 days.
> - Group conversations do not come.

**What this kit does.** The server makes the requests by itself, first the contacts and then the history, as soon as it saves the connection:

- The request is kept in the `app_syncs` table. If Meta is down, it retries by itself, with longer and longer intervals, until the 24 hour deadline. The code is in [`packages/server/src/connections/appSync.ts`](../../packages/server/src/connections/appSync.ts).
- The history goes into the same `conversations` and `messages` tables, without repeating what already exists, and the file takes the place of the `media_placeholder`. The code is in [`packages/server/src/inbox/history.ts`](../../packages/server/src/inbox/history.ts). Reading Meta's format is the job of the `readHistory` function, from `core`.
- An imported message **does not open the 24 hour window**. The documentation we read does not say whether what the person wrote to the phone before the connection counts, so the server does not count it.
- `HISTORY_IMPORT_DAYS` limits the age of what is imported. The default is 180, everything Meta sends.
- The phone's address book goes to the `contacts` table, and stays up to date when the customer creates, changes or deletes a contact.
- The screen shows the progress, the customer's refusal or the failure.

If you use only `core`: the `requestHistory` option of `completeEmbeddedSignup` makes the requests before returning the result, that is, before you save the connection. Leave it off, save, and then call `requestBusinessAppSync`.

### What we have not validated

Coexistence was built and tested in a test environment, against a Meta simulated from the documentation, but as of the date of this guide it has not been validated with a real SIM in production use. The documentation disagrees on how the customer confirms the number: the coexistence page describes a verification code to copy and paste, and the list of steps for the `CANCEL` event has one called `WHATSAPP_BUSINESS_APP_ONBOARDING_QR_CODE`. Test with a number of your own before offering it to a customer.

### Errors when trying to connect a number that is in the app

| Code | Real meaning |
|---|---|
| `2388001` | The number is in use in the WhatsApp app. Either use coexistence, or delete the app account first |
| `2388103` | Same cause, at another step of the signup |

## The ninth digit

Meta usually lists Brazilian numbers **without** the ninth digit (the extra 9 that Brazilian mobile numbers carry). The user types it **with** the digit. When you compare a number in your records with what Meta returns, compare both forms.

Another common mistake: the user types the number without the `55` (Brazil's country code), and the system reads the area code as a country code. Normalize before sending.

In the kit, `brazilianNumberVariants` and `samePhoneLine`, in [`packages/core/src/whatsapp/identity.ts`](../../packages/core/src/whatsapp/identity.ts), give both forms, and the server uses them to find the conversation when sending (`recipientCandidates`, in [`packages/server/src/outbox/compose.ts`](../../packages/server/src/outbox/compose.ts)). `normalizeRecipient`, on the other hand, only strips what is not a digit: it does **not** add the `55`. That part is yours.

## Once connected: the connection can drop

"Connected" in your database does not mean connected at Meta.

### Meta can deregister the number on its own

It happened to us: Meta deregistered a number without notice. The system showed "Connected" for 20 hours while every send was refused with `133010`.

The signal is in the number's `health_status` field. Error `141000` shows up there, and it can show up even with status `CONNECTED`. That code is not in Meta's public error list: we saw it in the response.

```
GET /vXX.0/PHONE_NUMBER_ID?fields=status,health_status,quality_rating
```

What to do:

1. Query `health_status` from time to time and when you receive `133010`.
2. When you see `141000` or `133010`, mark the connection as down on your screen and tell the customer.
3. Register the number again with the **same PIN** you stored.

> **From the documentation.** It may also not have been Meta. On a number shared between providers, any one of them can deregister it ([new model](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).

> **From the documentation.** Do not put registration in an automatic retry. The maximum is 10 requests per number every 72 hours. After that the response is `133016`, and the number cannot be registered for 72 hours ([registration](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration)).

Codes `138024` and `138025` in `health_status` can be ignored: in our case they did not block anything.

> **From the documentation.** They are about voice calls, not messages. In Meta's own example for a number with no calling configured, the overall `can_send_message` comes as `BLOCKED` and the one for each node comes as `AVAILABLE`. Decide by the nodes, in `entities`, and only treat `errors` as a block when the node is `BLOCKED` ([number health](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/health-status)).

**What this kit does.** What reads `health_status` is `assessPhoneNumberHealth`, used by `getPhoneNumber`, in [`packages/core/src/whatsapp/signup.ts`](../../packages/core/src/whatsapp/signup.ts). In the example server:

1. A send refused with `133010`, in the response or in the status webhook, marks the connection as `blocked`, with the reason `phone_not_registered`. Nothing else goes out from it, and the screen says why.
2. `POST /connections/:id/check` asks Meta about the number's health and registers it again, with the stored PIN (`checkConnection`, in [`packages/server/src/connections/check.ts`](../../packages/server/src/connections/check.ts)). On the screen it is the `Register again` button. A number in coexistence is never registered. If the account also has a payment problem (`141006` in the same response), the number is registered and the connection stays `blocked`, now with that reason. If Meta blocks the number for something the kit does not know, the same applies: the reason becomes `sending_blocked`, and you check again later. With no registration to redo, a response that does not say whether the number can send changes nothing.
3. None of this happens by itself. There is no periodic query: while nobody sends, the example does not notice that the number went down.

### The customer can remove you

The `account_update` webhook tells you.

| `event` | Meaning | What to do |
|---|---|---|
| `PARTNER_REMOVED` | The customer removed your app from the account | Deactivate the connection. The token is dead |
| `PARTNER_APP_UNINSTALLED` | The customer uninstalled your app or took away its authorization | The same |
| `ACCOUNT_OFFBOARDED` | The account left the platform, or coexistence was undone | Deactivate the connection |
| `ACCOUNT_DELETED` | The account was deleted | Deactivate the connection |
| `ACCOUNT_RECONNECTED` | Coexistence is back | Reactivate |

`PARTNER_APP_UNINSTALLED` and `ACCOUNT_DELETED` come from the documentation, we have not seen them arrive ([reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update)). In the two `PARTNER_*` events, the customer's account is in `value.waba_info.waba_id`. In the `ACCOUNT_*` events, only in `entry[0].id`.

If you do not handle these events, your system keeps trying to send with a dead token and receiving `190`.

In the kit, `handleInboxEvent`, in [`packages/server/src/inbox/handlers.ts`](../../packages/server/src/inbox/handlers.ts), handles all of them except the last: it marks every connection of that WABA as `disconnected` and deletes the stored token and PIN. The history stays. A late notice does not take down someone who has already connected again: it only applies to a connection activated before the time of the event. `ACCOUNT_RECONNECTED` is not handled: since the token was deleted, coming back requires connecting again.

> **From the documentation.** The same webhook tells you when Meta penalizes the account. `ACCOUNT_VIOLATION` is the violation, `ACCOUNT_RESTRICTION` says in `restriction_info` what is now forbidden and until when, and `DISABLED_UPDATE` is the ban, with the details in `ban_info`. The kit stores these notices in the `inbox` and does nothing with them: the connection only becomes `blocked` when Meta refuses a send ([chapter 15](15-errors.md)).

### When you are the one who disconnects

`DELETE /connections/:id` marks the connection as `disconnected` and deletes the token and the PIN. Before that, the server removes the app's subscription on the WABA (`DELETE /WABA_ID/subscribed_apps`), but only if no other WhatsApp connection that is still on uses the same WABA: two numbers in the same account share the subscription. The response carries `unsubscribed`, which is only true when Meta answered `success: true`.

## Migrating a number that is already with another provider

> **From the documentation.** Numbers are no longer migrated from one provider to another ([new model](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)). The customer goes through your Embedded Signup with the number they already use and shares their WhatsApp account with you. The number does not move, the conversations do not stop, and removing the old provider is the customer's decision. The templates do not come along: each messaging account has its own.

We did one migration before this change. What we went through, for anyone who runs into something similar:

- Meta rejected the display name with the customer's brand inside a WABA owned by the provider. The name must be related to the company that owns the WABA. With the customer's own WABA, this stops being a problem.
- The response `migrate_phone_number must be false` appears when the migration parameter is sent in a context that is not a migration.
- Deleting the number with the trash icon in WhatsApp Manager worked, even though the documentation mentions a 30 day wait in some cases. After deleting, we waited about 3 minutes before adding it again.
- Deleting the number loses the approved display name, the quality, the messaging limit and the link to the templates.
- **Templates belong to the WABA, not to the number.** If the WABA changed, recreate the templates.

## Limits on how many numbers you can have

| Company status | Numbers per portfolio |
|---|---|
| Not verified | 2 |
| Verified | 20 |

That is what we found in the documentation at the time. Check it, because this changes.

## Next step

Sending and receiving messages: [chapter 09](09-whatsapp-messages.md).
