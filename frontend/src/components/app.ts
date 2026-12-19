import { html, LitElement, nothing } from 'lit'
import { keyed } from 'lit/directives/keyed.js'
import { addressChanged, type ScopeChange } from '../scope'
import { type Origin, type Route, Router, routeFor } from '../views/router'
import '../views/commit'
import '../views/overview'
import '../views/local-checks'
import '../views/detail'
import '../views/glossary'
import '../views/deployments'
import '../views/history'
import '../views/not-found'
import '../views/organizations'
import '../views/policies'
import '../views/release'
import '../views/releases'
import '../views/repositories'
import '../views/report'
import '../views/reports'
import '../views/repository'
import '../views/rule'
import '../views/rule-set'
import '../views/rules'
import './app-shell'
import type { FilterChange } from './filter-state'
import { defaultPeriod } from '../period'

export class CockpitApp extends LitElement {
  static override properties = {
    path: { state: true },
    origin: { state: true },
  }
  declare private path: string | undefined
  declare private origin: Origin | undefined
  private kept: { path: string; view: Element; scroll: number } | undefined
  private restored: Element | undefined
  private restoredScroll: number | undefined

  private readonly router = new Router(this, (path, origin, traversal) => {
    this.keep(path, origin, traversal)
    addressChanged()
    this.path = path
    this.origin = origin
  })

  /** Keep the view for the immediate return from its detail page. */
  private keep(path: string, origin?: Origin, traversal = false) {
    const target = routeFor(path)
    const previousPath = this.path
    const current =
      previousPath === undefined ? undefined : routeFor(previousPath)
    if (
      target.view === 'rule' &&
      current?.view === 'rule' &&
      target.search === current.search
    ) {
      return
    }
    this.restored = undefined
    if (traversal && this.kept?.path === path) {
      this.restored = this.kept.view
      this.restoredScroll = this.kept.scroll
      this.kept = undefined
      return
    }

    let view: Element | null = null
    if (
      target.view === 'detail' &&
      origin === 'history' &&
      current?.view === 'history'
    ) {
      view = this.renderRoot.querySelector('pb-history')
    } else if (
      target.view === 'rule' &&
      typeof origin === 'object' &&
      'attestationPath' in origin &&
      origin.attestationPath === this.path
    ) {
      view = this.renderRoot.querySelector('pb-attestation')
    }
    if (
      target.view === 'commit' &&
      typeof origin === 'object' &&
      'commitFrom' in origin &&
      origin.commitFrom === previousPath
    ) {
      view = this.renderRoot.querySelector(
        'pb-history, pb-attestation, pb-repository',
      )
    }
    this.kept =
      view && previousPath !== undefined
        ? { path: previousPath, view, scroll: window.scrollY }
        : undefined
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
        return (
          this.restored ??
          html`<pb-history .search=${route.search}></pb-history>`
        )
      case 'detail':
        return (
          this.restored ??
          html`<pb-attestation .attestationId=${route.id}
        .origin=${typeof this.origin === 'string' ? this.origin : undefined}></pb-attestation>`
        )
      case 'deployments':
        return html`<pb-deployments .search=${route.search}></pb-deployments>`
      case 'releases':
        return html`<pb-releases .search=${route.search}></pb-releases>`
      case 'repositories':
        return html`<pb-repositories .search=${route.search}></pb-repositories>`
      case 'organizations':
        return html`<pb-organizations></pb-organizations>`
      case 'glossary':
        return html`<pb-glossary></pb-glossary>`
      case 'policies':
        return html`<pb-policies .organization=${route.organization}
          .host=${route.host} .platform=${route.platform}
          .period=${route.period ?? defaultPeriod}></pb-policies>`
      case 'repository':
        return (
          this.restored ??
          html`<pb-repository .organization=${route.organization} .name=${route.name}
            .host=${route.host} .period=${route.period ?? defaultPeriod} .on=${route.on}></pb-repository>`
        )
      case 'commit':
        return html`<pb-commit .repository=${route.repository} .commit=${route.commit}
          .origin=${typeof this.origin === 'object' && 'commitFrom' in this.origin ? this.origin : undefined}></pb-commit>`
      case 'release':
        return html`<pb-release .repository=${route.repository} .version=${route.version}></pb-release>`
      case 'rules':
        return html`<pb-rules .search=${route.search}></pb-rules>`
      case 'rule':
        return html`<pb-rule .search=${route.search} .requestedVersion=${route.version}
        @version-change=${this.selectVersion}
        .origin=${typeof this.origin === 'object' && 'attestationPath' in this.origin ? this.origin : undefined}></pb-rule>`
      case 'rule-set':
        return html`<pb-rule-set .search=${route.search} .query=${route.query} .requestedVersion=${route.version}
        @version-change=${this.selectVersion}></pb-rule-set>`
      case 'reports':
        return html`<pb-reports></pb-reports>`
      case 'report':
        return html`<pb-report .report=${route.report} .search=${route.search}></pb-report>`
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
    } else if (
      route.view === 'overview' ||
      route.view === 'local-checks' ||
      route.view === 'history' ||
      route.view === 'releases' ||
      route.view === 'repositories' ||
      route.view === 'rules' ||
      route.view === 'deployments'
    ) {
      key = route.view
    }
    return html`
      <pb-app-shell .currentView=${route.view} @filter-change=${this.changeFilters}
        @route-replace=${this.replaceRoute} @scope-change=${this.changeScope}>
        ${keyed(key, this.view(route))}
      </pb-app-shell>
    `
  }
}

customElements.define('pb-app', CockpitApp)
