import type { PolicyOutcome, RuleIdentity } from './client'
import type { ReleaseVerdict } from './release-types'

type Overall = 'PASS' | 'FAIL' | 'ERROR'

export interface RepositoryOverview {
  heartbeat: { completed_at: string | null; stale: boolean }
  repositories: RepositoryOverviewEntry[]
}

/** Rules that did not pass, at most ten of `total`; one without rule metadata has only an ID. */
export interface NamedRules {
  total: number
  entries: (RuleIdentity & { version: string; status: string })[]
}

export interface PolicyReason {
  set: { source: string; path: string; id: string }
  outcome: Exclude<PolicyOutcome, 'met'>
  /** Present for a waived set only. */
  reason?: string
  expires?: string
  /** The rules that keep a failing set from passing; none of them when its version is not registered. */
  members?: NamedRules
}

interface PolicySnapshot {
  outcome: PolicyOutcome
  reasons: PolicyReason[]
}

/** One later change of the requirements of a repository, on today's evidence. */
interface PolicyChange {
  date: string
  kind: 'stage' | 'waiver_end'
  set: { source: string; path: string; id: string }
  minimum_version: string
  outcome: PolicyOutcome
  ready: boolean
}

/** The state the ledger determines for a repository under one monitoring mode (CON-0014). */
interface RepositoryCondition {
  state: 'in_order' | 'to_fix' | 'not_checked' | 'exempt'
  reason:
    | 'ignored'
    | 'requirement'
    | 'ci_failed'
    | 'ci_error'
    | 'never'
    | 'no_commit'
    | 'not_synced'
    | 'unchecked'
    | null
  since: string | null
}

export interface RepositoryOverviewEntry {
  repository: string
  /** Only of a deleted repository whose name leads to another one now, which it tells the two apart from. */
  repository_id?: string
  platform: string | null
  managed: boolean
  archived: boolean
  /** Since when the collector no longer finds the repository; only a read that asks for deleted ones has it. */
  deleted_at?: string
  /** Reports name the repository, but no collector has found it; only a read that asks for such ones has it. */
  unverified?: true
  state: 'unknown' | 'never_integrated' | 'current' | 'pending' | 'overdue'
  status_token:
    | 'status-not-run'
    | 'status-failed'
    | 'status-passed'
    | 'status-allowed'
    | 'status-warning'
  heartbeat_completed_at: string | null
  latest_check: {
    id: string
    commit: string
    overall: Overall
    received_at: string
    /** Errors first; absent from an older ledger. */
    failed_rules?: NamedRules
  } | null
  head: {
    branch: string
    commit: string
    committed_at: string
    observed_at: string
    direct_evidence: boolean
    /** What a release of the commit would get today; present only when the read asked for it. */
    verdict?: ReleaseVerdict
  } | null
  /** Since when the status holds; absent or null when the history starts later. */
  since?: string | null
  pending_since: string | null
  pending_age_seconds: number | null
  overdue_step: number | null
  overdue_steps: number | null
  observed_heads_since_evidence: number
  last_evidence_at: string | null
  latest_release: {
    version: string
    commit: string
    received_at: string
  } | null
  latest_deployment: { owner: string; name: string; received_at: string } | null
  monitoring: 'full' | 'lenient' | 'ignored'
  monitoring_note: string | null
  monitoring_set_by: string | null
  monitoring_set_by_name: string | null
  monitoring_set_at: string | null
  /** The state under each monitoring mode; only an entry that is set aside has none. */
  conditions?: Record<
    RepositoryOverviewEntry['monitoring'],
    RepositoryCondition
  >
  viewer_administers: boolean
  viewer_permission?: ViewerPermission | null
  viewer_administers_owner?: boolean
  /** The CODEOWNERS path on the default branch; null when none or not reported yet. */
  ownership_file?: string | null
  policy?: (PolicySnapshot & { unmet_since?: string | null }) | null
  /** The next change of the summary, also when `policy` is null. */
  policy_next?: (PolicySnapshot & { date: string }) | null
  /** Every later change, by date; present only when the read asked for it. */
  policy_changes?: PolicyChange[]
  /** Whether the custom properties are known, null when never reported; absent from an older ledger. */
  properties_coverage?: 'known' | 'unknown' | null
}

type ViewerPermission = 'pull' | 'triage' | 'push' | 'maintain' | 'admin'
