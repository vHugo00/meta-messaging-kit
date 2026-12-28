import { describe, expect, it } from 'vitest'
import {
  blamesRecipient,
  classifyMetaError,
  errorLabel,
  META_ERROR_CATALOGUE,
  RETRY_LATER_MIN_MS,
} from '../src/errors.js'
import { toGraphApiError } from '../src/graph.js'

describe('classifyMetaError', () => {
  it.each([
    [131047, 'outside_window', 'fail'],
    [131030, 'recipient_not_on_whatsapp', 'fail'],
    [131026, 'recipient_undeliverable', 'fail'],
    [131050, 'recipient_opted_out', 'fail'],
    [131049, 'marketing_limit_per_user', 'fail'],
    [131066, 'template_error', 'fail'],
    [130472, 'experiment_holdout', 'fail'],
    [131042, 'payment_issue', 'suspend'],
    [141006, 'payment_issue', 'suspend'],
    [133010, 'phone_not_registered', 'suspend'],
    [141000, 'phone_not_registered', 'suspend'],
    [131045, 'phone_not_registered', 'suspend'],
    [130429, 'rate_limited', 'retry_later'],
    [131056, 'pair_rate_limited', 'retry_later'],
    [131053, 'media_error', 'retry'],
    [131051, 'unsupported_message', 'fail'],
    [131031, 'account_restricted', 'suspend'],
    [368, 'account_restricted', 'suspend'],
    [131048, 'rate_limited', 'retry_later'],
    [131057, 'service_unavailable', 'retry_later'],
    [131005, 'permission_missing', 'fail'],
    [33, 'number_not_in_account', 'suspend'],
    [131037, 'display_name_not_approved', 'suspend'],
    [131064, 'account_restricted', 'fail'],
    [130497, 'country_restricted', 'fail'],
    [130403, 'recipient_blocked', 'fail'],
    [131063, 'template_error', 'fail'],
    [131021, 'invalid_parameter', 'fail'],
    [131032, 'invalid_parameter', 'fail'],
    [131062, 'invalid_parameter', 'fail'],
    [135000, 'invalid_parameter', 'fail'],
    [133008, 'two_step_pin_mismatch', 'fail'],
    [133016, 'registration_limit', 'fail'],
    [131016, 'service_unavailable', 'retry'],
    [190, 'token_expired', 'reauthorize'],
    [102, 'token_expired', 'reauthorize'],
    [100, 'invalid_parameter', 'fail'],
    [10, 'permission_missing', 'fail'],
    [200, 'permission_missing', 'fail'],
    [299, 'permission_missing', 'fail'],
    [4, 'rate_limited', 'retry_later'],
    [80007, 'rate_limited', 'retry_later'],
    [2, 'service_unavailable', 'retry'],
    [551, 'recipient_unavailable', 'fail'],
    [136024, 'number_unreachable', 'fail'],
    [200000, 'number_not_in_account', 'fail'],
  ] as const)('maps code %i to %s (%s)', (code, reason, action) => {
    expect(classifyMetaError({ code })).toMatchObject({ reason, action })
  })

  it.each([
    [{ code: 10900 }, 'comment_already_replied'],
    [{ code: 10903, subcode: 1893062 }, 'comment_not_repliable'],
    [{ code: 100, subcode: 1893060 }, 'comment_not_found'],
  ])('knows why a private reply was refused: %o', (error, reason) => {
    expect(classifyMetaError(error, { channel: 'messenger', operation: 'send' })).toMatchObject({
      reason,
      action: 'fail',
    })
  })

  it('treats the template errors as a range, not single codes', () => {
    // 132016 is a template disabled for good: retrying it never works.
    for (const code of [132000, 132001, 132007, 132012, 132015, 132016, 132018]) {
      expect(classifyMetaError({ code })).toMatchObject({
        reason: 'template_error',
        action: 'fail',
      })
    }
    expect(classifyMetaError({ code: 132019 }).reason).toBe('unknown')
    expect(classifyMetaError({ code: 131999 }).reason).toBe('unknown')
  })

  it('reads code 0 as a dead token on WhatsApp only', () => {
    expect(classifyMetaError({ code: 0 }, { channel: 'whatsapp' })).toMatchObject({
      reason: 'token_expired',
      action: 'reauthorize',
    })
    expect(classifyMetaError({ code: 0 }, { channel: 'messenger' }).reason).toBe('unknown')
    expect(classifyMetaError({ code: 0 }).reason).toBe('unknown')
  })

  it.each([
    [2388362, 'display_name_in_review'],
    [136025, 'display_name_rejected'],
    [2388386, 'number_limit_reached'],
    [2388001, 'number_on_business_app'],
    [2388103, 'number_on_business_app'],
    [3095008, 'number_not_in_account'],
    [136026, 'verification_code_expired'],
    [2388091, 'number_unreachable'],
    [2388026, 'template_name_taken'],
    [2388024, 'template_name_taken'],
    [2534022, 'outside_window'],
    [2534015, 'invalid_parameter'],
    [2534014, 'recipient_unavailable'],
    [2018008, 'media_error'],
    [2018109, 'media_error'],
    [2018294, 'media_error'],
    [2534038, 'text_too_long'],
    [2534080, 'attachment_format'],
    [2018047, 'media_error'],
    [2018001, 'recipient_unavailable'],
    [133005, 'two_step_pin_mismatch'],
    [2593109, 'history_sharing_declined'],
  ] as const)('lets subcode %i win over the generic code 100 (%s)', (subcode, reason) => {
    expect(classifyMetaError({ code: 100, subcode }).reason).toBe(reason)
  })

  it('reads code 10 as the 24 hour window on Instagram and Messenger only', () => {
    expect(classifyMetaError({ code: 10 }, { channel: 'messenger' }).reason).toBe('outside_window')
    expect(classifyMetaError({ code: 10 }, { channel: 'instagram' }).reason).toBe('outside_window')
    expect(classifyMetaError({ code: 10 }, { channel: 'whatsapp' }).reason).toBe(
      'permission_missing',
    )
  })

  it.each([
    // The next message of a restricted account fails the same way, whoever it is for.
    [10, 1893063, 'account_restricted', 'suspend'],
    [100, 2534029, 'account_restricted', 'suspend'],
    [10, 2018300, 'thread_owned_by_other_app', 'fail'],
    [100, 2534037, 'thread_owned_by_other_app', 'fail'],
    [10, 2018108, 'recipient_unavailable', 'fail'],
    [10, 2534077, 'permission_missing', 'fail'],
    [100, 2534013, 'permission_missing', 'fail'],
    [10, 2534022, 'outside_window', 'fail'],
    [10, 2018278, 'outside_window', 'fail'],
    [10, 2018065, 'outside_window', 'fail'],
  ] as const)('tells a problem of the Page from the window: %i/%i is %s', (...row) => {
    const [code, subcode, reason, action] = row
    expect(classifyMetaError({ code, subcode }, { channel: 'messenger' })).toMatchObject({
      reason,
      action,
    })
  })

  it('reads 133015 according to the operation', () => {
    expect(classifyMetaError({ code: 133015 }, { operation: 'register' })).toMatchObject({
      reason: 'wait_before_register',
      action: 'retry_later',
    })
    expect(
      classifyMetaError({ code: 100, subcode: 133015 }, { operation: 'add_number' }).reason,
    ).toBe('number_in_other_account')
    expect(classifyMetaError({ code: 133015 }).reason).toBe('wait_before_register')
  })

  it('tells a token without access to the object (100/33) from a bad parameter', () => {
    expect(classifyMetaError({ code: 100, subcode: 33 }).reason).toBe('permission_missing')
  })

  it('blames the recipient only for what is about them', () => {
    expect(blamesRecipient({ code: 133010 })).toBe(false)
    expect(blamesRecipient({ code: 141000 })).toBe(false)
    expect(blamesRecipient({ code: 131042 })).toBe(false)
    // Meta held these two back. Neither is a reason to stop writing to that person.
    expect(blamesRecipient({ code: 131049 })).toBe(false)
    expect(blamesRecipient({ code: 130472 })).toBe(false)
    // These two are about the account: another one could write to the same person.
    expect(blamesRecipient({ code: 130403 })).toBe(false)
    expect(blamesRecipient({ code: 130497 })).toBe(false)
    expect(blamesRecipient({ code: 131026 })).toBe(true)
    expect(blamesRecipient({ code: 131050 })).toBe(true)
    expect(blamesRecipient({ code: 551 }, { channel: 'messenger' })).toBe(true)
  })

  it('falls back to the window wording when there is no code', () => {
    expect(classifyMetaError({ message: 'outside of allowed window: 24 hours' }).reason).toBe(
      'outside_window',
    )
    expect(classifyMetaError({ message: 'sent outside the 24-hour window' }).reason).toBe(
      'outside_window',
    )
  })

  it('retries what it does not know instead of dropping the message', () => {
    const fallback = { reason: 'unknown', action: 'retry', blame: 'unknown' }
    expect(classifyMetaError({ code: 987654 })).toMatchObject(fallback)
    expect(classifyMetaError({})).toMatchObject(fallback)
    expect(classifyMetaError(null)).toMatchObject(fallback)
    expect(classifyMetaError('boom')).toMatchObject(fallback)
    expect(classifyMetaError(undefined)).toMatchObject(fallback)
  })

  it('accepts GraphApiError, raw Graph error objects and webhook status errors', () => {
    const graph = toGraphApiError(400, {
      error: { code: 100, error_subcode: 2534038, message: 'too long' },
    })
    expect(classifyMetaError(graph, { channel: 'instagram' }).reason).toBe('text_too_long')
    expect(classifyMetaError({ code: '100', error_subcode: '2388026' }).reason).toBe(
      'template_name_taken',
    )
    expect(classifyMetaError({ code: 131047, title: 'Re-engagement message' }).reason).toBe(
      'outside_window',
    )
  })

  it('has a summary and a coherent action in every rule', () => {
    for (const rule of META_ERROR_CATALOGUE) {
      expect(rule.summary.length).toBeGreaterThan(10)
      expect(rule.code ?? rule.subcode ?? rule.either ?? rule.range).toBeDefined()
      if (rule.reason === 'token_expired') expect(rule.action).toBe('reauthorize')
      // Stopping a whole connection is only right when the sender is the problem.
      if (rule.action === 'suspend') expect(rule.blame).toBe('sender')
    }
    expect(RETRY_LATER_MIN_MS).toBe(900_000)
  })

  it('builds a short label for support', () => {
    expect(errorLabel({ code: 100, subcode: 2388026 })).toBe('Meta 100/2388026')
    expect(errorLabel({ code: 190 })).toBe('Meta 190')
    expect(errorLabel({})).toBeNull()
  })
})
