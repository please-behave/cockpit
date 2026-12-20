import {
  type CSSResultGroup,
  css,
  html,
  LitElement,
  nothing,
  type TemplateResult,
} from 'lit'
import { ApiError, readAge, readFresh } from '../api/client'
import '../components/pb-error-state'
import {
  defaultRefreshInterval,
  isRefreshInterval,
  storedRefreshInterval,
  storeRefreshInterval,
} from '../refresh-interval'
import { controlStyles } from '../styles/controls'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'

let keyboardNavigation = false
document.addEventListener(
  'keydown',
  () => {
    keyboardNavigation = true
  },
  true,
)
document.addEventListener(
  'pointerdown',
  () => {
    keyboardNavigation = false
  },
  true,
)

export interface RefreshState {
  view: Element & {
    refresh: () => void
    setRefreshInterval: (interval: number) => void
  }
  /** When the server read the data shown. */
  updatedAt: Date
  busy: boolean
  /** Absent for a view that refreshes only on demand. */
  interval: number | undefined
  cycleStart: number
}

export abstract class CockpitView<T = never> extends LitElement {
  static override styles: CSSResultGroup = css`
    ${linkStyles}
    ${controlStyles}
    ${textStyles}

    @layer base {
      h1 {
        margin-block: 0;
        overflow-wrap: anywhere;
        font-size: var(--type-heading);
        font-weight: var(--weight-semibold);
        line-height: var(--line-heading);
      }

      h2, h3 { line-height: var(--line-heading); }
      h2 {
        font-size: var(--type-section);
        font-weight: var(--weight-semibold);
      }

      h3 {
        font-size: var(--type-subsection);
        font-weight: var(--weight-semibold);
      }

      p, .plain-text { max-inline-size: var(--measure-prose); }

      :focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      h1:focus:not([data-keyboard]) { outline: none; }
    }

    @layer utilities {
      .assistive {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    }

    @layer components {
      :host {
        display: block;
      }

      .headline {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2) var(--space-3);
      }
    }
  `

  private request: AbortController | undefined
  private data: T | undefined
  private error: ApiError | undefined
  private refreshing = false
  private stale = false
  private updatedAt?: Date
  private timer: number | undefined
  private hiddenSince: number | undefined
  private interval = defaultRefreshInterval
  private cycleStart = Date.now()
  private announced:
    | (Pick<RefreshState, 'interval' | 'cycleStart' | 'busy'> & {
        updatedAt?: Date
      })
    | undefined

  /** Top-level views hide the headline visually; it stays exposed and focusable. */
  protected get headingVisible(): boolean {
    return true
  }
  /** A refreshable view reads again periodically and on demand, and reports its state to the shell. */
  protected readonly refreshable: boolean = false
  /** A refreshable view that does not read periodically reads again only on demand. */
  protected readonly periodic: boolean = true
  protected abstract heading(data?: T): string
  /** A view that defines this keeps its headline and the returned content in one row. */
  protected headingExtra?(data?: T): TemplateResult | typeof nothing
  /** The object hierarchy above the page, shown above its title. */
  protected breadcrumb?(data?: T): TemplateResult | typeof nothing
  protected abstract content(data?: T): TemplateResult
  protected read?(signal: AbortSignal, refresh: boolean): Promise<T>

  override connectedCallback() {
    super.connectedCallback()
    if (this.data === undefined) {
      void this.load()
    }
    if (this.refreshable && this.periodic) {
      this.interval = storedRefreshInterval()
      this.announced = undefined
      this.requestUpdate()
      this.startTimer()
      if (!this.reviewPreview) {
        document.addEventListener('visibilitychange', this.visibility)
      }
    }
    void this.updateComplete.then(() => {
      if (!this.isConnected) {
        return
      }
      this.setTitle()
      this.focusHeading()
    })
  }

