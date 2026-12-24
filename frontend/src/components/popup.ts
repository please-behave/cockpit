import { css } from 'lit'

const viewportGutter = 8

/** The surface of a popup with its arrow, for every popup that `PopupPosition` places. */
export const popupStyles = css`
    @layer components {
      [popover] {
        position: fixed;
        inset: auto;
        top: var(--tooltip-top, 0);
        left: var(--tooltip-left, 0);
        box-sizing: border-box;
        inline-size: max-content;
        max-inline-size: min(24rem, calc(100% - 16px));
        margin: 0;
        padding: var(--space-2) 0 0;
        border: 0;
        overflow: visible;
        background: var(--surface-transparent);
        color: var(--text);
        font: var(--type-data) / var(--line-data) var(--font-family);
        white-space: normal;
        overflow-wrap: anywhere;
      }

      [popover][hidden] {
        display: none;
      }

      [popover][data-above] {
        padding: 0 0 var(--space-2);
      }

      [role="group"] .surface {
        box-sizing: border-box;
        max-block-size: calc(100dvh - 16px - var(--space-2));
        overflow: auto;
      }

      .surface {
        display: block;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--border);
        border-radius: var(--radius-control);
        background: var(--surface-raised);
        box-shadow: var(--elevation-panel);
      }

      /* The padding on the popover bridges the pointer's path to the surface. */
      .surface::before {
        position: absolute;
        top: var(--space-2);
        left: var(--tooltip-arrow, 50%);
        inline-size: var(--space-2);
        block-size: var(--space-2);
        transform: translate(-50%, -50%) rotate(45deg);
        border-block-start: 1px solid var(--border);
        border-inline-start: 1px solid var(--border);
        background: var(--surface-raised);
        content: '';
      }

      [data-above] .surface::before {
        top: calc(100% - var(--space-2));
        transform: translate(-50%, -50%) rotate(225deg);
      }
    }
`

/** What a popup points at, in the coordinates of the viewport. */
export type PopupAnchor = Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>

/** Places a popup under its anchor, or above it where there is more room, and always inside the viewport. */
export class PopupPosition {
  private coordinates?: CSSStyleDeclaration

  /** `selector` names the popup inside the shadow root. */
  constructor(
    private readonly root: () => ShadowRoot,
    private readonly selector: string,
  ) {}

  place(popup: HTMLElement, anchor: PopupAnchor) {
    const root = this.root()
    if (!root.adoptedStyleSheets) {
      return
    }
    if (!this.coordinates) {
      // A private adopted rule keeps measured coordinates out of inline styles.
      const sheet = new CSSStyleSheet()
      sheet.insertRule(`${this.selector} {}`)
      this.coordinates = (sheet.cssRules[0] as CSSStyleRule).style
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    }

    const { width, height } = popup.getBoundingClientRect()
    const { clientWidth, clientHeight } = popup.ownerDocument.documentElement
    const bottomLimit = clientHeight - viewportGutter
    const above =
      anchor.bottom + height > bottomLimit &&
      anchor.top > clientHeight - anchor.bottom
    const center = anchor.left + anchor.width / 2
    const left = Math.max(
      viewportGutter,
      Math.min(center - width / 2, clientWidth - width - viewportGutter),
    )
    const top = Math.max(
      viewportGutter,
      Math.min(
        above ? anchor.top - height : anchor.bottom,
        bottomLimit - height,
      ),
    )
    const arrow = Math.max(12, Math.min(center - left, width - 12))

    popup.toggleAttribute('data-above', above)
    this.coordinates.setProperty('--tooltip-left', `${left}px`)
    this.coordinates.setProperty('--tooltip-top', `${top}px`)
    this.coordinates.setProperty('--tooltip-arrow', `${arrow}px`)
  }
}
