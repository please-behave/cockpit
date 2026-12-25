import { html } from 'lit'
import type {
  PolicyOutcome,
  PolicySource,
  PolicyState,
  RepositoryOverviewEntry,
} from '../api/client'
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

/** The repositories the viewer can see, in lower case; only the policy of one of them links the code host. */
export type VisibleRepositories = ReadonlySet<string>

export const visibleRepositories = (
  entries: readonly RepositoryOverviewEntry[],
): VisibleRepositories =>
  new Set(entries.map(({ repository }) => repository.toLowerCase()))

const isVisible = (
  { source }: Pick<PolicySource, 'source'>,
  visible: VisibleRepositories,
) => visible.has(source.toLowerCase())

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

export function sourceLink(policy: PolicySource, visible: VisibleRepositories) {
  const href = isVisible(policy, visible) ? policyUrl(policy) : undefined
  const file = policyFile(policy)
  return href ? html`<a href=${href}>${file}</a>` : file
}

/** The policy repository as "organization/repository", or the source when it has another form. */
export function policyRepository({ source }: PolicySource) {
  const [, ...path] = source.split('/')
  return path.length === 2 ? path.join('/') : source
}

/** The shortened policy repository, linking to policy.toml where the viewer can see it, with the full path in a popup. */
export function policyRepositoryLink(
  policy: PolicySource,
  visible: VisibleRepositories,
) {
  const href = isVisible(policy, visible) ? policyUrl(policy) : undefined
  const label = policyRepository(policy)
  return html`<pb-tooltip text-value ?external-trigger=${href !== undefined}
    .description=${policyLabel(policy)} .visibleText=${label}>${
      href ? html`<a href=${href}>${label}</a>` : label
    }</pb-tooltip>`
}

/** The commit of a policy state, linking to the code host where the viewer can see the repository of the policy. */
export function policyCommit(
  { source, commit }: Pick<PolicyState, 'source' | 'commit'>,
  visible: VisibleRepositories,
  note?: string,
) {
  return html`<pb-commit-link github-only .repository=${isVisible({ source }, visible) ? source : ''}
    .commit=${commit} .note=${note}></pb-commit-link>`
}

/**
 * A policy state named by its commit and registration time, never by a version (why:DEC-0065). The time is
 * relative to now, except in the statement, which is read later and gives the time itself.
 */
export function policyState(
  state: Omit<PolicyState, 'path' | 'ref'>,
  visible: VisibleRepositories,
  time: 'relative' | 'dated' | 'long' = 'relative',
) {
  const { registered_at } = state
  return html`${keepTogether('commit')}\u00a0${policyCommit(state, visible)} registered ${
    time === 'relative'
      ? html`<pb-relative-time .value=${registered_at}></pb-relative-time>`
      : html`<pb-time ?long=${time === 'long'} .value=${registered_at}></pb-time>`
  }`
}
