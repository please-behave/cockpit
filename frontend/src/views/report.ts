import { type CSSResult, css, html, nothing, type TemplateResult } from 'lit'
import {
  ApiError,
  type PolicyOwner,
  pointInTimeReport,
  report as readReport,
  repositoryOverview,
} from '../api/client'
import { reportDateMarkup } from '../components/pb-date'
import type { FilterChange } from '../components/filter-state'
import { CockpitView } from './cockpit-view'
import { complianceContent } from './report-compliance'
import { downloadExport, type ReportData, reportExport } from './report-export'
import { countLabel, periodMarkup } from './report-format'
import { hookCoverageContent, hookFrictionContent } from './report-hooks'
import { exemptionsContent, violationsContent } from './report-intervals'
import { pointInTimeContent } from './report-point-in-time'
import { ruleEffectivenessContent } from './report-rules'
import {
  parsePointInTimeRequest,
  parseReportRequest,
  periodProblem,
  reportQuery,
  ruleSelectionQuery,
  type Scope,
  type ScopeKind,
  scopeKindLabels,
  scopeLabel,
  scopeValues,
  todayUtc,
} from './report-request'
import { reportCatalog } from './reports'
import { type ReportName, repositoryOwner } from './router'

interface Choices {
  owners: { value: string; label: string }[]
  repositories: string[]
}

interface Loaded {
  choices: Choices
  /** The report for the requested scope and period; absent until a complete request is in the address. */
  result?: ReportData | 'rejected'
  /** The moment of the read, against which open intervals are measured. */
  now: Date
}

type FormField =
  | 'scope'
  | 'owner'
  | 'repository'
  | 'source'
  | 'path'
  | 'key'
  | 'from'
  | 'to'
  | 'date'

const identityFieldNames = ['source', 'path', 'key'] as const
const identityFields = {
  policy: {
    labels: ['Policy source', 'Path', 'Branch ref'],
    defaults: ['', '.', 'refs/heads/main'],
  },
  'rule-set': {
    labels: ['Rule Set source', 'Path', 'Rule Set ID'],
    defaults: ['', '', ''],
  },
}

const ownerValue = ({ platform, host, owner }: PolicyOwner) =>
  JSON.stringify([platform, host, owner])

function parseOwner(value: string): PolicyOwner | undefined {
  try {
    const [platform, host, owner, extra] = JSON.parse(value) as unknown[]
    return [platform, host, owner].every(
      (part) => typeof part === 'string' && part,
    ) && extra === undefined
      ? {
          platform: platform as string,
          host: host as string,
          owner: owner as string,
        }
      : undefined
  } catch {
    return undefined
  }
}

function choicesFrom(
  entries: readonly { repository: string; platform: string | null }[],
): Choices {
  const owners = new Map<string, string>()
  for (const { repository, platform } of entries) {
    const owner = repositoryOwner(repository, platform)
    if (owner) {
      owners.set(ownerValue(owner), `${owner.host}/${owner.owner}`)
    }
  }
  return {
    owners: [...owners]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    repositories: entries.map(({ repository }) => repository).sort(),
  }
}

