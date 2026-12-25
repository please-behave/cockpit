import {
  type CSSResult,
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
import {
  ApiError,
  type ComplianceReport,
  type PolicyOwner,
  pointInTimeReport,
  policiesAsOf,
  report,
  type DeploymentsReport,
  type ExemptionReport,
  type RepositoryOverviewEntry,
  repositoryOverview,
  type RuleEffectivenessReport,
  type ViolationReport,
} from '../api/client'
import '../components/pb-error-state'
import { dispatchAddressChange } from '../components/filter-state'
import { reportDateMarkup } from '../components/pb-date'
import { ownerName } from '../components/pb-short-name'
import { organizationsIn } from '../components/pb-scope-switch'
import '../components/pb-scope-switch'
import '../components/pb-time'
import { repositoryReferenceStyles } from '../components/repository-reference'
import { KeyedRead, type ReadState } from '../keyed-read'
import { disclosureStyles } from '../styles/controls'
import { counted } from '../line-breaks'
import {
  classValue,
  currentScope,
  inScope,
  requestScope,
  withoutScope,
} from '../scope'
import { CockpitView } from './cockpit-view'
import type { TrendSelection } from './overview-trend'
import { type Period, periodProblem } from './calendar-period'
import { ScopeClasses } from './scope-classes'
import {
  coveredList,
  listSynced,
  mostNotMetToday,
} from './statement-population'
import { currentDay, timeZone } from '../time-zone'
import {
  developmentContent,
  notMetContent,
  type Required,
  requiredContent,
  requirementMarkers,
  summaryContent,
} from './statement-sections'
import {
  type StatementScope,
  scopeWords,
  setScope,
  statementPath,
  statementPeriod,
  statementScope,
  statementSelection,
  violationOutcomes,
} from './statement-scope'
import { downloadStatement, statementExport } from './statement-export'
import {
  deploymentsContent,
  exemptionsContent,
  leftOut,
  notCheckedGroups,
  notJudgedContent,
  releasesContent,
  rulesContent,
  type StatementReleases,
  unevidencedPath,
} from './statement-later'
import { visibleRepositories } from './policy-source'

interface StatementReads {
  entries: RepositoryOverviewEntry[]
  /** When the statement was produced, as an ISO time. */
  produced: string
}

/** What was read, with the scope and the period of the address. */
interface StatementData extends StatementReads {
  scope: StatementScope | undefined
  period: Period
}

const hostList = new Intl.ListFormat('en', { type: 'conjunction' })

/** Keeps a part standing when its read fails, unless the session ended. */
async function optional<T>(read: Promise<T>): Promise<T | undefined> {
  const value = await read.catch((error: unknown) => {
    if (!(error instanceof ApiError) || error.code === 'unauthorized') {
      throw error
    }
  })
  return value ?? undefined
}

/** The owners of the organizations a set covers, one part of "What was required" each. */
function ownersOf(entries: readonly RepositoryOverviewEntry[]): PolicyOwner[] {
  const owners = new Map<string, PolicyOwner>()
  for (const entry of entries) {
    if (entry.platform) {
      const [host = ''] = entry.repository.split('/')
      const owner = {
        platform: entry.platform,
        host,
        owner: ownerName(entry.repository),
      }
      owners.set(JSON.stringify(owner), owner)
    }
  }
  return [...owners.values()].toSorted((left, right) =>
    `${left.host}/${left.owner}`.localeCompare(`${right.host}/${right.owner}`),
  )
}

/** The repositories of a scope as the overview holds them, a class and a custom property as of today. */
async function membersOf(
  scope: StatementScope,
  entries: RepositoryOverviewEntry[],
  signal: AbortSignal,
  includeArchived = false,
): Promise<RepositoryOverviewEntry[]> {
  if (scope.kind === 'repository' && !includeArchived) {
    return entries.filter((entry) => entry.repository === scope.repository)
  }
  const { policyClass, property } = scope.kind === 'set' ? scope : {}
  const listed =
    policyClass || property || includeArchived
      ? (
          await repositoryOverview(signal, {
            policyClass,
            property,
            includeArchived,
          })
        ).repositories
      : entries
  if (scope.kind === 'repository') {
    return listed.filter((entry) => entry.repository === scope.repository)
  }
  const chosen = setScope(scope, entries)
  return listed.filter((entry) => inScope(entry, chosen))
}

interface SectionFrame {
  id: string
  number: number
  title: string
  definition: string
}

const sections = {
  summary: {
    id: 'summary',
    number: 1,
    title: 'Summary',
    definition:
      'The repositories with history by their state at the end of the first and the last day of the period.',
  },
  required: {
    id: 'required',
    number: 2,
    title: 'What was required',
    definition:
      'A requirement is a version of a Rule Set that a policy makes mandatory from a date.',
  },
  development: {
    id: 'development',
    number: 3,
    title: 'How it developed',
    definition:
      'The required Rule Sets of the repositories per day by their outcome at the end of the day.',
  },
  notMet: {
    id: 'not-met',
    number: 4,
    title: 'What was not met, and for how long',
    definition:
      'A stretch is the time a required Rule Set of one repository kept an outcome other than met.',
  },
  notJudged: {
    id: 'not-judged',
    number: 5,
    title: 'What could not be judged',
    definition:
      'A repository is Not checked when nothing tells whether it meets what is required of it.',
  },
  exemptions: {
    id: 'exemptions',
    number: 6,
    title: 'Exemptions',
    definition:
      'A waiver excuses one requirement; a monitoring mode of Lenient or Ignored changes how a whole repository counts.',
  },
  releases: {
    id: 'releases',
    number: 7,
    title: 'Releases',
    definition:
      'A release is evidenced in full when every Rule Set required on its day was met for exactly its commit; a requirement that started later that day counts as required.',
  },
  deployments: {
    id: 'deployments',
    number: 8,
    title: 'Deployments',
    definition:
      'A deployment is judged like a release: by the Rule Sets required on its day for exactly the commit it runs, also when another one replaced it since.',
  },
  rules: {
    id: 'rules',
    number: 9,
    title: 'The rules that ran',
    definition:
      'A rule failed when a result of it was Failed, and could not run when a result was Error.',
  },
  leftOut: {
    id: 'left-out',
    number: 10,
    title: 'What this statement does not contain',
    definition: 'These limits hold for every statement.',
  },
} as const satisfies Record<string, SectionFrame>

function frame(section: SectionFrame, body: TemplateResult | typeof nothing) {
  return html`<section id=${section.id} aria-labelledby=${`${section.id}-heading`}>
    <h2 id=${`${section.id}-heading`}>${section.number}. ${section.title}</h2>
    <p class="definition muted">${section.definition}</p>
    ${body}
  </section>`
}

export class StatementView extends CockpitView<StatementReads> {
  static override properties = {
    address: { attribute: false },
  }

  static override styles = [
    repositoryReferenceStyles,
    CockpitView.styles as CSSResult,
    disclosureStyles,
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        section { margin-block-start: var(--space-4); }
        .head {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: var(--space-2);
        }
        .head p, .definition { margin-block: 0; }
        form {
          display: flex;
          flex-wrap: wrap;
          align-items: end;
          gap: var(--space-2) var(--space-3);
        }
        label { display: grid; gap: var(--space-1); }
        label.option {
          display: inline-flex;
          align-items: center;
          gap: var(--space-1);
        }
        .actions { align-items: center; }
        input, select { min-inline-size: 0; }
        select { max-inline-size: 20rem; }
        .controls { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-6); }
        #covered ul { columns: 20rem; margin-block: var(--space-2) 0; }
        h4 { margin-block: var(--space-3) var(--space-1); }
        .reasons, .reasons ul { padding-inline-start: var(--space-4); }
        .reasons h3 { margin-block: var(--space-2) var(--space-1); }
        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-2) var(--space-3);
        }

        @media print {
          form, .actions { display: none; }
          #covered::details-content { content-visibility: visible; }
        }
      }
    `,
  ]

  private readonly compliance = new KeyedRead<ComplianceReport>(this)
  private readonly violations = new KeyedRead<ViolationReport>(this)
  private readonly requirements = new KeyedRead<Required>(this)
  /** The repositories of the scope as the overview holds them. */
  private readonly members = new KeyedRead<RepositoryOverviewEntry[]>(this)
  private readonly exemptions = new KeyedRead<ExemptionReport>(this)
  private readonly rules = new KeyedRead<RuleEffectivenessReport>(this)
  private readonly releaseList = new KeyedRead<StatementReleases>(this)
  private readonly deploymentList = new KeyedRead<DeploymentsReport>(this)
  /** The classes offered with an organization; one the address names stays, whoever binds its policy. */
  private readonly classes = new ScopeClasses(this)
  /** The path the application shows; its query names the scope and the period. */
  declare address: string | undefined
  private known: StatementReads | undefined

  private get search() {
    return window.location.search
  }

  protected override async read(signal: AbortSignal): Promise<StatementReads> {
    const { repositories: entries } = await repositoryOverview(signal)
    this.known = { entries, produced: new Date().toISOString() }
    return this.known
  }

  private addressed(reads: StatementReads): StatementData {
    return {
      ...reads,
      scope: statementScope(this.search),
      period: statementPeriod(this.search, currentDay()),
    }
  }

  /** Writes the days of a default period into the address, so that a copied link keeps showing them. */
  private fixPeriod({ scope, period }: StatementData) {
    const params = new URLSearchParams(this.search)
    if (scope === undefined || params.has('from') || params.has('to')) {
      return
    }
    params.set('from', period.from)
    params.set('to', period.to)
    dispatchAddressChange(this, `?${params}`, 'replace')
  }

  protected override updated() {
    super.updated()
    if (this.known && this.isConnected) {
      this.fixPeriod(this.addressed(this.known))
    }
  }

  /** Starts the read of each section once scope and period are known and valid. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    if (changed.has('address') && this.known) {
      this.known = { ...this.known, produced: new Date().toISOString() }
    }
    const known = this.readable()
    this.classes.follow(
      this.known?.entries ?? [],
      known?.scope.kind === 'set' ? { org: known.scope.org } : {},
    )
    const query = known?.query
    const { from, to } = known?.period ?? { from: '', to: '' }
    const archived = this.flag('archived')
    const key = query && `${query} ${from} ${to} ${archived}`
    const params = () => {
      const result = new URLSearchParams(query)
      result.set('from', from)
      result.set('to', to)
      if (archived) {
        result.set('include_archived', 'true')
      }
      return result
    }
    this.compliance.follow(key, (signal) =>
      report('compliance', params(), signal),
    )
    this.violations.follow(key, (signal) => {
      const result = params()
      const outcomes = violationOutcomes(query ?? '')
      if (outcomes) {
        result.set('outcomes', outcomes)
      }
      return report('violations', result, signal)
    })
    this.exemptions.follow(key, (signal) =>
      report('exemptions', params(), signal),
    )
    this.rules.follow(key, (signal) =>
      report('rule-effectiveness', params(), signal),
    )
    const scopeKey = known && JSON.stringify(known.scope)
    this.members.follow(scopeKey && `${scopeKey} ${archived}`, (signal) =>
      known
        ? membersOf(known.scope, known.entries, signal, archived)
        : Promise.reject(new Error('no scope')),
    )
    this.requirements.follow(scopeKey && `${scopeKey} ${to}`, (signal) =>
      known
        ? this.readRequired(known.scope, to, signal)
        : Promise.reject(new Error('no scope')),
    )
    this.releaseList.follow(key, (signal) =>
      report('releases', params(), signal),
    )
    this.deploymentList.follow(key, (signal) =>
      report('deployments', params(), signal),
    )
  }

  /** The scope and period once known and valid, with the report query of the scope where it has one. */
  private readable() {
    const known = this.known && this.addressed(this.known)
    if (
      known?.scope === undefined ||
      periodProblem(known.period, currentDay()) !== undefined
    ) {
      return
    }
    const selection = statementSelection(known.scope, known.entries)
    return {
      ...known,
      scope: known.scope,
      query: selection && 'query' in selection ? selection.query : undefined,
    }
  }

  private async readRequired(
    scope: StatementScope,
    to: string,
    signal: AbortSignal,
  ): Promise<Required> {
    if (scope.kind === 'repository') {
      return {
        kind: 'repository',
        repository: scope.repository,
        report: await pointInTimeReport(scope.repository, to, signal),
      }
    }
    const known = this.known?.entries ?? []
    const members = await membersOf(
      { ...scope, property: undefined },
      known,
      signal,
    )
    const owners = ownersOf(members)
    return {
      kind: 'set',
      owners: await Promise.all(
        owners.map(async (owner) => ({
          owner,
          asOf: await optional(policiesAsOf(owner, to, signal)),
        })),
      ),
    }
  }

  protected override heading() {
    return 'Statement for a period'
  }

  protected override content(reads?: StatementReads) {
    if (!reads) {
      return html``
    }
    const data = this.addressed(this.known ?? reads)
    const { scope, period } = data
    if (scope === undefined) {
      return this.chooseScope(data)
    }
    const problem = periodProblem(period, currentDay())
    return html`
      <section class="head" aria-label="Scope and period">
        <p id="verdict">This statement covers ${scopeWords(scope, data.entries)}
          from ${reportDateMarkup(period.from)} to ${reportDateMarkup(period.to)}${this.coverage()}.
          Produced <pb-time long value=${data.produced}></pb-time>
          with days counted in the time zone ${timeZone()}.${
            this.flag('names')
              ? ' This statement contains names of people.'
              : nothing
          }</p>
        <p id="archived-note">${
          this.flag('archived')
            ? 'Repositories archived today are included.'
            : 'Repositories archived today are left out.'
        }${this.synced()}</p>
        ${scope.kind === 'set' ? coveredList(this.loaded(this.members)) : nothing}
        <div class="controls">${this.periodForm(period)}${this.classForm(scope)}</div>
        <div class="actions">
          <label class="option"><input type="checkbox" .checked=${this.flag('names')}
            @change=${() => this.toggle('names')}> Include names</label>
          <label class="option"><input type="checkbox" .checked=${this.flag('archived')}
            @change=${() => this.toggle('archived')}> Include archived repositories</label>
          <button type="button" @click=${() => window.print()}>Print</button>
          <button type="button" @click=${() => this.export(data, scope)}>Export JSON</button>
          <a id="other-scope" data-route href=${this.otherScope()}>Choose other repositories</a>
        </div>
        ${problem ? html`<p role="alert">${problem.message}</p>` : nothing}
      </section>
      ${problem ? nothing : this.sections(data, scope)}
    `
  }

  /** How many repositories the statement covers, once the compliance report counted them. */
  private coverage() {
    const state = this.compliance.state
    if (state.kind !== 'loaded') {
      return nothing
    }
    const count = state.value.repositories
    return `, ${counted(count, count === 1 ? 'repository' : 'repositories')}`
  }

  /** When the code host last listed the repositories, once they are read. */
  private synced() {
    const members = this.loaded(this.members)
    return members ? listSynced(members) : nothing
  }

  private sections(data: StatementData, scope: StatementScope) {
    const selection = statementSelection(scope, data.entries)
    const { period } = data
    const required = this.requirements.state
    const markers =
      required.kind === 'loaded' ? requirementMarkers(required.value) : []
    return html`
      ${frame(
        sections.summary,
        this.reportBody(
          selection,
          this.compliance,
          'summary',
          (value) =>
            html`${summaryContent(value, period)}${
              scope.kind === 'set' && period.to === currentDay()
                ? mostNotMetToday(this.loaded(this.members) ?? [], scope)
                : nothing
            }`,
        ),
      )}
      ${frame(
        sections.required,
        this.body(
          required,
          this.requirements.retry,
          'what was required',
          (value) =>
            requiredContent(value, period, visibleRepositories(data.entries)),
        ),
      )}
      ${frame(
        sections.development,
        this.reportBody(selection, this.compliance, 'development', (value) =>
          developmentContent(value, period, markers),
        ),
      )}
      ${frame(
        sections.notMet,
        this.reportBody(selection, this.violations, 'stretches', (value) =>
          notMetContent(
            value,
            period,
            violationOutcomes(
              selection && 'query' in selection ? selection.query : '',
            ),
            new Date(),
          ),
        ),
      )}
      ${frame(
        sections.notJudged,
        this.body(
          this.members.state,
          this.members.retry,
          'repositories',
          (value) =>
            notJudgedContent(
              value,
              this.loaded(this.compliance),
              period,
              currentDay(),
              scope.kind === 'set' ? scope.property : undefined,
            ),
        ),
      )}
      ${frame(
        sections.exemptions,
        this.reportBody(selection, this.exemptions, 'exemptions', (value) =>
          exemptionsContent(value, period, this.flag('names')),
        ),
      )}
      ${frame(
        sections.releases,
        this.reportBody(
          selection,
          this.releaseList,
          'releases',
          releasesContent,
        ),
      )}
      ${frame(
        sections.deployments,
        this.reportBody(
          selection,
          this.deploymentList,
          'deployments',
          (value) =>
            deploymentsContent(value, this.unevidenced(scope, period, data)),
        ),
      )}
      ${frame(
        sections.rules,
        this.reportBody(selection, this.rules, 'rules', (value) =>
          rulesContent(value, period),
        ),
      )}
      ${frame(sections.leftOut, leftOut)}
    `
  }

  /** The list of the deployments without complete evidence; it holds no archived repositories. */
  private unevidenced(
    scope: StatementScope,
    period: Period,
    { entries }: StatementData,
  ) {
    return this.flag('archived')
      ? undefined
      : unevidencedPath(
          scope,
          scope.kind === 'set' && setScope(scope, entries).mine,
          period,
        )
  }

  /** Whether the address asks for the names of people (`names`) or for archived repositories (`archived`). */
  private flag(name: 'names' | 'archived') {
    return new URLSearchParams(this.search).get(name) === '1'
  }

  private toggle(name: 'names' | 'archived') {
    const params = new URLSearchParams(this.search)
    if (this.flag(name)) {
      params.delete(name)
    } else {
      params.set(name, '1')
    }
    dispatchAddressChange(this, `?${params}`)
  }

  private loaded<T>(read: KeyedRead<T>): T | undefined {
    return read.state.kind === 'loaded' ? read.state.value : undefined
  }

  private export(data: StatementData, scope: StatementScope) {
    const selection = statementSelection(scope, data.entries)
    const query = selection && 'query' in selection ? selection.query : ''
    const members = this.loaded(this.members)
    downloadStatement(
      statementExport(
        {
          compliance: this.loaded(this.compliance),
          required: this.loaded(this.requirements),
          violations: this.loaded(this.violations),
          members,
          notChecked: members && notCheckedGroups(members),
          exemptions: this.loaded(this.exemptions),
          releases: this.loaded(this.releaseList),
          deployments: this.loaded(this.deploymentList),
          rules: this.loaded(this.rules),
        },
        {
          scope: Object.fromEntries(new URLSearchParams(query)),
          words: scopeWords(scope, data.entries),
          period: data.period,
          produced: data.produced,
          names: this.flag('names'),
        },
      ),
      this.ownerDocument,
    )
  }

  /** The body of a section built from a report of the selection. */
  private reportBody<T>(
    selection: TrendSelection,
    read: KeyedRead<T>,
    subject: string,
    loaded: (value: T) => TemplateResult | typeof nothing,
  ) {
    if (selection === undefined) {
      return html`<p>Nothing is recorded for this scope.</p>`
    }
    if ('hosts' in selection) {
      return html`<p>A history is kept per host, and this organization has owners on ${hostList.format(selection.hosts)}.</p>`
    }
    return this.body(read.state, read.retry, subject, loaded)
  }

  private body<T>(
    state: ReadState<T>,
    retry: () => void,
    subject: string,
    loaded: (value: T) => TemplateResult | typeof nothing,
  ) {
    if (state.kind === 'failed') {
      return html`<pb-error-state heading="Section unavailable"
        message=${`Cockpit could not read the ${subject} of this statement.`} retryable ?outage=${state.outage}
        @retry=${retry}></pb-error-state>`
    }
    return state.kind === 'loaded'
      ? loaded(state.value)
      : html`<p role="status">Loading…</p>`
  }

  private periodForm(period: Period) {
    return html`<form class="period" @submit=${this.changePeriod}>
      <label>From <input type="date" name="from" required .value=${period.from}></label>
      <label>To <input type="date" name="to" required .value=${period.to}></label>
      <button type="submit">Show period</button>
    </form>`
  }

  private readonly changePeriod = (event: SubmitEvent) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const params = new URLSearchParams(this.search)
    params.set('from', `${form.get('from') ?? ''}`)
    params.set('to', `${form.get('to') ?? ''}`)
    dispatchAddressChange(this, `?${params}`)
  }

  /** The classes of the policies of the chosen organization, to narrow the statement to one. */
  private classForm(scope: StatementScope) {
    const { choices } = this.classes
    if (scope.kind !== 'set' || scope.org === undefined) {
      return nothing
    }
    const { policyClass } = scope
    const chosen = policyClass
      ? classValue(policyClass.policy, policyClass.id)
      : ''
    const offered =
      policyClass && !choices.some(({ value }) => value === chosen)
        ? [...choices, { value: chosen, label: policyClass.id }]
        : choices
    return offered.length === 0
      ? nothing
      : html`<form class="class"><label>Class
          <select name="class" @change=${this.chooseClass}>
            <option value="" ?selected=${chosen === ''}>All classes</option>
            ${offered.map(
              ({ value, label }) =>
                html`<option value=${value} ?selected=${value === chosen}>${label}</option>`,
            )}
          </select></label></form>`
  }

  private readonly chooseClass = (event: Event) => {
    const { value } = event.target as HTMLSelectElement
    requestScope(this, { ...currentScope(), class: value || undefined }, 'push')
  }

  private readonly chooseRepository = (event: SubmitEvent) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const repository = `${form.get('repository') ?? ''}`.trim()
    if (repository) {
      const params = new URLSearchParams(this.search)
      params.set('repository', repository)
      dispatchAddressChange(this, `?${params}`)
    }
  }

  /** The address of this statement without its scope, where the page asks for one. */
  private otherScope() {
    const params = new URLSearchParams(withoutScope(this.search))
    params.delete('repository')
    params.delete('prop')
    return statementPath(Object.fromEntries(params))
  }

  /** Without a scope the page asks for one: a set through the scope control, or one repository. */
  private chooseScope(data: StatementData) {
    const organizations = organizationsIn(data.entries)
    return html`<section class="head" aria-labelledby="choose">
      <h2 id="choose">Choose the repositories</h2>
      <p>A statement covers a set of repositories or one repository. Choose a set:</p>
      <pb-scope-switch .scope=${{}} .organizations=${organizations}></pb-scope-switch>
      <form @submit=${this.chooseRepository}>
        <label>Or one repository
          <input name="repository" list="statement-repositories" required
            placeholder="host/organization/name"></label>
        <datalist id="statement-repositories">${data.entries.map(
          (entry) => html`<option value=${entry.repository}></option>`,
        )}</datalist>
        <button type="submit">Show statement</button>
      </form>
    </section>`
  }
}

customElements.define('pb-statement', StatementView)