  override disconnectedCallback() {
    this.dispose()
    window.clearInterval(this.timer)
    document.removeEventListener('visibilitychange', this.visibility)
    super.disconnectedCallback()
  }

  private get reviewPreview() {
    return (
      import.meta.env.MODE === 'preview' &&
      document.documentElement.hasAttribute('data-review-frame')
    )
  }

  private startTimer() {
    window.clearInterval(this.timer)
    this.cycleStart = Date.now()
    if (this.reviewPreview) {
      return
    }
    this.timer = window.setInterval(() => {
      this.cycleStart = Date.now()
      this.refreshIfVisible()
      this.requestUpdate()
    }, this.interval)
  }

  private refreshIfVisible() {
    if (document.visibilityState === 'visible') {
      void this.load(true)
    }
  }

  private readonly visibility = () => {
    if (document.visibilityState === 'hidden') {
      this.hiddenSince = Date.now()
      return
    }
    const since = this.hiddenSince
    this.hiddenSince = undefined
    if (since !== undefined && Date.now() - since > this.interval) {
      this.refreshIfVisible()
    }
  }

  /** Applies and stores the viewer's choice, and starts counting the new interval. */
  setRefreshInterval(interval: number) {
    if (!isRefreshInterval(interval)) {
      return
    }
    this.interval = interval
    storeRefreshInterval(interval)
    this.startTimer()
    this.requestUpdate()
  }

  /** Reads immediately, past the server's cache, and restarts the interval. */
  refresh() {
    if (this.refreshing) {
      return
    }
    if (this.periodic) {
      this.startTimer()
    }
    void this.load(true, true)
  }

  /** A refresh keeps the data on screen and reports a failure as a notice; a fresh one bypasses the server's cache. */
  async load(refresh = false, fresh = false) {
    if (!(this.read && this.isConnected) || (refresh && this.request)) {
      return
    }
    this.dispose()
    const request = this.startRequest(fresh)
    this.refreshing = refresh && this.data !== undefined
    if (!this.refreshing) {
      this.error = undefined
    }
    this.requestUpdate()
    try {
      const data = await this.read(request.signal, this.refreshing)
      if (!request.signal.aborted) {
        if (this.refreshing) {
          this.keepRefreshFocus()
        }
        this.data = data
        this.stale = false
        this.updatedAt = new Date(Date.now() - readAge(request.signal) * 1000)
      }
    } catch (error) {
      if (request.signal.aborted) {
        return
      }
      if (this.refreshing) {
        this.stale = true
      } else {
        this.data = undefined
        this.error =
          error instanceof ApiError ? error : new ApiError('request_failed')
      }
    } finally {
      if (!request.signal.aborted) {
        this.request = undefined
        this.refreshing = false
        this.requestUpdate()
      }
    }
  }

  private startRequest(fresh: boolean) {
    const request = new AbortController()
    if (fresh) {
      readFresh(request.signal)
    }
    this.request = request
    return request
  }

  private keepRefreshFocus() {
    let focused = this.shadowRoot?.activeElement
    while (focused?.shadowRoot?.activeElement) {
      focused = focused.shadowRoot.activeElement
    }
    if (!(focused instanceof HTMLElement)) {
      return
    }
    const target = focused
    // Wait for the view and its keyed list to render before restoring a moved control.
    this.requestUpdate()
    void this.updateComplete.then(() => {
      if (
        target.isConnected &&
        this.ownerDocument.activeElement === this.ownerDocument.body
      ) {
        target.focus({ preventScroll: true })
      }
    })
  }

  dispose() {
    this.request?.abort()
    this.request = undefined
  }

  protected override updated() {
    if (this.isConnected) {
      this.setTitle()
    }
    this.announceRefresh()
  }

