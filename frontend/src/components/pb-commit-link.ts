import { css, html, LitElement, nothing } from 'lit'
import { commitUrl } from '../commit-link'
import { commitPath } from '../views/router'
import { linkStyles } from '../styles/links'
import './pb-icon'
import './pb-tooltip'
import { scoped } from '../scope'

export class CommitLink extends LitElement {
  static override properties = {
    repository: { type: String },
    commit: { type: String },
    full: { type: Boolean, reflect: true },
    githubOnly: { type: Boolean, attribute: 'github-only' },
    note: { type: String },
  }

  static override styles = css`
    ${linkStyles}

    @layer components {
      :host(:not([full])) {
        white-space: nowrap;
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
  `

  declare repository: string
  declare commit: string
  declare full: boolean
  declare githubOnly: boolean
  /** What the popup says after the full commit ID, except on a link to the commit page. */
  declare note: string | undefined

  constructor() {
    super()
    this.repository = ''
    this.commit = ''
    this.full = false
    this.githubOnly = false
  }

  override render() {
    const label = this.full
      ? this.commit
      : Array.from(this.commit).slice(0, 7).join('')
    const shortened = label !== this.commit
    const url = commitUrl(this.repository, this.commit)
    const description = this.note ? `${this.commit}, ${this.note}` : this.commit
    if (!url) {
      const code = html`<code>${label}</code>`
      return shortened || this.note
        ? html`<pb-tooltip .description=${description}>${code}</pb-tooltip>`
        : code
    }

    if (!this.githubOnly) {
      return this.pageAndGithub(label, shortened, url)
    }
    const link = html`<a href=${url} target="_blank" rel="noopener noreferrer"><code
      aria-hidden=${shortened ? 'true' : nothing}>${label}</code>
      <pb-icon name="external-link"></pb-icon><span class="assistive">${shortened ? `${this.commit} ` : nothing}(opens in a new tab)</span></a>`
    return shortened || this.note
      ? html`<pb-tooltip external-trigger .description=${description}>${link}</pb-tooltip>`
      : link
  }

  private pageAndGithub(label: string, shortened: boolean, url: string) {
    const page = html`<a data-route href=${scoped(commitPath(this.repository, this.commit))}><code
      aria-hidden=${shortened ? 'true' : nothing}>${label}</code>${shortened ? html`<span class="assistive">${this.commit}</span>` : nothing}</a>`
    return html`${shortened ? html`<pb-tooltip external-trigger .description=${this.commit}>${page}</pb-tooltip>` : page}<a class="github" href=${url} target="_blank" rel="noopener noreferrer"
      aria-label="Commit ${this.commit} on GitHub (opens in a new tab)"><pb-icon name="external-link"></pb-icon></a>`
  }
}

customElements.define('pb-commit-link', CommitLink)
