import { css, html, LitElement } from 'lit'
import {
  type CountedState,
  countedStates,
  repositoryStateLabels,
} from '../repository-state'
import { scoped } from '../scope'
import { linkStyles } from '../styles/links'
import './pb-status-pill'

/** The number of repositories in each state with its word and symbol; a number above zero links to its list. */
export class StateCounts extends LitElement {
  static override properties = {
    counts: { attribute: false },
    hrefs: { attribute: false },
  }

  static override styles = [
    linkStyles,
    css`
      @layer components {
        ul {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-3) var(--space-6);
          margin: 0;
          padding: 0;
          list-style: none;
        }

        li {
          display: grid;
          justify-items: start;
          gap: var(--space-1);
        }

        .count {
          font-size: var(--type-heading);
          font-weight: var(--weight-semibold);
          line-height: var(--line-heading);
          font-variant-numeric: tabular-nums;
        }

        a:any-link.count { text-decoration: none; }
        a:any-link.count:hover { text-decoration: underline; }
        .zero { color: var(--text-muted); }
      }
    `,
  ]

  declare counts: Record<CountedState, number>
  declare hrefs: Record<CountedState, string>

  override render() {
    return html`<ul>${countedStates.map((state) => {
      const count = this.counts[state]
      const label = repositoryStateLabels[state]
      const number =
        count > 0
          ? html`<a class="count" data-route href=${scoped(this.hrefs[state])}
              aria-label=${`${count} ${label}`}>${count}</a>`
          : html`<span class="count zero">0</span>`
      return html`<li>${number}<pb-status-pill .status=${label}></pb-status-pill></li>`
    })}</ul>`
  }
}

customElements.define('pb-state-counts', StateCounts)
