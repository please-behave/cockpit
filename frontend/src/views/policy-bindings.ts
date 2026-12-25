import { html, nothing, type TemplateResult } from 'lit'
import type {
  PolicyBinding,
  PolicyCompliance,
  PolicyOwner,
  PolicySource,
  RepositoryOverviewEntry,
} from '../api/client'
import '../components/pb-data-table'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-relative-time'
import { type DialogProblem, fieldProblem } from '../form-dialog'
import { counted } from '../line-breaks'
import {
  branchPrefix,
  policyRepositoryLink,
  policyState,
  type VisibleRepositories,
} from './policy-source'

/** The most policies the ledger binds for one owner (ledger policy binding writes). */
const bindingLimit = 100

export const bindFields = {
  repository: 'bind-repository',
  branch: 'bind-branch',
  directory: 'bind-directory',
} as const

/** What the viewer can choose without typing: the own repositories by name, then those of the other organizations. */
export function bindSuggestions(
  { host, owner }: PolicyOwner,
  entries: readonly RepositoryOverviewEntry[],
) {
  const own: string[] = []
  const others: string[] = []
  for (const { repository, archived } of entries) {
    const [on, organization, name, extra] = repository.split('/')
    if (archived || !name || extra !== undefined || !same(on, host)) {
      continue
    }
    if (same(organization, owner)) {
      own.push(name)
    } else {
      others.push(`${organization}/${name}`)
    }
  }
  return [...own, ...others]
}

const same = (left: string | undefined, right: string) =>
  left?.toLowerCase() === right.toLowerCase()

/** The source a repository entered in the bind dialog names; a name alone means the organization of the page. */
export const enteredSource = ({ host, owner }: PolicyOwner, entered: string) =>
  entered.includes('/') ? `${host}/${entered}` : `${host}/${owner}/${entered}`

/** The message beside each field of the bind dialog when it is left empty. */
export const missingValues: Record<keyof typeof bindFields, string> = {
  repository: 'Enter the name of the repository that holds the policy.',
  branch: 'Enter the branch the policy is read from.',
  directory: 'Enter the directory of the policy, or a dot (.) for the root.',
}

export const samePolicy = (left: PolicySource, right: PolicySource) =>
  left.source === right.source &&
  left.path === right.path &&
  left.ref === right.ref

const bindingColumns = (administers: boolean): DataTableColumn[] => [
  { label: 'Repository', share: 20, overflow: 'wrap' },
  { label: 'Directory', share: 15, overflow: 'wrap' },
  { label: 'Branch', share: 13, overflow: 'wrap' },
  { label: 'Registration', share: 18, overflow: 'wrap' },
  { label: 'Bound by', share: administers ? 22 : 34, overflow: 'wrap' },
  ...(administers ? [{ label: 'Action', share: 12 }] : []),
]

function registrationCell(
  { policy, registration }: PolicyBinding,
  visible: VisibleRepositories,
) {
  return registration
    ? policyState({ source: policy.source, ...registration }, visible)
    : 'Not registered yet'
}

/** One row per binding, with Unbind for an administrator. */
export function policiesTable(
  bindings: readonly PolicyBinding[],
  unbind: ((policy: PolicySource, event: Event) => void) | undefined,
  disabled: boolean,
  visible: VisibleRepositories,
) {
  if (bindings.length === 0) {
    return html`<p>No policy is bound for this organization.</p>`
  }
  const rows = bindings.map((entry) => {
    const { policy } = entry
    const cells: (string | TemplateResult)[] = [
      policyRepositoryLink(policy, visible),
      policy.path,
      policy.ref.slice(branchPrefix.length),
      registrationCell(entry, visible),
      html`${entry.actor_name},
        <pb-relative-time .value=${entry.occurred_at}></pb-relative-time>`,
    ]
    if (unbind) {
      cells.push(html`<button type="button" class="action" aria-haspopup="dialog"
        aria-label=${`Unbind ${policy.source}/${policy.path} on ${policy.ref.slice(branchPrefix.length)}`}
        ?disabled=${disabled}
        @click=${(event: Event) => unbind(policy, event)}>Unbind</button>`)
    }
    return {
      key: JSON.stringify([policy.source, policy.path, policy.ref]),
      cells,
    }
  })
  const pending = bindings.some((entry) => entry.registration === null)
  return html`<pb-data-table label="Policies" hide-caption name="policy-bindings"
      .columns=${bindingColumns(unbind !== undefined)} .rows=${rows}
      row-header-column="0"></pb-data-table>
    ${
      pending
        ? html`<p>A policy not registered yet applies once a CI run of its
          repository registers it from the bound branch.</p>`
        : nothing
    }`
}

