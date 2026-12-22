import { html, nothing, type TemplateResult } from 'lit'

/** Display forms keep a number with its word or unit and a date in full on one line. */
const noBreakSpace = ' '

const date = /\d{4}-\d{2}-\d{2}/gu

/** A number with the label that belongs to it, as in "7 ready". */
export function counted(count: number | string | null, label: string): string {
  return `${count}${noBreakSpace}${label.replaceAll(' ', noBreakSpace)}`
}

/** Name and version in the form "Name · 1.0", keeping the version with the end of the name. */
export function versioned(name: string, version?: string): string {
  if (!version) {
    return name
  }
  return `${name}${noBreakSpace}·${noBreakSpace}${version}`
}

/** Index where the last word of a name starts. */
function lastWord(name: string): number {
  return name.lastIndexOf(' ') + 1
}

/** A name with its version in a muted span, the version kept with the last word of the name. */
export function versionedMarkup(name: string, version: string): TemplateResult {
  const split = lastWord(name)
  return html`${name.slice(0, split)}<span class="nowrap">${name.slice(split)}${noBreakSpace}<span class="muted">·${noBreakSpace}${version}</span></span>`
}

const leadingNumber = /^\d+(?:\.\d+)*/u

/**
 * Name and version for a narrow cell: a long name or the rest of a long version may wrap, while the number
 * that starts the version stays on one line with the dot before it.
 */
export function wrappingVersionedMarkup(
  name: string,
  version: string,
): TemplateResult
export function wrappingVersionedMarkup(
  name: string,
  version?: string,
): TemplateResult | string
export function wrappingVersionedMarkup(
  name: string,
  version?: string,
): TemplateResult | string {
  if (!version) {
    return name
  }
  const number = leadingNumber.exec(version)?.[0] ?? ''
  return html`${name}${noBreakSpace}<span class="nowrap">·${noBreakSpace}${number}</span>${version.slice(number.length)}`
}

/** Joins every number in a text with the word after it, so a line cannot break between them. */
function joinNumbers(text: string): string {
  return text.replace(
    /(?<number>\d(?:[\d.,:]*\d)?) +(?=\p{L})/gu,
    `$<number>${noBreakSpace}`,
  )
}

/**
 * Text for display in which a line breaks only between units: numbers stay with their words and
 * a date is never split at its hyphens.
 */
export function keepTogether(text: string): TemplateResult {
  const parts: (string | TemplateResult)[] = []
  let last = 0
  for (const match of text.matchAll(date)) {
    parts.push(joinNumbers(text.slice(last, match.index)))
    parts.push(html`<span class="nowrap">${match[0]}</span>`)
    last = match.index + match[0].length
  }
  parts.push(joinNumbers(text.slice(last)))
  return html`${parts.map((part) => (part === '' ? nothing : part))}`
}
