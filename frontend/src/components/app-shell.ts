import './pb-go-to'
import { css, html, LitElement, nothing } from 'lit'
import logo from '../../brand/logo.svg'
import logoDark from '../../brand/logo-dark.svg'
import { controlStyles } from '../styles/controls'
import { linkStyles } from '../styles/links'
import type { RefreshState } from '../views/cockpit-view'
import type { Route } from '../views/router'
import type { IconName } from './icons'
import './pb-icon'
import './pb-nav-tab'
import { setupGuideUrl } from './pb-next-steps'
import './pb-refresh-status'
import './pb-theme-toggle'
import { currentScope, scoped, watchScope } from '../scope'
import { type EvidenceCounts, evidenceCounts } from '../views/evidence-counts'

type View = Route['view']

const segments: {
  label: string
  href: string
  icon: IconName
  views: readonly View[]
}[] = [
  {
    label: 'Overview',
    href: '/overview',
    icon: 'overview',
    views: ['overview'],
  },
  {
    label: 'Repositories',
    href: '/repositories',
    icon: 'repositories',
    views: ['repositories', 'repository', 'local-checks'],
  },
  {
    label: 'Policies',
    href: '/policies',
    icon: 'policies',
    views: ['organizations', 'policies'],
  },
  {
    label: 'Rules',
    href: '/rules',
    icon: 'rules',
    views: ['rules', 'rule', 'rule-set'],
  },
  {
    label: 'Evidence',
    href: '/evidence',
    icon: 'evidence',
    views: [
      'history',
      'detail',
      'releases',
      'release',
      'deployments',
      'commit',
    ],
  },
]

