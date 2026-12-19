import { css, html, nothing, type CSSResult } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  policyBindings,
  policySummary,
  repositoryOverview,
  writePolicyBinding,
  type PolicyBinding,
  type PolicyBindingEvent,
  type PolicyBindings,
  type PolicyCompliance,
  type PolicyOwner,
  type PolicySource,
} from '../api/client'
import '../components/pb-breadcrumb'
import '../components/pb-relative-time'
import { scoped } from '../scope'
import { disclosureStyles } from '../styles/controls'
import { dialogStyles } from '../styles/dialog'
import { CockpitView } from './cockpit-view'
import { organizationOwners } from './overview-blocks'
import { classesSection } from './policy-compliance'
import { requirementBlocks } from './policy-requirements'
import { branchPrefix, policyLabel, sourceLink } from './policy-source'
import { policiesPath, routePatterns } from './router'

const failures: Partial<Record<ApiError['code'], string>> = {
  invalid_policy_binding:
    'The ledger rejected this policy source. Check the repository, branch and directory.',
  policy_binding_limit:
    'This organization has reached its policy binding limit.',
  forbidden:
    'Only administrators of this organization can change its policy bindings.',
}

function policyKey({ source, path, ref }: PolicySource) {
  return JSON.stringify([source, path, ref])
}

type Change = { action: 'bind' } | { action: 'unbind'; policy: PolicySource }

type PoliciesData =
  | ({ kind: 'organization' } & PolicyBindings & {
        compliance: PolicyCompliance[]
      })
  | { kind: 'ambiguous'; owners: PolicyOwner[] }
  | { kind: 'unknown' }

export class PoliciesView extends CockpitView<PoliciesData> {
  static override properties = {
    organization: { attribute: false },
    host: { attribute: false },
    platform: { attribute: false },
    change: { state: true },
    saving: { state: true },
    message: { state: true },
    status: { state: true },
    older: { state: true },
    paginationError: { state: true },
    paging: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    dialogStyles,
    disclosureStyles,
    css`
      @layer components {
        section { margin-block-start: var(--space-4); }

        .entries {
          display: grid;
          gap: var(--space-2);
          list-style: none;
          padding: 0;
        }

        .binding, .actions {
          display: flex;
          flex-wrap: wrap;
          align-items: start;
          gap: var(--space-2) var(--space-3);
        }

        .binding > div { flex: 1 1 16rem; min-inline-size: 0; }
        .entries, dialog { overflow-wrap: anywhere; }
        .entries p { margin-block: 0; }

        dl {
          display: grid;
          grid-template-columns: max-content minmax(0, 1fr);
          gap: var(--space-1) var(--space-2);
          margin-block: var(--space-1) 0;
        }
        dd { margin: 0; }

        form, label {
          display: grid;
          gap: var(--space-2);
        }

        input { min-inline-size: 0; }

        .verdict p { margin-block: 0; }
        .verdict { display: grid; gap: var(--space-1); }
        details.met { margin-block-start: var(--space-2); }
        .policy h3 { overflow-wrap: anywhere; }
        .policy pb-data-table + pb-data-table { margin-block-start: var(--space-3); }
        form h2, form p { margin-block: 0; }
      }
    `,
  ]

  declare organization: string
  /** The host and platform the address names, where the organization alone is not enough. */
  declare host: string | undefined
  declare platform: string | undefined
  /** The owner the address resolved to. */
  private owner: PolicyOwner | undefined
  declare private change: Change | undefined
  declare private saving?: boolean
  declare private message: string | undefined
  declare private status: string | undefined
  declare private older:
    | { events: PolicyBindingEvent[]; next: string | null }
    | undefined
  declare private paginationError: string | undefined
  declare private paging?: boolean
  private operation: AbortController | undefined

  override disconnectedCallback() {
    this.operation?.abort()
    super.disconnectedCallback()
  }

  protected override heading() {
    return this.organization
  }

  protected override breadcrumb() {
    return html`<pb-breadcrumb .crumbs=${[
      { label: 'Policies', href: routePatterns.organizations },
      { label: this.organization },
    ]}></pb-breadcrumb>`
  }

