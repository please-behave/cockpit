import { css } from 'lit'

export const dialogStyles = css`
  @layer components {
    dialog {
      box-sizing: border-box;
      inline-size: min(32rem, calc(100% - 2 * var(--space-4)));
      padding: var(--panel-padding);
      border: 1px solid var(--panel-border);
      border-radius: var(--radius-panel);
      background: var(--surface-raised);
      color: var(--text);
    }

    dialog::backdrop { background: var(--dialog-backdrop); }

    dialog .problem { color: var(--status-failed); }

    dialog button.destructive {
      border-color: var(--status-failed);
      color: var(--status-failed);
    }
  }
`
