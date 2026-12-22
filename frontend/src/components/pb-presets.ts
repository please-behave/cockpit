import { css, html, LitElement, nothing } from 'lit'
import { linkStyles } from '../styles/links'
import { scoped } from '../scope'

/** One frequent question of a list: a link to the list filtered for it, with the number it finds. */
export interface Preset {
  label: string
  href: string
  /** Absent for a list that knows no number per preset, such as the paged run list. */
  count?: number
  current: boolean
}

/** The presets of a list, each a link with its count when the list knows it; a count of zero is the muted digit 0. */
export class Presets extends LitElement {
  static override properties = {
    label: { type: String },
    items: { attribute: false },
  }

  static override styles = [
    linkStyles,
    css`
      @layer components {
        ul {
          display: flex;
          flex-wrap: wrap;
          gap: 0 var(--space-4);
          margin: 0;
          padding: 0;
          list-style: none;
        }

        a:any-link { text-decoration: none; white-space: nowrap; }

        a:any-link:hover .label { text-decoration: underline; }

        a[aria-current="page"] {
          color: var(--text);
          font-weight: var(--weight-semibold);
          box-shadow: inset 0 -2px currentcolor;
        }

        .count { color: var(--text); }

        .zero { color: var(--text-muted); }
      }
    `,
  ]

  declare label: string
  declare items: readonly Preset[]

  constructor() {
    super()
    this.label = 'Presets'
    this.items = []
  }

  override render() {
    return html`<nav aria-label=${this.label}><ul>
      ${this.items.map(
        ({
          label,
          href,
          count,
          current,
        }) => html`<li><a data-route href=${scoped(href)}
          aria-current=${current ? 'page' : nothing}>${
            count === undefined
              ? nothing
              : html`<span class=${count === 0 ? 'count zero' : 'count'}>${count}</span> `
          }<span class="label">${label}</span></a></li>`,
      )}
    </ul></nav>`
  }
}

customElements.define('pb-presets', Presets)
