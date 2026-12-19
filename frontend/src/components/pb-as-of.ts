import { css, html, LitElement } from 'lit'
import { scoped } from '../scope'
import { linkStyles } from '../styles/links'
import { reportDateMarkup } from './pb-date'

/** Names the past day a page shows while it scrolls, with a link back to today. */
export class AsOf extends LitElement {
  static override properties = {
    day: { type: String },
    today: { type: String },
  }

  static override styles = [
    linkStyles,
    css`
    @layer components {
      :host {
        display: block;
        position: sticky;
        inset-block-start: 0;
        z-index: 1;
        padding-block: var(--space-2);
        background: var(--accent-surface);
        border-block-end: 1px solid var(--border);
      }
      p { margin: 0; padding-inline: var(--space-3); }
    }
  `,
  ]

  /** The calendar date shown. */
  declare day: string
  /** The address of the same page for today. */
  declare today: string

  constructor() {
    super()
    this.day = ''
    this.today = ''
  }

  override render() {
    return html`<p role="note">As of the end of ${reportDateMarkup(this.day)}, UTC.
      <a data-route href=${scoped(this.today)}>Back to today</a></p>`
  }
}

customElements.define('pb-as-of', AsOf)
