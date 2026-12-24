import { ApiError, type Channel } from './api.ts'

export const CHANNEL_NAMES: Record<Channel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

const SENTENCES: Record<string, string> = {
  server_unreachable:
    'The server did not answer. Check that it is running and that its address is right.',
  unexpected_answer:
    'Something answered in place of the server. Check its address and, with a tunnel in front, that both are running.',
  internal_error: 'The server had a problem of its own. Its log says more.',
  unauthorized: 'The server refused the API key configured for this page.',
  not_configured:
    'This page does not have a Meta app id and a WhatsApp configuration id yet. They go in packages/web/.env.local.',
  sdk_blocked:
    'The Facebook script was blocked, often by an ad blocker or a privacy extension. Allow it for this page and reload.',
  sdk_timeout:
    'The Facebook script is taking too long. A blocker or the network may be in the way.',
  signup_cancelled: 'The WhatsApp setup was closed before the end. Nothing was connected.',
  signup_closed_early:
    'The window was closed on the last step without pressing Finish, so nothing was connected. Open the setup again and press Finish.',
  signup_given_up: 'If a Facebook window is still open, close it before you start again.',
  signup_error: 'Facebook reported a problem during the WhatsApp setup. Please try again.',
  signup_incomplete:
    'The setup ended, but Facebook did not say which WhatsApp account was chosen. Please try again.',
  phone_number_not_in_account: 'That number does not belong to the WhatsApp account you chose.',
  ambiguous_phone_number:
    'This WhatsApp account has more than one number and Facebook did not say which one you chose. Open the setup again and pick the number.',
  login_cancelled: 'The Facebook login was cancelled. Nothing was connected.',
  invalid_state: 'This login is not valid anymore. Please start again.',
  state_already_used: 'This login was already used. Please start again.',
  invalid_token: 'Facebook answered with a login that belongs to another app.',
  missing_permissions:
    'The login did not include every permission this needs. Connect again and leave all of them on.',
  no_pages: 'The login worked, but no Facebook Page was selected in it. Try again and select one.',
  no_page_role:
    'You do not have a role that allows messaging on the Pages you selected. An admin of the Page can connect it.',
  no_instagram_account:
    'None of the Pages you selected has an Instagram professional account linked to it.',
  pages_lookup_failed: 'Facebook did not list your Pages this time. Wait a minute and try again.',
  selection_not_found:
    'It stays open for 15 minutes after the Facebook login. Log in again to choose.',
  subscription_failed: 'It could not be connected. The reason is next to it.',
  connection_not_active: 'This account changed in the meantime. The list is up to date now.',
  not_found: 'This account changed in the meantime. The list is up to date now.',
  meta_error: 'Meta did not accept the request. Wait a minute and try again.',
  invalid_request: 'Something in the request was not valid. Please start again.',
  bad_request: 'Something in the request was not valid. Please start again.',
}

/** Why Meta refused something, for the reasons a person can do something about. */
const REASONS: Record<string, string> = {
  permission_missing:
    'Meta says a permission or a role on this account is missing. Connect it with someone who manages it.',
  token_expired: 'Facebook does not accept this login anymore. Connect again.',
  account_restricted: 'Meta restricted this account. Meta Business Suite shows the reason.',
  two_step_pin_mismatch:
    'This number has a two-step verification PIN that was set somewhere else. Turn two-step verification off in WhatsApp Manager and try again.',
  wait_before_register:
    'Meta asks for a few minutes between two registrations of the same number. Wait and try again.',
  registration_limit:
    'This number was registered too many times. Meta only accepts it again after 72 hours.',
  number_in_other_account: 'This number already belongs to another WhatsApp Business account.',
  number_on_business_app:
    'This number is in use in the WhatsApp Business app. To keep it there, connect again and choose “On the phone and here”.',
  display_name_in_review: 'Meta is still reviewing the display name of this number.',
  rate_limited: 'Meta asked to slow down. Wait a few minutes and try again.',
  service_unavailable: 'Meta is not answering right now. Wait a minute and try again.',
}

export function explain(code: string): string {
  return own(SENTENCES, code) ?? `Something went wrong (${code}). Please try again.`
}

export function explainReason(reason: string): string {
  return own(REASONS, reason) ?? explain('meta_error')
}

/** The code can come from the address, and `table['constructor']` is not a sentence. */
function own(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined
}

export function explainError(error: unknown): string {
  if (!(error instanceof ApiError)) return explain('unexpected_error')
  return error.code === 'meta_error' && error.reason !== null
    ? explainReason(error.reason)
    : explain(error.code)
}
