import type { Channel } from './events.js'
import { GraphApiError } from './graph.js'
import { isRecord, num, str } from './internal/guards.js'

export type MetaErrorReason =
  | 'rate_limited'
  | 'pair_rate_limited'
  | 'marketing_limit_per_user'
  | 'outside_window'
  | 'template_error'
  | 'template_name_taken'
  | 'token_expired'
  | 'permission_missing'
  | 'recipient_not_on_whatsapp'
  | 'recipient_undeliverable'
  | 'recipient_opted_out'
  | 'recipient_unavailable'
  | 'recipient_blocked'
  | 'country_restricted'
  | 'experiment_holdout'
  | 'payment_issue'
  | 'account_restricted'
  | 'thread_owned_by_other_app'
  | 'comment_already_replied'
  | 'comment_not_repliable'
  | 'comment_not_found'
  | 'phone_not_registered'
  | 'media_error'
  | 'attachment_format'
  | 'text_too_long'
  | 'unsupported_message'
  | 'invalid_parameter'
  | 'two_step_pin_mismatch'
  | 'wait_before_register'
  | 'registration_limit'
  | 'number_in_other_account'
  | 'number_on_business_app'
  | 'number_limit_reached'
  | 'number_not_in_account'
  | 'number_unreachable'
  | 'display_name_not_approved'
  | 'display_name_in_review'
  | 'display_name_rejected'
  | 'verification_code_expired'
  | 'history_sharing_declined'
  | 'service_unavailable'
  | 'unknown'

/**
 * What a queue should do with the failure.
 * - `retry`: try again with the normal backoff.
 * - `retry_later`: Meta asked to slow down. Wait at least 15 minutes; dropping the message
 *   would lose something that delivers fine a little later.
 * - `fail`: retrying never changes the outcome.
 * - `suspend`: the sending account is the problem (billing, registration, restriction), so the
 *   next message fails the same way. Stop sending from it until someone fixes the cause.
 * - `reauthorize`: the connection needs a new token before anything else works.
 */
export type MetaErrorAction = 'retry' | 'retry_later' | 'fail' | 'suspend' | 'reauthorize'

/** Whose problem it is. Only `recipient` may ever be used to stop writing to a contact. */
export type MetaErrorBlame = 'recipient' | 'sender' | 'request' | 'platform' | 'unknown'

export type MetaOperation =
  'send' | 'register' | 'add_number' | 'request_code' | 'verify_code' | 'template'

export interface MetaErrorInfo {
  reason: MetaErrorReason
  action: MetaErrorAction
  blame: MetaErrorBlame
  summary: string
}

export interface MetaErrorRule extends MetaErrorInfo {
  code?: number
  subcode?: number
  /** Matches when the number shows up as code or as subcode (Meta uses both for some errors). */
  either?: number
  range?: readonly [number, number]
  channels?: readonly Channel[]
  operation?: MetaOperation
}

const PAGE_CHANNELS: readonly Channel[] = ['instagram', 'messenger']

