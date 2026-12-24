import { type CSSResult, css, html, nothing } from 'lit'
import {
  anchorOf,
  type GlossaryEntry,
  glossary,
  notHeld,
  recordWorth,
} from '../glossary'
import { compareText } from '../repository-health'
import { ledgerVersion, timeZone } from '../time-zone'
import { CockpitView } from './cockpit-view'

const entries = [...glossary].sort((left, right) =>
  compareText(left.term, right.term),
)

/** The sections below the entries, which the filter does not hide. */
const sections = [notHeld, recordWorth]

function words(entry: GlossaryEntry) {
  return [entry.term, entry.product, entry.previously, entry.meaning]
    .join(' ')
    .toLowerCase()
}

function matches(entry: GlossaryEntry, filter: string) {
  const text = words(entry)
  return filter
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => text.includes(word))
}

/** The release versions that are known, in one line; a build that is no release has none. */
function versions() {
  const known = [
    ['Cockpit', import.meta.env.VITE_COCKPIT_VERSION],
    ['Ledger', ledgerVersion()],
  ].filter(([, version]) => version)
  return known.length > 0
    ? html`<p id="versions" class="muted">${known.map((pair) => pair.join(' ')).join(' · ')}</p>`
    : nothing
}

class GlossaryView extends CockpitView {
  static override properties = {
    filter: { state: true },
    marked: { state: true },
  }

  static override styles = [
    CockpitView.styles as CSSResult,
    css`
      @layer components {
        .filter {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2);
        }
        .filter input {
          flex: 1 1 12rem;
          min-inline-size: 0;
          max-inline-size: 24rem;
        }
        [role='status']:empty {
          margin-block: 0;
        }
        h2 {
          scroll-margin-block-start: var(--space-4);
        }
        .entries > div {
          padding: var(--space-2);
          scroll-margin-block-start: var(--space-4);
        }
        .entries dd {
          margin-inline-start: 0;
          max-inline-size: var(--measure-prose);
        }
        .entries dd p {
          margin-block: var(--space-1) 0;
        }
      }
    `,
  ]

  declare private filter: string
  declare private marked: string | undefined

  constructor() {
    super()
    this.filter = ''
    this.marked = undefined
  }

  override connectedCallback() {
    super.connectedCallback()
    window.addEventListener('hashchange', this.followFragment)
    void this.updateComplete.then(() => {
      if (this.isConnected) {
        this.followFragment()
      }
    })
  }

  override disconnectedCallback() {
    window.removeEventListener('hashchange', this.followFragment)
    super.disconnectedCallback()
  }

  /** The content is in a shadow tree, where the browser does not find a fragment on its own. */
  private readonly followFragment = () => {
    const anchor = decodeURIComponent(window.location.hash.slice(1))
    if (sections.some(({ heading }) => anchorOf(heading) === anchor)) {
      this.marked = undefined
      void this.updateComplete.then(() =>
        this.reach(anchor, (target) => target),
      )
      return
    }
    if (!entries.some(({ term }) => anchorOf(term) === anchor)) {
      this.marked = undefined
      return
    }
    this.filter = ''
    this.marked = anchor
    void this.updateComplete.then(() =>
      this.reach(anchor, (term) => term.closest('div')),
    )
  }

  /** Scrolls the block of the fragment's element into view and moves the focus to the element. */
  private reach(
    anchor: string,
    block: (target: HTMLElement) => Element | null,
  ) {
    const target = this.renderRoot.querySelector<HTMLElement>(
      `[id="${anchor}"]`,
    )
    if (target) {
      block(target)?.scrollIntoView({ block: 'start' })
      target.focus({ preventScroll: true })
    }
  }

  protected override readonly followsFragment = true

  protected override heading() {
    return 'Glossary'
  }

  private entry(entry: GlossaryEntry) {
    const anchor = anchorOf(entry.term)
    return html`<div class=${anchor === this.marked ? 'marked' : nothing}>
      <dt><a id=${anchor} href=${`#${anchor}`}>${entry.term}</a></dt>
      <dd>
        ${entry.product ? html`<p>Product term: ${entry.product}</p>` : nothing}
        ${entry.previously ? html`<p>Previously in the cockpit: ${entry.previously}</p>` : nothing}
        <p>${entry.meaning}</p>
      </dd>
    </div>`
  }

  protected override content() {
    const zone = timeZone()
    const shown = entries.filter((entry) => matches(entry, this.filter.trim()))
    return html`
      <p>The cockpit uses these words. Where the command line, the ledger or the documentation use another word, it is named as the product term.</p>
      ${zone ? html`<p>Calendar days are days in the time zone ${zone}, for every viewer. Times of day are in the time zone of your browser.</p>` : nothing}
      <p class="filter">
        <label for="glossary-filter">Filter</label>
        <input id="glossary-filter" type="search" autocomplete="off" .value=${this.filter}
          @input=${(event: InputEvent) => {
            this.filter = (event.target as HTMLInputElement).value
          }}>
      </p>
      <p role="status">${shown.length === 0 ? 'No term matches the filter.' : nothing}</p>
      <dl class="entries definitions">${shown.map((entry) => this.entry(entry))}</dl>
      ${sections.map(({ heading, sentence, items }) => {
        const anchor = anchorOf(heading)
        return html`<section aria-labelledby=${anchor}>
          <h2 id=${anchor} tabindex="-1">${heading}</h2>
          <p>${sentence}</p>
          <ul>${items.map((item) => html`<li>${item}</li>`)}</ul>
        </section>`
      })}
      ${versions()}
    `
  }
}

customElements.define('pb-glossary', GlossaryView)
