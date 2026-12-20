import { css, html, nothing } from 'lit'
import { counted } from '../line-breaks'

/** What an evidence page knows about who reported it and how far its results are verified. */
export interface Trust {
  sender: string
  /** How the gateway authenticated the sender; absent while the read does not return it. */
  authentication?: string | undefined
  /** The agent the sender names for itself, untrusted text. */
  agent?: string | undefined
  verified: number
  /** Undefined when a run is recorded but its results were not read. */
  results: number | undefined
}

export const trustLineStyles = css`
  @layer components {
    .trust-line { margin-block: var(--space-2) 0; }
    .trust-note { margin-block: var(--space-1) 0; }
  }
`

function resultsPart(verified: number, results: number | undefined) {
  if (results === undefined) {
    return html`<span class="muted">results not read</span>`
  }
  if (results === 0) {
    return html`<span class="muted">no results recorded</span>`
  }
  return `${verified} of ${counted(results, results === 1 ? 'result' : 'results')} verified`
}

/**
 * The trust line of every evidence page: who reported, how the sender was authenticated and how many
 * results are verified, in the same words on every page.
 */
export function trustLine({
  sender,
  authentication,
  agent,
  verified,
  results,
}: Trust) {
  return html`<p class="trust-line" id="trust">Reported by ${sender} ·
    ${authentication ?? html`<span class="muted">authentication not recorded</span>`} ·
    ${resultsPart(verified, results)}${
      agent
        ? html` · Agent ${agent} <span class="muted">(self-reported)</span>`
        : nothing
    }</p>
    ${
      authentication === undefined
        ? html`<p class="trust-note muted">The ledger does not yet return how the sender of a
          run was authenticated.</p>`
        : nothing
    }`
}
