import { css, html, LitElement } from 'lit'
import { controlStyles } from '../styles/controls'

export interface Option {
  value: string
  label: string
}

/** A group of pressed buttons of which exactly one is chosen; a choice dispatches `option-select` with its value. */
export class OptionGroup extends LitElement {
  static override properties = {
    label: { type: String },
    options: { attribute: false },
    value: { type: String },
  }

  static override styles = [
    controlStyles,
    css`
      @layer components {
        :host { display: inline-block; }

        div { display: inline-flex; flex-wrap: wrap; }

        button { border-radius: 0; }
        button:first-child { border-start-start-radius: var(--radius-control); border-end-start-radius: var(--radius-control); }
        button:last-child { border-start-end-radius: var(--radius-control); border-end-end-radius: var(--radius-control); }
        button + button { margin-inline-start: -1px; }
        button[aria-pressed="true"] {
          background: var(--selected-surface);
          border-color: var(--selected-surface);
          color: var(--selected-text);
          forced-color-adjust: none;
        }
        button:focus-visible {
          position: relative;
          outline: var(--focus-ring);
          outline-offset: var(--focus-offset);
        }
      }
    `,
  ]

  declare label: string
  declare options: readonly Option[]
  declare value: string

  constructor() {
    super()
    this.label = ''
    this.options = []
    this.value = ''
  }

  private choose(value: string) {
    if (value !== this.value) {
      this.dispatchEvent(
        new CustomEvent<string>('option-select', {
          detail: value,
          bubbles: true,
          composed: true,
        }),
      )
    }
  }

  override render() {
    return html`<div role="group" aria-label=${this.label}>${this.options.map(
      ({ value, label }) => html`<button type="button"
        aria-pressed=${String(value === this.value)}
        @click=${() => this.choose(value)}>${label}</button>`,
    )}</div>`
  }
}

customElements.define('pb-option-group', OptionGroup)
