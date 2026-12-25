import { keptOlder } from '../older-events'
import {
  css,
  html,
  nothing,
  type CSSResult,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  ApiError,
  policiesAsOf,
  policyBindings,
  policySummary,
  report,
  repositoryOverview,
  writePolicyBinding,
  type PoliciesAsOf,
  type PolicyBinding,
  type PolicyBindingEvent,
  type PolicyBindings,
  type PolicyCompliance,
  type PolicyAsOf,
  type ExemptionReport,
  type RepositoryOverviewEntry,
  type PolicyOwner,
  type PolicySource,
} from '../api/client'
import { countingNotes, glossaryLink } from '../components/counting-notes'
import '../components/pb-as-of'
import '../components/pb-breadcrumb'
import '../components/pb-error-state'
import '../components/pb-period-control'
import '../components/pb-relative-time'
import '../components/pb-widget'
import { repositoryReferenceStyles } from '../components/repository-reference'
import { dispatchAddressChange } from '../components/filter-state'
import { anchorOf } from '../glossary'
import { KeyedRead, type ReadState } from '../keyed-read'
import { defaultPeriod, type PeriodDays, periodRange } from '../period'
import { scoped } from '../scope'
import { disclosureStyles } from '../styles/controls'
import { dialogStyles } from '../styles/dialog'
import { chosenDay, dayForm, dayFormStyles, pastDays } from './day-form'
import { CockpitView } from './cockpit-view'
import { organizationOwners } from './overview-blocks'
import { nothingRequired } from '../unmet-sets'
import { policiesOnDay } from './policies-as-of'
import { classesSection } from './policy-compliance'
import {
  bindContent,
  bindFields,
  bindSuggestions,
  enteredSource,
  missingValues,
  policiesTable,
  samePolicy,
  unbindConsequence,
} from './policy-bindings'
import { type DialogProblem, formDialog } from '../form-dialog'
import { counted, keepTogether } from '../line-breaks'
import { endedDays, exemptionParts } from './policy-exemptions'
import { policyStates, readPolicyStates } from './policy-states'
import {
  requirementBlocks,
  unboundVerdict,
  unreachedSentence,
} from './policy-requirements'
import {
  readTrend,
  requirementMark,
  type TrendRead,
  trendContent,
} from './overview-trend'
import { currentDay } from '../time-zone'
import {
  branchPrefix,
  sourceLink,
  type VisibleRepositories,
  visibleRepositories,
} from './policy-source'
import { policiesPath, repositoryOwner, routePatterns } from './router'
import { statementPath } from './statement-scope'

const failures: Partial<Record<ApiError['code'], string>> = {
  invalid_policy_binding:
    'The ledger rejected this policy source. Check the repository, branch and directory.',
  policy_binding_limit:
    'This organization has reached its policy binding limit.',
  forbidden:
    'Only administrators of this organization can change its policy bindings.',
}

/** A block that loads apart from the page: its error, its loading line or its content. */
function blockBody<T>(
  state: ReadState<T>,
  failed: TemplateResult,
  loading: string,
  loaded: (value: T) => TemplateResult | typeof nothing,
) {
  if (state.kind === 'failed') {
    return failed
  }
  return state.kind === 'loaded'
    ? loaded(state.value)
    : html`<p role="status">${loading}</p>`
}

type Change = { action: 'bind' } | { action: 'unbind'; policy: PolicySource }

type OrganizationData = { kind: 'organization' } & PolicyBindings & {
    compliance: PolicyCompliance[]
    /** The day of the owner's first binding event, null without one, undefined when it could not be read. */
    bindingsSince: string | null | undefined
    /** What the bound policies require today, undefined when it could not be read. */
    required: PolicyAsOf[] | undefined
    /** The repositories of the overview that are not archived, which carry the next change of each. */
    overview: RepositoryOverviewEntry[]
  }

type PoliciesData =
  | OrganizationData
  | ({ kind: 'past' } & PoliciesAsOf)
  | { kind: 'ambiguous'; owners: PolicyOwner[] }
  | { kind: 'unknown' }

