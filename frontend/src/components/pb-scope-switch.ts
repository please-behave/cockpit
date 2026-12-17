import { css, html, LitElement } from 'lit'
import { chooseScope, currentScope, watchScope, type Scope } from '../scope'
import { controlStyles } from '../styles/controls'
import { textStyles } from '../styles/text'

const options: { scope: Scope; label: string }[] = [
  { scope: 'all', label: 'All repositories' },
  { scope: 'mine', label: 'My repositories' },
]

export class ScopeSwitch extends LitElement {
  static override properties = { scope: { state: true } }

  static override styles = [
    controlStyles,
    textStyles,
    css`
      @layer components {
        :host { display: block; }

        .group { display: inline-flex; flex-wrap: wrap; }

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
        .assistive {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
      }
    `,
  ]

  declare private scope: Scope
  private unwatch?: () => void

  override connectedCallback() {
    super.connectedCallback()
    this.scope = currentScope()
    this.unwatch = watchScope(() => {
      this.scope = currentScope()
    })
  }

  override disconnectedCallback() {
    this.unwatch?.()
    super.disconnectedCallback()
  }

  override render() {
    return html`
      <div class="group" role="group" aria-label="Repository scope"
        aria-describedby="scope-rule">
        ${options.map(
          ({ scope, label }) => html`<button type="button"
            aria-pressed=${String(this.scope === scope)}
            @click=${() => chooseScope(scope)}>${label}</button>`,
        )}
      </div>
      <span id="scope-rule" class="assistive">My repositories are those where you have at least push access.</span>
    `
  }
}

customElements.define('pb-scope-switch', ScopeSwitch)
