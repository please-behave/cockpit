import type {
  HookCoverageReport,
  HookFrictionPoint,
  HookFrictionReport,
} from '../api/client'
import type { RankedItem } from '../charts'
import { versionedName } from '../components/pb-rule-set-chip'
import type { PeriodDays } from '../period'
import { countLabel, rankingLimit } from './report-format'
import { rulePath } from './router'

/** A share as a whole percentage. */
export const wholePercent = (share: number) =>
  `${Math.round(share * 100)}\u00a0%`

/** The share of the checked commits with local runs as a clause, or `undefined` without a checked commit. */
export function localRunShare(
  { commits, share }: Pick<HookCoverageReport, 'commits' | 'share'>,
  period: PeriodDays,
): string | undefined {
  return share === null
    ? undefined
    : `${wholePercent(share)} of the ${countLabel(commits, 'commit', 'commits')} checked in the last ${period}\u00a0days had local runs before the push`
}

/** Runs per commit that had runs, over the execution points of a day, or `null` on a day without runs. */
export function meanRuns(
  points: readonly HookFrictionPoint[],
  decimals = 2,
): number | null {
  const commits = points.reduce(
    (sum, point) => sum + point.commits_with_runs,
    0,
  )
  const runs = points.reduce((sum, point) => sum + point.runs, 0)
  const scale = 10 ** decimals
  return commits === 0 ? null : Math.round((runs / commits) * scale) / scale
}

/** The rule versions with the most runs not passed, each linking its rule page where the rule is known. */
export function failingRules(rules: HookFrictionReport['rules']): RankedItem[] {
  return rules.entries.slice(0, rankingLimit).map((entry) => ({
    key: JSON.stringify([entry.rule, entry.execution_point]),
    label: `${versionedName(entry.rule.id, entry.rule.version)} (${entry.execution_point})`,
    ...(entry.rule.source
      ? { href: rulePath(entry.rule, entry.rule.version) }
      : {}),
    value: entry.runs_not_passed,
  }))
}
