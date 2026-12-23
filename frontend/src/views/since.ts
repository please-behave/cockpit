import type { TemplateResult } from 'lit'
import { dateMarkup } from '../components/pb-date'
import { dayOf } from '../time-zone'

/** The day since which a state holds, for a table column that says what it is; the ledger does not know every one. */
export function sinceDayMarkup(
  value: string | null | undefined,
): TemplateResult | string {
  return value ? dateMarkup(dayOf(value)) : 'Not recorded'
}
