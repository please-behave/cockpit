import {
  css,
  html,
  type LitElement,
  nothing,
  type ReactiveController,
  type TemplateResult,
} from 'lit'
import { scoped } from '../scope'
import { linkStyles } from '../styles/links'
import { PopupPosition, popupStyles } from './popup'

/** How long the popup stays after the pointer left the drawing, so that it can reach the popup. */
const leaveDelay = 150

/** The drawing as one control and the popup of its day. */
export const dayPointerStyles = [
  linkStyles,
  popupStyles,
  css`
    @layer components {
      svg.days { cursor: default; }
      svg.days.leads { cursor: pointer; }

      svg.days:focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      .pointed {
        stroke: var(--text);
        stroke-width: 1;
        vector-effect: non-scaling-stroke;
      }

      .day-answer p { margin: 0; }

      .day-answer ul {
        display: grid;
        gap: var(--space-1);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .day-answer li {
        display: flex;
        align-items: center;
        gap: var(--space-1);
      }

      .day-answer li > :last-child {
        margin-inline-start: auto;
        padding-inline-start: var(--space-3);
        text-align: end;
        font-variant-numeric: tabular-nums;
      }

      .day-answer button {
        min-block-size: var(--target-min-size);
        padding: 0;
        border: 0;
        background: var(--surface-transparent);
        color: var(--accent-link);
        font: inherit;
        text-decoration: underline;
        text-underline-offset: 0.15em;
        cursor: pointer;
      }

      @media print {
        .pointed { display: none; }
      }
    }
  `,
]

/** What a chart tells its pointer about the drawing. Positions are CSS pixels from the left and top edge of the drawing. */
export interface DayDrawing {
  /** How many days it draws. */
  days: () => number
  dayAt: (x: number, width: number) => number
  position: (day: number, width: number) => number
  /** The rows of a chart that has several, each pointed at apart. */
  rows?: () => number
  rowAt?: (y: number) => number
}

/** What a chart says about the day pointed at. */
export interface DayAnswer {
  /** Names the day, as a report date. */
  day: TemplateResult | string
  lines: TemplateResult | typeof nothing
  /** Where a click on the drawing, Enter and the last line of the popup lead. */
  link?: { label: string } & (
    | { href: string; action?: never }
    | { href?: never; action: () => void }
  )
}

/**
 * Lets a viewer point at a day of a drawing by mouse, touch and keyboard and shows a popup with what the
 * chart answers for it. The drawing is the one `svg.days` of the shadow root and the only tab stop; the
 * links of the popup are for the pointer, because Enter follows the one of the day.
 */
export class DayPointer implements ReactiveController {
  private chosen: number | undefined
  private chosenRow = 0
  private shown = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private listeners: AbortController | undefined
  private readonly position: PopupPosition

  constructor(
    private readonly host: LitElement,
    private readonly drawing: DayDrawing,
  ) {
    host.addController(this)
    this.position = new PopupPosition(
      () => host.renderRoot as ShadowRoot,
      '#day-popup',
    )
    host.addEventListener('pointermove', this.move)
    host.addEventListener('pointerleave', this.leave)
    host.addEventListener('click', this.click)
    host.addEventListener('keydown', this.key)
  }

  /** The day pointed at last, else the last one. */
  get day() {
    const last = Math.max(this.drawing.days() - 1, 0)
    return Math.min(this.chosen ?? last, last)
  }

  get row() {
    return Math.min(
      this.chosenRow,
      Math.max((this.drawing.rows?.() ?? 1) - 1, 0),
    )
  }

  get open() {
    return this.shown && this.drawing.days() > 0
  }

  hostConnected() {
    // A focus that moves inside the chart is not seen outside its shadow root.
    const root = this.host.renderRoot
    root.addEventListener('focusin', this.focus)
    root.addEventListener('focusout', this.blur)
  }

  hostDisconnected() {
    this.close()
  }

  hostUpdated() {
    const { popup } = this
    if (!(popup && this.open)) {
      return
    }
    if (popup.showPopover && !popup.matches(':popover-open')) {
      popup.showPopover()
    }
    this.place()
  }

  /** The popup of the day pointed at, which is empty while nothing is. */
  popupOf(answer: () => DayAnswer) {
    if (!this.open) {
      return html`<div id="day-popup" popover="manual" hidden></div>`
    }
    const { day, lines, link } = answer()
    return html`<div id="day-popup" popover="manual" role="group" aria-label="Day pointed at">
      <div class="surface day-answer"><p>${day}</p>${lines}${
        link
          ? html`<p>${
              link.href === undefined
                ? html`<button type="button" class="follow" tabindex="-1" @click=${this.act(link.action)}>${link.label}</button>`
                : html`<a class="follow" data-route tabindex="-1" href=${scoped(link.href)}>${link.label}</a>`
            }</p>`
          : nothing
      }</div>
    </div>`
  }

  private act(action: () => void) {
    return () => {
      this.close()
      action()
    }
  }