/** Ordered from most to least specific: the first rule that matches wins. */
export const META_ERROR_CATALOGUE: readonly MetaErrorRule[] = [
  // Onboarding and number management. The same number means different things per operation.
  {
    either: 133005,
    reason: 'two_step_pin_mismatch',
    action: 'fail',
    blame: 'sender',
    summary:
      'Two step verification PIN does not match. Meta never returns the PIN, so it has to be stored at registration.',
  },
  {
    either: 133008,
    reason: 'two_step_pin_mismatch',
    action: 'fail',
    blame: 'sender',
    summary: 'Too many wrong PINs for this number. The details of the error say how long to wait.',
  },
  {
    either: 133016,
    reason: 'registration_limit',
    action: 'fail',
    blame: 'sender',
    summary:
      'The number was registered 10 times in 72 hours. Meta refuses it for the next 72 hours.',
  },
  {
    either: 133015,
    operation: 'add_number',
    reason: 'number_in_other_account',
    action: 'fail',
    blame: 'sender',
    summary: 'The number already belongs to another WhatsApp Business Account.',
  },
  {
    either: 133015,
    reason: 'wait_before_register',
    action: 'retry_later',
    blame: 'platform',
    summary:
      'Registration was attempted too soon after verification or deregistration. Wait a few minutes.',
  },
  {
    subcode: 2388362,
    reason: 'display_name_in_review',
    action: 'retry_later',
    blame: 'platform',
    summary: 'The display name is still under review.',
  },
  {
    either: 136025,
    reason: 'display_name_rejected',
    action: 'fail',
    blame: 'sender',
    summary: 'The display name does not follow the naming guidelines.',
  },
  {
    subcode: 2388386,
    reason: 'number_limit_reached',
    action: 'fail',
    blame: 'sender',
    summary: 'The account reached its limit of phone numbers.',
  },
  {
    subcode: 2388001,
    reason: 'number_on_business_app',
    action: 'fail',
    blame: 'sender',
    summary:
      'The number is registered elsewhere, typically in the WhatsApp Business app on a phone.',
  },
  {
    subcode: 2388103,
    reason: 'number_on_business_app',
    action: 'fail',
    blame: 'sender',
    summary:
      'The number is in use by the WhatsApp Business app and cannot be moved between accounts.',
  },
  {
    subcode: 3095008,
    reason: 'number_not_in_account',
    action: 'fail',
    blame: 'sender',
    summary: 'The phone number is not part of this WhatsApp Business Account.',
  },
  {
    code: 200000,
    reason: 'number_not_in_account',
    action: 'fail',
    blame: 'sender',
    summary: 'The phone number is not part of this WhatsApp Business Account.',
  },
  {
    either: 136026,
    reason: 'verification_code_expired',
    action: 'fail',
    blame: 'request',
    summary: 'The SMS or voice verification code expired. Request a new one.',
  },
  {
    either: 2388091,
    reason: 'number_unreachable',
    action: 'fail',
    blame: 'request',
    summary: 'The verification code could not be delivered. Check the country code of the number.',
  },
  {
    code: 136024,
    reason: 'number_unreachable',
    action: 'fail',
    blame: 'request',
    summary: 'The verification code could not be delivered. Check the country code of the number.',
  },
  {
    either: 2593109,
    reason: 'history_sharing_declined',
    action: 'fail',
    blame: 'sender',
    summary: 'The business owner declined to share the chat history.',
  },

  // Templates.
  {
    subcode: 2388024,
    reason: 'template_name_taken',
    action: 'fail',
    blame: 'request',
    summary: 'There is already a template with this name in this language.',
  },
  {
    subcode: 2388026,
    reason: 'template_name_taken',
    action: 'fail',
    blame: 'request',
    summary:
      'Meta keeps the name and category of deleted templates. Create it again under another name.',
  },
  {
    range: [132000, 132018],
    reason: 'template_error',
    action: 'fail',
    blame: 'request',
    summary: 'Template problem: missing, paused, disabled, wrong parameter count or bad format.',
  },

  // Instagram and Messenger.
  {
    subcode: 1893063,
    reason: 'account_restricted',
    action: 'suspend',
    blame: 'sender',
    summary: 'Meta restricted the Page for a while because of its messages.',
  },
  {
    subcode: 2534029,
    reason: 'account_restricted',
    action: 'suspend',
    blame: 'sender',
    summary: 'Meta does not let this business send on Instagram.',
  },
  {
    subcode: 2018300,
    reason: 'thread_owned_by_other_app',
    action: 'fail',
    blame: 'sender',
    summary: 'Another app controls this conversation, which can be the AI agent of Meta.',
  },
  {
    subcode: 2534037,
    reason: 'thread_owned_by_other_app',
    action: 'fail',
    blame: 'sender',
    summary: 'Another app controls this conversation, which can be the AI agent of Meta.',
  },
  {
    code: 10900,
    channels: PAGE_CHANNELS,
    reason: 'comment_already_replied',
    action: 'fail',
    blame: 'request',
    summary: 'This comment already got its private reply. Meta takes only one.',
  },
  {
    code: 10903,
    channels: PAGE_CHANNELS,
    reason: 'comment_not_repliable',
    action: 'fail',
    blame: 'request',
    summary: 'Meta takes no private reply to this comment, for example when a Page wrote it.',
  },
  {
    subcode: 1893060,
    reason: 'comment_not_found',
    action: 'fail',
    blame: 'request',
    summary: 'The comment does not exist: removed, or the id is wrong.',
  },
  {
    subcode: 2534013,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'The Page has no Instagram account linked to it.',
  },
  {
    subcode: 2534077,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary:
      'Meta could not confirm that the Page and the Instagram account are linked, or asks for two factor authentication.',
  },
  {
    subcode: 2534022,
    reason: 'outside_window',
    action: 'fail',
    blame: 'request',
    summary: 'Outside the messaging window.',
  },
  {
    subcode: 2018278,
    reason: 'outside_window',
    action: 'fail',
    blame: 'request',
    summary: 'Outside the messaging window.',
  },
  {
    subcode: 2534038,
    reason: 'text_too_long',
    action: 'fail',
    blame: 'request',
    summary: 'Text above the channel limit (Instagram counts 1000 bytes, not characters).',
  },
  {
    subcode: 2534080,
    reason: 'attachment_format',
    action: 'fail',
    blame: 'request',
    summary: 'Attachment format not accepted (Instagram refuses Ogg/Opus audio).',
  },
  {
    subcode: 2018047,
    reason: 'media_error',
    action: 'retry',
    blame: 'request',
    summary: 'Meta could not fetch or process the attachment.',
  },
  {
    subcode: 2018007,
    reason: 'media_error',
    action: 'retry',
    blame: 'request',
    summary: 'Meta could not fetch or process the attachment.',
  },
  {
    subcode: 2018008,
    reason: 'media_error',
    action: 'retry',
    blame: 'request',
    summary: 'Meta could not fetch or process the attachment.',
  },
  {
    subcode: 2018294,
    reason: 'media_error',
    action: 'retry',
    blame: 'request',
    summary: 'Meta could not fetch the video in time, or it is corrupted.',
  },
  {
    subcode: 2018109,
    reason: 'media_error',
    action: 'fail',
    blame: 'request',
    summary: 'The attachment is above the size limit.',
  },
  {
    subcode: 2018001,
    reason: 'recipient_unavailable',
    action: 'fail',
    blame: 'recipient',
    summary: 'No matching user for this recipient id.',
  },
  {
    subcode: 2534014,
    reason: 'recipient_unavailable',
    action: 'fail',
    blame: 'recipient',
    summary: 'No matching user for this recipient id.',
  },
  {
    subcode: 2018108,
    reason: 'recipient_unavailable',
    action: 'fail',
    blame: 'recipient',
    summary: 'The person is not available right now.',
  },
  {
    subcode: 1545041,
    reason: 'recipient_unavailable',
    action: 'fail',
    blame: 'recipient',
    summary: 'The person is not available right now.',
  },
  {
    code: 551,
    reason: 'recipient_unavailable',
    action: 'fail',
    blame: 'recipient',
    summary:
      'The person is not available right now (blocked the account or left the conversation).',
  },
  {
    // After every subcode above: some of them come with this code and mean something else.
    code: 10,
    channels: PAGE_CHANNELS,
    reason: 'outside_window',
    action: 'fail',
    blame: 'request',
    summary: 'On Instagram and Messenger code 10 is most often the 24 hour window.',
  },

  // WhatsApp sends.
  {
    code: 131047,
    reason: 'outside_window',
    action: 'fail',
    blame: 'request',
    summary:
      'More than 24 hours since the customer last wrote. Only an approved template reopens the chat.',
  },
  {
    code: 131030,
    reason: 'recipient_not_on_whatsapp',
    action: 'fail',
    blame: 'recipient',
    summary:
      'The recipient cannot be reached: not a WhatsApp user, or not in the allowed list of a test number.',
  },
  {
    code: 131026,
    reason: 'recipient_undeliverable',
    action: 'fail',
    blame: 'recipient',
    summary: 'Message undeliverable to this recipient.',
  },
  {
    code: 131050,
    reason: 'recipient_opted_out',
    action: 'fail',
    blame: 'recipient',
    summary: 'The recipient chose to stop receiving marketing messages.',
  },
  {
    // Meta asks for 24 hours before another try, far more than a queue should hold a message.
    code: 131049,
    reason: 'marketing_limit_per_user',
    action: 'fail',
    blame: 'platform',
    summary:
      'Meta limits how many marketing messages one person receives. Wait at least 24 hours before sending another.',
  },
  {
    // Announced for March 2027, taking over part of the cases of 131049.
    code: 131066,
    reason: 'template_error',
    action: 'fail',
    blame: 'request',
    summary:
      'Marketing message not delivered because of the quality of its template, or of the price limit set for it.',
  },
  {
    // Only for sends of the Cloud API. The Marketing Messages API still takes these templates.
    code: 131063,
    reason: 'template_error',
    action: 'fail',
    blame: 'sender',
    summary: 'The business turned marketing templates off for the Cloud API in this account.',
  },
  {
    code: 130403,
    reason: 'recipient_blocked',
    action: 'fail',
    blame: 'sender',
    summary: 'The business blocked this person on WhatsApp. Unblock them to write again.',
  },
  {
    // Not a reason to stop the account: it still reaches people in other countries.
    code: 130497,
    reason: 'country_restricted',
    action: 'fail',
    blame: 'sender',
    summary: 'Meta does not let this account write to people in that country.',
  },
  {
    code: 130472,
    reason: 'experiment_holdout',
    action: 'fail',
    blame: 'platform',
    summary: 'The number is part of a Meta experiment and did not receive this marketing message.',
  },
  {
    // Templates stop. A free form answer still goes out while the monthly free tier lasts.
    code: 131042,
    reason: 'payment_issue',
    action: 'suspend',
    blame: 'sender',
    summary:
      'Payment problem on the WhatsApp Business Account. It arrives in status webhooks, after the send was accepted.',
  },
  {
    // Not a send error: it shows up in the `health_status` of the number.
    code: 141006,
    reason: 'payment_issue',
    action: 'suspend',
    blame: 'sender',
    summary: 'The payment method of the WhatsApp Business Account has a problem.',
  },
  // 133010 and 141000 are about the SENDER number. Never suppress a contact because of them.
  {
    code: 133010,
    reason: 'phone_not_registered',
    action: 'suspend',
    blame: 'sender',
    summary: 'The sending number is not registered on the Cloud API.',
  },
  {
    code: 141000,
    reason: 'phone_not_registered',
    action: 'suspend',
    blame: 'sender',
    summary: 'The sending number was unlinked from the Cloud API.',
  },
  {
    code: 131045,
    reason: 'phone_not_registered',
    action: 'suspend',
    blame: 'sender',
    summary: 'The sending number is not registered correctly.',
  },
  {
    code: 33,
    reason: 'number_not_in_account',
    action: 'suspend',
    blame: 'sender',
    summary: 'The sending number was deleted.',
  },
  {
    code: 131037,
    reason: 'display_name_not_approved',
    action: 'suspend',
    blame: 'sender',
    summary: 'The sending number needs an approved display name.',
  },
  {
    code: 130429,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'Throughput limit of the number reached. A pace request, not a refusal.',
  },
  {
    code: 131048,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary:
      'Meta limits this number because earlier messages were blocked or reported as spam. Check its quality rating.',
  },
  {
    code: 131056,
    reason: 'pair_rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'Too many messages to the same recipient in a short time.',
  },
  {
    code: 131053,
    reason: 'media_error',
    action: 'retry',
    blame: 'request',
    summary: 'Media upload failed: unsupported type or above the size limit.',
  },
  {
    code: 131052,
    reason: 'media_error',
    action: 'retry',
    blame: 'platform',
    summary: 'Meta could not download the media the customer sent.',
  },
  {
    code: 131051,
    reason: 'unsupported_message',
    action: 'fail',
    blame: 'request',
    summary: 'Message type not supported by the Cloud API.',
  },
  {
    code: 131031,
    reason: 'account_restricted',
    action: 'suspend',
    blame: 'sender',
    summary: 'The account was locked or restricted by Meta.',
  },
  {
    // It is about templates and lifts by itself, so the account is not stopped.
    code: 131064,
    reason: 'account_restricted',
    action: 'fail',
    blame: 'sender',
    summary:
      'Meta limits this account because its templates were filed under the wrong category. Review them.',
  },
  {
    code: 368,
    reason: 'account_restricted',
    action: 'suspend',
    blame: 'sender',
    summary: 'Temporarily blocked for policy violations.',
  },
  {
    code: 131021,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'Sender and recipient are the same number.',
  },
  {
    code: 131032,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'Meta does not recognize the sender as a test number. Check the phone number id.',
  },
  {
    code: 131062,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary:
      'This message cannot go to a business scoped user id. Authentication templates need the phone number.',
  },
  {
    code: 135000,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'Meta refused the parameters without saying which one.',
  },
  {
    code: 131008,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'A required parameter is missing.',
  },
  {
    code: 131009,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'A parameter value is not valid.',
  },
  {
    code: 131016,
    reason: 'service_unavailable',
    action: 'retry',
    blame: 'platform',
    summary: 'Service temporarily unavailable.',
  },
  {
    code: 131057,
    reason: 'service_unavailable',
    action: 'retry_later',
    blame: 'platform',
    summary:
      'The WhatsApp Business Account is in maintenance mode, for example during a throughput upgrade.',
  },
  {
    code: 131000,
    reason: 'service_unavailable',
    action: 'retry',
    blame: 'platform',
    summary: 'Something went wrong on the Meta side.',
  },
  {
    code: 133004,
    reason: 'service_unavailable',
    action: 'retry',
    blame: 'platform',
    summary: 'Server temporarily unavailable.',
  },

  // Generic Graph API errors.
  {
    code: 190,
    reason: 'token_expired',
    action: 'reauthorize',
    blame: 'sender',
    summary:
      'The access token expired, was revoked or the password changed. Connect the account again.',
  },
  {
    code: 102,
    reason: 'token_expired',
    action: 'reauthorize',
    blame: 'sender',
    summary: 'The login session behind the token is gone. Connect the account again.',
  },
  {
    // Documented for the Cloud API only. Elsewhere a zero says nothing.
    code: 0,
    channels: ['whatsapp'],
    reason: 'token_expired',
    action: 'reauthorize',
    blame: 'sender',
    summary: 'Meta could not authenticate the token. Connect the account again.',
  },
  {
    code: 100,
    subcode: 33,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'The token is valid but has no access to this object.',
  },
  {
    code: 100,
    reason: 'invalid_parameter',
    action: 'fail',
    blame: 'request',
    summary: 'Invalid parameter.',
  },
  {
    code: 3,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'The app does not have this capability.',
  },
  {
    code: 10,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'Permission not granted or removed.',
  },
  {
    code: 131005,
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'Permission not granted or removed.',
  },
  {
    range: [200, 299],
    reason: 'permission_missing',
    action: 'fail',
    blame: 'sender',
    summary: 'Permission not granted or removed.',
  },
  {
    code: 4,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'App level rate limit reached.',
  },
  {
    code: 17,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'User level rate limit reached.',
  },
  {
    code: 32,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'Page level rate limit reached.',
  },
  {
    code: 613,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'Rate limit reached for this call.',
  },
  {
    code: 80007,
    reason: 'rate_limited',
    action: 'retry_later',
    blame: 'sender',
    summary: 'WhatsApp Business Account rate limit reached.',
  },
  {
    code: 1,
    reason: 'service_unavailable',
    action: 'retry',
    blame: 'platform',
    summary: 'Unknown error on the Meta side.',
  },
  {
    code: 2,
    reason: 'service_unavailable',
    action: 'retry',
    blame: 'platform',
    summary: 'Service temporarily unavailable.',
  },
]

