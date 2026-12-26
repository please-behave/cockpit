import '../components/pb-refresh-status'
import {
  type CSSResultGroup,
  css,
  html,
  LitElement,
  nothing,
  type ReactiveController,
  type TemplateResult,
} from 'lit'
import { ApiError, metOutage, readAge, readFresh } from '../api/client'
import '../components/pb-error-state'
import type { Widget } from '../components/pb-widget'
import { KeyedRead } from '../keyed-read'
import {
  defaultRefreshInterval,
  isRefreshInterval,
  storedRefreshInterval,
  storeRefreshInterval,
} from '../refresh-interval'
import { controlStyles } from '../styles/controls'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'
import { readTimeZone, timeZone } from '../time-zone'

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
  /** Milliseconds between two automatic refreshes; 0 when they are off. */
  interval: number
  /** When the running interval started; absent when no automatic refresh is due. */
  cycleStart: number | undefined
}

const viewerInput = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/** How long a fragment target is kept in view while the content of its view still renders. */
const settleTime = 2000

/**
 * Scrolls to the target and keeps it there while the view grows, as nested tables and sections render
 * after the view itself, until the viewer scrolls or types or the content has had time to settle.
 */
function keepInView(view: HTMLElement, target: Element) {
  const show = () => {
    target.scrollIntoView?.({ block: 'start' })
    // The bar that names a past day stays at the top and would cover the target.
    const bar =
      view.shadowRoot?.querySelector<HTMLElement>('pb-as-of')?.offsetHeight ?? 0
    const top = target.getBoundingClientRect().top
    if (top < bar) {
      window.scrollBy?.(0, top - bar)
    }
  }
  show()
  if (typeof ResizeObserver === 'undefined') {
    return
  }
  const observer = new ResizeObserver(show)
  const stop = () => {
    observer.disconnect()
    for (const type of viewerInput) {
      window.removeEventListener(type, stop)
    }
  }
  observer.observe(view)
  for (const type of viewerInput) {
    window.addEventListener(type, stop, { once: true, passive: true })
  }
  window.setTimeout(stop, settleTime)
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

      dd.plain-text, #counting p { max-inline-size: var(--measure-prose); }

      :focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      :is(h1, h2):focus:not([data-keyboard]) { outline: none; }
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

      .headline, .choices {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2) var(--space-3);
      }

      .headline { padding-block-start: var(--space-2); }

      .headline pb-scope-switch {
        min-inline-size: 0;
        max-inline-size: 100%;
      }

      .headline pb-refresh-status { margin-inline-start: auto; }

      /* The presets at the start of the row, the choice of view or grouping at its end. */
      .choices > :last-child:not(:first-child) { margin-inline-start: auto; }
    }
  `

  /** The blocks that load apart from the page, also those that a helper of the view reads. */
  private readonly apart: KeyedRead<unknown>[] = []
  private request: AbortController | undefined
  private data: T | undefined
  private error: ApiError | undefined
  private refreshing = false
  private stale = false
  /** Whether the ledger was unavailable for the last read of the page, also when only a part of its data is missing. */
  private outage = false
  private recovering = false
  private updatedAt?: Date
  private announced: Omit<RefreshState, 'view'> | undefined
  private interval: number = defaultRefreshInterval
  private timer: number | undefined
  private cycleStart: number | undefined
  private hiddenSince: number | undefined
  private shownFragment: string | undefined

  constructor() {
    super()
    this.addEventListener('section-open', this.followSection)
  }

  override addController(controller: ReactiveController) {
    super.addController(controller)
    if (controller instanceof KeyedRead) {
      this.apart.push(controller)
    }
  }

  /** When the server read the data shown; absent for a page that reads none. */
  get retrievedAt(): Date | undefined {
    return this.updatedAt
  }

  /** Top-level views hide the headline visually; it stays exposed and focusable. */
  protected get headingVisible(): boolean {
    return true
  }
  /** A view that brings the entry of a fragment into view itself. */
  protected readonly followsFragment: boolean = false
  /** A refreshable view reads again by itself and on demand and reports the age of its data to the shell. */
  protected readonly refreshable: boolean = false
  /** Whether a read that goes on after `read` returned is still running. */
  protected get reading(): boolean {
    return false
  }
  protected abstract heading(data?: T): string
  /** A view that defines this keeps its headline and the returned content in one row. */
  protected headingExtra?(data?: T): TemplateResult | typeof nothing
  /** The object hierarchy above the page, shown above its title. */
  protected breadcrumb?(data?: T): TemplateResult | typeof nothing
  protected abstract content(data?: T): TemplateResult
  /** Whether the entry of a fragment of the address has its content, so that the view can open at it. */
  protected fragmentReady(_fragment: string): boolean {
    return true
  }
  protected read?(signal: AbortSignal, refresh: boolean): Promise<T>

  override connectedCallback() {
    super.connectedCallback()
    if (this.data === undefined) {
      void this.load()
    }
    if (this.refreshable) {
      this.announced = undefined
      this.requestUpdate()
    }
    this.startRefreshing()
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
    document.removeEventListener('visibilitychange', this.visibilityChanged)
    super.disconnectedCallback()
  }

  /** A frame of the fixture review sheet is measured and must not change under the measurement. */
  private get reviewPreview() {
    return (
      import.meta.env.MODE === 'preview' &&
      document.documentElement.hasAttribute('data-review-frame')
    )
  }

  private startRefreshing() {
    this.interval = storedRefreshInterval()
    if (this.reviewPreview) {
      return
    }
    this.hiddenSince =
      document.visibilityState === 'hidden' ? Date.now() : undefined
    document.addEventListener('visibilitychange', this.visibilityChanged)
    this.startTimer()
  }

  private startTimer() {
    window.clearInterval(this.timer)
    this.cycleStart = undefined
    if (this.interval > 0 && !this.reviewPreview) {
      this.cycleStart = Date.now()
      this.timer = window.setInterval(() => {
        this.cycleStart = Date.now()
        this.requestUpdate()
        this.refreshAutomatically()
      }, this.interval)
    }
    this.requestUpdate()
  }

  /**
   * Reads through the server's cache, and only while the viewer can see the view and no read runs. A view
   * that does not refresh reads only what an outage of the ledger kept from it.
   */
  private refreshAutomatically() {
    if (document.visibilityState !== 'visible' || this.reading) {
      return
    }
    if (this.outage || (this.refreshable && this.data !== undefined)) {
      void this.load(true)
    } else if (!(this.refreshable || this.request)) {
      void this.recoverBlocks()
    }
  }

  /** Reads the blocks again that the ledger was unavailable for. */
  private async recoverBlocks() {
    const blocks = this.apart.filter((block) => block.outage)
    if (this.recovering || blocks.length === 0) {
      return
    }
    this.recovering = true
    // The reads may depend on data of the page that is not rendered yet.
    this.requestUpdate()
    await this.updateComplete
    const focused = this.focusedElement()
    await Promise.all(blocks.map((block) => block.refresh(false)))
    this.recovering = false
    await this.restoreFocus(focused)
  }

  private readonly visibilityChanged = () => {
    if (document.visibilityState === 'hidden') {
      this.hiddenSince = Date.now()
      return
    }
    const since = this.hiddenSince
    this.hiddenSince = undefined
    if (
      this.interval > 0 &&
      since !== undefined &&
      Date.now() - since > this.interval
    ) {
      this.startTimer()
      this.refreshAutomatically()
    }
  }

  /** Applies and stores the viewer's choice and starts counting the new interval. */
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
    this.startTimer()
    void this.load(true, true)
  }

  /**
   * A refresh keeps what is on screen, reports a failure as a notice beside data and replaces the error of a view
   * without data only once it has an answer; a fresh one bypasses the server's cache.
   */
  async load(refresh = false, fresh = false) {
    if (!(this.read && this.isConnected) || (refresh && this.request)) {
      return
    }
    this.dispose()
    const request = this.startRequest(fresh)
    this.refreshing = refresh && this.data !== undefined
    if (!refresh) {
      this.error = undefined
    }
    this.requestUpdate()
    try {
      const data = await this.readInZone(request.signal)
      if (!request.signal.aborted) {
        this.accept(data, request.signal, refresh)
        await this.refreshBlocks(request.signal, fresh)
      }
    } catch (error) {
      if (request.signal.aborted) {
        return
      }
      if (this.refreshing) {
        this.stale = true
      } else {
        this.data = undefined
        this.outage = metOutage(request.signal, error)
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

  private accept(data: T | undefined, signal: AbortSignal, refresh: boolean) {
    if (refresh) {
      // Wait for the view and its keyed list to render before restoring a moved control.
      this.requestUpdate()
      void this.restoreFocus(this.focusedElement())
    }
    const recovered = this.outage && !this.refreshing
    this.data = data
    this.error = undefined
    this.stale = false
    this.outage = metOutage(signal)
    this.updatedAt = new Date(Date.now() - readAge(signal) * 1000)
    if (recovered) {
      void this.recoverBlocks()
    }
  }

  /** On a refresh, reads the blocks again once the page is rendered with its new data, on which their reads may depend. */
  private async refreshBlocks(signal: AbortSignal, fresh: boolean) {
    if (!this.refreshing) {
      return
    }
    this.requestUpdate()
    await this.updateComplete
    const focused = this.focusedElement()
    const read = await Promise.all(
      this.apart.map((block) => block.refresh(fresh)),
    )
    if (!signal.aborted && read.includes(false)) {
      this.stale = true
    }
    void this.restoreFocus(focused)
  }

  /** Reads the time zone first when its earlier read failed, so that no view counts days in an assumed one. */
  private readInZone(signal: AbortSignal) {
    const read = () => this.read?.(signal, this.refreshing)
    return timeZone() === undefined ? readTimeZone(signal).then(read) : read()
  }

  /** Counts the age of a read made after `read` returned towards the age of the data shown (REQ-0020). */
  protected includeAge(age: number) {
    const read = new Date(Date.now() - age * 1000)
    if (this.updatedAt && read < this.updatedAt) {
      this.updatedAt = read
      this.requestUpdate()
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

  private focusedElement() {
    let focused = this.shadowRoot?.activeElement
    while (focused?.shadowRoot?.activeElement) {
      focused = focused.shadowRoot.activeElement
    }
    return focused instanceof HTMLElement ? focused : undefined
  }

  /** Gives the focus back to a control that a render moved, or to the heading when the render removed it. */
  private async restoreFocus(target: HTMLElement | undefined) {
    if (!target) {
      return
    }
    await this.updateComplete
    if (
      !this.isConnected ||
      this.ownerDocument.activeElement !== this.ownerDocument.body
    ) {
      return
    }
    if (target.isConnected) {
      target.focus({ preventScroll: true })
    } else {
      this.focusHeading()
    }
  }

  dispose() {
    this.request?.abort()
    this.request = undefined
  }

  protected override updated() {
    if (this.isConnected) {
      this.setTitle()
      this.showFragment()
    }
    this.announceRefresh()
  }

  /**
   * The content is in a shadow tree, where the browser does not find the fragment of the address on
   * its own: the view scrolls to it once, as soon as a render holds it.
   */
  private showFragment(activated = false) {
    const fragment = decodeURIComponent(window.location.hash.slice(1))
    if (!fragment) {
      this.shownFragment = undefined
    }
    if (
      !fragment ||
      this.followsFragment ||
      this.shownFragment === fragment ||
      !(activated || this.fragmentReady(fragment))
    ) {
      return
    }
    const target = (this.renderRoot as DocumentFragment).getElementById(
      fragment,
    )
    if (target) {
      this.shownFragment = fragment
      this.showBlock(target)
    }
  }

  /** Opens the fold around a block of the page, scrolls to the block and moves the focus to its heading. */
  protected showBlock(target: Element) {
    const fold = target.closest('details')
    if (fold) {
      fold.open = true
    }
    keepInView(this, target)
    const heading = target.querySelector<HTMLElement>(
      ':scope > h2[tabindex], :scope > pb-section > h2[tabindex]',
    )
    const block = target.matches('pb-widget')
      ? (target as Widget)
      : target.querySelector<Widget>(':scope > pb-widget')
    if (heading) {
      this.focusOn(heading)
    } else if (block) {
      void block.focusHeading()
    }
  }

  /** A link of the section navigation; the address names the section once the event has passed. */
  private readonly followSection = () => {
    queueMicrotask(() => {
      this.shownFragment = undefined
      this.showFragment(true)
    })
  }

  /** The refresh status for a view that shows it in its own headline row instead of the shell's. */
  protected refreshControl() {
    if (!(this.refreshable && this.updatedAt) || this.data === undefined) {
      return nothing
    }
    return html`<pb-refresh-status .updatedAt=${this.updatedAt} .busy=${this.refreshing} .interval=${this.interval} .cycleStart=${this.cycleStart}
      @refresh=${() => this.refresh()}
      @interval-change=${(event: CustomEvent<number>) => this.setRefreshInterval(event.detail)}>
    </pb-refresh-status>`
  }

  private announceRefresh() {
    const { data, updatedAt, refreshing, interval, cycleStart, announced } =
      this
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
    if (heading) {
      this.focusOn(heading)
    }
  }

  private focusOn(heading: HTMLElement) {
    heading.toggleAttribute('data-keyboard', keyboardNavigation)
    heading.focus({ preventScroll: true })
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
        return html`<pb-error-state heading="Address not accepted"
          message="The address asks for something the ledger does not accept."></pb-error-state>`
      case 'ledger_unavailable':
        return html`<pb-error-state heading="Ledger unavailable" message="" outage retryable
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
      ${this.request && !(this.refreshing || this.error) ? html`<p role="status">Loading…</p>` : nothing}
    `
  }
}
