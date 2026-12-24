import { css, html, type CSSResult } from 'lit'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { scoped } from '../scope'
import { CockpitView } from './cockpit-view'

/** One page of the previous cockpit: its name, its former address and where it is now. */
interface MovedPage {
  page: string
  before: string
  now: string
  /** A working address of the successor. */
  href: string
}

/** Where each page of the previous cockpit is now, for viewers. */
const movedPages: MovedPage[] = [
  { page: 'Overview', before: '/', now: '/overview', href: '/overview' },
  {
    page: 'Repository list',
    before: '/repositories?health=…&monitoring=…&organization=…',
    now: '/repositories?s=…&mon=…&org=…',
    href: '/repositories',
  },
  {
    page: 'Repository',
    before: '/repositories/detail?repository=…',
    now: '/repositories/<organization>/<name>',
    href: '/repositories',
  },
  {
    page: 'Local checks',
    before: '/reports/hook-coverage, /reports/hook-friction',
    now: '/local-checks',
    href: '/local-checks',
  },
  {
    page: 'Repository as of a day',
    before: '/reports/point-in-time?repository=…&date=…',
    now: '/repositories/<organization>/<name>?on=<day>',
    href: '/repositories',
  },
  {
    page: 'Policies',
    before: '/organizations/policies?platform=…&host=…&owner=…',
    now: '/policies/<organization>',
    href: '/policies',
  },
  {
    page: 'Exemptions',
    before: '/reports/exemptions',
    now: '/policies/<organization>',
    href: '/policies',
  },
  { page: 'Rules', before: '/rules', now: '/rules', href: '/rules' },
  {
    page: 'Rule',
    before: '/rules/detail?source=…&path=…&id=…&version=…',
    now: 'unchanged',
    href: '/rules',
  },
  {
    page: 'Rule Set',
    before: '/rule-sets/detail?source=…&path=…&id=…&version=…',
    now: 'unchanged',
    href: '/rules',
  },
  {
    page: 'Rule effectiveness',
    before: '/reports/rule-effectiveness',
    now: '/rules',
    href: '/rules',
  },
  {
    page: 'Compliance over time',
    before: '/reports/compliance',
    now: '/overview, /policies/<organization>, the repository, the Rule Set',
    href: '/overview',
  },
  {
    page: 'Runs',
    before: '/attestations',
    now: '/evidence',
    href: '/evidence',
  },
  {
    page: 'Run',
    before: '/attestations/<id>',
    now: '/runs/<id>',
    href: '/evidence',
  },
  {
    page: 'Commit',
    before: '/commits/detail?repository=…&commit=…',
    now: 'unchanged',
    href: '/evidence',
  },
  {
    page: 'Releases',
    before: '/releases, /releases/repository?repository=…',
    now: '/evidence?tab=releases',
    href: '/evidence?tab=releases',
  },
  {
    page: 'Release',
    before: '/releases/detail?repository=…&version=…',
    now: '/releases/<organization>/<name>/<tag>',
    href: '/evidence?tab=releases',
  },
  {
    page: 'Deployments',
    before: '/deployments',
    now: '/evidence?tab=deployments',
    href: '/evidence?tab=deployments',
  },
  {
    page: 'Violations',
    before: '/reports/violations',
    now: '/statement',
    href: '/statement',
  },
  { page: 'Report catalog', before: '/reports', now: '/moved', href: '/moved' },
]

/** Each former report: the page or statement section that answers it now, or the sentence why nothing does. */
const formerReports: {
  id: string
  report: string
  answer: string
  href?: string
}[] = [
  {
    id: 'compliance',
    report: 'Compliance over time',
    answer:
      'The trend of the Overview, the History of a repository, a policies page and a Rule Set, and the statement, section 3.',
    href: '/overview',
  },
  {
    id: 'violations',
    report: 'Violations',
    answer: 'The statement, section 4: What was not met, and for how long.',
    href: '/statement#not-met',
  },
  {
    id: 'exemptions',
    report: 'Exemptions',
    answer:
      'The block Exemptions of a policies page, and the statement, section 6.',
    href: '/statement#exemptions',
  },
  {
    id: 'rule-effectiveness',
    report: 'Rule effectiveness',
    answer: 'The Rules page and each rule, and the statement, section 9.',
    href: '/rules',
  },
  {
    id: 'hook-friction',
    report: 'Hook friction',
    answer: 'The page Local checks.',
    href: '/local-checks',
  },
  {
    id: 'hook-coverage',
    report: 'Hook coverage',
    answer: 'The page Local checks.',
    href: '/local-checks',
  },
  {
    id: 'point-in-time',
    report: 'Point in time',
    answer: 'The repository page as of a day, from its History.',
    href: '/repositories',
  },
  {
    id: 'rule-numbers-of-a-repository',
    report: 'Rule numbers for one repository',
    answer:
      'No page answers this any more: the Rules page and the statement count rules across a scope, and a repository shows its runs.',
  },
  {
    id: 'local-checks-by-policy',
    report: 'Local checks by policy or Rule Set',
    answer:
      'No page answers this any more: local runs count for no requirement, so Local checks are shown by organization or repository only.',
  },
]

const columns: DataTableColumn[] = [
  { label: 'Page', share: 22, overflow: 'wrap' },
  { label: 'Address until now', share: 40, overflow: 'wrap' },
  { label: 'Address now', share: 38, overflow: 'wrap' },
]

const rows: DataTableRow[] = movedPages.map(({ page, before, now, href }) => ({
  key: page,
  cells: [
    page,
    html`<code>${before}</code>`,
    html`<a data-route href=${scoped(href)}>${
      now === 'unchanged' ? 'Unchanged' : html`<code>${now}</code>`
    }</a>`,
  ],
}))

/** "Where things moved": the former pages and reports and where each is answered now. */
export class MovedView extends CockpitView {
  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        :host { overflow-wrap: anywhere; }
        section { margin-block-start: var(--space-4); }
        dl { display: grid; gap: var(--space-2); }
        dd { margin: 0; }
      }
    `,
  ]

  protected override heading() {
    return 'Where things moved'
  }

  protected override content() {
    return html`<p id="verdict">Every address of the previous cockpit still works and leads to the page that answers it now.</p>
      <section aria-labelledby="pages">
        <h2 id="pages">Pages</h2>
        <pb-data-table label="Pages and their addresses" hide-caption name="moved-pages"
          .columns=${columns} .rows=${rows} row-header-column="0"></pb-data-table>
      </section>
      <section aria-labelledby="reports">
        <h2 id="reports">Former reports</h2>
        <dl>${formerReports.map(
          ({ id, report, answer, href }) => html`<div id=${`report-${id}`}>
            <dt>${href ? html`<a data-route href=${scoped(href)}>${report}</a>` : report}</dt>
            <dd>${answer}</dd>
          </div>`,
        )}</dl>
      </section>`
  }
}

customElements.define('pb-moved', MovedView)
