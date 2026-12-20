import type {
  AuthMethod,
  CompletedRuleSet,
  ReleaseSummary,
  RuleSetCompliance,
} from './client'

/** Whether a release was evidenced in full on its day, as the ledger states it; counts are null when not knowable. */
export type ReleaseVerdict =
  | {
      state: 'full' | 'not_full'
      required: number
      met: number
      waived: number
    }
  | { state: 'not_knowable'; required: null; met: null; waived: null }

/** The releases a scope received in a period, newest first; `total` counts them all, `entries` at most 500. */
export interface ReleasesReport {
  total: number
  entries: (Omit<ReleaseSummary, 'evidence' | 'verdict'> & {
    verdict: ReleaseVerdict
  })[]
}

export interface ReleaseFilters {
  repository?: readonly string[]
  sender?: readonly string[]
  evidence?: readonly string[]
  q?: string
  /** Asks the ledger to state the verdict of each release, which costs it more. */
  verdict?: 'true'
}

interface ReleaseEvidenceRuleSet extends CompletedRuleSet {
  registered: boolean
  complete: boolean
  non_passing_members: RuleSetCompliance['non_passing_members']
}

export interface ReleaseDetail
  extends Omit<ReleaseSummary, 'evidence' | 'verdict'> {
  verdict: ReleaseVerdict
  evidence: {
    id: string
    overall: NonNullable<ReleaseSummary['evidence']>['overall']
    received_at: string
    sender: string
    auth_method: AuthMethod | null
    rule_sets: ReleaseEvidenceRuleSet[]
  } | null
}
