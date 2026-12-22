import { css, html, LitElement, type TemplateResult } from 'lit'
import { scoped } from '../scope'
import { linkStyles } from '../styles/links'
import './pb-external-link'

export const setupGuideUrl =
  'https://github.com/please-behave/docs/blob/main/src/getting-started.md'

export type Step = 'init' | 'hooks' | 'publish' | 'policy'

function policiesPage(href: string | undefined) {
  return href
    ? html`<a data-route href=${scoped(href)}>Policies page</a>`
    : 'Policies page'
}

const sentences: Record<Step, (policies?: string) => TemplateResult> = {
  init: () =>
    html`Add Please Behave to the repository: <code>please init</code> creates
      <code>.please/</code> with a first check.`,
  hooks: () =>
    html`Install the Git hooks with <code>please sync</code>, so the rules run before a commit
      and a push.`,
  publish: () =>
    html`Run the rules in CI and send the result with <code>please publish</code>. The first CI
      run that arrives makes the repository checked.`,
  policy: (policies) =>
    html`Bind a policy for the organization on the ${policiesPage(policies)} to require Rule
      Sets. Without one, a repository is judged by its latest CI run only.`,
}

const everyStep = Object.keys(sentences) as Step[]

/** What to do where nothing has reported yet, with the link to the setup guide. */
export class NextSteps extends LitElement {
  static override properties = {
    steps: { attribute: false },
    policies: { attribute: false },
    level: { type: Number },
  }

  static override styles = [
    linkStyles,
    css`
      @layer components {
        :host { display: block; min-inline-size: 0; overflow-wrap: anywhere; }
        section { display: grid; gap: var(--space-2); max-inline-size: var(--measure-prose); }

        h2, h3 {
          margin: 0;
          font-size: var(--type-subsection);
          line-height: var(--line-heading);
        }

        ol { display: grid; gap: var(--space-1); margin: 0; padding-inline-start: var(--space-6); }
        p { margin: 0; }
      }
    `,
  ]

  declare steps: readonly Step[]
  /** The policies page of the organization, absent where it is not linked. */
  declare policies: string | undefined
  declare level: 2 | 3

  constructor() {
    super()
    this.steps = everyStep
    this.level = 2
  }

  override render() {
    const heading =
      this.level === 3
        ? html`<h3 id="heading">Next steps</h3>`
        : html`<h2 id="heading">Next steps</h2>`
    return html`<section aria-labelledby="heading">
      ${heading}
      <ol>${this.steps.map((step) => html`<li>${sentences[step](this.policies)}</li>`)}</ol>
      <p><pb-external-link .href=${setupGuideUrl} text="Setup guide"
        description="Setup guide"></pb-external-link></p>
    </section>`
  }
}

customElements.define('pb-next-steps', NextSteps)
