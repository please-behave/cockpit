import { css, html, LitElement, nothing } from 'lit'
import type { CompletedRuleSet } from '../api/client'
import { ruleSetPath } from '../views/router'
import { ruleSetChipStyles, versionedName } from './pb-rule-set-chip'
import './pb-tooltip'
import { scoped } from '../scope'

export const ruleSetListStyles = css`
  @layer components {
    .rule-sets {
      display: grid;
      gap: var(--space-2);
      min-inline-size: 0;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .rule-sets.row {
      display: flex;
      flex-wrap: wrap;
      --rule-set-chip-link-decoration: none;
    }

    .rule-sets.row > li {
      min-inline-size: 0;
      max-inline-size: min(100%, var(--rule-set-chip-max-inline-size));
    }
  }
`

export function completedRuleSetChips(
  sets: readonly CompletedRuleSet[],
  layout: 'stack' | 'row' = 'stack',
) {
  return sets.length > 0
    ? html`<ul class=${layout === 'row' ? 'rule-sets row' : 'rule-sets'} role="list">
    ${sets.map(
      (
        set,
      ) => html`<li><pb-rule-set-chip ?wrap=${layout === 'stack'} .label=${versionedName(set.name, set.version)}
      .href=${ruleSetPath(set, set.version)}></pb-rule-set-chip></li>`,
    )}
  </ul>`
    : nothing
}

export class RuleSetSummary extends LitElement {
  static override properties = {
    sets: { attribute: false },
    href: { type: String },
  }

  static override styles = [
    ruleSetChipStyles,
    ruleSetListStyles,
    css`
    @layer components {
      :host { display: inline-block; }
      button.chip { font-family: inherit; cursor: pointer; }
    }
  `,
  ]

  declare sets: readonly CompletedRuleSet[]
  declare href?: string

  constructor() {
    super()
    this.sets = []
  }

  override render() {
    const { sets, href } = this
    if (sets.length === 0) {
      return nothing
    }

    const label = `${sets.length} Rule ${sets.length === 1 ? 'Set' : 'Sets'}`
    return html`
      <pb-tooltip external-trigger interactive description="Completed Rule Sets">
        ${
          href
            ? html`<a class="chip" data-route href=${scoped(href)}>${label}</a>`
            : html`<button class="chip" type="button">${label}</button>`
        }
        <div slot="preview">${completedRuleSetChips(sets)}</div>
      </pb-tooltip>
    `
  }
}

customElements.define('pb-rule-set-summary', RuleSetSummary)