  /** The owner of the address: the organization on its only host, or the host and platform the address names. */
  private async resolve(signal: AbortSignal) {
    const { host: namedHost, platform: namedPlatform } = this
    const { repositories } = await repositoryOverview(signal)
    const owners = organizationOwners(repositories, this.organization).filter(
      (candidate) =>
        namedHost === undefined ||
        (candidate.host === namedHost && candidate.platform === namedPlatform),
    )
    if (owners.length > 1) {
      return { kind: 'ambiguous', owners } as const
    }
    // An address with its host and platform names the organization in full, also one the overview does not hold.
    const owner =
      owners[0] ??
      (namedHost !== undefined && namedPlatform !== undefined
        ? { platform: namedPlatform, host: namedHost, owner: this.organization }
        : undefined)
    return owner
      ? ({ kind: 'owner', owner } as const)
      : ({ kind: 'unknown' } as const)
  }

  protected override async read(signal: AbortSignal): Promise<PoliciesData> {
    const resolved = await this.resolve(signal)
    if (resolved.kind !== 'owner') {
      return resolved
    }
    const { owner } = resolved
    const [bindings, summary] = await Promise.all([
      policyBindings(owner, signal),
      policySummary(owner, signal),
    ])
    if (!signal.aborted) {
      this.owner = owner
      this.older = undefined
      this.paginationError = undefined
    }
    return {
      kind: 'organization',
      ...bindings,
      compliance: summary.policies,
    }
  }

  protected override headingExtra(data?: PoliciesData) {
    return data?.kind === 'organization' && data.viewer_administers_owner
      ? html`<button id="bind-policy" type="button" aria-haspopup="dialog"
          ?disabled=${this.saving || this.paging}
          @click=${() => this.open({ action: 'bind' })}>Bind policy</button>`
      : nothing
  }

  private unresolved(data: Exclude<PoliciesData, { kind: 'organization' }>) {
    if (data.kind === 'unknown') {
      return html`<p>The ledger knows no organization ${this.organization}, or you cannot see a repository of it.</p>`
    }
    return html`<section aria-labelledby="candidates-heading">
      <h2 id="candidates-heading">Organizations named ${this.organization}</h2>
      <p>More than one code host holds an organization of this name. Choose one.</p>
      <ul>${data.owners.map(
        (owner) =>
          html`<li><a data-route href=${scoped(policiesPath(owner, true))}>${owner.host}/${owner.owner}</a></li>`,
      )}</ul>
    </section>`
  }

  protected override content(data?: PoliciesData) {
    if (!data) {
      return html`${nothing}`
    }
    if (data.kind !== 'organization') {
      return this.unresolved(data)
    }
    const next = this.older ? this.older.next : data.next_before
    const history = [...data.history, ...(this.older?.events ?? [])]
    return html`
      ${requirementBlocks(this.organization, data.bindings, data.compliance)}
      ${this.status ? html`<p role="status">${this.status}</p>` : nothing}
      <section aria-labelledby="bindings-heading">
        <h2 id="bindings-heading">Active bindings</h2>
        ${
          data.bindings.length > 0
            ? html`<ul class="entries" role="list">
              ${repeat(
                data.bindings,
                (entry) => policyKey(entry.policy),
                (entry) => this.binding(entry, data.viewer_administers_owner),
              )}
            </ul>`
            : html`<p>No policies are bound to this organization.</p>`
        }
      </section>
      ${
        data.compliance.length > 0
          ? html`<section aria-labelledby="classes-heading">
        <h2 id="classes-heading">Classes</h2>
        ${classesSection(data.compliance)}
      </section>`
          : nothing
      }
      <section aria-labelledby="history-heading">
        <h2 id="history-heading">Binding history</h2>
        ${
          history.length > 0
            ? html`<ol class="entries" role="list">
          ${repeat(
            history,
            (entry) => entry.id,
            (entry) => html`
            <li class="panel">
              <p>${entry.event === 'bound' ? 'Bound' : 'Unbound'} ${sourceLink(entry.policy)}</p>
              <p>Branch ${entry.policy.ref.slice(branchPrefix.length)} · ${entry.actor_name} ·
                <pb-relative-time .value=${entry.occurred_at}></pb-relative-time></p>
            </li>`,
          )}
          </ol>`
            : html`<p>No binding changes recorded.</p>`
        }
        ${
          next
            ? html`<button type="button" ?disabled=${this.paging || this.saving}
          @click=${() => this.loadOlder(next)}>Load older changes</button>`
            : nothing
        }
        ${this.paginationError ? html`<p role="alert">${this.paginationError}</p>` : nothing}
      </section>
      ${data.viewer_administers_owner ? this.dialog() : nothing}
    `
  }

