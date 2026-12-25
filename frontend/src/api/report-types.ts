import type { PolicyState, RuleIdentity } from './client'

/** A rule version as the rule metadata of a result names it; `source`, `path` and `version` are empty without metadata. */
interface ReportedRule extends RuleIdentity {
  version: string
}

/** The most entries of a ranking; `total` states how many there are. */
interface Ranking<Entry> {
  total: number
  entries: Entry[]
}

interface RuleEffectivenessEntry {
  rule: ReportedRule
  execution_point: string
  /** Every result, also those that are NOT_RUN. */
  runs: number
  /** The runs that are NOT_RUN results, the rule did not run. */
  not_run?: number
}

export interface RuleEffectivenessReport {
  repositories: number
  /** The day of the earliest first run of a rule in the repositories in scope. */
  recorded_since?: string | null
  failed: Ranking<
    RuleEffectivenessEntry & {
      failures: number
      /** The failures that are ERROR results, the rule could not run. */
      errors?: number
      failure_rate: number
      last_failure: string
    }
  >
  never_failed: Ranking<RuleEffectivenessEntry>
  /** The days of the one rule version at one execution point that the request selected. */
  series: {
    rule: ReportedRule
    execution_point: string
    days: {
      date: string
      runs: number
      not_run?: number
      failures: number
      errors?: number
    }[]
  } | null
}

export interface HookFrictionPoint {
  execution_point: string
  commits_with_runs: number
  commits_with_repeats: number
  runs: number
  runs_not_passed: number
  mean_runs: number
  repeat_share: number
}

export interface HookFrictionReport {
  repositories: number
  recorded_since?: string | null
  commits: number
  points: HookFrictionPoint[]
  days: { date: string; commits: number; points: HookFrictionPoint[] }[]
  rules: Ranking<{
    rule: ReportedRule
    execution_point: string
    runs_not_passed: number
    commits: number
  }>
}

interface HookCoverageCount {
  commits: number
  covered: number
  share: number
}

export interface HookCoverageReport {
  repositories: number
  recorded_since?: string | null
  commits: number
  covered: number
  share: number | null
  days: {
    date: string
    commits: number
    covered: number
    share: number | null
  }[]
  by_repository: Ranking<HookCoverageCount & { repository: string }>
  by_sender: Ranking<
    HookCoverageCount & {
      repository: string
      sender: string
      agent: string | null
    }
  >
}

export type Exemption =
  | {
      kind: 'lenient' | 'ignored'
      repository: string
      start: string
      end: string | null
      note: string
      actor: string
      actor_name: string
    }
  | {
      kind: 'waived'
      repository: string
      set: RuleIdentity
      start: string
      end: string | null
      history_start: boolean
      waiver: {
        reason: string
        expires: string
        policy: PolicyState
        sender: string
      } | null
    }

export interface ExemptionReport {
  repositories: number
  recorded_since?: string | null
  exemptions: Exemption[]
}

/** A repository in which one rule failed in a period, with the newest failing run (CON-0032). */
export interface RuleFailureEntry {
  repository: string
  runs: number
  /** Results of FAIL or ERROR; `errors` counts the ERROR part. */
  failures: number
  errors: number
  last_failure_at: string
  /** The newest attestation with a FAIL result, or null when there is none. */
  failed_attestation: string | null
  /** The newest attestation with an ERROR result while there is no FAIL; null otherwise. */
  errored_attestation: string | null
}

/** One rule of the attestation list: source, path and ID together; version and status narrow it (ledger:CON-0004). */
export interface RuleRunFilter {
  rule_source?: string
  rule_path?: string
  rule_id?: string
  rule_version?: string
  rule_status?: string
}

export interface PageOptions extends RuleRunFilter {
  before?: string
  limit?: number
  repository?: string
  q?: string
  sender?: readonly string[]
  overall?: readonly string[]
  execution_point?: readonly string[]
  context?: readonly string[]
  platform?: string
  host?: string
  owner?: string
  mine?: string
  from?: string
  to?: string
}

/** The filters of the list: the count takes every one and no paging. */
export type CountOptions = Omit<PageOptions, 'before' | 'limit'>

export interface RuleFailures {
  /** The visible repositories in which the rule ran in the period. */
  repositories: number
  total: number
  entries: RuleFailureEntry[]
}

/** The state of a repository at the end of a day as the compliance read counts it, null without one. */
export type DayState = 'in_order' | 'to_fix' | 'not_checked' | 'exempt' | null

/** The repositories whose state differs between two days (ledger:CON-0052); entries name at most 500. */
export interface StateChangesReport {
  repositories: number
  total: number
  transitions: { from: DayState; to: DayState; repositories: number }[]
  entries: { repository: string; from: DayState; to: DayState }[]
}

/** How many visible repositories used each version of one Rule Set per day of a period (ledger:CON-0054). */
export interface RuleSetVersionsReport {
  set: { source: string; path: string; id: string }
  /** The versions used on a day of the period, oldest first. */
  versions: {
    version: string
    first_seen: string
    last_seen: string
    days: { date: string; repositories: number }[]
  }[]
}