export class PoliciesView extends CockpitView<PoliciesData> {
  static override properties = {
    organization: { attribute: false },
    host: { attribute: false },
    platform: { attribute: false },
    period: { attribute: false },
    on: { attribute: false },
    change: { state: true },
    saving: { state: true },
    problem: { state: true },
    status: { state: true },
    older: { state: true },
    paginationError: { state: true },
    paging: { state: true },
    dayProblem: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    dialogStyles,
    disclosureStyles,
    dayFormStyles,
    repositoryReferenceStyles,
    css`
      @layer components {
        section, pb-widget, #counting { margin-block-start: var(--space-4); }
        .exemption-parts { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
        #bind-policy { justify-self: start; }
        .exemption-parts h3 { margin-block-start: 0; }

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
        .field { display: grid; gap: var(--space-1); }
        #bind-policy { margin-block-end: var(--space-2); }

        .verdict p { margin-block: 0; }
        .verdict { display: grid; gap: var(--space-1); }
        details:is(.met, .binding-history, .policy-states) { margin-block-start: var(--space-2); }
        ul.rows {
          display: grid;
          gap: var(--space-2);
          padding: 0;
          list-style: none;
        }
        .policy:not(.policy + .policy) { margin-block-start: 0; }
        .policy :is(h3, h4) { margin-block: 0 var(--space-2); overflow-wrap: anywhere; }
        .policy h4:not(:first-of-type) { margin-block-start: var(--space-3); }
        #policies-and-classes > h3 { margin-block-end: 0; }
        .policy pb-data-table + pb-data-table { margin-block-start: var(--space-3); }
        form h2, form p { margin-block: 0; }
      }
    `,
  ]

  protected override readonly refreshable = true

  /** An open dialog, a change or a page of older changes keeps the automatic refresh waiting. */
  protected override get reading() {
    return this.operation !== undefined || this.bindingDialog?.open === true
  }

  declare organization: string
  /** The host and platform the address names, where the organization alone is not enough. */
  declare host: string | undefined
  declare platform: string | undefined
  declare period: PeriodDays
  /** The past day the page shows, read-only; undefined for today. */
  declare on: string | undefined
  /** The owner the address resolved to. */
  private owner: PolicyOwner | undefined
  private readonly exemptions = new KeyedRead<ExemptionReport>(this)
  private readonly states = new KeyedRead<
    Awaited<ReturnType<typeof readPolicyStates>>
  >(this)
  /** The bindings of today's page, whose registered states are read apart from it. */
  private bound: readonly PolicyBinding[] = []
  private readonly history = new KeyedRead<TrendRead>(this)

  constructor() {
    super()
    this.period = defaultPeriod
  }

  /** Starts the reads of the blocks that load apart from the page, once the owner is known. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { owner } = this
    // A past day shows what was required then; the exemptions and the history belong to today's page.
    const query =
      owner && this.on === undefined
        ? `${new URLSearchParams({ ...owner })}`
        : undefined
    const today = currentDay()
    this.exemptions.follow(query && `${query} ${today}`, (signal) => {
      const { from, to } = periodRange(endedDays, today)
      const params = new URLSearchParams(query)
      params.set('from', from)
      params.set('to', to)
      return report('exemptions', params, signal)
    })
    const { bound, period } = this
    const registered = bound.map(({ policy, registration }) => [
      policy,
      registration?.registration,
    ])
    this.states.follow(
      query && registered.length > 0
        ? `${query} ${JSON.stringify(registered)}`
        : undefined,
      (signal) => readPolicyStates(bound, signal),
    )
    this.history.follow(query && `${query} ${period} ${today}`, (signal) =>
      readTrend(query ?? '', period, signal),
    )
  }

  /** The query of the page for today with a period. */
  private todayQuery(period: PeriodDays) {
    const query = new URLSearchParams()
    if (this.host !== undefined && this.platform !== undefined) {
      query.set('platform', this.platform)
      query.set('host', this.host)
    }
    if (period !== defaultPeriod) {
      query.set('period', String(period))
    }
    return query.size > 0 ? `?${query}` : ''
  }

  /** The page as of a day, or today's page for a day that has not ended. */
  private dayPath(day: string) {
    const query = new URLSearchParams(this.todayQuery(defaultPeriod))
    if (day < currentDay()) {
      query.set('on', day)
    }
    return `${window.location.pathname}${query.size > 0 ? `?${query}` : ''}`
  }

