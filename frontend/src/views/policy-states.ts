import { html, nothing } from 'lit'
import type { PolicyBinding, PolicySource } from '../api/client'
import { policyRegistrations } from '../api/policy-registrations'
import type { PolicyRegistrationHistory } from '../api/policy-types'
import { reportDateMarkup } from '../components/pb-date'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { dayOf } from '../time-zone'
import {
  policyCommit,
  policyRepository,
  policyRepositoryLink,
  type VisibleRepositories,
} from './policy-source'

interface PolicyStates {
  policy: PolicySource
  registrations: PolicyRegistrationHistory['registrations']
}

/** Reads the registered states of every bound policy that has one. */
export function readPolicyStates(
  bindings: readonly PolicyBinding[],
  signal: AbortSignal,
): Promise<PolicyStates[]> {
  return Promise.all(
    bindings
      .filter(({ registration }) => registration)
      .map(async ({ policy }) => ({
        policy,
        registrations: (await policyRegistrations(policy, signal))
          .registrations,
      })),
  )
}

const columns: DataTableColumn[] = [
  { label: 'Registered', share: 30, overflow: 'wrap', holds: 'date' },
  { label: 'Commit', share: 30, overflow: 'wrap' },
  { label: 'Policy', share: 40, overflow: 'wrap' },
]

/** The ledger answers alike for a repository the viewer cannot see and for one it does not know, and so does this. */
function withheldSentence(states: readonly PolicyStates[]) {
  const names = new Set(
    states
      .filter(({ registrations }) => registrations.length === 0)
      .map(({ policy }) => policyRepository(policy)),
  )
  return names.size === 0
    ? nothing
    : html`<p class="withheld">No registered states are shown of ${[...names].join(', ')}: you have no access to the repository, or it is unknown.</p>`
}

/** The registered states of the bound policies, folded, the newest first, each with the page as of its day. */
export function policyStates(
  state: ReadState<PolicyStates[]>,
  dayPath: (day: string) => string,
  visible: VisibleRepositories,
) {
  if (state.kind === 'failed') {
    return html`<p>The registered states of the policies could not be read.</p>`
  }
  if (state.kind !== 'loaded') {
    return nothing
  }
  const several = state.value.length > 1
  const rows = state.value
    .flatMap(({ policy, registrations }) =>
      registrations.map((entry) => ({ policy, entry })),
    )
    .toSorted(
      (left, right) =>
        Date.parse(right.entry.registered_at) -
        Date.parse(left.entry.registered_at),
    )
    .map(({ policy, entry }) => {
      const day = dayOf(entry.registered_at)
      return {
        key: JSON.stringify([
          policy.source,
          policy.path,
          policy.ref,
          entry.registration,
        ]),
        cells: [
          html`<a data-route href=${scoped(dayPath(day))}>${reportDateMarkup(day)}</a>`,
          policyCommit({ ...policy, ...entry }, visible),
          ...(several ? [policyRepositoryLink(policy, visible)] : []),
        ],
      }
    })
  const withheld = withheldSentence(state.value)
  if (rows.length === 0 && withheld === nothing) {
    return nothing
  }
  return html`<h3>Registered policy states</h3>${withheld}${
    rows.length === 0
      ? nothing
      : html`
    <details class="policy-states">
      <summary>${counted(rows.length, rows.length === 1 ? 'state' : 'states')}</summary>
      <pb-data-table label="Registered policy states" hide-caption name=${several ? 'policy-states-several' : 'policy-states'}
        .columns=${several ? columns : columns.slice(0, 2)} .rows=${rows} row-header-column="0"></pb-data-table>
    </details>`
  }`
}
