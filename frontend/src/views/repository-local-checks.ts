import { html, type TemplateResult } from 'lit'
import { type HookCoverageReport, report } from '../api/client'
import type { ReadState } from '../keyed-read'
import { defaultPeriod } from '../period'
import { counted } from '../line-breaks'
import { wholePercent } from './local-check-numbers'
import { countLabel } from './report-format'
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

/** The page that says more about the local checks of a repository. */
export const localChecksLink = (repository: string) => ({
  href: localChecksPath({ repository }),
  label: 'Local checks of this repository',
})

/** The share of the checked commits with local runs before the push; nothing without a read. */
export function localChecksFact(
  state: ReadState<HookCoverageReport>,
): TemplateResult | undefined {
  if (state.kind === 'idle') {
    return
  }
  if (state.kind === 'loading') {
    return html`<span role="status">Loading…</span>`
  }
  if (state.kind === 'failed') {
    return html`Could not be read`
  }
  const { share, commits } = state.value
  return share === null
    ? html`No commit checked in ${counted(defaultPeriod, 'days')}`
    : html`${wholePercent(share)} of ${countLabel(commits, 'commit', 'commits')}, ${counted(defaultPeriod, 'days')}`
}
