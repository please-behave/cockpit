import { css } from 'lit'

export const textStyles = css`
  @layer components {
    .nowrap { white-space: nowrap; }
    .visually-hidden {
      position: absolute;
      overflow: hidden;
      inline-size: 1px;
      block-size: 1px;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .lead { font-size: 1.25rem; line-height: var(--line-heading); }
    .muted { color: var(--text-muted); }
    .warning { color: var(--status-warning); }
    .hint { color: var(--status-allowed); }
    .meta { color: var(--text-muted); font-size: var(--type-meta); line-height: var(--line-meta); }
    .regular { font-weight: normal; }
    .strong { font-weight: var(--weight-semibold); }
    .definitions dt { font-weight: var(--weight-semibold); }
    .marked { background: var(--accent-surface); }
    .definitions.meta-terms dt { color: var(--text-muted); font-size: var(--type-meta); line-height: var(--line-meta); }
  }

  @media (forced-colors: active) {
    .marked { outline: 1px solid var(--border); }
  }
`
