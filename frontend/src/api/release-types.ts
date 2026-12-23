import type {
  AuthMethod,
  CompletedRuleSet,
  PointInTimeReport,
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

type DaySet = PointInTimeReport['sets'][number]

/** A Rule Set required on the release day, with what the CI run of the release commit bound of it. */
export interface RequiredRuleSet
  extends Pick<DaySet, 'set' | 'minimum_version' | 'policy' | 'waiver'> {
  met: boolean
  bound: { version: string; complete: boolean } | null
}

/** The verdict of a release detail with the required Rule Sets its counts add up from. */
type ReleaseDetailVerdict =
  | (Extract<ReleaseVerdict, { state: 'full' | 'not_full' }> & {
      sets: RequiredRuleSet[]
    })
  | (Extract<ReleaseVerdict, { state: 'not_knowable' }> & { sets: null })

export interface ReleaseDetail
  extends Omit<ReleaseSummary, 'evidence' | 'verdict'> {
  verdict: ReleaseDetailVerdict
  evidence: {
    id: string
    overall: NonNullable<ReleaseSummary['evidence']>['overall']
    received_at: string
    sender: string
    auth_method: AuthMethod | null
    rule_sets: ReleaseEvidenceRuleSet[]
  } | null
}

/** A required Rule Set of a commit verdict; a failing set names the rules that did not pass. */
export interface CommitRequiredRuleSet extends RequiredRuleSet {
  non_passing_members?: RuleSetCompliance['non_passing_members']
}

/** The verdict a release of exactly this commit would get on `day`. */
export type CommitVerdict = { day: string } & (
  | (Extract<ReleaseVerdict, { state: 'full' | 'not_full' }> & {
      sets: CommitRequiredRuleSet[]
    })
  | (Extract<ReleaseVerdict, { state: 'not_knowable' }> & { sets: null })
)
