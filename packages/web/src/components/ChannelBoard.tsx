import { accountsOf, CHANNELS, describeAccount, type Line, lastOnTheLine } from '../lib/accounts.ts'
import type { Channel, Connection, PageChannel } from '../lib/api.ts'
import type { SdkState } from '../lib/fbSdk.ts'
import { CHANNEL_NAMES, explain } from '../lib/messages.ts'
import { Button } from './Button.tsx'

export interface Notice {
  /** `null` when it is not about one channel. */
  channel: Channel | null
  tone: 'good' | 'bad'
  text: string
}

export type Busy =
  | { kind: 'popup' | 'saving' }
  | { kind: 'leaving'; channel: PageChannel }
  | { kind: 'checking'; id: string }

/** `null` when the page was not configured for Embedded Signup. */
export type SignupReadiness = SdkState | null

export interface BoardActions {
  connect: (channel: Channel) => void
  cancelSignup: () => void
  check: (connection: Connection) => void
  reload: () => void
}

interface BoardProps {
  connections: readonly Connection[]
  signup: SignupReadiness
  busy: Busy | null
  notice: Notice | null
  /** Just connected: their line is drawn in front of the person. */
  fresh: ReadonlySet<string>
  actions: BoardActions
}

const EMPTY_HINTS: Record<Channel, string> = {
  whatsapp: 'A Facebook window opens to choose or create the WhatsApp Business account and number.',
  instagram: 'You log in on Facebook and choose professional accounts linked to a Page.',
  messenger: 'You log in on Facebook and choose the Pages.',
}

const ANOTHER: Record<Channel, string> = {
  whatsapp: 'Connect another number',
  instagram: 'Connect another account',
  messenger: 'Connect another Page',
}

export function ChannelBoard(props: BoardProps) {
  const end = lastOnTheLine(props.connections)
  const endChannel = props.connections.find(({ id }) => id === end)?.channel
  return CHANNELS.map((channel, index) => (
    <ChannelSection
      key={channel}
      {...props}
      channel={channel}
      end={end}
      trunk={
        endChannel === undefined || index > CHANNELS.indexOf(endChannel)
          ? 'none'
          : channel === endChannel
            ? 'end'
            : 'through'
      }
    />
  ))
}

/** Whether the line goes past something, ends in it or does not reach it. */
export type Trunk = 'through' | 'end' | 'none'

interface SectionProps extends BoardProps {
  channel: Channel
  end: string | null
  trunk: Trunk
}

