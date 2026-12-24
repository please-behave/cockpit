import { html, nothing } from 'lit'
import type { PolicyBinding, PolicySource } from '../api/client'
import { policyRegistrations } from '../api/policy-registrations'
import type { PolicyRegistrationHistory } from '../api/policy-types'
import '../components/pb-commit-link'
import { reportDateMarkup } from '../components/pb-date'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { scoped } from '../scope'
import { dayOf } from '../time-zone'
import { policyRepositoryLink } from './policy-source'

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

/** The registered states of the bound policies, folded, the newest first, each with the page as of its day. */
export function policyStates(
  state: ReadState<PolicyStates[]>,
  dayPath: (day: string) => string,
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
          html`<pb-commit-link github-only .repository=${policy.source} .commit=${entry.commit}></pb-commit-link>`,
          ...(several ? [policyRepositoryLink(policy)] : []),
        ],
      }
    })
  if (rows.length === 0) {
    return nothing
  }
  return html`<h3>Registered policy states</h3>
    <details class="policy-states">
      <summary>${counted(rows.length, rows.length === 1 ? 'state' : 'states')}</summary>
      <pb-data-table label="Registered policy states" hide-caption name=${several ? 'policy-states-several' : 'policy-states'}
        .columns=${several ? columns : columns.slice(0, 2)} .rows=${rows} row-header-column="0"></pb-data-table>
    </details>`
}