export interface MetaErrorInput {
  code?: number | null | undefined
  subcode?: number | null | undefined
  message?: string | null | undefined
}

export interface ClassifyContext {
  channel?: Channel | undefined
  operation?: MetaOperation | undefined
}

const WINDOW_TEXT = /24[\s-]*hours?/i

function matches(
  rule: MetaErrorRule,
  code: number | null,
  subcode: number | null,
  context: ClassifyContext,
): boolean {
  if (
    rule.channels !== undefined &&
    (context.channel === undefined || !rule.channels.includes(context.channel))
  ) {
    return false
  }
  if (rule.operation !== undefined && rule.operation !== context.operation) return false
  if (rule.either !== undefined && code !== rule.either && subcode !== rule.either) return false
  if (rule.code !== undefined && code !== rule.code) return false
  if (rule.subcode !== undefined && subcode !== rule.subcode) return false
  if (rule.range !== undefined && (code === null || code < rule.range[0] || code > rule.range[1]))
    return false
  return true
}

function normalize(error: unknown): {
  code: number | null
  subcode: number | null
  message: string | null
} {
  if (error instanceof GraphApiError) {
    return { code: error.code, subcode: error.subcode, message: error.metaMessage }
  }
  if (!isRecord(error)) return { code: null, subcode: null, message: null }
  // Accepts the raw Graph error object too (`error_subcode`) and webhook status errors.
  return {
    code: num(error.code),
    subcode: num(error.subcode ?? error.error_subcode),
    message: str(error.message ?? error.title),
  }
}

