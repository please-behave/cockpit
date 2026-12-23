import { css, html, LitElement, nothing } from 'lit'
import type { ChartTone } from '../charts'
import { toneStyles } from '../styles/tones'

/** The bar of one item of a ranking, as long as its value against the highest, with the number at its end. */
export class RankedBar extends LitElement {
  static override properties = {
    value: { type: Number },
    highest: { type: Number },
    tone: { type: String },
  }

  static override styles = [
    toneStyles,
    css`
      @layer components {
        :host {
          display: flex;
          align-items: center;
          gap: var(--space-2);
          /* The room of the number after the longest bar. */
          padding-inline-end: 4rem;
          white-space: nowrap;
        }

        svg {
          flex: none;
          min-inline-size: 2px;
          block-size: 0.75rem;
        }

        rect { fill: var(--tone); }

        @media (forced-colors: active) {
          rect { fill: currentColor; }
        }
      }
    `,
  ]

  declare value: number
  declare highest: number
  declare tone: ChartTone

  constructor() {
    super()
    this.value = 0
    this.highest = 0
    this.tone = 'neutral'
  }

  override render() {
    const share = this.highest > 0 ? (this.value / this.highest) * 100 : 0
    return html`${
      share > 0
        ? html`<svg class="tone-${this.tone}" width="${share}%" aria-hidden="true"><rect width="100%" height="100%"></rect></svg>`
        : nothing
    }<slot></slot>`
  }
}

customElements.define('pb-ranked-bar', RankedBar)
