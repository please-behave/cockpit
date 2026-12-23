import { html, nothing, type TemplateResult } from 'lit'

/** The first `shown` entries of a list; a disclosure "Show all N" opens the rest in place. */
export function showAll(entries: readonly TemplateResult[], shown: number) {
  const items = (part: readonly TemplateResult[]) =>
    html`<ul>${part.map((entry) => html`<li>${entry}</li>`)}</ul>`
  return html`${items(entries.slice(0, shown))}${
    entries.length > shown
      ? html`<details><summary>Show all ${entries.length}</summary>${items(entries.slice(shown))}</details>`
      : nothing
  }`
}