  private announceRefresh() {
    const { data, updatedAt, refreshing, cycleStart, announced } = this
    const interval = this.periodic ? this.interval : undefined
    if (!(this.refreshable && updatedAt) || data === undefined) {
      return
    }
    if (
      announced?.updatedAt === updatedAt &&
      announced.busy === refreshing &&
      announced.interval === interval &&
      announced.cycleStart === cycleStart
    ) {
      return
    }
    this.announced = { updatedAt, busy: refreshing, interval, cycleStart }
    this.dispatchEvent(
      new CustomEvent<RefreshState>('refresh-state', {
        bubbles: true,
        composed: true,
        detail: {
          view: this,
          updatedAt,
          busy: refreshing,
          interval,
          cycleStart,
        },
      }),
    )
  }

  private setTitle() {
    document.title = `${this.heading(this.data)} | Please Behave`
  }

  private focusHeading() {
    const heading = this.renderRoot.querySelector('h1')
    heading?.toggleAttribute('data-keyboard', keyboardNavigation)
    heading?.focus({ preventScroll: true })
  }

  private retry() {
    this.focusHeading()
    void this.load()
  }

  private renderError(error: ApiError) {
    switch (error.code) {
      case 'invalid_identifier':
        return html`<pb-error-state heading="Invalid run identifier"
          message="The attestation identifier of the run is malformed."></pb-error-state>`
      case 'attestation_not_found':
        // The ledger answers a run of a repository the viewer cannot see like an unknown one.
        return html`<pb-error-state heading="Run not found"
          message="There is no run with that attestation identifier, or it belongs to a repository you cannot see."></pb-error-state>`
      case 'invalid_commit':
        return html`<pb-error-state heading="Invalid commit address"
          message="The address needs a repository and a full hexadecimal commit ID."></pb-error-state>`
      case 'invalid_release':
        return html`<pb-error-state heading="Invalid release address"
          message="The release address is malformed."></pb-error-state>`
      case 'release_not_found':
        return html`<pb-error-state heading="Release not found"
          message="There is no recorded release with that repository and version."></pb-error-state>`
      case 'invalid_rule_identity':
        return html`<pb-error-state heading="Invalid rule identity"
          message="The registered rule address is malformed."></pb-error-state>`
      case 'rule_not_found':
        return html`<pb-error-state heading="Registered rule not found"
          message="There are no registered versions for this rule."></pb-error-state>`
      case 'invalid_rule_set_identity':
        return html`<pb-error-state heading="Invalid Rule Set identity"
          message="The registered Rule Set address is malformed."></pb-error-state>`
      case 'rule_set_not_found':
        return html`<pb-error-state heading="Registered Rule Set not found"
          message="There are no registered versions for this Rule Set."></pb-error-state>`
      case 'invalid_query':
        return html`<pb-error-state heading="Invalid page"
          message="The page cursor is invalid."></pb-error-state>`
      case 'ledger_unavailable':
        return html`<pb-error-state heading="Ledger unavailable"
          message="Cockpit could not load data from the ledger." retryable
          @retry=${this.retry}></pb-error-state>`
      case 'unauthorized':
        return html`<p role="status">Redirecting to sign-in…</p>`
      default:
        return html`<pb-error-state heading="Unable to load data"
          message="The request did not complete." retryable @retry=${this.retry}></pb-error-state>`
    }
  }

  override render() {
    const headline = html`<h1 tabindex="-1" class=${this.headingVisible ? nothing : 'assistive'}>${this.heading(this.data)}</h1>`
    return html`
      ${this.breadcrumb ? this.breadcrumb(this.data) : nothing}
      ${
        this.headingExtra
          ? html`<div class="headline">${headline}${this.headingExtra(this.data)}</div>`
          : headline
      }
      ${this.content(this.data)}
      ${this.error ? this.renderError(this.error) : nothing}
      ${this.stale ? html`<p role="status">The data could not be refreshed. Showing the last data received.</p>` : nothing}
      ${this.request && !this.refreshing ? html`<p role="status">Loading…</p>` : nothing}
    `
  }
}
