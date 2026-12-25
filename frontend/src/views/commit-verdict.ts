import { html, nothing, type TemplateResult } from 'lit'
import type { ReleaseSummary } from '../api/client'
import type { CommitVerdict } from '../api/commit-verdict'
import { reportDateMarkup } from '../components/pb-date'
import { counted as unbroken, versionedMarkup } from '../line-breaks'
import { compareUrl } from '../commit-link'
import '../components/pb-external-link'
import { scoped } from '../scope'
import { releasePath } from './evidence-address'
import { requirementTable } from './release-requirements'
import type { VisibleRepositories } from './policy-source'
import { commitPath, ruleSetPath } from './router'
import { withoutCiRun } from './without-ci-run'

/** The place of the block on the commit page. */
const releasedTodayAnchor = 'released-today'

export const releasedTodayPath = (repository: string, commit: string) =>
  `${commitPath(repository, commit)}#${releasedTodayAnchor}`

const ruleSets = (count: number) =>
  unbroken(
    count,
    count === 1 ? 'required Rule Set is' : 'required Rule Sets are',
  )

function sentence(verdict: CommitVerdict): TemplateResult {
  if (verdict.state === 'not_knowable') {
    return html`Not knowable: no CI run of this commit is recorded.`
  }
  const { state, required, met, waived } = verdict
  if (required === 0) {
    return html`Nothing is required of this repository.`
  }
  if (state === 'not_full') {
    const unmet = required - met - waived
    return html`Not evidenced in full: ${unmet} of ${unbroken(required, 'required Rule Sets')}
      ${unmet === 1 ? 'is' : 'are'} not met${waived > 0 ? html`; ${waived} ${waived === 1 ? 'is' : 'are'} waived` : nothing}.`
  }
  return html`Evidenced in full: ${required === 1 ? 'the' : 'all'} ${ruleSets(required)} met
    by the CI run of this commit${waived > 0 ? html`, ${waived} of them by a waiver` : nothing}.`
}

/** What changes next for the repository and whether this commit would then still be evidenced in full. */
function nextChange({ next }: CommitVerdict) {
  if (!next) {
    return nothing
  }
  const changes = next.changes.map(
    ({ kind, set, minimum_version: version }, index) => {
      const name = html`<a data-route href=${scoped(ruleSetPath(set))}>${versionedMarkup(set.id, version)}</a>`
      return html`${index > 0 ? ', ' : ''}${kind === 'stage' ? html`${name} starts` : html`the waiver for ${name} ends`}`
    },
  )
  return html`<p class="next">Next change ${reportDateMarkup(next.date)}: ${changes}.
    This commit would then ${next.state === 'full' ? '' : 'not '}be evidenced in full.</p>`
}

const body = (
  verdict: CommitVerdict,
  visible: VisibleRepositories,
) => html`<p class="released">${sentence(verdict)}</p>
  ${nextChange(verdict)}
  ${verdict.state === 'not_knowable' ? withoutCiRun(true) : nothing}
  ${verdict.sets?.length ? requirementTable(verdict.sets, visible) : nothing}`

/** The latest release and the comparison of its code with the commit, which is not released. */
function sinceRelease(
  repository: string,
  commit: string,
  latest: ReleaseSummary | undefined,
) {
  if (!latest) {
    return nothing
  }
  const href = compareUrl(repository, latest.commit, commit)
  const label = `Compare ${latest.version}…${commit.slice(0, 7)}`
  return html`<p class="latest">Latest release:
    <a data-route href=${scoped(releasePath(repository, latest.version))}>${latest.version}</a>${
      href
        ? html` · <pb-external-link .href=${href} .text=${label} .description=${label}></pb-external-link>`
        : nothing
    }</p>`
}

/**
 * Whether a release of the commit would be evidenced in full today. A recorded release has its
 * verdict on its own page, so one commit has one verdict.
 */
export function releasedToday(
  repository: string,
  commit: string,
  verdict: CommitVerdict | undefined,
  history: readonly ReleaseSummary[] | undefined,
  visible: VisibleRepositories,
): TemplateResult {
  const built = history?.filter((release) => release.commit === commit)
  let content: TemplateResult
  if (!built) {
    content = html`<p>Whether a release of this commit is recorded could not be read.</p>`
  } else if (built.length > 0) {
    content = html`${built.map(
      ({ version }) =>
        html`<p class="released">This commit is released as
          <a data-route href=${scoped(releasePath(repository, version))}>${version}</a>. The page of the release states its verdict.</p>`,
    )}`
  } else if (verdict) {
    content = body(verdict, visible)
  } else {
    content = html`<p>Whether this commit would be evidenced in full could not be read.</p>`
  }
  return html`<pb-widget id=${releasedTodayAnchor} heading="If released today">${content}
    ${built?.length === 0 ? sinceRelease(repository, commit, history?.[0]) : nothing}</pb-widget>`
}
