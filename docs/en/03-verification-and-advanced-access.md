[Português](../03-verificacao-e-acesso-avancado.md) · English

# 03. Business verification and advanced access

Two things separate a test app from an app that serves customers: a verified business and permissions with advanced access. Both take time and neither depends on code. Start early.

## The two access levels

Each permission in the app has a level.

| Level | Who can use it | How you get it |
|---|---|---|
| Standard access | Only people with a role in the app (administrator, developer, tester) and only the company's own assets | Comes by default |
| Advanced access | Any customer, on their own assets | Approved App Review, with the business verified |

This difference explains the three scares we had.

### Scare 1: everything works, but only for you

With standard access, the app administrator connects their own Page and their own Instagram without a problem. A customer without a role in the app cannot connect. Testing with your account does not prove that it is released for the customer.

### Scare 2: WhatsApp only acts on your own account

With standard access, the Cloud API only reaches assets of the company that owns the app. That is why, at the beginning, every customer number was created inside our WhatsApp account, with our token, and Meta charged us for every message the customer sent. It was not an architecture choice: it was what the access level allowed.

A call on another company's WABA without advanced access comes back with a permission error. And creating a number through the API in a WABA required being a provider: the Graph answered that the action requires the company that owns the app to be a WhatsApp solution provider.

### Scare 3: Instagram connected and Messenger did not

In August 2026, with the same login, Instagram connected and Messenger came back with "no Page". The cause was in the levels: the Instagram permissions already had advanced access, and the three `pages_*` ones had stayed at standard access, left over from a rejected review.

## How to check the level of each permission

Do not trust your memory or what the dashboard seems to say. Ask the Graph with the app token (`YOUR_APP_ID|YOUR_APP_SECRET`):

```bash
curl -s "https://graph.facebook.com/vXX.0/YOUR_APP_ID/permissions" \
  -H "Authorization: Bearer YOUR_APP_ID|YOUR_APP_SECRET"
```

The response lists each permission and its state. That is how we confirmed, in December 2026, that two newly approved permissions were really released, before telling any customer.

> **From the documentation.** The exact format of this response and the names of the states may change. Look at the real response instead of coding against a fixed value.

## Business verification

Verification proves to Meta that the business portfolio belongs to a real company. It is a prerequisite for advanced access to the messaging permissions and for becoming a Tech Provider.

What we know from experience:

- It appears in the portfolio under `Business settings` › `Security Center`.
- In our case it was already complete in May 2026, before the first App Review submission.
- You can read the state through the Graph, on the WABA: `GET /WABA_ID?fields=account_review_status,business_verification_status`. What you expect is the account approved and the business verified.
- It changes practical limits: an unverified business can only register 2 WhatsApp numbers. Verified, 20. We saw this when preparing the migration of a customer with several numbers.

This guide has no detailed first-hand account of this step: which documents were submitted, how many attempts there were and what got stuck.

> **From the documentation.** Meta usually asks for the legal name and address as they appear in the company's official registration, a document that proves both, and confirmation of a phone number, email or domain belonging to the company. A mismatch between the name on the document and the name in the portfolio is a common cause of refusal. Check the current list of documents accepted for Brazil in Meta's help center before submitting.

## The customer's verification counts too

With Embedded Signup and with the shared account, the WABA belongs to the customer. So these apply to them:

- The limit of 2 numbers without verification.
- The need for a payment method on the WABA. A WABA without a payment method does not even return the `currency` field (chapter 10).
- The display name goes through Meta's review in their account.

Put this in the preparation text of your connection screen: verified business, company card at hand, and whoever clicks needs to be an administrator of the portfolio.

## The order we recommend

1. Create the portfolio and the app (chapter 02).
2. Submit the business verification on the same day.
3. While you wait, develop with accounts that have a role in the app.
4. Build the connection screen with the video in mind (chapter 06).
5. Submit App Review with only the permissions the product really uses (chapter 05).

## Next step

To serve customers' WhatsApp numbers in their own account: [chapter 04](04-tech-provider.md).
