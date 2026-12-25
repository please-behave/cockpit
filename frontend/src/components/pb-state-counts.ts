import { css, html, LitElement, nothing, type TemplateResult } from 'lit'
import type { ChartTone } from '../charts'
import {
  type CountedState,
  countedStates,
  repositoryStateLabels,
} from '../repository-state'
import { scoped } from '../scope'
import { repositoriesOnDay } from '../views/router'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'
import './pb-sparkline'
import './pb-status-pill'
import './pb-widget'

const tones = {
  'in-order': 'passed',
  'to-fix': 'failed',
  'not-checked': 'not-run',
} satisfies Record<CountedState, ChartTone>

/** The states of the last week per day, and how each moved against a week ago. */
export interface StateHistory {
  start: string
  end: string
  values: Record<CountedState, readonly (number | null)[]>
  /** Absent while the history does not reach back a week. */
  changes?: Record<CountedState, TemplateResult>
}

/** The repositories behind the number of a day; a day without any has no list. */
const dayLink = (state: CountedState) => (day: string, value: number) =>
  value > 0
    ? { label: 'Show repositories', href: repositoriesOnDay(day, state) }
    : undefined

/**
 * One card per state with its word and symbol, the number of repositories in it, a number above zero
 * linking to its list, and, with a history, its sparkline and change. A card keeps its height without
 * one, so that the page does not move when the history arrives.
 */
export class StateCounts extends LitElement {
  static override properties = {
    counts: { attribute: false },
    hrefs: { attribute: false },
    history: { attribute: false },
    terms: { attribute: false },
  }

  static override styles = [
    linkStyles,
    textStyles,
    css`
      @layer components {
        .cards {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
          gap: var(--space-3);
        }

        h2 { margin: 0; }

        /* The pill draws its own text, so the link underlines it with a border. */
        a:any-link.term {
          line-height: var(--line-heading);
          border-block-end: 1px solid var(--text-muted);
          text-decoration: none;
        }
        a:any-link.term:hover { border-block-end-color: var(--text); }

        .count {
          font-size: var(--type-heading);
          font-weight: var(--weight-semibold);
          line-height: var(--line-heading);
          font-variant-numeric: tabular-nums;
        }

        a:any-link.count {
          justify-self: start;
          text-decoration: none;
        }
        a:any-link.count:hover { text-decoration: underline; }
        .zero { color: var(--text-muted); }

        .row {
          display: flex;
          align-items: center;
          gap: var(--space-4);
        }

        .figure { flex: 1; min-inline-size: 0; min-block-size: 1.5rem; }
        .figure pb-sparkline { max-inline-size: none; }
        .change { min-block-size: 1lh; }
      }
    `,
  ]

  declare counts: Record<CountedState, number>
  declare hrefs: Record<CountedState, string>
  declare history: StateHistory | undefined
  /** Where the glossary explains each state. */
  declare terms: Record<CountedState, string>

  private card(state: CountedState) {
    const count = this.counts[state]
    const label = repositoryStateLabels[state]
    const history = this.history
    const number =
      count > 0
        ? html`<a class="count" data-route href=${scoped(this.hrefs[state])}
            aria-label=${`${count} ${label}`}>${count}</a>`
        : html`<span class="count zero">0</span>`
    return html`<pb-widget heading-level="3" fill>
      <a slot="heading" class="term" data-route href=${scoped(this.terms[state])}><pb-status-pill .status=${label}></pb-status-pill></a>
      <div class="row">
        ${number}
        <div class="figure">${
          history
            ? html`<pb-sparkline compared .label=${label} .tone=${tones[state]}
                .start=${history.start} .end=${history.end}
                .values=${history.values[state]} .link=${dayLink(state)}></pb-sparkline>`
            : nothing
        }</div>
      </div>
      <div slot="note" class="change">${history?.changes?.[state] ?? nothing}</div>
    </pb-widget>`
  }

  override render() {
    return html`<h2 class="visually-hidden">Repositories by state</h2>
      <div class="cards">${countedStates.map((state) => this.card(state))}</div>`
  }
}

customElements.define('pb-state-counts', StateCounts)
