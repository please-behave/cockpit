import { html, nothing, type TemplateResult } from 'lit'
import type { ReleaseSummary } from '../api/client'
import type { CommitVerdict } from '../api/commit-verdict'
import { counted as unbroken } from '../line-breaks'
import { scoped } from '../scope'
import { releasePath } from './evidence-address'
import { blocksNothing, requirementTable } from './release-requirements'
import { commitPath } from './router'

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

const body = (
  verdict: CommitVerdict,
) => html`<p class="released">${sentence(verdict)}</p>
  ${verdict.sets?.length ? requirementTable(verdict.sets) : nothing}
  ${blocksNothing()}`

/**
 * Whether a release of the commit would be evidenced in full today. A recorded release has its
 * verdict on its own page, so one commit has one verdict.
 */
export function releasedToday(
  repository: string,
  verdict: CommitVerdict | undefined,
  built: readonly ReleaseSummary[] | undefined,
): TemplateResult {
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
    content = body(verdict)
  } else {
    content = html`<p>Whether this commit would be evidenced in full could not be read.</p>`
  }
  return html`<pb-widget id=${releasedTodayAnchor} heading="If released today">${content}</pb-widget>`
}
