import { html, LitElement, nothing } from 'lit'
import { keyed } from 'lit/directives/keyed.js'
import { addressChanged, type ScopeChange } from '../scope'
import { type Route, Router, routeFor } from '../views/router'
import { CommitView } from '../views/commit'
import '../views/overview'
import '../views/local-checks'
import '../views/detail'
import '../views/glossary'
import '../views/statement'
import '../views/moved'
import '../views/deployments'
import '../views/history'
import '../views/not-found'
import '../views/organizations'
import '../views/policies'
import '../views/release'
import '../views/releases'
import '../views/repositories'
import '../views/repositories-day'
import '../views/repository'
import '../views/rule'
import '../views/rule-set'
import '../views/rules'
import './app-shell'
import type { FilterChange } from './filter-state'
import { defaultPeriod } from '../period'

/** How many history entries keep their view for a return through Back or Forward. */
const keptEntries = 10

interface KeptView {
  path: string
  view: Element
  scroll: number
}

/** A restored commit view stays for another results view of its commit; a new one would read again. */
function keptCommit(view: CommitView, path: string) {
  const route = routeFor(path)
  if (
    route.view !== 'commit' ||
    route.repository !== view.repository ||
    route.commit !== view.commit
  ) {
    return
  }
  view.matrix = route.matrix ?? false
  return view
}

export class CockpitApp extends LitElement {
  static override properties = {
    path: { state: true },
  }
  declare private path: string | undefined
  private entry: string | undefined
  /** The views of the history entries the viewer left, by entry, as they left them. */
  private readonly kept = new Map<string, KeptView>()
  private restored: Element | undefined
  private restoredScroll: number | undefined

  private readonly router = new Router(this, (path, entry, traversal) => {
    this.keepShownView()
    this.restore(path, entry, traversal)
    this.entry = entry
    addressChanged()
    this.path = path
  })

  private shownView() {
    return (
      this.renderRoot.querySelector('pb-app-shell')?.firstElementChild ??
      undefined
    )
  }

  /** Keeps the view the viewer leaves under its history entry, so Back or Forward finds it as it was. */
  private keepShownView() {
    const view = this.shownView()
    if (this.entry === undefined || this.path === undefined || !view) {
      return
    }
    this.kept.delete(this.entry)
    this.kept.set(this.entry, {
      path: this.path,
      view,
      scroll: window.scrollY,
    })
    for (const entry of this.kept.keys()) {
      if (this.kept.size <= keptEntries) {
        break
      }
      this.kept.delete(entry)
    }
  }

  /** Back or Forward to an entry with a kept view shows that view again, at the scroll position it had. */
  private restore(path: string, entry: string, traversal: boolean) {
    const shown = this.restored
    this.restored = undefined
    const kept = traversal ? this.kept.get(entry) : undefined
    if (kept?.path === path && kept.view !== this.shownView()) {
      this.restored = kept.view
      this.restoredScroll = kept.scroll
    } else if (shown instanceof CommitView) {
      this.restored = keptCommit(shown, path)
    }
  }

  protected override updated() {
    if (this.restoredScroll === undefined) {
      return
    }
    window.scrollTo(0, this.restoredScroll)
    this.restoredScroll = undefined
  }

  override connectedCallback() {
    super.connectedCallback()
    this.router.connect()
  }

  override disconnectedCallback() {
    this.router.disconnect()
    super.disconnectedCallback()
  }

  private view(route: Route) {
    switch (route.view) {
      case 'overview':
        return html`<pb-overview .search=${route.search}></pb-overview>`
      case 'local-checks':
        return html`<pb-local-checks .search=${route.search}></pb-local-checks>`
      case 'history':
        return html`<pb-history .search=${route.search}></pb-history>`
      case 'detail':
        return html`<pb-attestation .attestationId=${route.id}></pb-attestation>`
      case 'deployments':
        return html`<pb-deployments .search=${route.search}></pb-deployments>`
      case 'releases':
        return html`<pb-releases .search=${route.search}></pb-releases>`
      case 'repositories':
        return route.on
          ? html`<pb-repositories-day .search=${route.search} .on=${route.on}></pb-repositories-day>`
          : html`<pb-repositories .search=${route.search}></pb-repositories>`
      case 'organizations':
        return html`<pb-organizations></pb-organizations>`
      case 'glossary':
        return html`<pb-glossary></pb-glossary>`
      case 'moved':
        return html`<pb-moved></pb-moved>`
      case 'statement':
        return html`<pb-statement .address=${this.path}></pb-statement>`
      case 'policies':
        return html`<pb-policies .organization=${route.organization}
          .host=${route.host} .platform=${route.platform}
          .period=${route.period ?? defaultPeriod} .on=${route.on}></pb-policies>`
      case 'repository':
        return html`<pb-repository .organization=${route.organization} .name=${route.name}
            .host=${route.host} .period=${route.period ?? defaultPeriod} .on=${route.on}></pb-repository>`
      case 'commit':
        return html`<pb-commit .repository=${route.repository} .commit=${route.commit}
          .matrix=${route.matrix ?? false}></pb-commit>`
      case 'release':
        return html`<pb-release .organization=${route.organization} .name=${route.name}
          .host=${route.host} .version=${route.version}></pb-release>`
      case 'rules':
        return html`<pb-rules .search=${route.search}></pb-rules>`
      case 'rule':
        return html`<pb-rule .search=${route.search} .query=${route.query} .requestedVersion=${route.version}
        @version-change=${this.selectVersion}></pb-rule>`
      case 'rule-set':
        return html`<pb-rule-set .search=${route.search} .query=${route.query} .requestedVersion=${route.version}
        @version-change=${this.selectVersion}></pb-rule-set>`
      default:
        return html`<pb-not-found></pb-not-found>`
    }
  }

  private selectVersion(event: CustomEvent<string>) {
    this.router.selectVersion(event.detail)
  }

  private changeFilters(event: CustomEvent<FilterChange>) {
    this.router.changeFilters(event.detail)
  }

  private changeScope(event: CustomEvent<ScopeChange>) {
    this.router.changeScope(event.detail)
  }

  private openSection(event: CustomEvent<string>) {
    this.router.openSection(event.detail)
  }

  private replaceRoute(event: CustomEvent<string>) {
    this.router.replace(event.detail)
  }

  override render() {
    if (this.path === undefined) {
      return nothing
    }
    const route = routeFor(this.path)
    let key = this.path
    if (route.view === 'rule' || route.view === 'rule-set') {
      key = `${route.view}?${route.search}`
    } else if (route.view === 'repository') {
      // The period changes only the history, which the page reads again in place.
      key = JSON.stringify([
        route.organization,
        route.name,
        route.host ?? null,
        route.on ?? null,
      ])
    } else if (route.view === 'repositories') {
      key = JSON.stringify([route.view, route.on ?? null])
    } else if (route.view === 'commit') {
      // The choice of the results view shows the runs already read.
      key = JSON.stringify([route.view, route.repository, route.commit])
    } else if (
      route.view === 'overview' ||
      route.view === 'local-checks' ||
      route.view === 'history' ||
      route.view === 'releases' ||
      route.view === 'rules' ||
      route.view === 'deployments' ||
      route.view === 'statement'
    ) {
      key = route.view
    }
    return html`
      <pb-app-shell .currentView=${route.view} @filter-change=${this.changeFilters}
        @route-replace=${this.replaceRoute} @scope-change=${this.changeScope}
        @section-open=${this.openSection}>
        ${keyed(key, this.restored ?? this.view(route))}
      </pb-app-shell>
    `
  }
}

customElements.define('pb-app', CockpitApp)
