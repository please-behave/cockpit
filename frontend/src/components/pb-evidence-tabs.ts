import { css, html, LitElement, nothing, type PropertyValues } from 'lit'
import { currentScope, scoped, watchScope } from '../scope'
import { linkStyles } from '../styles/links'
import { type EvidenceCounts, evidenceCounts } from '../views/evidence-counts'

type Tab = 'history' | 'releases' | 'deployments'

const tabs: {
  label: string
  href: string
  view: Tab
  count?: keyof EvidenceCounts
}[] = [
  { label: 'Runs', href: '/evidence', view: 'history' },
  {
    label: 'Releases',
    href: '/evidence?tab=releases',
    view: 'releases',
    count: 'releases',
  },
  {
    label: 'Deployments',
    href: '/evidence?tab=deployments',
    view: 'deployments',
    count: 'deployments',
  },
]

/** The counts read last, so that switching the tab keeps them while they are read again. */
let known: { scope: string; counts: EvidenceCounts } | undefined

/** The tabs of the Evidence page, with the counts of the scope of the address. */
export class EvidenceTabs extends LitElement {
  static override properties = {
    current: {},
    readAt: { attribute: false },
    counts: { state: true },
  }

  static override styles = [
    linkStyles,
    css`
      @layer components {
        nav {
          display: flex;
          white-space: nowrap;
        }

        a {
          display: flex;
          align-items: center;
          box-sizing: border-box;
          min-block-size: var(--target-min-size);
          min-inline-size: var(--target-min-size);
          padding-inline: var(--space-2);
          text-decoration: none;
        }

        a:first-child { margin-inline-start: calc(-1 * var(--space-2)); }

        .count {
          margin-inline-start: var(--space-1);
          color: var(--text-muted);
        }

        a[aria-current="page"] {
          font-weight: var(--weight-semibold);
          box-shadow: inset 0 -2px currentcolor;
        }

        a:hover { background: var(--surface-hover); }

        a:focus-visible {
          outline: var(--focus-ring);
          outline-offset: calc(-1 * var(--focus-offset));
        }
      }
    `,
  ]

  declare current: Tab
  /** When the page around the tabs was read; the counts are read again with it. */
  declare readAt: Date | undefined
  declare private counts: EvidenceCounts | undefined
  private countsScope: string | undefined
  private request?: AbortController
  private unwatchScope?: () => void

  override connectedCallback() {
    super.connectedCallback()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  override disconnectedCallback() {
    this.unwatchScope?.()
    this.request?.abort()
    this.countsScope = undefined
    super.disconnectedCallback()
  }

  /** Reads the counts again whenever the scope of the address changes or the page was refreshed. */
  protected override willUpdate(changed: PropertyValues<this>) {
    const scope = JSON.stringify(currentScope())
    const refreshed = changed.get('readAt') !== undefined
    if (scope === this.countsScope && !refreshed) {
      return
    }
    this.countsScope = scope
    this.request?.abort()
    this.counts = known?.scope === scope ? known.counts : undefined
    const request = new AbortController()
    this.request = request
    // Without counts the tabs keep their plain labels; the tab itself reports a failed read.
    evidenceCounts(request.signal).then(
      (counts) => {
        if (!request.signal.aborted) {
          known = { scope, counts }
          this.counts = counts
        }
      },
      () => undefined,
    )
  }

  override render() {
    return html`<nav aria-label="Evidence">
      ${tabs.map(
        ({ label, href, view, count }) => html`
        <a data-route href=${scoped(href)} aria-current=${view === this.current ? 'page' : nothing}>${label}${
          count && this.counts
            ? html` <span class="count">${this.counts[count]}</span>`
            : nothing
        }</a>
      `,
      )}
    </nav>`
  }
}

customElements.define('pb-evidence-tabs', EvidenceTabs)