/** The requirements of a bound policy that apply now or later, and its repositories where none is counted twice. */
function policyReach(policy: PolicyCompliance | undefined) {
  if (!policy) {
    return { requirements: 0, repositories: undefined }
  }
  const requirements = policy.assignments.reduce(
    (total, entry) =>
      total + (entry.stage ? 1 : 0) + (entry.next !== null ? 1 : 0),
    0,
  )
  const all = policy.classes.find(
    (entry) =>
      entry.type === 'all' &&
      policy.assignments.some((assignment) =>
        assignment.classes.includes(entry.id),
      ),
  )
  return { requirements, repositories: all?.members }
}

/** What stops applying when a policy is unbound, said before the confirming action. */
export function unbindConsequence(
  policy: PolicySource,
  organization: string,
  compliance: readonly PolicyCompliance[],
) {
  const summary = compliance.find((entry) => samePolicy(entry, policy))
  const kept = 'History and past statements keep what applied.'
  if (!summary) {
    return html`<p id="binding-dialog-consequence">Its repository has not
      registered it, so no requirement stops applying. ${kept}</p>`
  }
  const { requirements, repositories } = policyReach(summary)
  const whom =
    repositories === undefined
      ? `the repositories of ${organization}`
      : `the ${counted(repositories, repositories === 1 ? 'repository' : 'repositories')} of ${organization}`
  return html`<p id="binding-dialog-consequence">${counted(
    requirements,
    requirements === 1 ? 'requirement' : 'requirements',
  )} of this policy stop applying to ${whom}. ${kept}</p>`
}

/** The fields of the bind dialog: the repository of any organization on the host, branch and directory. */
export function bindContent(
  owner: PolicyOwner,
  bound: number,
  repositories: readonly string[],
  problem: DialogProblem | undefined,
) {
  const field = (
    key: keyof typeof bindFields,
    label: string,
    hint: string,
    attributes: { value?: string; list?: string },
  ) => {
    const id = bindFields[key]
    const own = fieldProblem(problem, id)
    return html`<div class="field">
      <label for=${id}>${label}</label>
      <input id=${id} name=${key} .value=${attributes.value ?? ''}
        list=${attributes.list ?? nothing} autocomplete="off"
        aria-invalid=${own.invalid}
        aria-describedby=${[`${id}-hint`, own.describedBy].filter(Boolean).join(' ')}>
      ${own.message}
      <p id=${`${id}-hint`} class="muted">${hint}</p>
    </div>`
  }
  return html`<p>${counted(bound, 'of')} ${bindingLimit} allowed policies are
      bound for ${owner.owner}. A policy applies once its repository registers it.</p>
    ${field(
      'repository',
      'Repository',
      `A name alone means a repository of ${owner.owner}. For another organization on ${owner.host}, enter organization/repository.`,
      { list: 'bind-repositories' },
    )}
    <datalist id="bind-repositories">${repositories.map(
      (name) => html`<option value=${name}></option>`,
    )}</datalist>
    ${field('branch', 'Branch', 'The branch the policy is read from.', {})}
    ${field(
      'directory',
      'Directory',
      'Use a dot (.) for the repository root.',
      {
        value: '.',
      },
    )}`
}