  private readonly showDay = (event: SubmitEvent) => {
    const chosen = chosenDay(event)
    this.dayProblem = chosen.problem
    if (chosen.problem) {
      void this.updateComplete.then(() => chosen.field.focus())
      return
    }
    const query = new URLSearchParams(this.todayQuery(defaultPeriod))
    query.set('on', chosen.day)
    dispatchAddressChange(this, `?${query}`)
  }

  /** "Show as of" from the owner's first binding to yesterday. */
  private dayForm(since: string | null | undefined) {
    return dayForm(
      pastDays(since, currentDay()),
      this.on,
      this.dayProblem,
      this.showDay,
    )
  }

  private readonly choosePeriod = (event: Event) => {
    dispatchAddressChange(
      this,
      this.todayQuery((event as CustomEvent<PeriodDays>).detail),
    )
  }
  declare private change: Change | undefined
  declare private saving?: boolean
  declare private problem: DialogProblem | undefined
  /** The repositories the viewer sees, suggested when binding. */
  private suggestions: string[] = []
  private visible: VisibleRepositories = new Set()
  /** The repositories of the owner whose custom properties the overview states as unknown. */
  private unknownListed = 0
  /** The control that opened the dialog, which gets the focus back. */
  private opener: HTMLElement | undefined
  declare private status: string | undefined
  /** The first binding changes of the last read, which the older ones follow. */
  private newest: readonly PolicyBindingEvent[] = []
  declare private older:
    | { events: PolicyBindingEvent[]; next: string | null }
    | undefined
  declare private paginationError: string | undefined
  declare private paging?: boolean
  declare private dayProblem: string | undefined
  private operation: AbortController | undefined

  override disconnectedCallback() {
    this.operation?.abort()
    super.disconnectedCallback()
  }

  protected override heading() {
    return this.organization
  }

  protected override breadcrumb() {
    return html`${
      this.on
        ? html`<pb-as-of .day=${this.on}
            .today=${`${window.location.pathname}${this.todayQuery(this.period)}`}></pb-as-of>`
        : nothing
    }<pb-breadcrumb .crumbs=${[
      { label: 'Policies', href: routePatterns.organizations },
      { label: this.organization },
    ]}></pb-breadcrumb>`
  }

  /** The owner of the address: the organization on its only host, or the host and platform the address names. */
  private async resolve(signal: AbortSignal) {
    const { host: namedHost, platform: namedPlatform } = this
    // An archived repository is only known here to tell that the viewer can see a policy it holds.
    const overview = await repositoryOverview(signal, { includeArchived: true })
    const repositories = overview.repositories.filter(
      ({ archived }) => !archived,
    )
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
    if (!owner) {
      return { kind: 'unknown' } as const
    }
    const prefix = `${owner.host}/${owner.owner}/`.toLowerCase()
    const owned = repositories.filter(({ repository }) =>
      repository.toLowerCase().startsWith(prefix),
    )
    this.suggestions = bindSuggestions(owner, repositories)
    this.visible = visibleRepositories(overview.repositories)
    this.unknownListed = owned.filter(
      ({ properties_coverage: coverage }) => coverage === 'unknown',
    ).length
    return { kind: 'owner', owner, repositories } as const
  }

  protected override async read(signal: AbortSignal): Promise<PoliciesData> {
    const resolved = await this.resolve(signal)
    if (resolved.kind !== 'owner') {
      return resolved
    }
    const { owner } = resolved
    if (this.on !== undefined) {
      const past = await policiesAsOf(owner, this.on, signal)
      if (!signal.aborted) {
        this.owner = owner
      }
      return { kind: 'past', ...past }
    }
    const [bindings, summary, asOf] = await Promise.all([
      policyBindings(owner, signal),
      policySummary(owner, signal),
      // The document of a policy is withheld from a viewer who cannot see its repository; this read is not,
      // and names only repositories the viewer can see.
      policiesAsOf(owner, currentDay(), signal).catch(() => undefined),
    ])
    if (!signal.aborted) {
      this.owner = owner
      this.bound = bindings.bindings
      const events = keptOlder(
        bindings.history,
        this.newest,
        this.older?.events,
      )
      this.older = events && this.older && { events, next: this.older.next }
      this.newest = bindings.history
      this.paginationError = undefined
    }
    return {
      kind: 'organization',
      ...bindings,
      overview: resolved.repositories,
      compliance: summary.policies,
      bindingsSince: asOf?.bindings_recorded_since,
      required: asOf?.policies,
    }
  }