/**
 * Maps a Meta error to a stable reason and to what a queue should do with it. Total and pure:
 * it never throws. Unknown codes answer `retry`, because dropping a message out of ignorance
 * loses customer messages, while one more attempt costs little.
 */
export function classifyMetaError(
  error: GraphApiError | MetaErrorInput | unknown,
  context: ClassifyContext = {},
): MetaErrorInfo {
  const { code, subcode, message } = normalize(error)
  if (code !== null || subcode !== null) {
    for (const rule of META_ERROR_CATALOGUE) {
      if (matches(rule, code, subcode, context)) {
        return {
          reason: rule.reason,
          action: rule.action,
          blame: rule.blame,
          summary: rule.summary,
        }
      }
    }
  }
  if (message !== null && WINDOW_TEXT.test(message)) {
    return {
      reason: 'outside_window',
      action: 'fail',
      blame: 'request',
      summary: 'Outside the messaging window.',
    }
  }
  return {
    reason: 'unknown',
    action: 'retry',
    blame: 'unknown',
    summary: 'Meta did not explain this failure. Keep the code and the fbtrace_id for support.',
  }
}

/** `true` only when the failure is about the recipient, so the contact may be flagged. */
export function blamesRecipient(error: unknown, context: ClassifyContext = {}): boolean {
  return classifyMetaError(error, context).blame === 'recipient'
}

/** Minimum wait Meta's pace errors deserve before the next attempt. */
export const RETRY_LATER_MIN_MS = 15 * 60 * 1000

/** Short label for support tickets, for example `Meta 100/2388026`. `null` without a code. */
export function errorLabel(error: unknown): string | null {
  const { code, subcode } = normalize(error)
  if (code === null) return null
  return subcode === null ? `Meta ${code}` : `Meta ${code}/${subcode}`
}
