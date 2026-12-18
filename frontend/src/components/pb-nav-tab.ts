import { css, html, LitElement, nothing } from 'lit'
import './pb-tooltip'
import { scoped } from '../scope'

export class NavTab extends LitElement {
  static override properties = {
    href: { type: String },
    label: { type: String },
    active: { type: Boolean, reflect: true },
  }

  static override styles = css`
    @layer tokens, base, components, utilities;

    @layer components {
      :host {
        display: flex;
      }

      pb-tooltip, pb-tooltip::part(trigger) {
        display: flex;
        flex: 1;
      }

      a {
        position: relative;
        display: flex;
        flex: 1;
        align-items: center;
        justify-content: center;
        gap: var(--space-2);
        min-block-size: var(--target-min-size);
        min-inline-size: var(--target-min-size);
        box-sizing: border-box;
        padding: var(--space-1) var(--nav-padding-inline, var(--control-padding-inline));
        background: var(--surface-raised);
        color: var(--accent-link);
        text-decoration: none;
      }

      :host(:not(.brand)) slot {
        display: none;
      }

      .label {
        display: grid;
        grid-template-areas: "label";
      }

      .label > span, .label::after {
        grid-area: label;
      }

      /* Keep the width of a visible label stable when its link becomes current. */
      .label::after {
        content: attr(data-label);
        visibility: hidden;
        font-weight: var(--weight-semibold);
      }

      @media (max-width: 52rem) {
        :host(.brand) .label {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      }

      @media (max-width: 40rem) {
        :host(:not(.brand)) slot {
          display: contents;
        }

        :host(:not(.brand, [active])) .label {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      }

      a[aria-current="page"] {
        background: var(--surface);
        font-weight: var(--weight-semibold);
      }

      a:hover {
        background: var(--nav-hover-surface);
        color: var(--accent-link-hover);
        outline: 1px solid var(--border);
        outline-offset: -1px;
      }

      a:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-2 * var(--focus-offset));
      }
    }
  `

  declare href: string
  declare label: string
  declare active: boolean

  override render() {
    return html`
      <pb-tooltip external-trigger text-value hover-focus-only clipping-selector=".label" .description=${this.label}>
        <a data-route href=${scoped(this.href)} aria-label=${this.label} aria-current=${this.active ? 'page' : nothing}>
          <slot></slot>
          <span class="label" data-label=${this.label}><span>${this.label}</span></span>
        </a>
      </pb-tooltip>
    `
  }
}

customElements.define('pb-nav-tab', NavTab)
