import { css, html, LitElement } from 'lit'
import './pb-tooltip'

/** A labeled value in a capsule whose detail opens on hover, focus and click. */
export class FactChip extends LitElement {
  static override properties = { label: { type: String } }

  static override styles = css`
    @layer components {
      :host {
        display: inline-block;
        max-inline-size: 100%;
      }

      button {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        box-sizing: border-box;
        max-inline-size: 100%;
        min-block-size: var(--target-min-size);
        padding: 0 var(--space-2);
        border: 1px solid var(--badge-border);
        border-radius: var(--radius-pill);
        background: var(--badge-surface);
        color: var(--text);
        font: inherit;
        font-size: var(--type-meta);
        line-height: var(--line-meta);
        text-align: start;
        cursor: pointer;
      }

      button:focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      .label { color: var(--text-muted); }

      .value {
        display: inline-flex;
        align-items: baseline;
        gap: var(--space-1);
        font-weight: var(--weight-semibold);
      }

      .detail { display: grid; gap: var(--space-2); }
      .detail ::slotted(*) { margin-block: 0; }
    }
  `

  declare label: string

  constructor() {
    super()
    this.label = ''
  }

  override render() {
    return html`
      <pb-tooltip interactive external-trigger .description=${`${this.label} details`}>
        <button type="button"><span class="label">${this.label}</span><span class="value"><slot></slot></span></button>
        <div class="detail" slot="preview"><slot name="detail"></slot></div>
      </pb-tooltip>
    `
  }
}

customElements.define('pb-fact-chip', FactChip)
