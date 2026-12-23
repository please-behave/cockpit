import { css, html, LitElement, nothing } from 'lit'
import type { RepositoryOverviewEntry } from '../api/client'
import { compareText } from '../repository-health'
import {
  noOrganization,
  organizationOf,
  requestScope,
  type Scope,
} from '../scope'
import './pb-empty-state'
import { controlStyles } from '../styles/controls'
import { textStyles } from '../styles/text'

const options: { mine: boolean; label: string }[] = [
  { mine: false, label: 'All repositories' },
  { mine: true, label: 'My repositories' },
]

const allOrganizations = ''
const allClasses = ''

/** A class of a policy of the organization, offered by its value of the parameter class. */
export interface ClassChoice {
  value: string
  label: string
}

/** The organizations of the entries, sorted, for the choice of the scope. */
export function organizationsIn(
  entries: readonly Pick<RepositoryOverviewEntry, 'repository'>[],
): string[] {
  return [...new Set(entries.map(organizationOf))].sort(compareText)
}

function organizationLabel(organization: string) {
  return organization === noOrganization ? 'No organization' : organization
}

/** The empty state of a scope that keeps no repository, with the way back to a wider one. */
export function scopeEmptyState(
  target: EventTarget,
  scope: Scope,
  organizations: readonly string[],
  emptyMessage: string,
) {
  if (scope.org !== undefined && !organizations.includes(scope.org)) {
    return html`<pb-empty-state heading="Organization not found"
      message=${`No repository you can see belongs to the organization ${organizationLabel(scope.org)}.`}>
      <button type="button" @click=${() => requestScope(target, { mine: scope.mine }, 'push')}>Show all organizations</button>
    </pb-empty-state>`
  }
  if (scope.class !== undefined && !scope.mine) {
    return html`<pb-empty-state heading="No repositories in this class"
      message="No repository you can see belongs to this class.">
      <button type="button" @click=${() => requestScope(target, { ...scope, class: undefined }, 'push')}>Show all classes</button>
    </pb-empty-state>`
  }
  if (scope.mine) {
    return html`<pb-empty-state heading="No repositories of yours"
      message="You have no repository with at least push access in the overview.">
      <button type="button" @click=${() => requestScope(target, { ...scope, mine: false }, 'push')}>Show all repositories</button>
    </pb-empty-state>`
  }
  return html`<pb-empty-state heading="No repositories" message=${emptyMessage}></pb-empty-state>`
}

export class ScopeSwitch extends LitElement {
  static override properties = {
    scope: { attribute: false },
    organizations: { attribute: false },
    classes: { attribute: false },
  }

  static override styles = [
    controlStyles,
    textStyles,
    css`
      @layer components {
        :host {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2) var(--space-3);
        }

        label {
          display: inline-flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2);
          min-inline-size: 0;
          max-inline-size: 100%;
        }

        .group { display: inline-flex; flex-wrap: wrap; }

        /* In a headline row the menus leave room for what shares it. */
        :host([compact]) select { inline-size: 14rem; max-inline-size: 100%; }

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
        button:focus-visible, select:focus-visible {
          position: relative;
          outline: var(--focus-ring);
          outline-offset: var(--focus-offset);
        }
        select {
          min-inline-size: 0;
          max-inline-size: 100%;
          text-overflow: ellipsis;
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

  /** The scope the view applies. */
  declare scope: Scope
  /** The organizations of the loaded overview. */
  declare organizations: readonly string[]
  /** The classes of the organization, only on a view that applies a class. */
  declare classes: readonly ClassChoice[]

  constructor() {
    super()
    this.scope = {}
    this.organizations = []
    this.classes = []
  }

  private choose(scope: Scope) {
    requestScope(this, { ...this.scope, ...scope }, 'push')
  }

  private chooseOrganization(event: Event) {
    const { value } = event.target as HTMLSelectElement
    const { mine } = this.scope
    requestScope(
      this,
      value === allOrganizations ? { mine } : { mine, org: value },
      'push',
    )
  }

  private organizationChoice() {
    if (this.organizations.length < 2) {
      return nothing
    }
    const selected = this.scope.org ?? allOrganizations
    const organizations =
      selected === allOrganizations || this.organizations.includes(selected)
        ? this.organizations
        : [...this.organizations, selected]
    return html`<label>Organization
      <select @change=${this.chooseOrganization}>
        <option value=${allOrganizations} ?selected=${selected === allOrganizations}>All organizations</option>
        ${organizations.map(
          (organization) => html`<option value=${organization}
            ?selected=${selected === organization}>${organizationLabel(organization)}</option>`,
        )}
      </select>
    </label>`
  }

  private chooseClass(event: Event) {
    const { value } = event.target as HTMLSelectElement
    this.choose({ class: value === allClasses ? undefined : value })
  }

  private classChoice() {
    if (this.scope.org === undefined || this.classes.length === 0) {
      return nothing
    }
    const selected = this.scope.class ?? allClasses
    return html`<label>Class
      <select @change=${this.chooseClass}>
        <option value=${allClasses} ?selected=${selected === allClasses}>All classes</option>
        ${this.classes.map(
          ({ value, label }) => html`<option value=${value}
            ?selected=${selected === value}>${label}</option>`,
        )}
      </select>
    </label>`
  }

  override render() {
    return html`
      ${this.organizationChoice()}
      ${this.classChoice()}
      <div class="group" role="group" aria-label="Repository scope"
        aria-describedby="scope-rule">
        ${options.map(
          ({ mine, label }) => html`<button type="button"
            aria-pressed=${String(Boolean(this.scope.mine) === mine)}
            @click=${() => this.choose({ mine })}>${label}</button>`,
        )}
      </div>
      <span id="scope-rule" class="assistive">My repositories are those where you have at least push access. A shared link shows each reader their own.</span>
    `
  }
}

customElements.define('pb-scope-switch', ScopeSwitch)
