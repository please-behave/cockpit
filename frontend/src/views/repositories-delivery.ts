import { html, nothing, type TemplateResult } from 'lit'
import type { ReleaseVerdict, RepositoryOverviewEntry } from '../api/client'
import '../components/pb-relative-time'
import '../components/pb-tooltip'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { releasedTodayPath } from './commit-verdict'
import { releasePath } from './evidence-address'
import { routePatterns } from './router'

export const noneYet = html`<span class="muted">none yet</span>`

/** A link of a row; plain text where the name of the repository, and so the address, leads to another one. */
export function entryLink(
  { repository_id: identity }: RepositoryOverviewEntry,
  path: string,
  content: unknown,
  label?: string,
) {
  return identity === undefined
    ? html`<a data-route aria-label=${label ?? nothing} href=${scoped(path)}>${content}</a>`
    : html`<span>${content}</span>`
}

function stamp(value: TemplateResult, receivedAt: string) {
  return html`<span class="stamp"><span class="stamp-value">${value}</span><span class="muted">· <pb-relative-time .value=${receivedAt}></pb-relative-time></span></span>`
}

export function releaseCell(entry: RepositoryOverviewEntry) {
  const { repository, repository_id: identity, latest_release: release } = entry
  return release
    ? stamp(
        html`<pb-tooltip text-value ?external-trigger=${identity === undefined} .description=${release.version}>
          ${entryLink(entry, releasePath(repository, release.version), release.version)}
        </pb-tooltip>`,
        release.received_at,
      )
    : noneYet
}

export function deploymentCell({
  latest_deployment: deployment,
}: RepositoryOverviewEntry) {
  if (!deployment) {
    return noneYet
  }
  const target = `${deployment.owner}/${deployment.name}`
  return stamp(
    html`<pb-tooltip text-value .description=${target}><span>${deployment.name}</span></pb-tooltip>`,
    deployment.received_at,
  )
}

/** What a release of the latest commit would be today, as the address filters it. */
export const commitLabels = {
  full: 'evidenced in full',
  'not-full': 'not in full',
  unknown: 'without a CI run',
  released: 'already released',
}

export type CommitResult = keyof typeof commitLabels

const results = {
  full: 'full',
  not_full: 'not-full',
  not_knowable: 'unknown',
} as const satisfies Record<ReleaseVerdict['state'], CommitResult>

/** Nothing for a repository without a known commit or before its verdict is read. */
export function commitResult({
  head,
  latest_release: release,
}: RepositoryOverviewEntry): CommitResult | undefined {
  if (!head) {
    return
  }
  // The page of a release states the verdict of its commit, so the list gives no second one.
  if (release?.commit === head.commit) {
    return 'released'
  }
  return head.verdict && results[head.verdict.state]
}

/** From the most requirements not met to none, for the order; repositories without an answer last. */
export function commitRank(entry: RepositoryOverviewEntry): number {
  const verdict = entry.head?.verdict
  switch (commitResult(entry)) {
    case 'not-full':
      return verdict?.required
        ? verdict.met + verdict.waived - verdict.required
        : 0
    case 'unknown':
      return 1
    case 'full':
      return 2
    case 'released':
      return 3
    default:
      return 4
  }
}

function verdictText(verdict: ReleaseVerdict) {
  if (verdict.state === 'not_knowable') {
    return html`<span class="muted">no CI run</span>`
  }
  const { required, met, waived } = verdict
  return required === 0
    ? html`<span class="muted">nothing required</span>`
    : html`${counted(met, `of ${required} met`)}${waived > 0 ? html`<span class="muted">, ${counted(waived, 'waived')}</span>` : nothing}`
}

/** The latest known commit, linked to what its release would be today, with the required Rule Sets it meets. */
export function commitCell(entry: RepositoryOverviewEntry) {
  const { repository, head, latest_release: release } = entry
  if (!head) {
    return html`<span class="muted">no commit observed</span>`
  }
  const answer =
    commitResult(entry) === 'released'
      ? html`<span class="muted">released as ${release?.version}</span>`
      : head.verdict && verdictText(head.verdict)
  return html`${entryLink(entry, releasedTodayPath(repository, head.commit), html`<code>${head.commit.slice(0, 7)}</code>`)}${answer ? html` ${answer}` : nothing}`
}

function countLink(search: string, result: CommitResult, count: number) {
  const params = new URLSearchParams(search)
  params.set('commit', result)
  const text = counted(count, commitLabels[result])
  return count === 0
    ? html`<span class="muted">${text}</span>`
    : html`<a data-route href=${scoped(`${routePatterns.repositories}?${params}`)}>${text}</a>`
}

/** How many repositories could release their latest commit in full today, each count a link to exactly these. */
export function commitCounts(
  entries: readonly RepositoryOverviewEntry[],
  state: ReadState<unknown>['kind'],
  search: string,
) {
  let content: unknown = html`<span role="status">loading…</span>`
  if (state === 'failed') {
    content = 'could not be read'
  } else if (state === 'loaded') {
    const found = entries.map(commitResult)
    content = (Object.keys(commitLabels) as CommitResult[]).map(
      (result, index) =>
        html`${index > 0 ? ' · ' : ''}${countLink(search, result, found.filter((other) => other === result).length)}`,
    )
  }
  return html`<p id="latest-commits">Latest commits, if released today: ${content}</p>`
}
