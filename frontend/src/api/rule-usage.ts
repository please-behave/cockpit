import { read } from './client'
import type { Verification } from './client'

export interface RuleUsageEntry {
  repository: string
  /** Empty for a result without rule metadata. */
  version: string
  status: 'PASS' | 'FAIL' | 'ERROR' | 'WARN' | 'NOT_RUN'
  verification: Verification
  attestation: string
  received_at: string
  /** The first run kept of this version, in any result; null when none is, absent from an older ledger. */
  version_first_run_at?: string | null
}

/** The versions of a rule the newest CI runs hold; at most 500 entries of `total` are listed. */
export interface RuleUsage {
  total: number
  versions: { version: string; repositories: number }[]
  entries: RuleUsageEntry[]
}

export function getRuleUsage(
  identity: { source: string; path: string; id: string },
  signal: AbortSignal,
): Promise<RuleUsage> {
  const query = new URLSearchParams({
    rule_source: identity.source,
    rule_path: identity.path,
    rule_id: identity.id,
  })
  return read(`/v1/rules/usage?${query}`, signal, 'invalid_query')
}
