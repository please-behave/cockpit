import { read } from './client'
import type { CommitVerdict } from './release-types'

export type { CommitRequiredRuleSet, CommitVerdict } from './release-types'

export function getCommitVerdict(
  repository: string,
  commit: string,
  signal: AbortSignal,
): Promise<CommitVerdict> {
  const query = new URLSearchParams({ repository, commit })
  return read(
    `/v1/repositories/commit-verdict?${query}`,
    signal,
    'invalid_query',
  )
}
