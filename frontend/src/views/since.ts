import type { TemplateResult } from 'lit'
import { dateMarkup } from '../components/pb-date'

/** The UTC day since which a state holds, for a table column that says what it is, or that the history starts later. */
export function sinceDayMarkup(
  value: string | null | undefined,
): TemplateResult | string {
  return value ? dateMarkup(value.slice(0, 10)) : 'History starts later.'
}
