import { css, html, LitElement, nothing } from 'lit'
import { keepTogether } from '../line-breaks'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'
import { isPlainClick } from './plain-click'

export interface SectionItem {
  label: string
  /** The identifier of the section within the view that holds this navigation. */
  section: string
  /** Muted text after the label, such as a count. */
  detail?: string | undefined
}

/**
 * The navigation within a page. A plain click asks for its section with `section-open`; the address of
 * each link names the section, so it also opens in a new tab.
 */
export class SectionNav extends LitElement {
  static override properties = { items: { attribute: false } }

  static override styles = [
    linkStyles,
    textStyles,
    css`
    @layer components {
      :host { display: block; min-inline-size: 0; }
      ul {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2) var(--space-4);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      li { min-inline-size: 0; overflow-wrap: anywhere; }
    }
  `,
  ]

  declare items: readonly SectionItem[]

  constructor() {
    super()
    this.items = []
  }

  private open(event: MouseEvent, section: string) {
    if (!isPlainClick(event)) {
      return
    }
    event.preventDefault()
    this.dispatchEvent(
      new CustomEvent<string>('section-open', {
        detail: section,
        bubbles: true,
        composed: true,
      }),
    )
  }

  override render() {
    return html`<nav aria-label="Sections of this page"><ul>${this.items.map(
      ({ label, section, detail }) =>
        html`<li><a href=${`#${section}`} @click=${(event: MouseEvent) => this.open(event, section)}>${label}${
          detail
            ? html` <span class="muted">· ${keepTogether(detail)}</span>`
            : nothing
        }</a></li>`,
    )}</ul></nav>`
  }
}

customElements.define('pb-section-nav', SectionNav)
