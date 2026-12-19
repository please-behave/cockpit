import { type CSSResult, css, html } from 'lit'
import { CockpitView } from './cockpit-view'
import {
  localChecksPath,
  type ReportName,
  reportPath,
  routePatterns,
} from './router'
import { scoped } from '../scope'

/** The fixed catalog of why:DEC-0048 that the cockpit shows, each with the question it answers. */
export const reportCatalog: Record<
  ReportName,
  { title: string; question: string }
> = {
  compliance: {
    title: 'Compliance over time',
    question:
      'How did the status of the repositories and the outcomes of their required Rule Sets change from day to day?',
  },
  violations: {
    title: 'Violation duration',
    question:
      'Since when and for how long did required Rule Sets fail, and which failures are still open?',
  },
  exemptions: {
    title: 'Exemptions',
    question:
      'Which repositories were monitored leniently or ignored and which required Rule Sets were waived, when, why and by whom?',
  },
  'rule-effectiveness': {
    title: 'Rule effectiveness',
    question:
      'Which rules failed how often at which execution point, and which never failed?',
  },
  'hook-friction': {
    title: 'Hook friction',
    question:
      'How many local runs did pushed commits need, and which rules held them up?',
  },
  'hook-coverage': {
    title: 'Hook coverage',
    question:
      'For which share of the checked commits do local hook runs exist, and where is the gap largest?',
  },
  'point-in-time': {
    title: 'Point in time',
    question:
      'What applied to a repository at the end of a day, and what was its state then?',
  },
}

/** The hook reports of an owner or repository live on the local checks page (REQ-0074). */
function catalogPath(name: ReportName) {
  return name === 'hook-friction' || name === 'hook-coverage'
    ? localChecksPath()
    : reportPath(name)
}

export class ReportsView extends CockpitView {
  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        ul {
          display: grid;
          gap: var(--space-3);
          margin-block: var(--space-4) 0;
          padding: 0;
          list-style: none;
        }

        h2, p { margin-block: 0; }
      }
    `,
  ]

  protected override heading() {
    return 'Reports'
  }

  protected override content() {
    return html`
      <p>Each report covers a scope and a period of UTC days and counts only the repositories you can see.</p>
      <ul>
        ${(
          Object.entries(reportCatalog) as [
            ReportName,
            (typeof reportCatalog)[ReportName],
          ][]
        ).map(
          ([name, { title, question }]) => html`<li>
            <h2><a data-route href=${scoped(catalogPath(name))}>${title}</a></h2>
            <p class="muted">${question}</p>
            ${
              name === 'exemptions'
                ? html`<p>The exemptions of one organization are on its
                  <a data-route href=${scoped(routePatterns.organizations)}>policies page</a>.</p>`
                : ''
            }
            ${
              name === 'rule-effectiveness'
                ? html`<p>The numbers of every rule for an organization, every repository or
                  your own are on the <a data-route href=${scoped(routePatterns.rules)}>rules page</a>,
                  those of the rules of one Rule Set on the page of that Rule Set.</p>`
                : ''
            }
            ${
              name === 'compliance'
                ? html`<p>How one Rule Set was met over time is on the page of that Rule Set,
                  which the <a data-route href=${scoped(routePatterns.rules)}>rules page</a> lists.</p>`
                : ''
            }
          </li>`,
        )}
      </ul>
    `
  }
}

customElements.define('pb-reports', ReportsView)
