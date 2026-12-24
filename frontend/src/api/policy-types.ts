import type { PolicyOutcome, PolicyState, RuleIdentity } from './client'

/** A class of a policy document: every repository, those with a property value, or a list. */
type PolicyClassDefinition =
  | { type: 'all' }
  | { type: 'attribute'; name: string; values: string[] }
  | { type: 'repositories'; repositories: string[] }

/** A waiver a policy document declares for one repository and Rule Set. */
export interface PolicyWaiver {
  repository: string
  rule_set: RuleIdentity
  reason: string
  expires: string
}

/** One registered policy state whole, with its document as registered. */
export interface PolicyRegistration extends PolicyState {
  digest: string
  document: {
    kind: 'please-behave/policy'
    format: 2
    version?: string
    classes: Record<string, PolicyClassDefinition>
    assignments: {
      rule_set: RuleIdentity
      classes: string[]
      stages: { date: string; minimum_version: string }[]
    }[]
    waivers?: PolicyWaiver[]
  }
}

/** The registered states of one policy source, the one registered last first. */
export interface PolicyRegistrationHistory {
  current: string | null
  registrations: (Pick<
    PolicyState,
    'registration' | 'version' | 'commit' | 'registered_at'
  > & { digest: string })[]
}

/** One requirement of a policy as of a day: the stage in force then and every stage of the policy. */
interface PolicyAssignmentAsOf {
  position: number
  set: RuleIdentity
  classes: string[]
  required_since: string
  stage: { date: string; minimum_version: string } | null
  stages: { date: string; minimum_version: string; started: boolean }[]
}

/** A policy whose binding was in force at the end of a day, in the state that was current then. */
export interface PolicyAsOf extends PolicyState {
  classes: ({ id: string } & PolicyClassDefinition)[]
  assignments: PolicyAssignmentAsOf[]
  waivers: {
    repository: string
    set: RuleIdentity
    reason: string
    expires: string
    in_force: boolean
  }[]
}

/** What the policies of an owner required at the end of a day. */
export interface PoliciesAsOf {
  bindings_recorded_since: string | null
  policies: PolicyAsOf[]
}

export interface PolicyClass {
  id: string
  type: 'all' | 'attribute' | 'repositories'
  members: number
  unknown?: number
}

export interface PolicyAssignment {
  position: number
  set: { source: string; path: string; id: string }
  classes: string[]
  stage: { date: string; minimum_version: string } | null
  repositories: number
  outcomes: Record<PolicyOutcome, number> | null
  next: {
    date: string
    minimum_version: string
    ready: number
    not_ready: number
  } | null
}

export interface PolicyCompliance extends PolicyState {
  classes: PolicyClass[]
  assignments: PolicyAssignment[]
}

export interface PolicySummary {
  policies: PolicyCompliance[]
}
