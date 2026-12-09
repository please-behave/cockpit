import { css, LitElement } from 'lit'

export interface ColumnDividerDrag {
  phase: 'start' | 'move' | 'end'
  /** Distance the boundary has moved towards the inline end since the drag began, in CSS pixels. */
  offset: number
}

export interface ColumnDividerStep {
  /** Distance one key press moves the boundary towards the inline end, in CSS pixels. */
  offset: number
}

const keyStep = 16

/**
 * A vertical separator on the boundary between two table columns. It reports
 * pointer and keyboard movement as events; the table owns the widths.
 */
export class ColumnDivider extends LitElement {
  static override properties = {
    label: { type: String },
    value: { type: Number },
    minimum: { type: Number },
    maximum: { type: Number },
  }

  static override styles = css`
    @layer components {
      :host {
        --divider-hit: 10px;
        position: absolute;
        inset-block: 0;
        inset-inline-end: calc(-1 * var(--divider-hit) / 2);
        inline-size: var(--divider-hit);
        z-index: 1;
        cursor: col-resize;
        touch-action: none;
      }

      :host::after {
        content: '';
        position: absolute;
        inset-block: 0;
        inset-inline-start: 50%;
        border-inline-start: 1px solid var(--border-subtle);
      }

      :host(:hover)::after,
      :host(:focus-visible)::after { border-inline-start-color: var(--border); }

      :host(:focus-visible) {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      @media (pointer: coarse) {
        :host { --divider-hit: var(--target-min-size); }
      }
    }
  `

  declare label: string
  /** Current share of the column before the divider, in percent. */
  declare value: number
  declare minimum: number
  declare maximum: number

  constructor() {
    super()
    this.label = ''
    this.value = 0
    this.minimum = 0
    this.maximum = 100
  }

  override connectedCallback() {
    super.connectedCallback()
    this.setAttribute('role', 'separator')
    this.setAttribute('aria-orientation', 'vertical')
    this.tabIndex = 0
    this.addEventListener('pointerdown', this.startDrag)
    this.addEventListener('keydown', this.step)
  }

  override disconnectedCallback() {
    this.removeEventListener('pointerdown', this.startDrag)
    this.removeEventListener('keydown', this.step)
    super.disconnectedCallback()
  }

  protected override updated() {
    this.setAttribute('aria-label', this.label)
    this.setAttribute('aria-valuenow', String(this.value))
    this.setAttribute('aria-valuemin', String(this.minimum))
    this.setAttribute('aria-valuemax', String(this.maximum))
  }

  private direction() {
    return getComputedStyle(this).direction === 'rtl' ? -1 : 1
  }

  private emit<Detail>(type: string, detail: Detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }))
  }

  private readonly startDrag = (event: PointerEvent) => {
    const sign = this.direction()
    const start = event.clientX
    event.preventDefault()
    this.setPointerCapture(event.pointerId)
    const report = (phase: ColumnDividerDrag['phase'], next: PointerEvent) =>
      this.emit<ColumnDividerDrag>('divider-drag', {
        phase,
        offset: sign * (next.clientX - start),
      })
    const move = (next: PointerEvent) => report('move', next)
    const stop = (next: PointerEvent) => {
      this.removeEventListener('pointermove', move)
      this.removeEventListener('pointerup', stop)
      this.removeEventListener('pointercancel', stop)
      report('end', next)
    }
    this.addEventListener('pointermove', move)
    this.addEventListener('pointerup', stop)
    this.addEventListener('pointercancel', stop)
    report('start', event)
  }

  private readonly step = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return
    }
    event.preventDefault()
    const toward = event.key === 'ArrowRight' ? 1 : -1
    this.emit<ColumnDividerStep>('divider-step', {
      offset: this.direction() * toward * keyStep,
    })
  }
}

customElements.define('pb-column-divider', ColumnDivider)
