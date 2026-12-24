import { type PolicySource, read } from './client'
import type { PolicyRegistrationHistory } from './policy-types'

/** Reads the registered states of one policy source (CON-0041). */
export function policyRegistrations(
  { source, path, ref }: PolicySource,
  signal: AbortSignal,
): Promise<PolicyRegistrationHistory> {
  return read(
    `/v1/policy-registrations?${new URLSearchParams({ source, path, ref })}`,
    signal,
    'invalid_query',
  )
}