function ChannelSection(props: SectionProps) {
  const { channel, connections, signup, busy, notice, fresh, end, trunk, actions } = props
  const accounts = accountsOf(connections, channel)
  const titleId = `${channel}-title`
  const last = accounts.findIndex(({ id }) => id === end)
  const trunkOf = (index: number): Trunk => {
    if (trunk !== 'end') return trunk
    if (index === last) return 'end'
    return index < last ? 'through' : 'none'
  }
  return (
    <section className="channel" aria-labelledby={titleId} data-trunk={trunk}>
      <div className="channel-top">
        <h2 id={titleId}>{CHANNEL_NAMES[channel]}</h2>
        {accounts.length === 0 && <p className="hint">{EMPTY_HINTS[channel]}</p>}
        <div className="channel-actions">
          {channel === 'whatsapp' ? (
            <WhatsAppButtons connected={accounts.length > 0} {...{ signup, busy, actions }} />
          ) : (
            <Button
              kind={accounts.length > 0 ? 'quiet' : 'primary'}
              unavailable={busy !== null}
              onClick={() => actions.connect(channel)}
            >
              {busy?.kind === 'leaving' && busy.channel === channel
                ? 'Opening Facebook…'
                : accounts.length > 0
                  ? ANOTHER[channel]
                  : `Connect ${CHANNEL_NAMES[channel]}`}
            </Button>
          )}
        </div>
        <NoticeLine notice={sectionNotice(channel, signup, busy, notice)} />
      </div>
      {accounts.length > 0 && (
        <ul className="accounts">
          {accounts.map((account, index) => (
            <AccountRow
              key={account.id}
              account={account}
              trunk={trunkOf(index)}
              fresh={fresh.has(account.id)}
              busy={busy}
              signup={signup}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function sectionNotice(
  channel: Channel,
  signup: SignupReadiness,
  busy: Busy | null,
  notice: Notice | null,
): Pick<Notice, 'tone' | 'text'> | null {
  if (channel === 'whatsapp') {
    if (busy?.kind === 'popup') {
      return {
        tone: 'good',
        text: 'Finish in the Facebook window. If none opened, the browser blocked it: allow popups for this page, cancel and try again.',
      }
    }
    if (signup === null) return { tone: 'bad', text: explain('not_configured') }
    if (signup.status === 'failed') return { tone: 'bad', text: explain(signup.code) }
  }
  return notice?.channel === channel ? notice : null
}

interface WhatsAppButtonsProps {
  connected: boolean
  signup: SignupReadiness
  busy: Busy | null
  actions: BoardActions
}

function WhatsAppButtons({ connected, signup, busy, actions }: WhatsAppButtonsProps) {
  if (signup?.status === 'failed') return <Button onClick={actions.reload}>Reload the page</Button>
  const waiting = busy?.kind === 'popup'
  return (
    <>
      {waiting && (
        <Button kind="plain" onClick={actions.cancelSignup}>
          Cancel
        </Button>
      )}
      <Button
        kind={connected ? 'quiet' : 'primary'}
        unavailable={busy !== null || signup?.status !== 'ready'}
        onClick={() => actions.connect('whatsapp')}
      >
        {waiting
          ? 'Waiting for Facebook…'
          : busy?.kind === 'saving'
            ? 'Connecting…'
            : signup?.status === 'loading'
              ? 'Loading…'
              : connected
                ? ANOTHER.whatsapp
                : 'Connect WhatsApp'}
      </Button>
    </>
  )
}

interface RowProps {
  account: Connection
  trunk: Trunk
  fresh: boolean
  busy: Busy | null
  signup: SignupReadiness
  actions: BoardActions
}

function AccountRow({ account, trunk, fresh, busy, signup, actions }: RowProps) {
  const { label, line, help, action } = describeAccount(account)
  const checking = busy?.kind === 'checking' && busy.id === account.id
  const signupNotReady = account.channel === 'whatsapp' && signup?.status !== 'ready'
  return (
    <li className="row" data-trunk={trunk} data-off={line === 'none'} data-fresh={fresh}>
      <Branch line={line} />
      <p className="row-name">{account.displayName ?? account.externalAccountId}</p>
      {account.displayName !== null && (
        <p className="row-id">
          <span className="unseen">ID </span>
          {account.externalAccountId}
        </p>
      )}
      <p className="chip" data-tone={line === 'cut' || line === 'loose' ? 'bad' : undefined}>
        {label}
      </p>
      {help !== null && <p className="row-text">{help}</p>}
      {action !== null && (
        <div className="row-action">
          <Button
            kind={action.solves ? 'primary' : 'quiet'}
            unavailable={busy !== null || (action.kind === 'reconnect' && signupNotReady)}
            onClick={() =>
              action.kind === 'check' ? actions.check(account) : actions.connect(account.channel)
            }
          >
            {checking ? 'Asking Meta…' : action.label}
          </Button>
        </div>
      )}
    </li>
  )
}

/** The piece of line between the page and one account. The text next to it says the same. */
function Branch({ line }: { line: Line }) {
  return (
    <svg
      className="branch"
      data-line={line}
      viewBox="0 0 40 16"
      width="40"
      height="16"
      aria-hidden="true"
    >
      {line === 'whole' && <path className="wire" d="M0 8H28" />}
      {line === 'loose' && <path className="wire" d="M0 8H28" strokeDasharray="2 5" />}
      {line === 'cut' && (
        <>
          <path className="wire" d="M0 8H9" />
          <path className="stop" d="M11 2V14M19 2V14M21 8H28" />
        </>
      )}
      <circle className="node" cx="33" cy="8" r="5" />
    </svg>
  )
}

export function NoticeLine({ notice }: { notice: Pick<Notice, 'tone' | 'text'> | null }) {
  // Always on the page: a live region that shows up together with its text is not announced.
  return (
    <p className="notice" data-tone={notice?.tone} role="status">
      {notice?.text}
    </p>
  )
}
