import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from './components/Button.tsx'
import {
  type Busy,
  ChannelBoard,
  type Notice,
  NoticeLine,
  type SignupReadiness,
} from './components/ChannelBoard.tsx'
import { PagePicker } from './components/PagePicker.tsx'
import { isImporting, lastOnTheLine, summarize } from './lib/accounts.ts'
import {
  type Channel,
  type Connection,
  type ConnectPagesResult,
  checkConnection,
  completeWhatsAppSignup,
  listConnections,
  type PageChannel,
  startPageLogin,
} from './lib/api.ts'
import { connectedSentence } from './lib/choice.ts'
import type { SignupConfig } from './lib/config.ts'
import { watchFacebookSdk } from './lib/fbSdk.ts'
import type { LoginReturn } from './lib/loginReturn.ts'
import { explain, explainError } from './lib/messages.ts'
import { type NumberHome, runEmbeddedSignup } from './lib/signup.ts'

const IMPORT_POLL_MS = 15_000

interface AppProps {
  /** `null` when the page was not configured for Embedded Signup. */
  signupConfig: SignupConfig | null
  loginReturn: LoginReturn | null
}

export function App({ signupConfig, loginReturn }: AppProps) {
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [signup, setSignup] = useState<SignupReadiness>(
    signupConfig === null ? null : { status: 'loading' },
  )
  const [choice, setChoice] = useState(loginReturn?.kind === 'choose' ? loginReturn : null)
  const [notice, setNotice] = useState<Notice | null>(
    loginReturn?.kind === 'failed'
      ? { channel: loginReturn.channel, tone: 'bad', text: explain(loginReturn.code) }
      : null,
  )
  const [busy, setBusy] = useState<Busy | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const attempt = useRef<AbortController | null>(null)
  const title = useRef<HTMLHeadingElement>(null)

  const refresh = useCallback(async () => {
    try {
      setConnections(await listConnections())
      setLoadError(null)
    } catch (error) {
      setLoadError(explainError(error))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (signupConfig === null) return
    return watchFacebookSdk(signupConfig.appId, signupConfig.version, setSignup)
  }, [signupConfig])

  useEffect(() => {
    // Coming back from Facebook with the browser's own button restores the page exactly as it
    // was left: waiting for something that will not happen anymore.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      attempt.current?.abort()
      setBusy(null)
      void refresh()
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [refresh])

  const importing = connections !== null && isImporting(connections)
  useEffect(() => {
    if (!importing) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, IMPORT_POLL_MS)
    return () => clearInterval(timer)
  }, [importing, refresh])

  function begin(next: Busy) {
    setNotice(null)
    setBusy(next)
  }

  function end(channel: Channel, tone: Notice['tone'], text: string) {
    setNotice({ channel, tone, text })
    setBusy(null)
  }

  async function connectWhatsApp(home: NumberHome) {
    if (signupConfig === null || signup?.status !== 'ready') return
    attempt.current = new AbortController()
    // Nothing may be awaited before this line: the browser only allows a popup from a click.
    const answer = runEmbeddedSignup(
      signup.sdk,
      signupConfig.configId,
      attempt.current.signal,
      home,
    )
    begin({ kind: 'popup' })
    const outcome = await answer
    if (outcome.kind === 'abandoned') return
    if (outcome.kind === 'failed') return end('whatsapp', 'bad', explain(outcome.code))
    setBusy({ kind: 'saving' })
    try {
      const { code, wabaId, phoneNumberId } = outcome
      const connection = await completeWhatsAppSignup({ code, wabaId, phoneNumberId })
      setFresh(new Set([connection.id]))
      await refresh()
      end(
        'whatsapp',
        'good',
        `${connection.displayName ?? 'The number'} is connected.${connection.coexistence ? ' Keep using the WhatsApp Business app: about 14 days without opening it end the connection.' : ''} Templates also need a payment method on the account: add one in WhatsApp Manager, Payment settings.`,
      )
    } catch (error) {
      end('whatsapp', 'bad', explainError(error))
    }
  }

  function cancelSignup() {
    attempt.current?.abort()
    end('whatsapp', 'good', explain('signup_given_up'))
  }

  async function logIn(channel: PageChannel) {
    begin({ kind: 'leaving', channel })
    try {
      window.location.assign(await startPageLogin(channel))
    } catch (error) {
      closeChoice()
      end(channel, 'bad', explainError(error))
    }
  }

  async function check(account: Connection) {
    const name = account.displayName ?? 'The account'
    begin({ kind: 'checking', id: account.id })
    try {
      const { status } = await checkConnection(account.id)
      await refresh()
      if (status === 'active') end(account.channel, 'good', `${name} can send messages again.`)
      else if (status === 'blocked') {
        end(account.channel, 'bad', `Meta still refuses messages from ${name}.`)
      } else end(account.channel, 'bad', `${name} needs a new login.`)
    } catch (error) {
      await refresh()
      end(account.channel, 'bad', explainError(error))
    }
  }

  /** The choice lives in the address, so reloading the page does not lose it. */
  function closeChoice() {
    window.history.replaceState(null, '', window.location.pathname)
    setChoice(null)
  }

  function leaveChoice(connected: ConnectPagesResult['connected']) {
    const channel = choice?.channel ?? null
    closeChoice()
    setFresh(new Set(connected.map(({ id }) => id)))
    if (connected.length > 0) {
      const names = connected.map(({ displayName, pageId }) => displayName ?? pageId)
      setNotice({ channel, tone: 'good', text: connectedSentence(names) })
    }
    void refresh()
    title.current?.focus()
  }

  if (choice !== null) {
    const instagram = choice.channel === 'instagram'
    return (
      <main className="page">
        <h1 ref={title} tabIndex={-1}>
          {instagram ? 'Choose the Instagram accounts' : 'Choose the Pages for Messenger'}
        </h1>
        <p className="lead">
          {`You gave this app access on Facebook. Only the ${instagram ? 'accounts' : 'Pages'} you choose here are connected.`}
        </p>
        <PagePicker
          selectionId={choice.selectionId}
          channel={choice.channel}
          leaving={busy?.kind === 'leaving'}
          onLogin={(channel) => void logIn(channel)}
          onLeave={leaveChoice}
        />
      </main>
    )
  }

  const wired = connections !== null && lastOnTheLine(connections) !== null
  return (
    <main className="page">
      <h1 ref={title} tabIndex={-1}>
        Connect your channels
      </h1>
      <p className="lead">
        Link a WhatsApp number, an Instagram account or a Facebook Page. Messages from all of them
        arrive in one place.
      </p>
      <div className="board">
        <div className="origin" data-trunk={wired ? 'through' : 'none'}>
          <p role="status">
            {loadError ?? (connections === null ? 'Loading the accounts…' : summarize(connections))}
          </p>
          {loadError !== null && (
            <div className="origin-action">
              <Button onClick={() => void refresh()}>Try again</Button>
            </div>
          )}
          <NoticeLine notice={notice?.channel === null ? notice : null} />
        </div>
        {connections !== null && (
          <ChannelBoard
            connections={connections}
            signup={signup}
            busy={busy}
            notice={notice}
            fresh={fresh}
            actions={{
              connectWhatsApp: (home) => void connectWhatsApp(home),
              logIn: (channel) => void logIn(channel),
              cancelSignup,
              check: (account) => void check(account),
              reload: () => window.location.reload(),
            }}
          />
        )}
      </div>
    </main>
  )
}
