import { html, type TemplateResult } from 'lit'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-time'

/** Since when a state holds, or that the ledger's history starts later when it has no interval yet. */
export function sinceMarkup(
  value: string | null | undefined,
  subject?: string,
): TemplateResult {
  const label = subject ? `${subject} since` : 'Since'
  return value
    ? html`${label} <pb-time .value=${value}></pb-time>`
    : html`${subject ? `${subject} history` : 'History'} starts later.`
}

/** The UTC day since which a state holds, for a table column that says what it is, or that the history starts later. */
export function sinceDayMarkup(
  value: string | null | undefined,
): TemplateResult | string {
  return value ? dateMarkup(value.slice(0, 10)) : 'History starts later.'
}
