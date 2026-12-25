import { css, html, LitElement, nothing } from 'lit'
import { intervalChange, storedRefreshInterval } from '../refresh-interval'
import { statePanelStyles } from './state-panel'

export class ErrorState extends LitElement {
  static override properties = {
    heading: { type: String },
    message: { type: String },
    retryable: { type: Boolean },
    outage: { type: Boolean },
    interval: { state: true },
  }

  static override styles = [
    statePanelStyles,
    css`
      @layer components {
        button {
          margin-block-start: var(--space-3);
          min-block-size: var(--target-min-size);
          padding: var(--control-padding-block) var(--control-padding-inline);
          border: 1px solid var(--border);
          border-radius: var(--radius-control);
          background: var(--surface);
          color: var(--text);
          font: inherit;
        }

        button:focus-visible {
          outline: var(--focus-ring);
          outline-offset: var(--focus-offset);
        }
      }
    `,
  ]

  declare heading: string
  /** User-facing copy for the failure. */
  declare message: string
  declare retryable: boolean
  /** Whether the ledger could not be reached, which the view then reads again at its interval (REQ-0090). */
  declare outage: boolean
  declare private interval: number

  constructor() {
    super()
    this.heading = 'Unable to load results'
    this.message = 'The results could not be loaded.'
    this.retryable = false
    this.outage = false
    this.interval = storedRefreshInterval()
  }

  override connectedCallback() {
    super.connectedCallback()
    this.interval = storedRefreshInterval()
    window.addEventListener(intervalChange, this.followInterval)
  }

  override disconnectedCallback() {
    window.removeEventListener(intervalChange, this.followInterval)
    super.disconnectedCallback()
  }

  private readonly followInterval = (event: Event) => {
    this.interval = (event as CustomEvent<number>).detail
  }

  private retry() {
    this.dispatchEvent(new Event('retry', { bubbles: true, composed: true }))
  }

  private get outageText() {
    if (!this.outage) {
      return ''
    }
    const text =
      'The ledger, the service that keeps the results, cannot be reached at the moment.'
    return this.interval > 0 ? `${text} This page tries again by itself.` : text
  }

  override render() {
    return html`
      <div class="panel">
        <h2>${this.heading}</h2>
        <p>${[this.message, this.outageText].filter(Boolean).join(' ')}</p>
        ${this.retryable ? html`<button type="button" @click=${this.retry}>Retry</button>` : nothing}
      </div>
    `
  }
}

customElements.define('pb-error-state', ErrorState)
