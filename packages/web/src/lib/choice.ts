import type { ConnectPagesResult, GrantedPage, PageChannel, PageSelection } from './api.ts'
import { explain } from './messages.ts'

/** What the person recognizes: the Instagram username or the name of the Page. */
export function pageTitle(page: GrantedPage, channel: PageChannel): string {
  if (channel === 'instagram' && page.instagramUsername !== null) {
    return `@${page.instagramUsername}`
  }
  return page.name ?? page.id
}

/** Alphabetical, with what cannot be chosen at the end. An agency can have dozens. */
export function sortedPages({ pages, channel }: PageSelection): GrantedPage[] {
  return pages.toSorted(
    (a, b) =>
      Number(b.selectable) - Number(a.selectable) ||
      pageTitle(a, channel).localeCompare(pageTitle(b, channel), 'en'),
  )
}

/**
 * What starts selected: the accounts someone came back to reconnect, or the only one there is.
 * Anything else is for the person to choose.
 */
export function initialChoice({ pages }: PageSelection): Set<string> {
  const selectable = pages.filter((page) => page.selectable)
  const waiting = selectable.filter((page) => page.connectionStatus === 'needs_reauth')
  const chosen = selectable.length === 1 ? selectable : waiting
  return new Set(chosen.map((page) => page.id))
}

/** What is on the screen after a try in which something was refused: only that is left to do. */
export function afterFailure(selection: PageSelection, { connected, failed }: ConnectPagesResult) {
  const done = new Set(connected.map(({ pageId }) => pageId))
  return {
    selection: {
      ...selection,
      pages: selection.pages.map(
        (page): GrantedPage => (done.has(page.id) ? { ...page, connectionStatus: 'active' } : page),
      ),
    },
    chosen: new Set(failed.map(({ pageId }) => pageId)),
    /** Why each one was refused, by Page id. */
    failures: new Map(failed.map(({ pageId, reason }) => [pageId, reason])),
    text: failureSentence(connected.length, failed.length),
  }
}

function failureSentence(connected: number, failed: number): string {
  if (connected > 0) return `${connected} connected, ${failed} not. The reasons are below.`
  if (failed === 1) return explain('subscription_failed')
  return 'None of them could be connected. The reasons are below.'
}

export function connectedSentence(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names
  return `${new Intl.ListFormat('en').format(shown)} ${names.length === 1 ? 'is' : 'are'} connected.`
}
