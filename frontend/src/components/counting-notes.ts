import { html, nothing, type TemplateResult } from 'lit'
import { anchorOf } from '../glossary'
import { scoped } from '../scope'

/** A term whose explanation the glossary holds. */
export function glossaryLink(term: string, label = term) {
  return html`<a data-route href=${scoped(`/glossary#${anchorOf(term)}`)}>${label}</a>`
}

/** How the numbers of a page are counted, one closed disclosure at its end. */
export function countingNotes(
  notes: readonly (TemplateResult | typeof nothing)[],
) {
  return html`<details id="counting">
    <summary>How is this counted?</summary>
    ${notes.map((note) => (note === nothing ? nothing : html`<p>${note}</p>`))}
  </details>`
}