/** One report of the catalog: the form for its scope and period, its charts and tables, the JSON export and the print view. */
export class ReportView extends CockpitView<Loaded> {
  static override properties = {
    report: { type: String },
    search: { type: String },
    scopeKind: { state: true },
    problem: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        .question { margin-block: var(--space-1) var(--space-3); }

        form {
          display: flex;
          flex-wrap: wrap;
          align-items: end;
          gap: var(--space-2) var(--space-3);
          margin-block-end: var(--space-4);
        }

        label {
          display: grid;
          gap: var(--space-1);
          min-inline-size: 0;
        }

        .wide-field { flex: 1 1 16rem; }
        input, select { min-inline-size: 0; max-inline-size: 100%; }
        form [role="alert"] { flex-basis: 100%; margin: 0; }

        .summary {
          display: flex;
          flex-wrap: wrap;
          align-items: start;
          justify-content: space-between;
          gap: var(--space-2) var(--space-4);
        }

        dl {
          display: grid;
          grid-template-columns: max-content minmax(0, 1fr);
          gap: var(--space-1) var(--space-3);
          margin: 0;
          overflow-wrap: anywhere;
        }

        dd { margin: 0; }

        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-2);
        }

        .history, .statement, .limit { margin-block: var(--space-3) 0; }
        .chart, .entries { display: block; margin-block-start: var(--space-6); }
        .entries h2 { margin-block: 0 var(--space-2); }

        @media print {
          form, .actions { display: none; }
        }
      }
    `,
  ]

  protected override readonly refreshable = true
  protected override readonly periodic = false

  declare report: ReportName
  declare search: string
  declare private scopeKind: ScopeKind | undefined
  declare private problem: { field: FormField; message: string } | undefined

  constructor() {
    super()
    this.report = 'compliance'
    this.search = ''
  }

  private get pointInTime() {
    return this.report === 'point-in-time'
  }

  protected override heading() {
    return reportCatalog[this.report].title
  }

  protected override async read(signal: AbortSignal): Promise<Loaded> {
    const now = new Date()
    const overview = repositoryOverview(signal, { includeArchived: true })
    const result = this.readReport(signal, now).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === 'invalid_query') {
        return 'rejected' as const
      }
      throw error
    })
    const [{ repositories }, data] = await Promise.all([overview, result])
    return {
      choices: choicesFrom(repositories),
      now,
      ...(data ? { result: data } : {}),
    }
  }

  private async readReport(
    signal: AbortSignal,
    now: Date,
  ): Promise<ReportData | undefined> {
    if (this.report === 'point-in-time') {
      const request = parsePointInTimeRequest(this.search, now)
      return request.valid
        ? {
            report: 'point-in-time',
            data: await pointInTimeReport(
              request.repository,
              request.date,
              signal,
            ),
          }
        : undefined
    }
    const request = parseReportRequest(this.search, now)
    if (!(request.valid && request.scope)) {
      return undefined
    }
    const query = reportQuery(request.scope, request.period)
    switch (this.report) {
      case 'compliance':
        return {
          report: this.report,
          data: await readReport('compliance', query, signal),
        }
      case 'violations':
        return {
          report: this.report,
          data: await readReport('violations', query, signal),
        }
      case 'rule-effectiveness':
        for (const [name, value] of ruleSelectionQuery(this.search)) {
          query.set(name, value)
        }
        return {
          report: this.report,
          data: await readReport('rule-effectiveness', query, signal),
        }
      case 'hook-friction':
        return {
          report: this.report,
          data: await readReport('hook-friction', query, signal),
        }
      case 'hook-coverage':
        return {
          report: this.report,
          data: await readReport('hook-coverage', query, signal),
        }
      default:
        return {
          report: 'exemptions',
          data: await readReport('exemptions', query, signal),
        }
    }
  }

  private fieldProblem(field: FormField) {
    return this.problem?.field === field ? 'true' : nothing
  }

  private describedBy(field: FormField) {
    return this.problem?.field === field ? 'form-problem' : nothing
  }

  private focusField(field: FormField) {
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>(`[name="${field}"]`)?.focus(),
    )
  }

  private fail(field: FormField, message: string) {
    this.problem = { field, message }
    this.focusField(field)
  }

  private navigate(query: URLSearchParams) {
    this.problem = undefined
    this.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        bubbles: true,
        composed: true,
        detail: { search: `?${query}`, history: 'push' },
      }),
    )
  }

  private scopeFrom(form: FormData, kind: ScopeKind): Scope | undefined {
    const text = (name: string) => String(form.get(name) ?? '').trim()
    switch (kind) {
      case 'owner': {
        const owner = parseOwner(text('owner'))
        if (!owner) {
          this.fail('owner', 'Choose an owner.')
          return undefined
        }
        return { kind, ...owner }
      }
      case 'repository':
        if (!text('repository')) {
          this.fail('repository', 'Enter a repository.')
          return undefined
        }
        return { kind, repository: text('repository') }
      default: {
        const [source, path, key] = ['source', 'path', 'key'].map(text)
        const missing = (
          [
            ['source', source],
            ['path', path],
            ['key', key],
          ] as const
        ).find(([, value]) => !value)
        if (missing || !(source && path && key)) {
          this.fail(
            missing?.[0] ?? 'source',
            'Enter the source, path and identity of the scope.',
          )
          return undefined
        }
        return kind === 'policy'
          ? { kind, source, path, ref: key }
          : { kind, source, path, id: key }
      }
    }
  }

  private submit(event: SubmitEvent) {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const today = todayUtc()
    if (this.pointInTime) {
      const repository = String(form.get('repository') ?? '').trim()
      const date = String(form.get('date') ?? '')
      if (!repository) {
        this.fail('repository', 'Enter a repository.')
      } else if (!date || date > today) {
        this.fail('date', 'Enter a day up to today.')
      } else {
        this.navigate(new URLSearchParams({ repository, date }))
      }
      return
    }
    const kind = this.currentScopeKind()
    const scope = this.scopeFrom(form, kind)
    if (!scope) {
      return
    }
    const period = {
      from: String(form.get('from') ?? ''),
      to: String(form.get('to') ?? ''),
    }
    const problem = periodProblem(period, today)
    if (problem) {
      this.fail(problem.field, problem.message)
      return
    }
    this.navigate(reportQuery(scope, period))
  }

  private currentScopeKind(): ScopeKind {
    return (
      this.scopeKind ?? parseReportRequest(this.search).scope?.kind ?? 'owner'
    )
  }

  private changeScopeKind(event: Event) {
    this.scopeKind = (event.target as HTMLSelectElement).value as ScopeKind
    this.problem = undefined
  }

  private alert() {
    return this.problem
      ? html`<p role="alert" id="form-problem">${this.problem.message}</p>`
      : nothing
  }

  private input(name: FormField, label: string, value: string, wide = false) {
    return html`<label class=${wide ? 'wide-field' : nothing}>${label}
      <input name=${name} .value=${value} aria-invalid=${this.fieldProblem(name)}
        aria-describedby=${this.describedBy(name)}></label>`
  }

  private repositoryInput(choices: Choices, value: string) {
    return html`<label class="wide-field">Repository
      <input name="repository" list="report-repositories" autocomplete="off" .value=${value}
        aria-invalid=${this.fieldProblem('repository')}
        aria-describedby=${this.describedBy('repository')}></label>
      <datalist id="report-repositories">${choices.repositories.map(
        (repository) => html`<option value=${repository}></option>`,
      )}</datalist>`
  }

  private ownerField(scope: Scope | undefined, choices: Choices) {
    const selected = scope?.kind === 'owner' ? ownerValue(scope) : ''
    return html`<label class="wide-field">Owner
      <select name="owner" aria-invalid=${this.fieldProblem('owner')}
        aria-describedby=${this.describedBy('owner')}>
        ${choices.owners.length === 0 ? html`<option value="">No visible owner</option>` : nothing}
        ${choices.owners.map(
          (owner) =>
            html`<option value=${owner.value} ?selected=${owner.value === selected}>${owner.label}</option>`,
        )}
      </select></label>`
  }

  private scopeFields(
    kind: ScopeKind,
    scope: Scope | undefined,
    choices: Choices,
  ) {
    const current = scope?.kind === kind ? scope : undefined
    if (kind === 'owner') {
      return this.ownerField(current, choices)
    }
    if (kind === 'repository') {
      return this.repositoryInput(
        choices,
        current?.kind === 'repository' ? current.repository : '',
      )
    }
    const { labels, defaults } = identityFields[kind]
    const values = current ? scopeValues(current) : defaults
    return identityFieldNames.map((name, index) =>
      this.input(name, labels[index] ?? '', values[index] ?? '', index === 0),
    )
  }

  private form(choices: Choices) {
    const today = todayUtc()
    if (this.pointInTime) {
      const request = parsePointInTimeRequest(this.search)
      return html`<form novalidate aria-label="Repository and date" @submit=${this.submit}>
        ${this.repositoryInput(choices, request.repository)}
        <label>Date <input type="date" name="date" max=${today} .value=${request.date}
          aria-invalid=${this.fieldProblem('date')}
          aria-describedby=${this.describedBy('date')}></label>
        <button type="submit">Show report</button>
        ${this.alert()}
      </form>`
    }
    const request = parseReportRequest(this.search)
    const kind = this.currentScopeKind()
    return html`<form novalidate aria-label="Scope and period" @submit=${this.submit}>
      <label>Scope
        <select name="scope" @change=${this.changeScopeKind}>
          ${(Object.entries(scopeKindLabels) as [ScopeKind, string][]).map(
            ([value, label]) =>
              html`<option value=${value} ?selected=${value === kind}>${label}</option>`,
          )}
        </select></label>
      ${this.scopeFields(kind, request.scope, choices)}
      <label>From <input type="date" name="from" max=${today} .value=${request.period.from}
        aria-invalid=${this.fieldProblem('from')}
        aria-describedby=${this.describedBy('from')}></label>
      <label>To <input type="date" name="to" max=${today} .value=${request.period.to}
        aria-invalid=${this.fieldProblem('to')}
        aria-describedby=${this.describedBy('to')}></label>
      <button type="submit">Show report</button>
      ${this.alert()}
    </form>`
  }

  private exportReport(data: ReportData) {
    downloadExport(
      reportExport(
        reportCatalog[this.report].title,
        data,
        new URLSearchParams(this.search),
        new Date(),
      ),
      this.ownerDocument,
    )
  }

  private summary(data: ReportData) {
    const visible = countLabel(
      data.data.repositories,
      'repository',
      'repositories',
    )
    let facts: TemplateResult | typeof nothing
    if (this.pointInTime) {
      const request = parsePointInTimeRequest(this.search)
      facts = html`<dt>Repository</dt><dd>${request.repository}</dd>
        <dt>Date</dt><dd>${reportDateMarkup(request.date)}</dd>`
    } else {
      const { scope, period } = parseReportRequest(this.search)
      facts = scope
        ? html`<dt>Scope</dt><dd>${scopeKindLabels[scope.kind]} ${scopeLabel(scope)}</dd>
          <dt>Period</dt><dd>${periodMarkup(period)} (UTC)</dd>`
        : nothing
    }
    return html`<div class="summary">
      <dl>
        ${facts}
        <dt>Visible</dt><dd>${visible} in scope</dd>
      </dl>
      <div class="actions">
        <button type="button" @click=${() => this.exportReport(data)}>Export JSON</button>
        <button type="button" @click=${() => window.print()}>Print</button>
      </div>
    </div>
    ${
      data.data.repositories === 0 && !this.pointInTime
        ? html`<p class="statement">You can see no repository in this scope, so the report is empty.</p>`
        : nothing
    }`
  }

  private body(data: ReportData, now: Date) {
    if (data.report === 'point-in-time') {
      const { repository, date } = parsePointInTimeRequest(this.search)
      return pointInTimeContent(data.data, repository, date)
    }
    const { scope, period } = parseReportRequest(this.search)
    if (data.report === 'compliance') {
      return complianceContent(data.data, period)
    }
    switch (data.report) {
      case 'violations':
        return violationsContent(data.data, period, now)
      case 'rule-effectiveness':
        return ruleEffectivenessContent(
          data.data,
          period,
          scope ? reportQuery(scope, period) : new URLSearchParams(),
        )
      case 'hook-friction':
        return hookFrictionContent(data.data, period)
      case 'hook-coverage':
        return hookCoverageContent(data.data, period)
      default:
        return exemptionsContent(data.data, period)
    }
  }

  protected override content(loaded?: Loaded) {
    const question = html`<p class="question muted">${reportCatalog[this.report].question}</p>`
    if (!loaded) {
      return question
    }
    const { result } = loaded
    let section: TemplateResult
    if (result === 'rejected') {
      section = html`<p role="alert">The ledger rejected this scope or period. Check the values and show the report again.</p>`
    } else if (result) {
      section = html`<section aria-label="Report">${this.summary(result)}${this.body(result, loaded.now)}</section>`
    } else {
      section = html`<p class="muted">${this.pointInTime ? 'Choose a repository and a day' : 'Choose a scope and a period'}, then show the report.</p>`
    }
    return html`${question}${this.form(loaded.choices)}${section}`
  }
}

customElements.define('pb-report', ReportView)
