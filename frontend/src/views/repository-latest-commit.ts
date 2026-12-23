import { html, type TemplateResult } from 'lit'
import type { ReleaseSummary } from '../api/client'
import { type CommitVerdict, getCommitVerdict } from '../api/commit-verdict'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { releasedTodayPath } from './commit-verdict'
import { countLabel } from './report-format'

export const latestCommitVerdict = (
  repository: string,
  commit: string,
  signal: AbortSignal,
) => getCommitVerdict(repository, commit, signal)

function short(verdict: CommitVerdict) {
  if (verdict.state === 'not_knowable') {
    return 'not knowable, no CI run recorded'
  }
  const { state, required, met, waived } = verdict
  if (required === 0) {
    return 'nothing required'
  }
  if (state === 'full') {
    return 'evidenced in full'
  }
  const unmet = required - met - waived
  return `not in full, ${counted(unmet, 'of')} ${countLabel(required, 'Rule Set', 'Rule Sets')} not met`
}

/** What a release of the newest known commit of the default branch would be today; nothing without a read. */
export function latestCommitFact(
  repository: string,
  commit: string,
  state: ReadState<CommitVerdict>,
  built: readonly ReleaseSummary[],
): TemplateResult | undefined {
  if (state.kind === 'idle') {
    return
  }
  const link = html`<a data-route href=${scoped(releasedTodayPath(repository, commit))}>${commit.slice(0, 7)}</a>`
  const release = built.find((candidate) => candidate.commit === commit)
  let result: unknown
  if (release) {
    result = `released as ${release.version}`
  } else if (state.kind === 'loading') {
    result = html`<span role="status">loading…</span>`
  } else if (state.kind === 'failed') {
    result = 'could not be read'
  } else {
    result = short(state.value)
  }
  return html`${link} ${result}`
}
