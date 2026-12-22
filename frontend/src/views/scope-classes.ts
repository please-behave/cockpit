import type { ReactiveControllerHost } from 'lit'
import type { RepositoryOverviewEntry } from '../api/client'
import type { ClassChoice } from '../components/pb-scope-switch'
import { KeyedRead } from '../keyed-read'
import { classValue, requestScope, type Scope } from '../scope'
import {
  organizationOwners,
  type OwnerPolicies,
  readClasses,
} from './overview-blocks'
import { policyLabel } from './policy-source'

function choicesOf(read: readonly OwnerPolicies[]): ClassChoice[] {
  const choices = new Map<string, string>()
  for (const { policies } of read) {
    for (const policy of policies) {
      for (const { id } of policy.classes) {
        choices.set(classValue(policy, id), `${id} of ${policyLabel(policy)}`)
      }
    }
  }
  return [...choices].map(([value, label]) => ({ value, label }))
}

/**
 * The classes of the organization of the scope, read from the policy summary of each of its owners.
 * Once read, a class that none of them defines leaves the address without a history entry.
 */
export class ScopeClasses {
  private readonly read: KeyedRead<OwnerPolicies[]>

  constructor(private readonly host: ReactiveControllerHost & EventTarget) {
    this.read = new KeyedRead<OwnerPolicies[]>(host)
  }

  get state() {
    return this.read.state
  }

  get retry() {
    return this.read.retry
  }

  get choices(): ClassChoice[] {
    return this.state.kind === 'loaded' ? choicesOf(this.state.value) : []
  }

  follow(entries: readonly RepositoryOverviewEntry[], scope: Scope) {
    const owners =
      scope.org === undefined ? [] : organizationOwners(entries, scope.org)
    this.read.follow(
      scope.org === undefined ? undefined : JSON.stringify([scope.org, owners]),
      (signal) => readClasses(owners, signal),
    )
    if (
      scope.class !== undefined &&
      this.state.kind === 'loaded' &&
      !this.choices.some(({ value }) => value === scope.class)
    ) {
      // The application renders the view again for the new address, after this update.
      queueMicrotask(() =>
        requestScope(this.host, { ...scope, class: undefined }, 'replace'),
      )
    }
  }
}
