import { html, nothing, type TemplateResult } from 'lit'
import { type HookCoverageReport, report } from '../api/client'
import type { ReadState } from '../keyed-read'
import { defaultPeriod } from '../period'
import { scoped } from '../scope'
import { localRunShare } from './local-check-numbers'
import { periodQuery } from './overview-trend'
import { localChecksPath } from './router'

const coverageQuery = (repository: string) =>
  periodQuery(`${new URLSearchParams({ repository })}`, defaultPeriod).params

/** Names the read of a repository today, so that it runs again on another day. */
export const localCoverageKey = (repository: string) =>
  `${coverageQuery(repository)}`

export async function readLocalCoverage(
  repository: string,
  signal: AbortSignal,
): Promise<HookCoverageReport> {
  return await report('hook-coverage', coverageQuery(repository), signal)
}

function sentence(
  state: Exclude<ReadState<HookCoverageReport>, { kind: 'idle' }>,
): TemplateResult {
  if (state.kind === 'loading') {
    return html`<span role="status">Loading the local checks…</span>`
  }
  if (state.kind === 'failed') {
    return html`The local checks could not be read.`
  }
  const share = localRunShare(state.value, defaultPeriod)
  return share === undefined
    ? html`<span class="muted">No commit was checked in the last ${defaultPeriod}\u00a0days.</span>`
    : html`${share}.`
}

/** Whether local checks run before a push here, with the page that says more; nothing without a read. */
export function localChecksLine(
  repository: string,
  state: ReadState<HookCoverageReport>,
) {
  return state.kind === 'idle'
    ? nothing
    : html`<p id="local-checks">${sentence(state)}
        <a data-route href=${scoped(localChecksPath({ repository }))}>Local checks of this repository</a></p>`
}
