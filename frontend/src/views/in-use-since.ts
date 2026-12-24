import { html } from 'lit'
import '../components/pb-relative-time'

/** Since when a repository uses the version of its row, as far as the ledger keeps the runs. */
export const inUseSince = (since: string | null | undefined) =>
  since
    ? html`<pb-relative-time .value=${since}></pb-relative-time>`
    : html`<span class="muted">not known</span>`
