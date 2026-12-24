import { html, nothing } from 'lit'
import type { NonPassingMember } from '../api/client'
import '../components/pb-tooltip'
import type { Result } from './attestation-results'

/** What makes a rule verifiable for each reason the ledger reports, in the order the pages name them. */
const advice = [
  [
    'unregistered',
    'No registered rule matches: register this rule version; if the run used an older CLI than the registration, update the CLI and run again.',
  ],
  [
    'mismatch',
    'The files that ran differ from the registered rule: run the registered files without local changes, or give the changed files a new version and register it.',
  ],
] as const

/** What to do about each reason among these results; nothing when every result is verified. */
export function unverifiedAdvice(results: readonly Result[]) {
  const reasons = new Set(
    results.map(({ verification }) =>
      verification.status === 'unverified' ? verification.reason : undefined,
    ),
  )
  const items = advice.filter(([reason]) => reasons.has(reason))
  return items.length > 0
    ? html`<ul class="advice">${items.map(([, text]) => html`<li>${text}</li>`)}</ul>`
    : nothing
}

/** Why a passing member does not count, with what to do about it on demand. */
export function unverifiedMark(member: NonPassingMember) {
  if (!('verification' in member)) {
    return nothing
  }
  const text = advice.find(([reason]) => reason === member.verification)?.[1]
  return html`, <pb-tooltip .description=${text}>unverified (${member.verification})</pb-tooltip>`
}
