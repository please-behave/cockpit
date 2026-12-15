import { css, html, nothing, type CSSResult } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  policyBindings,
  policySummary,
  writePolicyBinding,
  type PolicyBinding,
  type PolicyBindingEvent,
  type PolicyBindings,
  type PolicyCompliance,
  type PolicyOwner,
  type PolicySource,
} from '../api/client'
import '../components/pb-relative-time'
import { dialogStyles } from '../styles/dialog'
import { CockpitView } from './cockpit-view'
import { complianceSection } from './policy-compliance'
import { branchPrefix, policyLabel, sourceLink } from './policy-source'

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

type PoliciesData = PolicyBindings & { compliance: PolicyCompliance[] }

export class PoliciesView extends CockpitView<PoliciesData> {
  static override properties = {
    owner: { attribute: false },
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

        .policy h3 { overflow-wrap: anywhere; }
        .policy pb-data-table + pb-data-table { margin-block-start: var(--space-3); }
        form h2, form p { margin-block: 0; }
      }
    `,
  ]

  declare owner: PolicyOwner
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
    return `Policies for ${this.owner.owner}`
  }

  protected override async read(signal: AbortSignal) {
    const [bindings, summary] = await Promise.all([
      policyBindings(this.owner, signal),
      policySummary(this.owner, signal),
    ])
    if (!signal.aborted) {
      this.older = undefined
      this.paginationError = undefined
    }
    return { ...bindings, compliance: summary.policies }
  }

  protected override headingExtra(data?: PoliciesData) {
    return data?.viewer_administers_owner
      ? html`<button id="bind-policy" type="button" aria-haspopup="dialog"
          ?disabled=${this.saving || this.paging}
          @click=${() => this.open({ action: 'bind' })}>Bind policy</button>`
      : nothing
  }

  protected override content(data?: PoliciesData) {
    if (!data) {
      return html`${nothing}`
    }
    const next = this.older ? this.older.next : data.next_before
    const history = [...data.history, ...(this.older?.events ?? [])]
    return html`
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
      <section aria-labelledby="compliance-heading">
        <h2 id="compliance-heading">Compliance</h2>
        ${complianceSection(data.compliance)}
      </section>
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
            : html`<p>Unbind ${policyLabel(change.policy)} from ${this.owner.owner}?</p>`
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
    if (this.operation) {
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
      await writePolicyBinding(
        this.owner,
        policy,
        change.action,
        request.signal,
      )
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
    if (this.operation) {
      return
    }
    const request = new AbortController()
    this.operation = request
    this.paging = true
    this.paginationError = undefined
    try {
      const page = await policyBindings(this.owner, request.signal, before)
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
