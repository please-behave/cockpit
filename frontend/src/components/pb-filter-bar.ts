import { css, html, LitElement, nothing, type PropertyValues } from 'lit'
import { live } from 'lit/directives/live.js'
import { repeat } from 'lit/directives/repeat.js'
import { controlStyles } from '../styles/controls'
import { textStyles } from '../styles/text'
import {
  type FilterChange,
  type FilterChip,
  type FilterField,
  filterValues,
  readFilters,
  writeFilters,
} from './filter-state'

const token = /(?:^|\s)(?<key>[a-z]+):(?<value>"(?:[^"\\]|\\.)*"?|[^\s"]*)$/iu
const keyPrefix = /(?<!\S)[a-z]*$/iu
const quotedValue = /^"(?<value>(?:[^"\\]|\\.)*)"$/u
const escapes = /\\(?<character>["\\])/gu
const quoteEdges = /^"|"$/gu
const whitespace = /\s/u
const quotable = /["\\]/gu
const listedValues = 10

interface Candidate {
  field: FilterField
  prefix: string
  raw: string
}

interface Suggestion {
  label: string
  value: string
}

function valueText(value: string) {
  return value.replace(escapes, '$<character>')
}

/** The value as a viewer types it after the colon. */
function typedText(value: string) {
  return whitespace.test(value) || value.startsWith('"')
    ? `"${value.replace(quotable, '\\$&')}"`
    : value
}

/** The text that the fold shows for a value: a loaded value by its label, which the input accepts too. */
function shownValue(field: FilterField, value: string) {
  const label = field.label?.(value) ?? value
  if (!field.fixed) {
    return typedText(label)
  }
  return label === value ? typedText(value) : `${typedText(value)} (${label})`
}

export class FilterBar extends LitElement {
  static override properties = {
    fields: { attribute: false },
    search: { attribute: false },
    label: { type: String },
  }

  static override styles = [
    controlStyles,
    textStyles,
    css`
      :host { display: block; min-inline-size: 0; }

      .filter { position: relative; }
      .field {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1);
        min-inline-size: 0;
      }

      input { flex: 1 1 14ch; min-inline-size: 0; }
      input:focus-visible, button:focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      .chip {
        display: flex;
        align-items: center;
        gap: var(--space-1);
        padding-inline-start: var(--space-2);
        max-inline-size: 100%;
        box-sizing: border-box;
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        background: var(--surface);
        overflow-wrap: anywhere;
      }

      .chip button {
        flex: none;
        min-inline-size: var(--target-min-size);
        padding: 0;
        border: 0;
      }

      [role='listbox'] {
        position: absolute;
        z-index: 2;
        inset-inline: 0;
        inset-block-start: 100%;
        margin: var(--space-1) 0 0;
        max-block-size: 12rem;
        overflow: auto;
        padding: var(--space-1);
        list-style: none;
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        background: var(--surface-raised);
      }

      [role='option'] {
        display: grid;
        align-items: center;
        min-block-size: var(--target-min-size);
        padding-inline: var(--space-2);
        cursor: pointer;
        overflow-wrap: anywhere;
      }

      [role='option']:hover, [role='option'][aria-selected="true"] { background: var(--surface-hover); }
      [role='option'][aria-selected="true"] {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      .keys { overflow-wrap: anywhere; }
      .keys p { margin-block: var(--space-2); }
      .keys ul { margin: 0; padding: 0; list-style: none; }

      .keys li {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        column-gap: var(--space-2);
      }

      .keys li > span {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        max-inline-size: 100%;
      }

      .keys li button {
        min-inline-size: var(--target-min-size);
        padding-inline: 0;
        border: 0;
        background: inherit;
        color: var(--accent-link);
        text-align: start;
      }
      .keys li button:hover {
        background: var(--surface-hover);
        color: var(--accent-link-hover);
      }

      .assistive {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    `,
  ]

  declare fields: readonly FilterField[]
  declare search: string
  declare label: string
  private draft = ''
  private keysShown = false
  private menu: { active: number } | undefined
  private published: string | undefined

  constructor() {
    super()
    this.fields = []
    this.search = ''
    this.label = 'Filter'
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    if (changed.has('search')) {
      if (this.search !== this.published) {
        this.draft = readFilters(this.search, this.fields).query
        this.closeSuggestions()
      }
      this.published = undefined
    }
  }

  private get input() {
    return this.renderRoot.querySelector('input')
  }

  private candidate(): Candidate | null {
    const match = token.exec(this.draft)
    const field = this.fields.find(
      ({ key }) => key === match?.groups?.key?.toLowerCase(),
    )
    if (match?.groups && field) {
      return {
        field,
        prefix: this.draft.slice(0, match.index),
        raw: match.groups.value ?? '',
      }
    }
    return null
  }

  private unselected(field: FilterField) {
    const { chips } = readFilters(this.search, this.fields)
    const selected = new Set(filterValues(chips, field.key))
    return (field.fixed ?? field.values ?? []).filter(
      (value) => !selected.has(value),
    )
  }

  private suggestions(): Suggestion[] {
    const candidate = this.candidate()
    if (candidate) {
      const { field, raw } = candidate
      const part = valueText(raw.replace(quoteEdges, '')).toLowerCase()
      return this.unselected(field)
        .map((value) => ({ value, label: field.label?.(value) ?? value }))
        .filter(
          ({ label, value }) =>
            label.toLowerCase().includes(part) ||
            value.toLowerCase().includes(part),
        )
        .slice(0, 8)
    }
    const match = keyPrefix.exec(this.draft)
    if (!match) {
      return []
    }
    return this.fields
      .filter(
        (field) =>
          field.key.startsWith(match[0].toLowerCase()) &&
          (!field.fixed || this.unselected(field).length > 0),
      )
      .map(({ key }) => ({ label: `${key}:`, value: key }))
  }

  private closeSuggestions() {
    this.menu = undefined
  }

  private updateSearch() {
    this.publish('replace', this.candidate()?.prefix ?? this.draft)
  }

  private publish(
    history: FilterChange['history'],
    query: string,
    chips?: FilterChip[],
  ) {
    const state = readFilters(this.search, this.fields)
    const search = writeFilters(this.search, this.fields, {
      query: query.trim(),
      chips: chips ?? state.chips,
    })
    if (search !== this.search) {
      this.published = search
      this.dispatchEvent(
        new CustomEvent<FilterChange>('filter-change', {
          detail: { search, history },
          bubbles: true,
          composed: true,
        }),
      )
    }
    this.requestUpdate()
  }

  private edit(event: InputEvent) {
    this.draft = (event.currentTarget as HTMLInputElement).value
    this.menu = { active: -1 }
    this.updateSearch()
  }

  private confirm(chip: FilterChip, prefix: string) {
    const { chips } = readFilters(this.search, this.fields)
    if (
      !chips.some(({ key, value }) => key === chip.key && value === chip.value)
    ) {
      chips.push(chip)
    }
    this.draft = prefix.trim()
    this.closeSuggestions()
    this.publish('push', this.draft, chips)
    this.input?.focus()
  }

  private select(suggestion: Suggestion) {
    const candidate = this.candidate()
    if (candidate) {
      this.confirm(
        { key: candidate.field.key, value: suggestion.value },
        candidate.prefix,
      )
      return
    }
    this.draft = `${this.draft.replace(keyPrefix, '')}${suggestion.value}:`
    this.menu = { active: -1 }
    this.updateSearch()
    this.input?.focus()
  }

  /** Adds the chip of a value listed in the fold, as choosing its suggestion does. */
  private addListed(chip: FilterChip) {
    this.confirm(chip, this.candidate()?.prefix ?? this.draft)
    this.closeSuggestions()
  }

  private example() {
    const field = this.fields.find(
      ({ fixed, values }) => (fixed ?? values ?? []).length > 0,
    )
    const [value = ''] = field?.fixed ?? field?.values ?? []
    const text = field?.fixed ? value : (field?.label?.(value) ?? value)
    return field ? `${field.key}:${typedText(text)}` : ''
  }

  private listedValues(field: FilterField) {
    const all = field.fixed ?? field.values ?? []
    if (all.length === 0) {
      return html`<span>any value</span>`
    }
    const shown = field.fixed ? all : all.slice(0, listedValues)
    const more = all.length - shown.length
    return html`${shown.map((value, index) => {
      const name = field.fixed ? value : (field.label?.(value) ?? value)
      return html`<span>
        <button type="button" aria-label=${`Filter by ${field.key}: ${name}`}
          @click=${() => this.addListed({ key: field.key, value })}>${shownValue(field, value)}</button>
        ${index < shown.length - 1 ? html`<span class="muted" aria-hidden="true">·</span>` : nothing}
      </span>`
    })}
    ${more > 0 ? html`<span>and ${more} more</span>` : nothing}
    ${field.fixed ? nothing : html`<span class="muted">from the loaded rows</span>`}`
  }

  private keyButton() {
    return html`<button id="filter-keys" type="button" aria-controls="filter-key-list"
      aria-expanded=${String(this.keysShown)}
      @click=${() => {
        this.keysShown = !this.keysShown
        this.requestUpdate()
      }}>Filter keys</button>`
  }

  private keyFold() {
    const example = this.example()
    return html`
      <div class="keys" id="filter-key-list" ?hidden=${!this.keysShown}>
        <p>Type a key, a colon and a value${example ? html`, as in <code>${example}</code>` : nothing}. Put a value with spaces in double quotes. Text without a key searches the list.</p>
        <ul>
          ${this.fields.map(
            (field) => html`
            <li>
              <span class="strong">${field.key}:</span>
              ${this.listedValues(field)}
              ${field.max === 1 ? html`<span class="muted">one at a time</span>` : nothing}
              ${
                field.preset?.length
                  ? html`<span class="muted">preset: ${field.preset.map(typedText).join(' · ')}</span>`
                  : nothing
              }
            </li>`,
          )}
        </ul>
      </div>`
  }

  private removeChip(index: number) {
    const { query, chips } = readFilters(this.search, this.fields)
    chips.splice(index, 1)
    this.input?.focus()
    this.closeSuggestions()
    this.publish('push', query, chips)
  }

  private typedChip() {
    const candidate = this.candidate()
    if (!candidate?.raw) {
      return
    }
    const { raw, field, prefix } = candidate
    const quoted = quotedValue.exec(raw)
    if (raw.startsWith('"') && !quoted) {
      return
    }
    const text = quoted ? valueText(quoted.groups?.value ?? '') : raw
    const value =
      (field.fixed ?? field.values ?? []).find(
        (option) =>
          option === text ||
          (field.fixed && option.toLowerCase() === text.toLowerCase()) ||
          field.label?.(option).toLowerCase() === text.toLowerCase(),
      ) ?? (field.fixed ? undefined : text)
    return value ? { chip: { key: field.key, value }, prefix } : undefined
  }

  private keydown(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    const { key } = event
    if (key === 'Escape' && this.menu) {
      event.preventDefault()
      this.closeSuggestions()
      this.requestUpdate()
      return
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      void this.moveOption(event)
      return
    }
    if (key === 'Backspace' && !this.draft) {
      this.removeLastChip(event)
      return
    }
    if (
      key === 'Enter' ||
      (key === ' ' && this.input?.selectionStart === this.draft.length)
    ) {
      this.acceptDraft(event, key)
    }
  }

  private removeLastChip(event: KeyboardEvent) {
    const { chips } = readFilters(this.search, this.fields)
    if (chips.length > 0) {
      event.preventDefault()
      this.removeChip(chips.length - 1)
    }
  }

  private acceptDraft(event: KeyboardEvent, key: string) {
    const active = this.menu?.active ?? -1
    const selected =
      active >= 0 && key === 'Enter' ? this.suggestions().at(active) : undefined
    if (selected) {
      event.preventDefault()
      this.select(selected)
      return
    }
    const typed = this.typedChip()
    if (typed) {
      event.preventDefault()
      this.confirm(typed.chip, typed.prefix)
    }
  }

  private async moveOption(event: KeyboardEvent) {
    const count = this.suggestions().length
    if (!count) {
      return
    }
    event.preventDefault()
    const active = this.menu?.active ?? -1
    const step = event.key === 'ArrowDown' ? 1 : -1
    this.menu = {
      active:
        active < 0 && step < 0 ? count - 1 : (active + step + count) % count,
    }

    this.requestUpdate()
    await this.updateComplete
    this.renderRoot
      .querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }

  override render() {
    const { chips } = readFilters(this.search, this.fields)
    const suggestions = this.menu ? this.suggestions() : []
    const active = this.menu?.active ?? -1
    const expanded = suggestions.length > 0
    return html`
      <div class="filter">
        <span id="filter-help" class="assistive">Type to search. Use key:value to add a filter. Use double quotes around values with spaces. Use arrow keys for suggestions and Enter to select. Press Backspace in the empty input to remove the last filter.${this.fields.length > 0 ? ' The button Filter keys, after the input, lists the keys and their values.' : ''}</span>
        <div class="field">
          ${repeat(
            chips,
            ({ key, value }) => JSON.stringify([key, value]),
            ({ key, value }, index) => {
              const label =
                this.fields
                  .find((field) => field.key === key)
                  ?.label?.(value) ?? value
              return html`
              <span class="chip">
                <span><span class="muted">${key}:</span> <span class="strong">${label}</span></span>
                <button type="button" aria-label=${`Remove ${key}: ${label}`} @click=${() => this.removeChip(index)}>
                  <span aria-hidden="true">×</span>
                </button>
              </span>`
            },
          )}
          <input id="filter-input" type="text" role="combobox" autocomplete="off"
            aria-label=${this.label} placeholder=${this.label}
            aria-autocomplete="list" aria-expanded=${String(expanded)} aria-controls=${expanded ? 'filter-options' : nothing}
            aria-activedescendant=${active >= 0 && active < suggestions.length ? `filter-option-${active}` : nothing}
            aria-describedby="filter-help" .value=${live(this.draft)}
            @focus=${() => {
              this.menu = { active: -1 }
              this.requestUpdate()
            }}
            @click=${() => {
              this.menu ??= { active: -1 }
              this.requestUpdate()
            }}
            @blur=${() => {
              this.closeSuggestions()
              this.requestUpdate()
            }}
            @input=${this.edit} @keydown=${this.keydown}>
          ${this.fields.length > 0 ? this.keyButton() : nothing}
        </div>
        ${
          expanded
            ? html`
          <ul id="filter-options" role="listbox" aria-label="Filter suggestions">
            ${suggestions.map(
              (suggestion, index) => html`
              <li id=${`filter-option-${index}`} role="option" aria-selected=${String(index === active)}
                @mousedown=${(event: MouseEvent) => event.preventDefault()}
                @click=${() => this.select(suggestion)}>${suggestion.label}</li>`,
            )}
          </ul>`
            : nothing
        }
      </div>
      ${this.fields.length > 0 ? this.keyFold() : nothing}`
  }
}

customElements.define('pb-filter-bar', FilterBar)
