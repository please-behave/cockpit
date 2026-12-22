import { html } from 'lit'
import type { PolicyOutcome, PolicySource, PolicyState } from '../api/client'
import '../components/pb-commit-link'
import '../components/pb-relative-time'
import '../components/pb-time'
import '../components/pb-tooltip'
import { keepTogether } from '../line-breaks'

export const branchPrefix = 'refs/heads/'
const codeHost =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/iu

export const outcomeLabels: Record<PolicyOutcome, string> = {
  met: 'Met',
  failing: 'Failing',
  outdated: 'Outdated',
  missing: 'Missing',
  no_evidence: 'No evidence',
  waived: 'Waived',
}

function policyFile(policy: PolicySource) {
  return `${policy.source}/${policy.path === '.' ? '' : `${policy.path}/`}policy.toml`
}

export function policyLabel(policy: PolicySource) {
  return `${policyFile(policy)} on ${policy.ref.slice(branchPrefix.length)}`
}

function policyUrl({ source, ref, path }: PolicySource) {
  const [host = '', owner = '', repository = '', extra] = source.split('/')
  const segments = [
    owner,
    repository,
    ...ref.split('/'),
    ...(path === '.' ? [] : path.split('/')),
  ]
  if (
    !codeHost.test(host) ||
    extra !== undefined ||
    !ref.startsWith(branchPrefix) ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    return
  }
  const [encodedOwner, encodedRepository, ...file] =
    segments.map(encodeURIComponent)
  return `https://${host}/${encodedOwner}/${encodedRepository}/blob/${file.join('/')}/policy.toml`
}

export function sourceLink(policy: PolicySource) {
  const href = policyUrl(policy)
  const file = policyFile(policy)
  return href ? html`<a href=${href}>${file}</a>` : file
}

/** The policy repository as "organization/repository", or the source when it has another form. */
export function policyRepository({ source }: PolicySource) {
  const [, ...path] = source.split('/')
  return path.length === 2 ? path.join('/') : source
}

/** The shortened policy repository linking to policy.toml, with the full path in a popup. */
export function policyRepositoryLink(policy: PolicySource) {
  const href = policyUrl(policy)
  const label = policyRepository(policy)
  return html`<pb-tooltip text-value ?external-trigger=${href !== undefined}
    .description=${policyLabel(policy)} .visibleText=${label}>${
      href ? html`<a href=${href}>${label}</a>` : label
    }</pb-tooltip>`
}

/**
 * A policy state named by its commit and registration time, never by a version (why:DEC-0053). The time is
 * relative to now, except in the statement, which is read later and gives the time itself.
 */
export function policyState(
  { source, commit, registered_at }: Omit<PolicyState, 'path' | 'ref'>,
  time: 'relative' | 'dated' | 'long' = 'relative',
) {
  return html`${keepTogether('commit')}\u00a0<pb-commit-link github-only
    .repository=${source} .commit=${commit}></pb-commit-link> registered ${
      time === 'relative'
        ? html`<pb-relative-time .value=${registered_at}></pb-relative-time>`
        : html`<pb-time ?long=${time === 'long'} .value=${registered_at}></pb-time>`
    }`
}