  private get svg() {
    return this.host.shadowRoot?.querySelector<SVGSVGElement>('svg.days')
  }

  private get popup() {
    return this.host.shadowRoot?.querySelector<HTMLElement>('#day-popup')
  }

  private over(event: Event, target: Element | null | undefined) {
    return target ? event.composedPath().includes(target) : false
  }

  private point(event: MouseEvent, svg: SVGSVGElement) {
    const { left, top, width } = svg.getBoundingClientRect()
    this.show(
      this.drawing.dayAt(event.clientX - left, width),
      this.drawing.rowAt?.(event.clientY - top),
    )
  }

  private readonly move = (event: PointerEvent) => {
    if (event.pointerType === 'touch') {
      return
    }
    const { svg } = this
    if (svg && this.over(event, svg)) {
      this.point(event, svg)
    } else if (this.over(event, this.popup)) {
      this.keep()
    } else {
      this.leave(event)
    }
  }

  private readonly leave = (event: PointerEvent) => {
    if (event.pointerType !== 'touch' && this.shown) {
      this.timer ??= setTimeout(() => this.close(), leaveDelay)
    }
  }

  private readonly click = (event: MouseEvent) => {
    const { svg } = this
    if (!svg || !this.over(event, svg)) {
      // A link of the popup leads on, also to another day of the same page.
      if (this.over(event, this.popup) && this.onLink(event)) {
        this.close()
      }
      return
    }
    if (this.onLink(event)) {
      return
    }
    this.point(event, svg)
    if ((event as PointerEvent).pointerType !== 'touch') {
      this.follow(event)
    }
  }

  private onLink(event: Event) {
    return event
      .composedPath()
      .some((node) => node instanceof Element && node.localName === 'a')
  }

  /** Follows the link of the day as a click on it would, with the modifiers of the event. */
  private follow({
    ctrlKey,
    metaKey,
    shiftKey,
  }: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>) {
    void this.host.updateComplete.then(() =>
      this.popup?.querySelector('.follow')?.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          ctrlKey,
          metaKey,
          shiftKey,
        }),
      ),
    )
  }

  private readonly key = (event: KeyboardEvent) => {
    if (!this.over(event, this.svg) || event.altKey) {
      return
    }
    if (event.key === 'Enter') {
      this.show(this.day)
      this.follow(event)
    } else {
      const target = this.target(event.key)
      if (!target || event.ctrlKey || event.metaKey) {
        return
      }
      this.show(...target)
    }
    event.preventDefault()
  }

  /** The day and row a key leads to. */
  private target(key: string): [number, number?] | undefined {
    const { day, row } = this
    const last = this.drawing.days() - 1
    switch (key) {
      case 'ArrowLeft':
        return [Math.max(day - 1, 0)]
      case 'ArrowRight':
        return [Math.min(day + 1, last)]
      case 'Home':
        return [0]
      case 'End':
        return [last]
      case 'ArrowUp':
        return this.drawing.rows ? [day, Math.max(row - 1, 0)] : undefined
      case 'ArrowDown':
        return this.drawing.rows
          ? [day, Math.min(row + 1, this.drawing.rows() - 1)]
          : undefined
      default:
        return undefined
    }
  }

  private readonly focus = (event: Event) => {
    const { svg } = this
    if (svg && this.over(event, svg) && svg.matches(':focus-visible')) {
      this.show(this.day)
    }
  }

  private readonly blur = (event: Event) => {
    const next = (event as FocusEvent).relatedTarget
    if (
      this.over(event, this.svg) &&
      !(next instanceof Node && this.popup?.contains(next))
    ) {
      this.close()
    }
  }

  private keep() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private show(day: number, row = this.row) {
    this.keep()
    if (this.shown && day === this.chosen && row === this.chosenRow) {
      return
    }
    this.chosen = day
    this.chosenRow = row
    this.shown = true
    this.listen()
    this.host.requestUpdate()
  }

  private close() {
    this.keep()
    this.listeners?.abort()
    this.listeners = undefined
    if (this.shown) {
      this.shown = false
      this.host.requestUpdate()
    }
  }

  private listen() {
    if (this.listeners) {
      return
    }
    this.listeners = new AbortController()
    const { signal } = this.listeners
    const page = this.host.ownerDocument
    page.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          this.close()
        }
      },
      { signal },
    )
    page.addEventListener(
      'pointerdown',
      (event) => {
        if (!event.composedPath().includes(this.host)) {
          this.close()
        }
      },
      { signal, capture: true },
    )
    page.addEventListener('scroll', this.place, { signal, capture: true })
    page.defaultView?.addEventListener('resize', this.place, { signal })
  }

  private readonly place = () => {
    const { svg, popup } = this
    if (!(svg && popup)) {
      return
    }
    const { left, top, bottom, width } = svg.getBoundingClientRect()
    this.position.place(popup, {
      left: left + this.drawing.position(this.day, width),
      top,
      bottom,
      width: 0,
    })
  }
}
