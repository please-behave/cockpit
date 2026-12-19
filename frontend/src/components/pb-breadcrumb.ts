import { css, html, LitElement } from 'lit'
import { scoped } from '../scope'
import { linkStyles } from '../styles/links'

export interface Crumb {
  label: string
  /** Absent for the current page, the last crumb. */
  href?: string
}

/** The object hierarchy above a page, independent of where the viewer came from. */
export class Breadcrumb extends LitElement {
  static override properties = { crumbs: { attribute: false } }

  static override styles = [
    linkStyles,
    css`
    @layer components {
      :host { display: block; min-inline-size: 0; }
      ol {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 0 var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
        color: var(--text-muted);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }
      li { min-inline-size: 0; overflow-wrap: anywhere; }
      li + li::before { content: '›'; margin-inline-end: var(--space-2); }
    }
  `,
  ]

  declare crumbs: readonly Crumb[]

  constructor() {
    super()
    this.crumbs = []
  }

  override render() {
    return html`<nav aria-label="Breadcrumb"><ol>${this.crumbs.map(
      ({ label, href }) =>
        html`<li>${
          href
            ? html`<a data-route href=${scoped(href)}>${label}</a>`
            : html`<span aria-current="page">${label}</span>`
        }</li>`,
    )}</ol></nav>`
  }
}

customElements.define('pb-breadcrumb', Breadcrumb)
