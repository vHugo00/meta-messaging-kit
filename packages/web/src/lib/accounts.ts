import type { Channel, Connection } from './api.ts'

export const CHANNELS: readonly Channel[] = ['whatsapp', 'instagram', 'messenger']

/** How the line that joins an account to the page is drawn. It is cut where messages stop. */
export type Line = 'whole' | 'cut' | 'loose' | 'none'

export interface AccountState {
  label: string
  line: Line
  help: string | null
  action: {
    /** `check` asks Meta again. `reconnect` is a new login. */
    kind: 'check' | 'reconnect'
    label: string
    /** `false` when the solution is somewhere else, or when there is nothing to solve. */
    solves: boolean
  } | null
}

const CHECK = { kind: 'check', label: 'Check again', solves: false } as const
const RECONNECT = { kind: 'reconnect', label: 'Connect again', solves: false } as const

function blockedState(reason: string | null, channel: Channel): AccountState {
  const stopped = { label: 'Not sending', line: 'cut', action: CHECK } as const
  switch (reason) {
    case 'payment_issue':
      // Free form answers still go out while the monthly free messages last.
      return {
        ...stopped,
        label: 'Templates on hold',
        help: 'This WhatsApp account has no valid payment method. Answers still go out while the free messages of the month last. Fix it in WhatsApp Manager, Payment settings, and check again.',
      }
    case 'phone_not_registered':
      return {
        ...stopped,
        help: 'This number lost its registration for the API. Register it again. If that does not work, connect the number once more.',
        action: { kind: 'check', label: 'Register again', solves: true },
      }
    case 'account_restricted':
      return {
        ...stopped,
        help: 'Meta restricted this account. Meta Business Suite shows the reason and how to ask for a review. Check again when it is lifted.',
      }
    default:
      return {
        ...stopped,
        help: `Meta is refusing messages from this account. ${channel === 'whatsapp' ? 'WhatsApp Manager' : 'Meta Business Suite'} may show the reason. Check again when it is solved.`,
      }
  }
}

export function describeAccount(connection: Connection): AccountState {
  const { status, statusReason, channel } = connection
  switch (status) {
    case 'active':
      return { label: 'Connected', line: 'whole', help: null, action: null }
    case 'blocked':
      return blockedState(statusReason, channel)
    case 'needs_reauth':
      return {
        label: 'Needs a new login',
        line: 'loose',
        help: 'Facebook does not accept the login of this account anymore, so answers cannot go out.',
        action: { ...RECONNECT, solves: true },
      }
    case 'revoked':
      return {
        label: 'Access removed',
        line: 'none',
        help: 'Someone removed this app in their Facebook settings.',
        action: RECONNECT,
      }
    default:
      return {
        label: 'Disconnected',
        line: 'none',
        help:
          statusReason === 'disconnected_by_owner' || channel !== 'whatsapp'
            ? null
            : 'The access was removed on the WhatsApp side.',
        action: RECONNECT,
      }
  }
}

function isLive(connection: Connection): boolean {
  return describeAccount(connection).line !== 'none'
}

/** What a number that also lives on the phone has to say about the chats that were there. */
export function describePhone({ status, coexistence, history }: Connection): string | null {
  if (!coexistence || status === 'disconnected' || status === 'revoked') return null
  const progress = history?.progress ?? 0
  switch (history?.status) {
    case 'pending':
      return 'Also on the phone. Past chats were not requested yet. It is tried again on its own for 24 hours.'
    case 'requested':
      return progress > 0
        ? `Also on the phone. Importing past chats: ${progress}%.`
        : 'Also on the phone. Past chats show up as WhatsApp sends them.'
    case 'completed':
      return 'Also on the phone. The import of past chats is over.'
    case 'declined':
      return 'Also on the phone. Past chats were not shared, so only new ones are here.'
    case 'failed':
      return 'Also on the phone. Past chats could not be imported. To try again, disconnect in the WhatsApp Business app (Settings, Account, Business Platform) and connect once more.'
    default:
      return 'Also on the phone.'
  }
}

/** Whether the list can change without anyone touching the page. */
export function isImporting(connections: readonly Connection[]): boolean {
  return connections.some(
    (connection) =>
      isLive(connection) &&
      (connection.history?.status === 'pending' || connection.history?.status === 'requested'),
  )
}

/** The accounts of one channel, those that ended last. */
export function accountsOf(connections: readonly Connection[], channel: Channel): Connection[] {
  const own = connections.filter((connection) => connection.channel === channel)
  return [...own.filter(isLive), ...own.filter((connection) => !isLive(connection))]
}

/** The account where the line of the page ends: the last one still attached to it. */
export function lastOnTheLine(connections: readonly Connection[]): string | null {
  const shown = CHANNELS.flatMap((channel) => accountsOf(connections, channel))
  return shown.findLast(isLive)?.id ?? null
}

export function summarize(connections: readonly Connection[]): string {
  const live = connections.filter(isLive)
  const waiting = live.filter((connection) => connection.status !== 'active').length
  const accounts = live.length === 1 ? '1 account' : `${live.length} accounts`
  if (live.length === 0) return 'Nothing is connected yet.'
  if (waiting === 0) return `${accounts} connected.`
  const which = waiting === live.length ? accounts : `${waiting} of ${accounts}`
  return `${which} ${waiting === 1 ? 'needs' : 'need'} attention.`
}
