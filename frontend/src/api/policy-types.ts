import type { PolicyVersion, RuleIdentity } from './client'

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

/** One registered policy version whole, with its document as registered. */
export interface PolicyRegistration extends PolicyVersion {
  commit: string
  digest: string
  registered_at: string
  document: {
    kind: 'please-behave/policy'
    format: 2
    version: string
    classes: Record<string, PolicyClassDefinition>
    assignments: {
      rule_set: RuleIdentity
      classes: string[]
      stages: { date: string; minimum_version: string }[]
    }[]
    waivers?: PolicyWaiver[]
  }
}