  private binding(entry: PolicyBinding, administers: boolean) {
    const { policy, registration } = entry
    return html`<li class="binding panel">
      <div>
        <p>${sourceLink(policy)}</p>
        <dl>
          <dt>Branch</dt><dd>${policy.ref.slice(branchPrefix.length)}</dd>
          <dt>Bound by</dt><dd>${entry.actor_name} ·
            <pb-relative-time .value=${entry.occurred_at}></pb-relative-time></dd>
          <dt>Registration</dt><dd>${
            registration
              ? html`${registration.version} · <pb-relative-time .value=${registration.registered_at}></pb-relative-time>`
              : 'Not registered yet'
          }</dd>
        </dl>
      </div>
      ${
        administers
          ? html`<button type="button" aria-haspopup="dialog"
        aria-label=${`Unbind ${policyLabel(policy)}`}
        ?disabled=${this.saving || this.paging}
        @click=${() => this.open({ action: 'unbind', policy })}>Unbind</button>`
          : nothing
      }
    </li>`
  }

  private async open(change: Change) {
    this.message = undefined
    this.status = undefined
    this.change = change
    await this.updateComplete
    this.renderRoot.querySelector('dialog')?.showModal()
  }

  private dialog() {
    if (!this.change) {
      return nothing
    }
    const { change } = this
    return html`<dialog aria-labelledby="change-heading"
      @cancel=${(event: Event) => {
        if (this.saving) {
          event.preventDefault()
        }
      }}
      @close=${() => {
        this.change = undefined
      }}>
      <form @submit=${(event: SubmitEvent) => this.submit(event, change)}>
        <h2 id="change-heading">${change.action === 'bind' ? 'Bind policy' : 'Unbind policy'}</h2>
        ${
          change.action === 'bind'
            ? html`
          <label>Repository <input name="source" placeholder="github.com/owner/repository" required autofocus></label>
          <label>Branch <input name="branch" placeholder="main" required></label>
          <label>Directory <input name="path" value="." aria-describedby="directory-hint" required></label>
          <p id="directory-hint">Use a dot (.) for the repository root.</p>
        `
            : html`<p>Unbind ${policyLabel(change.policy)} from ${this.organization}?</p>`
        }
        ${this.message ? html`<p role="alert">${this.message}</p>` : nothing}
        <div class="actions">
          <button type="button" ?autofocus=${change.action === 'unbind'}
            ?disabled=${this.saving}
            @click=${() => this.renderRoot.querySelector('dialog')?.close()}>Cancel</button>
          <button type="submit" ?disabled=${this.saving}>${change.action === 'bind' ? 'Bind policy' : 'Unbind policy'}</button>
        </div>
      </form>
    </dialog>`
  }

  private async submit(event: SubmitEvent, change: Change) {
    event.preventDefault()
    const { owner } = this
    if (this.operation || !owner) {
      return
    }
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const branch = String(form.get('branch') ?? '').trim()
    const policy =
      change.action === 'unbind'
        ? change.policy
        : {
            source: String(form.get('source') ?? '').trim(),
            path: String(form.get('path') ?? '').trim(),
            ref: `${branchPrefix}${branch}`,
          }
    const request = new AbortController()
    this.operation = request
    this.saving = true
    this.message = undefined
    let saved = false
    try {
      await writePolicyBinding(owner, policy, change.action, request.signal)
      saved = true
      this.status =
        change.action === 'bind' ? 'Policy bound.' : 'Policy unbound.'
      this.renderRoot.querySelector('dialog')?.close()
      await this.load(true)
    } catch (error) {
      if (!request.signal.aborted) {
        this.message =
          (error instanceof ApiError && failures[error.code]) ||
          'The change could not be saved. Try again.'
      }
    } finally {
      this.saving = false
      this.operation = undefined
    }
    if (saved && !request.signal.aborted) {
      await this.updateComplete
      this.renderRoot.querySelector<HTMLElement>('#bind-policy')?.focus()
    }
  }

  private async loadOlder(before: string) {
    const { owner } = this
    if (this.operation || !owner) {
      return
    }
    const request = new AbortController()
    this.operation = request
    this.paging = true
    this.paginationError = undefined
    try {
      const page = await policyBindings(owner, request.signal, before)
      this.older = {
        events: [...(this.older?.events ?? []), ...page.history],
        next: page.next_before,
      }
    } catch {
      if (!request.signal.aborted) {
        this.paginationError = 'Older changes could not be loaded. Try again.'
      }
    } finally {
      this.paging = false
      this.operation = undefined
    }
  }
}

customElements.define('pb-policies', PoliciesView)
