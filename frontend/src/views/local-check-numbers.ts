import type { HookFrictionPoint, HookFrictionReport } from '../api/client'
import type { RankedItem } from '../charts'
import { versionedName } from '../components/pb-rule-set-chip'
import { rankingLimit } from './report-format'
import { rulePath } from './router'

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
