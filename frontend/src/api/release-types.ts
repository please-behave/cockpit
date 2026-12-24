import type {
  AuthMethod,
  CompletedRuleSet,
  DeploymentTarget,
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

/** A deployment the ledger received; `commit` is null while the release of its version is not recorded. */
export interface DeploymentEvent
  extends Pick<
    ReleaseSummary,
    'repository' | 'sender' | 'auth_method' | 'received_at'
  > {
  id: string
  target: DeploymentTarget
  version: string | null
  reported_commit: string | null
  commit: string | null
  /** Whether it still runs; false once another one replaced it on its target. */
  current: boolean
  verdict: ReleaseVerdict
}

/** The deployments of a scope in a period, newest first; `total` counts them all, `entries` at most 500. */
export interface DeploymentsReport {
  total: number
  entries: DeploymentEvent[]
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
  /** The rules that kept a failing set from passing; absent from the release detail of an older ledger. */
  non_passing_members?: RuleSetCompliance['non_passing_members']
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

/** The next date on which the requirements of the repository change, and the verdict of the commit then. */
interface NextVerdict {
  date: string
  state: 'full' | 'not_full'
  changes: {
    kind: 'stage' | 'waiver_end'
    set: { source: string; path: string; id: string }
    minimum_version: string
  }[]
}

/** The verdict a release of exactly this commit would get on `day`; an older ledger names no `next`. */
export type CommitVerdict = { day: string; next?: NextVerdict | null } & (
  | (Extract<ReleaseVerdict, { state: 'full' | 'not_full' }> & {
      sets: RequiredRuleSet[]
    })
  | (Extract<ReleaseVerdict, { state: 'not_knowable' }> & { sets: null })
)
