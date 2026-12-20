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
  policySummary,
  report,
  type RepositoryOverviewEntry,
  repositoryOverview,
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
import { counted } from '../line-breaks'
import { inScope } from '../scope'
import { CockpitView } from './cockpit-view'
import type { TrendSelection } from './overview-trend'
import { type Period, periodProblem, todayUtc } from './report-request'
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
  statementPeriod,
  statementScope,
  statementSelection,
} from './statement-scope'

interface StatementData {
  entries: RepositoryOverviewEntry[]
  scope: StatementScope | undefined
  period: Period
  /** When the statement was produced, as an ISO time. */
  produced: string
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
      'The repositories with history by their state at the end of the first and the last day of the period, in UTC.',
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
} as const satisfies Record<string, SectionFrame>

function frame(section: SectionFrame, body: TemplateResult | typeof nothing) {
  return html`<section id=${section.id} aria-labelledby=${`${section.id}-heading`}>
    <h2 id=${`${section.id}-heading`}>${section.number}. ${section.title}</h2>
    <p class="definition muted">${section.definition}</p>
    ${body}
  </section>`
}

export class StatementView extends CockpitView<StatementData> {
  static override styles = [
    repositoryReferenceStyles,
    CockpitView.styles as CSSResult,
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
        input { min-inline-size: 0; }
        h4 { margin-block: var(--space-3) var(--space-1); }
      }
    `,
  ]

  private readonly compliance = new KeyedRead<ComplianceReport>(this)
  private readonly violations = new KeyedRead<ViolationReport>(this)
  private readonly requirements = new KeyedRead<Required>(this)
  /** The scope, period and repositories once the page read them. */
  private known: StatementData | undefined

  protected override async read(signal: AbortSignal): Promise<StatementData> {
    const overview = await repositoryOverview(signal)
    const { search } = window.location
    const data = {
      entries: overview.repositories,
      scope: statementScope(search),
      period: statementPeriod(search, todayUtc()),
      produced: new Date().toISOString(),
    }
    this.known = data
    return data
  }

  /** Starts the read of each section once scope and period are known and valid. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const known = this.readable()
    const query = known?.query
    const { from, to } = known?.period ?? { from: '', to: '' }
    const key = query && `${query} ${from} ${to}`
    const params = () => {
      const result = new URLSearchParams(query)
      result.set('from', from)
      result.set('to', to)
      return result
    }
    this.compliance.follow(key, (signal) =>
      report('compliance', params(), signal),
    )
    this.violations.follow(key, (signal) => {
      const result = params()
      if (known?.scope.kind === 'repository') {
        result.set('outcomes', 'all')
      }
      return report('violations', result, signal)
    })
    this.requirements.follow(
      known && `${JSON.stringify(known.scope)} ${to}`,
      (signal) =>
        known
          ? this.readRequired(known.scope, known.entries, to, signal)
          : Promise.reject(new Error('no scope')),
    )
  }

  /** The scope and period once known and valid, with the report query of the scope where it has one. */
  private readable() {
    const known = this.known
    if (
      known?.scope === undefined ||
      periodProblem(known.period, todayUtc()) !== undefined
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
    entries: RepositoryOverviewEntry[],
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
    const members = scope.policyClass
      ? (
          await repositoryOverview(signal, {
            policyClass: scope.policyClass,
          })
        ).repositories
      : entries
    const chosen = setScope(scope, entries)
    const owners = ownersOf(members.filter((entry) => inScope(entry, chosen)))
    return {
      kind: 'set',
      owners: await Promise.all(
        owners.map(async (owner) => ({
          owner,
          summary: await optional(policySummary(owner, signal)),
        })),
      ),
    }
  }

  protected override heading() {
    return 'Statement for a period'
  }

  protected override content(data?: StatementData) {
    if (!data) {
      return html``
    }
    const { scope, period } = data
    if (scope === undefined) {
      return this.chooseScope(data)
    }
    const problem = periodProblem(period, todayUtc())
    return html`
      <section class="head" aria-label="Scope and period">
        <p id="verdict">This statement covers ${scopeWords(scope, data.entries)}
          from ${reportDateMarkup(period.from)} to ${reportDateMarkup(period.to)}${this.coverage()}.
          Produced <pb-time value=${data.produced}></pb-time>.</p>
        ${this.periodForm(period)}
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

  private sections(data: StatementData, scope: StatementScope) {
    const selection = statementSelection(scope, data.entries)
    const { period } = data
    const required = this.requirements.state
    const markers =
      required.kind === 'loaded' ? requirementMarkers(required.value) : []
    return html`
      ${frame(
        sections.summary,
        this.reportBody(selection, this.compliance, 'summary', (value) =>
          summaryContent(value, period),
        ),
      )}
      ${frame(
        sections.required,
        this.body(
          required,
          this.requirements.retry,
          'what was required',
          (value) => requiredContent(value, period, todayUtc()),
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
          notMetContent(value, period, scope.kind === 'repository', new Date()),
        ),
      )}
    `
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
        message=${`Cockpit could not read the ${subject} of this statement.`} retryable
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
    const params = new URLSearchParams(window.location.search)
    params.set('from', `${form.get('from') ?? ''}`)
    params.set('to', `${form.get('to') ?? ''}`)
    dispatchAddressChange(this, `?${params}`)
  }

  private readonly chooseRepository = (event: SubmitEvent) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const repository = `${form.get('repository') ?? ''}`.trim()
    if (repository) {
      const params = new URLSearchParams(window.location.search)
      params.set('repository', repository)
      dispatchAddressChange(this, `?${params}`)
    }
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