/** The tabs of the Evidence page, which share a navigation in the toolbar row. */
const evidenceLists: {
  label: string
  href: string
  view: View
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

export class CockpitAppShell extends LitElement {
  static override styles = css`
    ${linkStyles}
    ${controlStyles}

    @layer base {
      :focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }
    }

    @layer components {
      :host {
        display: flex;
        flex-direction: column;
        min-block-size: 100svh;
      }

      header {
        border-block-end: 1px solid var(--border-subtle);
        background: var(--surface-raised);
      }

      .bar, nav, .actions {
        display: flex;
        white-space: nowrap;
      }

      nav {
        flex: 1 1 auto;
        min-inline-size: 0;
      }

      .sections {
        display: contents;
      }

      pb-nav-tab { flex: 1 0 auto; }

      .brand {
        display: flex;
        flex: none;
        align-items: center;
        gap: var(--space-2);
        padding-inline: var(--control-padding-inline);
        white-space: nowrap;
        font-size: var(--type-brand);
        line-height: var(--line-heading);
      }

      img {
        block-size: max(32px, var(--space-8));
        inline-size: auto;
      }

      .logo-light {
        display: var(--logo-light-display);
      }

      .logo-dark {
        display: var(--logo-dark-display);
      }

      .bar { flex-wrap: wrap; }

      @media (max-width: 54rem) {
        .brand-name {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      }

      /* Shrinks before it takes a row of its own, so the navigation keeps the header low. */
      .go-to {
        flex: 99 1 7rem;
        min-inline-size: 0;
        max-inline-size: 16rem;
        align-self: center;
        padding-inline: var(--space-2);
      }

      .actions {
        align-items: center;
        justify-content: flex-end;
        gap: var(--space-2);
        margin-inline-start: auto;
        padding-inline: var(--space-2);
      }

      .sign-out {
        box-sizing: border-box;
        min-block-size: var(--target-min-size);
        padding: var(--space-1) var(--control-padding-inline);
      }

      .sign-out pb-icon { display: none; }

      @media (max-width: 34rem) {
        .bar {
          --nav-padding-inline: 0px;
          font-size: var(--type-meta);
        }

        .actions {
          gap: 0;
          padding: 0;
        }

        .go-to {
          order: 3;
          flex-basis: 100%;
          max-inline-size: none;
          padding-block-end: var(--space-2);
        }

        .brand { padding-inline: 0; }

        .sign-out {
          display: grid;
          place-items: center;
          padding: 0;
        }

        .sign-out span { display: none; }
        .sign-out pb-icon { display: inline-block; }
      }

      .sign-out:hover {
        background: var(--surface-hover);
      }

      .actions :focus-visible {
        outline-offset: calc(-1 * var(--focus-offset));
      }

      .toolbar, main, footer {
        box-sizing: border-box;
        max-inline-size: var(--content-width-detail);
        inline-size: 100%;
        margin-inline: auto;
        padding-inline: var(--space-4);
      }

      .toolbar, .wide {
        max-inline-size: var(--content-width-wide);
      }

      .toolbar {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        column-gap: var(--space-2);
        min-block-size: var(--icon-control-size);
      }

      .toolbar.listed {
        grid-template-columns: auto minmax(0, 1fr) auto;
      }

      .lists {
        display: flex;
        align-self: stretch;
        white-space: nowrap;
      }

      .lists a {
        display: flex;
        align-items: center;
        box-sizing: border-box;
        min-block-size: var(--target-min-size);
        min-inline-size: var(--target-min-size);
        padding-inline: var(--space-2);
        text-decoration: none;
      }

      .lists a:first-child { margin-inline-start: calc(-1 * var(--space-2)); }

      .lists .count {
        margin-inline-start: var(--space-1);
        color: var(--text-muted);
      }

      .lists a[aria-current="page"] {
        font-weight: var(--weight-semibold);
        box-shadow: inset 0 -2px currentcolor;
      }

      .lists a:hover {
        background: var(--surface-hover);
      }

      .lists a:focus-visible {
        outline-offset: calc(-1 * var(--focus-offset));
      }

      /* Below this width the links and the full refresh status no longer share a row. */
      @media (max-width: 34rem) {
        .toolbar.listed {
          grid-template-columns: minmax(0, 1fr) auto;
        }

        .lists { grid-column: 1 / -1; }
      }

      /* Reserves the two lines of the refresh status before it is shown, so that the content does not move. */
      @media (max-width: 23rem) {
        .toolbar {
          min-block-size: calc(var(--icon-control-size) + var(--target-min-size));
        }

        .toolbar.listed {
          grid-template-rows: auto minmax(calc(var(--icon-control-size) + var(--target-min-size)), auto);
        }
      }

      .view-controls {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        color: var(--text-muted);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }

      main {
        display: flow-root;
        padding-block-end: var(--space-8);
      }

      header:focus-visible, main:focus-visible {
        outline-offset: calc(-1 * var(--focus-offset));
      }

      .back-to-top {
        position: fixed;
        z-index: 2;
        inset-block-end: var(--space-2);
        inset-inline-end: var(--space-2);
        min-inline-size: var(--target-min-size);
      }

      footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1) var(--space-3);
        margin-block-start: auto;
        padding-block: var(--space-2);
        color: var(--text-muted);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }

      @media (forced-colors: none) {
        footer a:any-link { color: inherit; }
      }

      @media (max-width: 20rem) {
        footer span { flex-basis: 100%; }
      }

      @media print {
        header, .toolbar, footer, .back-to-top { display: none; }
        main { max-inline-size: none; padding: 0; }
      }
    }

    @layer utilities {
      .skip-link {
        position: absolute;
        z-index: 1;
        inset-block-start: var(--space-2);
        inset-inline-start: var(--space-2);
        padding: var(--space-2) var(--space-3);
        background: var(--surface);
      }

      .skip-link:not(:focus) {
        clip-path: inset(50%);
      }
    }
  `

  static override properties = {
    currentView: { attribute: false },
    refreshState: { state: true },
    showBackToTop: { state: true },
    counts: { state: true },
  }
  declare currentView: Route['view']
  declare private refreshState?: RefreshState
  declare private showBackToTop?: boolean
  declare private counts: EvidenceCounts | undefined
  private countsScope: string | undefined
  private countsRequest?: AbortController
  private unwatchScope?: () => void

  private readonly updateBackToTop = () => {
    const viewport = this.ownerDocument.defaultView
    this.showBackToTop =
      viewport !== null && viewport.scrollY >= viewport.innerHeight
  }

  private backToTop() {
    const viewport = this.ownerDocument.defaultView
    const reducedMotion = viewport?.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    this.renderRoot.querySelector('header')?.focus({ preventScroll: true })
    viewport?.scrollTo({
      top: 0,
      behavior: reducedMotion ? 'instant' : 'smooth',
    })
  }

  private skipToMain(event: MouseEvent) {
    event.preventDefault()
    this.renderRoot.querySelector('main')?.focus()
  }

  private readonly refreshStateChanged = (event: Event) => {
    this.refreshState = (event as CustomEvent<RefreshState>).detail
  }

  override connectedCallback() {
    super.connectedCallback()
    this.addEventListener('refresh-state', this.refreshStateChanged)
    const viewport = this.ownerDocument.defaultView
    viewport?.addEventListener('scroll', this.updateBackToTop, {
      passive: true,
    })
    viewport?.addEventListener('resize', this.updateBackToTop)
    this.updateBackToTop()
    this.unwatchScope = watchScope(() => this.requestUpdate())
  }

  /** Reads the counts of the Evidence tabs again whenever the scope of the address changes. */
  protected override willUpdate() {
    const evidence = evidenceLists.some(({ view }) => view === this.currentView)
    const scope = evidence ? JSON.stringify(currentScope()) : undefined
    if (scope === this.countsScope) {
      return
    }
    this.countsScope = scope
    this.countsRequest?.abort()
    this.counts = undefined
    if (scope === undefined) {
      return
    }
    const request = new AbortController()
    this.countsRequest = request
    // Without counts the tabs keep their plain labels; the tab itself reports a failed read.
    evidenceCounts(request.signal).then(
      (counts) => {
        if (!request.signal.aborted) {
          this.counts = counts
        }
      },
      () => undefined,
    )
  }

  override disconnectedCallback() {
    this.removeEventListener('refresh-state', this.refreshStateChanged)
    this.unwatchScope?.()
    this.countsRequest?.abort()
    this.countsScope = undefined
    const viewport = this.ownerDocument.defaultView
    viewport?.removeEventListener('scroll', this.updateBackToTop)
    viewport?.removeEventListener('resize', this.updateBackToTop)
    super.disconnectedCallback()
  }

  private refreshStatus(state: RefreshState | undefined) {
    if (!state) {
      return nothing
    }
    return html`
      <pb-refresh-status .updatedAt=${state.updatedAt} .busy=${state.busy} .interval=${state.interval}
        @refresh=${() => state.view.refresh()}
        @interval-change=${(event: CustomEvent<number>) => state.view.setRefreshInterval(event.detail)}>
      </pb-refresh-status>
    `
  }

  private evidenceNavigation() {
    if (!evidenceLists.some(({ view }) => view === this.currentView)) {
      return nothing
    }
    return html`
      <nav class="lists" aria-label="Evidence">
        ${evidenceLists.map(
          ({ label, href, view, count }) => html`
          <a data-route href=${scoped(href)} aria-current=${view === this.currentView ? 'page' : nothing}>${label}${
            count && this.counts
              ? html` <span class="count">${this.counts[count]}</span>`
              : nothing
          }</a>
        `,
        )}
      </nav>
    `
  }

  override render() {
    const evidence = this.evidenceNavigation()
    const refresh = this.refreshState?.view.isConnected
      ? this.refreshState
      : undefined
    const wide = [
      'overview',
      'repositories',
      'organizations',
      'history',
      'releases',
      'deployments',
      'rules',
      'repository',
      'local-checks',
    ].includes(this.currentView)
    return html`
      <a class="skip-link" href="#main-content" @click=${this.skipToMain}>Skip to content</a>
      <header tabindex="-1">
        <div class="bar">
          <span class="brand">
            <img class="logo-light" src=${logo} alt="">
            <img class="logo-dark" src=${logoDark} alt="">
            <span class="brand-name">Please Behave</span>
          </span>
          <nav aria-label="Main">
            <div class="sections">
              ${segments.map(
                ({ label, href, icon, views }) => html`
                <pb-nav-tab href=${href} label=${label} .active=${views.includes(this.currentView)}>
                  <pb-icon name=${icon}></pb-icon>
                </pb-nav-tab>
              `,
              )}
            </div>
          </nav>
          <pb-go-to class="go-to"></pb-go-to>
          <div class="actions">
            <pb-theme-toggle></pb-theme-toggle>
            <a class="sign-out" href="/sign-out" aria-label="Sign out"><span>Sign out</span><pb-icon name="sign-out"></pb-icon></a>
          </div>
        </div>
      </header>
      ${
        // The overview shows its refresh status in its headline row.
        this.currentView === 'overview'
          ? nothing
          : html`<div class=${evidence === nothing ? 'toolbar' : 'toolbar listed'}>
              ${evidence}
              <slot class="view-controls" name="toolbar"></slot>
              ${this.refreshStatus(refresh)}
            </div>`
      }
      <main id="main-content" class=${wide ? 'wide' : nothing} tabindex="-1"><slot></slot></main>
      <footer role="contentinfo" class=${wide ? 'wide' : nothing}>
        <a data-route href=${scoped('/glossary')}>Glossary</a>
        <a data-route href=${scoped('/moved')}>Where things moved</a>
        <a href=${setupGuideUrl} target="_blank" rel="noopener noreferrer"
          aria-label="Setup guide (opens in a new tab)">Setup guide</a>
        <a href="https://github.com/please-behave" target="_blank" rel="noopener noreferrer">Please Behave</a>
        <span>© 2026 Christian Pflugradt</span>
      </footer>
      ${
        this.showBackToTop
          ? html`
        <button class="back-to-top" type="button" @click=${this.backToTop}>Back to top</button>
      `
          : nothing
      }
    `
  }
}

customElements.define('pb-app-shell', CockpitAppShell)
