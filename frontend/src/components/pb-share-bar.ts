import { css, html, LitElement, nothing } from 'lit'
import type { ChartTone } from '../charts'
import { toneStyles } from '../styles/tones'

const length = 64
const thickness = 8
/** Keeps a small part visible beside the outline of the track. */
const minimumPart = 4

/** The length of the filled part: empty only at zero and full only when the value equals the total. */
function filledLength(value: number, total: number) {
  if (value <= 0) {
    return 0
  }
  if (value >= total) {
    return length
  }
  return Math.min(
    length - minimumPart,
    Math.max(minimumPart, (value / total) * length),
  )
}

/**
 * A share as a short bar directly after its counts, which the caller places in the element.
 * Without counts or with a total of zero there is no bar.
 */
export class ShareBar extends LitElement {
  static override properties = {
    value: { type: Number },
    total: { type: Number },
    tone: { type: String },
    stacked: { type: Boolean, reflect: true },
  }

  static override styles = [
    toneStyles,
    css`
      @layer components {
        .gap { word-spacing: var(--space-1); }

        svg {
          inline-size: 4rem;
          block-size: 0.5rem;
        }

        /* The bar above what it shows, over the full width. */
        :host([stacked]) {
          display: flex;
          flex-direction: column-reverse;
        }

        :host([stacked]) .gap { display: none; }
        :host([stacked]) svg { inline-size: 100%; }

        .track {
          fill: none;
          stroke: var(--border);
        }

        .filled { fill: var(--tone); }
      }

      @media (forced-colors: active) {
        .filled { fill: currentColor; }
      }
    `,
  ]

  declare value: number
  declare total: number
  declare tone: ChartTone
  declare stacked: boolean

  constructor() {
    super()
    this.value = 0
    this.total = 0
    this.tone = 'neutral'
    this.stacked = false
  }

  private bar() {
    if (this.total <= 0 || !this.textContent?.trim()) {
      return nothing
    }
    return html`<span class="gap"> </span><svg class="tone-${this.tone}" viewBox="0 0 ${length} ${thickness}" preserveAspectRatio="none" aria-hidden="true">
      <rect class="track" x="0.5" y="0.5" width=${length - 1} height=${thickness - 1}></rect>
      <rect class="filled" width=${filledLength(this.value, this.total)} height=${thickness}></rect>
    </svg>`
  }

  override render() {
    return html`<slot @slotchange=${() => this.requestUpdate()}></slot>${this.bar()}`
  }
}

customElements.define('pb-share-bar', ShareBar)