  private unresolved(
    data: Exclude<PoliciesData, { kind: 'organization' | 'past' }>,
  ) {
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
    if (data.kind === 'past') {
      return html`${policiesOnDay(this.organization, data, this.on ?? '', this.visible)}
        <pb-widget id="history" heading="History">
          ${this.dayForm(data.bindings_recorded_since)}
        </pb-widget>`
    }
    if (data.kind !== 'organization') {
      return this.unresolved(data)
    }
    const unbound = data.bindings.length === 0
    return html`
      ${
        unbound
          ? this.unboundSection(data)
          : requirementBlocks(
              this.organization,
              data.bindings,
              data.compliance,
              this.ownRepositories(data).filter(nothingRequired).length,
              this.visible,
            )
      }
      ${this.exemptionsSection(data)}
      ${this.historySection(data.required, data.bindingsSince, unbound)}
      ${this.bindingsSection(data, unbound)}
      ${
        unbound
          ? nothing
          : countingNotes([
              html`${glossaryLink('Required now')}: each row is judged by its own requirement alone, so a repository can
              meet it while another requirement holds it to a higher version.`,
            ])
      }
      ${data.viewer_administers_owner ? this.dialog(data) : nothing}
    `
  }

  /** The repositories of the overview that belong to the owner of the page and are not archived. */
  private ownRepositories(data: OrganizationData) {
    const { owner } = this
    return data.overview.filter((entry) => {
      const found = repositoryOwner(entry.repository, entry.platform)
      return (
        !entry.archived &&
        found !== undefined &&
        owner !== undefined &&
        policiesPath(found, true) === policiesPath(owner, true)
      )
    })
  }

  /** The verdict of an organization without a bound policy, what a policy does and how to bind one. */
  private unboundSection(data: OrganizationData) {
    const own = this.ownRepositories(data)
    const repositories = own.length
    return html`<section class="verdict" aria-label="Verdict">
        <p id="verdict">${keepTogether(unboundVerdict(this.organization, repositories))}${unreachedSentence(this.organization, own.filter(nothingRequired).length)}</p>
      </section>
      <pb-widget id="what-a-policy-does" heading="What a policy does">
        <p>A policy makes versions of Rule Sets mandatory for classes of
          repositories, each from a date. Until one is bound, nothing is required
          of these repositories. ${glossaryLink('Requirements', 'What a requirement is')}</p>
        ${this.bindControl(data.viewer_administers_owner)}
      </pb-widget>`
  }

  private bindControl(administers: boolean) {
    return administers
      ? html`<button id="bind-policy" type="button" aria-haspopup="dialog"
          ?disabled=${Boolean(this.saving || this.paging)}
          @click=${(event: Event) => this.open({ action: 'bind' }, event)}>Bind policy</button>`
      : html`<p>Only administrators of ${this.owner?.host}/${this.organization} can bind or unbind its policies.</p>`
  }

