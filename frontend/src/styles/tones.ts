import { css } from 'lit'

/** Sets `--tone` to the token of a chart tone, for drawings that fill or stroke with it. */
export const toneStyles = css`
  @layer components {
    .tone-passed { --tone: var(--status-passed); }
    .tone-failed { --tone: var(--status-failed); }
    .tone-error { --tone: var(--status-error); }
    .tone-warning { --tone: var(--status-warning); }
    .tone-not-run { --tone: var(--status-not-run); }
    .tone-allowed { --tone: var(--status-allowed); }
    .tone-neutral { --tone: var(--accent-fill); }
    .tone-rule-set { --tone: var(--rule-set); }
    .tone-muted { --tone: var(--text-muted); }
  }
`
