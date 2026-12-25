import { css } from 'lit'

/** A button inside a sentence, which reads as a link and keeps the minimum target size. */
export const moreStyles = css`
  button.more {
    display: inline;
    min-block-size: var(--target-min-size);
    padding: 0;
    border: 0;
    background: var(--surface-transparent);
    color: var(--accent-link);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    white-space: nowrap;
    cursor: pointer;
  }
  button.more:hover {
    background: var(--surface-transparent);
    outline: none;
    color: var(--accent-link-hover);
  }
  button.more:focus-visible {
    outline: var(--focus-ring);
    outline-offset: 0;
  }
`

export const controlStyles = css`
  @layer components {
    label { font-weight: normal; }

    input, select, button, textarea {
      box-sizing: border-box;
      min-block-size: var(--target-min-size);
      padding: var(--control-padding-block) var(--control-padding-inline);
      border: 1px solid var(--border);
      border-radius: var(--radius-control);
      background: var(--surface);
      color: var(--text);
      font: inherit;
    }

    fieldset { border: 0; }
    legend { padding: 0; font-weight: var(--weight-semibold); }

    button { cursor: pointer; }
    button:hover { background: var(--surface-hover); }

    ${moreStyles}

    .panel {
      padding: var(--panel-padding);
      border: 1px solid var(--panel-border);
      border-radius: var(--radius-panel);
      background: var(--surface-raised);
    }
  }
`

export const iconControlStyles = css`
  @layer components {
    .icon-control {
      box-sizing: border-box;
      display: grid;
      place-items: center;
      inline-size: var(--icon-control-size);
      block-size: var(--icon-control-size);
      padding: 0;
      border: 0;
      border-radius: 0;
      background: var(--surface-raised);
      color: inherit;
      cursor: pointer;
    }

    .icon-control:hover {
      background: var(--surface-hover);
    }

    .icon-control:focus-visible {
      outline: var(--focus-ring);
      outline-offset: calc(-2 * var(--focus-offset));
    }
  }
`

/** A native disclosure whose summary reads as a link and keeps the minimum target size. */
export const disclosureStyles = css`
  @layer components {
    summary {
      inline-size: fit-content;
      min-block-size: var(--target-min-size);
      cursor: pointer;
      color: var(--accent-link);
    }
    summary:hover { color: var(--accent-link-hover); }
    summary:focus-visible {
      outline: var(--focus-ring);
      outline-offset: var(--focus-offset);
    }
  }
`
