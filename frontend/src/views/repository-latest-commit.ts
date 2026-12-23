import { html, nothing, type TemplateResult } from 'lit'
import type { ReleaseSummary } from '../api/client'
import { type CommitVerdict, getCommitVerdict } from '../api/commit-verdict'
import type { ReadState } from '../keyed-read'
import { scoped } from '../scope'
import { releasedTodayPath } from './commit-verdict'

export const latestCommitVerdict = (
  repository: string,
  commit: string,
  signal: AbortSignal,
) => getCommitVerdict(repository, commit, signal)

function short(verdict: CommitVerdict) {
  if (verdict.state === 'not_knowable') {
    return 'not knowable, no CI run of it is recorded'
  }
  const { state, required, met, waived } = verdict
  if (required === 0) {
    return 'nothing is required of this repository'
  }
  if (state === 'full') {
    return 'would be evidenced in full today'
  }
  const unmet = required - met - waived
  return `would not be evidenced in full today, ${unmet} of ${required} required Rule Sets ${unmet === 1 ? 'is' : 'are'} not met`
}

/** Whether the newest known commit of the default branch could be released today. */
export function latestCommitLine(
  repository: string,
  commit: string,
  state: ReadState<CommitVerdict>,
  built: readonly ReleaseSummary[],
): TemplateResult | typeof nothing {
  if (state.kind === 'idle') {
    return nothing
  }
  const link = html`<a data-route href=${scoped(releasedTodayPath(repository, commit))}>${commit.slice(0, 7)}</a>`
  const release = built.find((candidate) => candidate.commit === commit)
  let result: unknown
  if (release) {
    result = `is released as ${release.version}`
  } else if (state.kind === 'loading') {
    result = html`<span role="status">is being checked…</span>`
  } else if (state.kind === 'failed') {
    result = 'could not be checked'
  } else {
    result = short(state.value)
  }
  return html`<p id="latest-commit">Latest commit ${link}: ${result}.</p>`
}