  private exemptionsSection({
    bindings,
    required,
    overview,
  }: OrganizationData) {
    const { state } = this.exemptions
    // Without a bound policy, a block that would only say it is empty is left out.
    if (
      bindings.length === 0 &&
      state.kind === 'loaded' &&
      state.value.exemptions.length === 0
    ) {
      return nothing
    }
    return html`<pb-widget id="exemptions" heading="Exemptions" .link=${{
      label: 'How to get one',
      href: `${routePatterns.glossary}#${anchorOf('Exemptions')}`,
    }}>
      ${blockBody(
        state,
        html`<pb-error-state heading="Exemptions unavailable"
          message="Cockpit could not load the exemptions of this organization." retryable ?outage=${this.exemptions.outage}
          @retry=${this.exemptions.retry}></pb-error-state>`,
        'Loading the exemptions…',
        (value) =>
          html`<div class="exemption-parts">${exemptionParts(value, required, overview, currentDay())}</div>`,
      )}
    </pb-widget>`
  }

  /** Whether the history was read and holds no recorded day. */
  private get historyIsEmpty() {
    const { state } = this.history
    return (
      state.kind === 'loaded' &&
      (state.value.report.repositories === 0 ||
        !state.value.report.recorded_since)
    )
  }

  /** The requirements of the organization per day, with the days on which one started marked. */
  private historySection(
    required: readonly PolicyAsOf[] | undefined,
    bindingsSince: string | null | undefined,
    unbound: boolean,
  ) {
    const { state } = this.history
    if (unbound && this.historyIsEmpty) {
      return nothing
    }
    const markers = (required ?? []).flatMap(({ assignments }) =>
      assignments.flatMap(({ set, stages }) =>
        stages.map(({ date, minimum_version }) =>
          requirementMark(date, set.id, minimum_version),
        ),
      ),
    )
    return html`<pb-widget id="history" heading="History" .link=${{
      label: 'Statement for a period',
      href: statementPath({ org: this.organization, mine: '0' }),
    }}>
      <div class="history-controls">
        <pb-period-control .value=${this.period} @period-select=${this.choosePeriod}></pb-period-control>
        ${this.dayForm(bindingsSince)}
      </div>
      ${blockBody(
        state,
        html`<pb-error-state heading="History unavailable"
          message="Cockpit could not load the history of this organization." retryable ?outage=${this.history.outage}
          @retry=${this.history.retry}></pb-error-state>`,
        'Loading the history…',
        (value) =>
          trendContent(
            value,
            'requirements',
            html`<p>No repository of this organization has a history.</p>`,
            { markers },
          ),
      )}
    </pb-widget>`
  }

  /**
   * The policies, their classes and the binding history, with the writes for an administrator. Without a bound
   * policy only the binding history and, where no history block holds it, "Show as of" are left to show.
   */
  private bindingsSection(data: OrganizationData, unbound: boolean) {
    const administers = data.viewer_administers_owner
    const next = this.older ? this.older.next : data.next_before
    const history = [...data.history, ...(this.older?.events ?? [])]
    const busy = Boolean(this.saving || this.paging)
    const day =
      unbound && this.historyIsEmpty
        ? this.dayForm(data.bindingsSince)
        : nothing
    if (unbound && history.length === 0 && !this.status && day === nothing) {
      return nothing
    }
    return html`<pb-widget id="policies-and-classes" heading=${unbound && history.length > 0 ? 'Binding history' : 'Policies'}>
      ${this.status ? html`<p role="status">${this.status}</p>` : nothing}
      ${
        unbound
          ? nothing
          : html`${this.bindControl(administers)}
            ${policiesTable(
              data.bindings,
              administers
                ? (policy, event) =>
                    this.open({ action: 'unbind', policy }, event)
                : undefined,
              busy,
              this.visible,
            )}
            <h3>Classes</h3>
            ${
              data.compliance.length > 0
                ? classesSection(
                    this.organization,
                    data.compliance,
                    data.required,
                    this.unknownListed,
                    this.visible,
                  )
                : html`<p>No registered policy defines classes for this organization yet.</p>`
            }`
      }
      ${
        history.length > 0 || !unbound
          ? html`${unbound || history.length === 0 ? nothing : html`<h3>Binding history</h3>`}
              ${this.bindingHistory(history, next, busy)}`
          : nothing
      }
      ${policyStates(this.states.state, (on) => this.dayPath(on), this.visible)}
      ${day}
    </pb-widget>`
  }

  /** The binding events, folded, or the sentence that there are none. */
  private bindingHistory(
    history: PolicyBindingEvent[],
    next: string | null,
    busy: boolean,
  ) {
    if (history.length === 0) {
      return html`<p>No binding changes recorded.</p>`
    }
    return html`<details class="binding-history">
        <summary>${counted(history.length, history.length === 1 ? 'change' : 'changes')}</summary>
        <ol class="entries" role="list">
        ${repeat(
          history,
          (entry) => entry.id,
          (entry) => html`
          <li class="panel">
            <p>${entry.event === 'bound' ? 'Bound' : 'Unbound'} ${sourceLink(entry.policy, this.visible)}</p>
            <p>Branch ${entry.policy.ref.slice(branchPrefix.length)} · ${entry.actor_name} ·
              <pb-relative-time .value=${entry.occurred_at}></pb-relative-time></p>
          </li>`,
        )}
        </ol>
        ${
          next
            ? html`<button id="load-older" type="button" ?disabled=${busy}
          @click=${() => this.loadOlder(next)}>Load older changes</button>`
            : nothing
        }
        ${this.paginationError ? html`<p role="alert">${this.paginationError}</p>` : nothing}
      </details>`
  }

  private get bindingDialog() {
    return this.renderRoot.querySelector<HTMLDialogElement>('#binding-dialog')
  }

  private async open(change: Change, event: Event) {
    this.opener = event.currentTarget as HTMLElement
    this.problem = undefined
    this.status = undefined
    this.change = change
    await this.updateComplete
    this.bindingDialog?.showModal()
  }

  private readonly dialogClosed = () => {
    this.change = undefined
    this.problem = undefined
    if (!this.saving) {
      this.returnFocus()
    }
  }

  /** Back to the control that opened the dialog, or to Bind policy where that control is gone. */
  private returnFocus() {
    const { opener } = this
    this.opener = undefined
    ;(opener?.isConnected
      ? opener
      : this.renderRoot.querySelector<HTMLElement>('#bind-policy')
    )?.focus()
  }

  private readonly clearProblem = (event: Event) => {
    if (this.problem?.field === (event.target as HTMLElement).id) {
      this.problem = undefined
    }
  }

  private dialog(data: OrganizationData) {
    const { change, owner } = this
    if (!change || !owner) {
      return nothing
    }
    const binding = change.action === 'bind'
    return html`<div @input=${this.clearProblem}>${formDialog({
      id: 'binding-dialog',
      title: binding ? 'Bind policy' : 'Unbind policy',
      submitLabel: binding ? 'Bind policy' : 'Unbind policy',
      destructive: !binding,
      saving: Boolean(this.saving),
      problem: this.problem,
      content: binding
        ? bindContent(
            owner,
            data.bindings.length,
            this.suggestions,
            this.problem,
          )
        : html`<p>Unbind ${sourceLink(change.policy, this.visible)} from ${this.organization}?</p>
          ${unbindConsequence(change.policy, this.organization, data.compliance)}`,
      submit: (event) => void this.submit(event, change),
      closed: this.dialogClosed,
    })}</div>`
  }

  /** The policy the bind form names, or the field to fix first. */
  private bindRequest(owner: PolicyOwner, form: FormData) {
    const value = (key: keyof typeof bindFields) =>
      String(form.get(key) ?? '').trim()
    const missing = (
      Object.keys(bindFields) as (keyof typeof bindFields)[]
    ).find((key) => value(key) === '')
    if (missing) {
      return {
        problem: {
          message: missingValues[missing],
          field: bindFields[missing],
        },
      }
    }
    return {
      policy: {
        source: enteredSource(owner, value('repository')),
        path: value('directory'),
        ref: `${branchPrefix}${value('branch')}`,
      },
    }
  }

  /** Whether a bound policy has a registered state; another organization can have bound it before. */
  private isRegistered(policy: PolicySource) {
    return this.bound.some(
      (entry) => samePolicy(entry.policy, policy) && entry.registration,
    )
  }

  private async submit(event: SubmitEvent, change: Change) {
    event.preventDefault()
    const { owner } = this
    if (this.operation || !owner) {
      return
    }
    const request =
      change.action === 'unbind'
        ? { policy: change.policy }
        : this.bindRequest(
            owner,
            new FormData(event.currentTarget as HTMLFormElement),
          )
    if (!request.policy) {
      this.problem = request.problem
      await this.updateComplete
      this.renderRoot
        .querySelector<HTMLElement>(`#${request.problem?.field}`)
        ?.focus()
      return
    }
    const operation = new AbortController()
    this.operation = operation
    this.saving = true
    this.problem = undefined
    try {
      await writePolicyBinding(
        owner,
        request.policy,
        change.action,
        operation.signal,
      )
      this.bindingDialog?.close()
      // A refresh that began before the change was saved would bring the old bindings back.
      this.dispose()
      await this.load(true)
      this.status =
        change.action === 'bind'
          ? `Policy bound.${this.isRegistered(request.policy) ? '' : ' It is not registered yet.'}`
          : 'Policy unbound.'
    } catch (error) {
      if (!operation.signal.aborted) {
        this.problem = {
          message:
            (error instanceof ApiError && failures[error.code]) ||
            'The change could not be saved. Try again.',
        }
      }
    } finally {
      this.saving = false
      this.operation = undefined
    }
    if (!this.change && !operation.signal.aborted) {
      await this.updateComplete
      this.returnFocus()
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
