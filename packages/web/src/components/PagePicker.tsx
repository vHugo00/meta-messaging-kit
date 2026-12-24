import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ApiError,
  type ConnectPagesResult,
  connectPages,
  type GrantedPage,
  type LiveStatus,
  type PageChannel,
  type PageSelection,
  readPageSelection,
} from '../lib/api.ts'
import { afterFailure, initialChoice, pageTitle, sortedPages } from '../lib/choice.ts'
import { explainError, explainReason } from '../lib/messages.ts'
import { Button } from './Button.tsx'
import { type Notice, NoticeLine, type Trunk } from './ChannelBoard.tsx'

type Connected = ConnectPagesResult['connected']

interface PagePickerProps {
  selectionId: string
  /** From the address, to log in again when the selection is gone. */
  channel: PageChannel
  /** The browser is on its way to Facebook. */
  leaving: boolean
  onLogin: (channel: PageChannel) => void
  onLeave: (connected: Connected) => void
}

const NOUNS: Record<PageChannel, [one: string, many: string]> = {
  instagram: ['account', 'accounts'],
  messenger: ['Page', 'Pages'],
}

const STATUS_LABELS: Record<LiveStatus, string> = {
  active: 'Connected',
  blocked: 'Not sending',
  needs_reauth: 'Needs a new login',
}

const WITHOUT_LIST = {
  loading: 'Loading what you gave access to…',
  failed: 'The list did not load.',
  gone: 'This list is closed.',
}

export function PagePicker({ selectionId, channel, leaving, onLogin, onLeave }: PagePickerProps) {
  const [selection, setSelection] = useState<PageSelection | 'loading' | 'failed' | 'gone'>(
    'loading',
  )
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  const [notice, setNotice] = useState<Pick<Notice, 'tone' | 'text'> | null>(null)
  const [saving, setSaving] = useState(false)
  // Connected in an earlier try of this same choice.
  const connected = useRef<Connected>([])

  const load = useCallback(async () => {
    setNotice(null)
    setSelection('loading')
    try {
      const loaded = await readPageSelection(selectionId)
      setSelection(loaded)
      setChosen(initialChoice(loaded))
    } catch (error) {
      setSelection(isGone(error) ? 'gone' : 'failed')
      setNotice({ tone: 'bad', text: explainError(error) })
    }
  }, [selectionId])

  useEffect(() => {
    void load()
  }, [load])

  async function connect(shown: PageSelection) {
    setSaving(true)
    setNotice(null)
    try {
      const result = await connectPages(selectionId, [...chosen])
      connected.current = [...connected.current, ...result.connected]
      if (result.failed.length === 0) {
        onLeave(connected.current)
        return
      }
      const left = afterFailure(shown, result)
      setSelection(left.selection)
      setChosen(left.chosen)
      setFailures(left.failures)
      setNotice({ tone: 'bad', text: left.text })
    } catch (error) {
      if (isGone(error)) setSelection('gone')
      setNotice({ tone: 'bad', text: explainError(error) })
    }
    setSaving(false)
  }

  function toggle(id: string) {
    setChosen((before) => {
      const next = new Set(before)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  const back = (
    <Button kind="plain" onClick={() => onLeave(connected.current)}>
      Back to channels
    </Button>
  )

  if (typeof selection === 'string') {
    return (
      <div className="board">
        <div className="origin">
          <p role="status">{WITHOUT_LIST[selection]}</p>
          <NoticeLine notice={notice} />
        </div>
        <div className="picker-bar">
          {selection === 'failed' && (
            <Button kind="primary" onClick={() => void load()}>
              Try again
            </Button>
          )}
          {selection === 'gone' && (
            <Button kind="primary" unavailable={leaving} onClick={() => onLogin(channel)}>
              {leaving ? 'Opening Facebook…' : 'Log in again'}
            </Button>
          )}
          {back}
        </div>
      </div>
    )
  }

  const [one, many] = NOUNS[selection.channel]
  const count = chosen.size
  const noun = count === 1 ? one : many
  const pages = sortedPages(selection)
  const last = pages.findLastIndex((page) => chosen.has(page.id))
  return (
    <form
      className="board"
      aria-busy={saving}
      onSubmit={(event) => {
        event.preventDefault()
        if (!saving && count > 0) void connect(selection)
      }}
    >
      <div className="origin" data-trunk={count > 0 ? 'through' : 'none'}>
        <p role="status">{count === 0 ? 'Nothing chosen yet.' : `${count} ${noun} chosen.`}</p>
        <p className="origin-note">{`Open until ${timeOf(selection.expiresAt)}`}</p>
        <NoticeLine notice={notice} />
      </div>
      <fieldset className="options">
        <legend className="unseen">{`Choose the ${many} to connect`}</legend>
        {pages.map((page, index) => (
          <PageOption
            key={page.id}
            page={page}
            channel={selection.channel}
            trunk={index === last ? 'end' : index < last ? 'through' : 'none'}
            chosen={chosen.has(page.id)}
            failure={failures.get(page.id) ?? null}
            onToggle={() => {
              if (!saving) toggle(page.id)
            }}
          />
        ))}
      </fieldset>
      {!selection.complete && (
        <p className="picker-note">
          Facebook did not list everything this time, so something may be missing here. If so, log
          in again in a few minutes.
        </p>
      )}
      {selection.withoutAccess > 0 && (
        <p className="picker-note">
          {selection.withoutAccess === 1 ? '1 Page is' : `${selection.withoutAccess} Pages are`} not
          listed: you do not have a role that allows messaging there. An admin of the Page can
          connect it.
        </p>
      )}
      <div className="picker-bar">
        <button
          type="submit"
          className="button button-primary"
          aria-disabled={saving || count === 0}
        >
          {saving
            ? 'Connecting…'
            : count === 0
              ? 'Connect'
              : `Connect ${count} ${count === 1 ? one : many}`}
        </button>
        {back}
      </div>
    </form>
  )
}

function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'selection_not_found'
}

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
}

interface PageOptionProps {
  page: GrantedPage
  channel: PageChannel
  trunk: Trunk
  chosen: boolean
  failure: string | null
  onToggle: () => void
}

function PageOption({ page, channel, trunk, chosen, failure, onToggle }: PageOptionProps) {
  const { name, selectable, connectionStatus } = page
  return (
    <label className="row option" data-trunk={trunk} data-chosen={chosen} data-off={!selectable}>
      <input type="checkbox" checked={chosen} disabled={!selectable} onChange={onToggle} />
      <span className="row-name">{pageTitle(page, channel)}</span>
      {connectionStatus !== null && (
        <span className="chip" data-tone={connectionStatus === 'active' ? undefined : 'bad'}>
          {STATUS_LABELS[connectionStatus]}
        </span>
      )}
      {channel === 'instagram' && selectable && name !== null && (
        <span className="row-text">{`Page: ${name}`}</span>
      )}
      {!selectable && (
        <span className="row-text">No Instagram professional account is linked to this Page.</span>
      )}
      {failure !== null && (
        <span className="row-text" data-tone="bad">
          {explainReason(failure)}
        </span>
      )}
    </label>
  )
}
