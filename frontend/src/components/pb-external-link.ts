import { css, html, LitElement } from 'lit'
import { linkStyles } from '../styles/links'
import './pb-icon'

/** A link to a verified GitHub target (DEC-0011) that opens in a new tab. */
export class ExternalLink extends LitElement {
  static override properties = {
    href: { type: String },
    text: { type: String },
    description: { type: String },
  }

  static override styles = css`
    ${linkStyles}

    @layer components {
      :host {
        display: inline;
        overflow-wrap: anywhere;
      }
    }
  `

  declare href: string
  declare text: string
  declare description: string

  constructor() {
    super()
    this.href = ''
    this.text = ''
    this.description = ''
  }

  override render() {
    return html`<a
      href=${this.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="${this.description} on GitHub (opens in a new tab)"
      >${this.text} <pb-icon name="external-link"></pb-icon
    ></a>`
  }
}

customElements.define('pb-external-link', ExternalLink)
