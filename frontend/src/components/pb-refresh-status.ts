import { css, html, LitElement, nothing, type PropertyValues, svg } from 'lit'
import { keyed } from 'lit/directives/keyed.js'
import {
  defaultRefreshInterval,
  refreshIntervalLabel,
  refreshIntervals,
} from '../refresh-interval'
import { controlStyles, iconControlStyles } from '../styles/controls'
import { describeTime } from './pb-time'
import { relativeTime } from '../relative-time'
import './pb-tooltip'

const tick = 10_000

function updatedText(then: Date, now: Date): string {
  const seconds = (now.getTime() - then.getTime()) / 1000
  return `Updated ${seconds < 60 ? 'a few seconds ago' : relativeTime(then, now)}`
}

const refreshArc = 'M20 12a8 8 0 1 1-0.5-2.78'
const progressSteps = 10

/** The age of the data, the button that reads it again and the menu of the automatic refresh. */
export class RefreshStatus extends LitElement {
  static override properties = {
    updatedAt: { attribute: false },
    busy: { type: Boolean },
    interval: { type: Number },
    cycleStart: { type: Number },
  }

  static override styles = css`
    ${controlStyles}
    ${iconControlStyles}

    @layer components {
      :host {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-inline-size: 0;
      }

      .controls {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
      }

      .icon-control {
        background: var(--surface);
      }

      .icon-control:hover {
        background: var(--surface-hover);
      }

      button[aria-disabled='true'] {
        color: var(--text-muted);
        cursor: progress;
      }

      svg.icon {
        inline-size: calc(var(--space-4) + var(--space-1));
        block-size: auto;
      }

      .arc-track { stroke: var(--refresh-arc-track); }

      .arc-progress {
        stroke: var(--refresh-arc-progress);
        stroke-linecap: butt;
        stroke-dasharray: 100;
        stroke-dashoffset: 100;
        animation: fill var(--arc-duration, 0s) linear var(--arc-delay, 0s) 1 forwards;
      }

      .busy .arc-track { stroke: currentColor; }
      .busy .arc-progress { visibility: hidden; }

      @keyframes fill {
        to { stroke-dashoffset: 0; }
      }

      .busy svg.icon {
        color: var(--refresh-arc-progress);
        animation: spin 1s linear infinite;
      }

      @keyframes spin {
        to { transform: rotate(360deg); }
      }

      @media (forced-colors: active) {
        svg.icon { forced-color-adjust: none; color: var(--refresh-icon); }

        .icon-control:hover:not(:focus-visible) {
          outline: 1px solid var(--border);
          outline-offset: -1px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .busy svg.icon {
          animation: none;
        }

        .arc-progress {
          animation-timing-function: steps(${progressSteps});
        }
      }

      select {
        padding-inline: var(--space-1);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }

      /* The age, the button and the menu do not fit beside each other on the narrowest screens. */
      @media (max-width: 23rem) {
        :host {
          flex-direction: column;
          align-items: flex-end;
          gap: 0;
        }
      }

      select:focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      time {
        font-size: var(--type-meta);
        line-height: var(--line-meta);
        color: var(--text-muted);
        white-space: nowrap;
      }
    }
  `

  declare updatedAt: Date
  declare busy: boolean
  declare interval: number
  /** When the running interval started, in milliseconds since the epoch; absent without a running one. */
  declare cycleStart: number | undefined
  private timer?: number
  private arcTiming?: CSSStyleDeclaration

  constructor() {
    super()
    this.updatedAt = new Date(Number.NaN)
    this.busy = false
    this.interval = defaultRefreshInterval
  }

  override connectedCallback() {
    super.connectedCallback()
    this.timer = window.setInterval(() => this.requestUpdate(), tick)
  }

  override disconnectedCallback() {
    window.clearInterval(this.timer)
    super.disconnectedCallback()
  }

  /** Sets the arc's timing in an adopted style sheet, as the page allows no inline styles. */
  protected override updated(changed: PropertyValues<this>) {
    const root = this.renderRoot as ShadowRoot
    const { interval, cycleStart } = this
    if (
      !(changed.has('cycleStart') || changed.has('interval')) ||
      !root.adoptedStyleSheets ||
      cycleStart === undefined
    ) {
      return
    }
    if (!this.arcTiming) {
      const sheet = new CSSStyleSheet()
      sheet.insertRule('.arc-progress {}')
      this.arcTiming = (sheet.cssRules[0] as CSSStyleRule).style
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    }
    const elapsed = Math.min(Math.max(Date.now() - cycleStart, 0), interval)
    this.arcTiming.setProperty('--arc-duration', `${interval}ms`)
    this.arcTiming.setProperty('--arc-delay', `${-elapsed}ms`)
  }

  private refresh() {
    if (!this.busy) {
      this.dispatchEvent(new CustomEvent('refresh'))
    }
  }

  private chooseInterval(event: Event) {
    const interval = Number((event.target as HTMLSelectElement).value)
    this.dispatchEvent(
      new CustomEvent<number>('interval-change', { detail: interval }),
    )
  }

  override render() {
    const filling = this.interval > 0 && this.cycleStart !== undefined
    return html`
      <pb-tooltip .description=${describeTime(this.updatedAt)}><time
        datetime=${this.updatedAt.toISOString()}>${updatedText(this.updatedAt, new Date())}</time></pb-tooltip>
      <span class="controls">
        <pb-tooltip external-trigger description="Refresh">
          <button type="button" class=${this.busy ? 'icon-control busy' : 'icon-control'} aria-label="Refresh"
            aria-disabled=${this.busy ? 'true' : 'false'} @click=${this.refresh}>
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                 stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path class=${filling ? 'arc-track' : nothing} d=${refreshArc}/>
              ${
                filling
                  ? keyed(
                      `${this.cycleStart}:${this.interval}`,
                      svg`<path class="arc-progress" d=${refreshArc} pathLength="100"/>`,
                    )
                  : nothing
              }
              <path d="M20 4v5h-5"/>
            </svg>
          </button>
        </pb-tooltip>
        <pb-tooltip external-trigger description="Refresh interval">
        <select aria-label="Refresh interval" @change=${this.chooseInterval}>
          ${refreshIntervals.map(
            (value) => html`
            <option value=${value} ?selected=${value === this.interval}>${refreshIntervalLabel(value)}</option>`,
          )}
        </select>
        </pb-tooltip>
      </span>
    `
  }
}

customElements.define('pb-refresh-status', RefreshStatus)
