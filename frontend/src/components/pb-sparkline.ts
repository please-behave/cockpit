import { css, html, LitElement, nothing, svg } from 'lit'
import { type ChartTone, formatValue } from '../charts'
import { rootFontSize } from './chart-element'
import { toneStyles } from '../styles/tones'
import { DayPointer, dayPointerStyles } from './day-pointer'
import { reportDateMarkup, reportDateText } from './pb-date'

const width = 100
const height = 24
/** Keeps the line and the last point inside the drawing. */
const inset = 3
/** A sparkline of fewer values shows no trend. */
const minimumValues = 7
/** A line that compares two days needs only these two. */
const comparedValues = 2

interface Point {
  index: number
  value: number
}

/**
 * One series of a number per day as a small line beside its number. Without axes and table, so its
 * accessible name states the period, the first and last value and the extremes. With fewer than
 * seven values it renders nothing, unless it compares its last day with its first.
 */
export class Sparkline extends LitElement {
  static override properties = {
    values: { attribute: false },
    start: { type: String },
    end: { type: String },
    label: { type: String },
    tone: { type: String },
    compared: { type: Boolean },
    link: { attribute: false },
  }

  static override styles = [
    toneStyles,
    ...dayPointerStyles,
    css`
      @layer components {
        :host {
          display: block;
          min-inline-size: 0;
          max-inline-size: 16rem;
        }

        svg {
          display: block;
          box-sizing: border-box;
          inline-size: 100%;
          block-size: 1.5rem;
          padding-inline: 0.25rem;
          overflow: visible;
        }

        .line, .point {
          fill: none;
          stroke: var(--tone);
          stroke-linecap: round;
          stroke-linejoin: round;
          vector-effect: non-scaling-stroke;
        }

        .line { stroke-width: 2; }
        .point { stroke-width: 6; }
      }

      @media (forced-colors: active) {
        path, .pointed { stroke: currentColor; }
      }
    `,
  ]

  /** The values in day order, `null` on a day without a value. */
  declare values: readonly (number | null)[]
  /** The first calendar date of the values. */
  declare start: string
  /** The last calendar date of the values. */
  declare end: string
  /** The quantity, such as "To fix". */
  declare label: string
  declare tone: ChartTone
  /** The first day is the one the last is compared with, so the days between them count, from two values on. */
  declare compared: boolean
  /** Where the number of a day leads; nothing for a day that has no page behind its number. */
  declare link:
    | ((
        day: string,
        value: number,
      ) => { label: string; href: string } | undefined)
    | undefined
  private readonly pointer = new DayPointer(this, {
    days: () => (this.points().length < this.minimum ? 0 : this.values.length),
    dayAt: (x, across) =>
      Math.max(
        0,
        Math.min(
          this.values.length - 1,
          Math.round(
            ((x - this.padding) / (across - 2 * this.padding)) *
              (this.values.length - 1),
          ),
        ),
      ),
    position: (day, across) =>
      this.padding +
      (day / (this.values.length - 1)) * (across - 2 * this.padding),
  })

  constructor() {
    super()
    this.values = []
    this.start = ''
    this.end = ''
    this.label = ''
    this.tone = 'neutral'
    this.compared = false
  }

  private get minimum() {
    return this.compared ? comparedValues : minimumValues
  }

  private points(): Point[] {
    return this.values.flatMap((value, index) =>
      value === null ? [] : [{ index, value }],
    )
  }

  /** The space beside the line, in which its last point stays inside the drawing. */
  private get padding() {
    return rootFontSize() * 0.25
  }

  private date(index: number) {
    return new Date(Date.parse(this.start) + index * 86_400_000)
      .toISOString()
      .slice(0, 10)
  }

  private day(index: number) {
    return reportDateText(this.date(index))
  }

  private valueText(index: number) {
    const value = this.values[index] ?? null
    return value === null
      ? 'Nothing recorded'
      : `${formatValue(value)}\u00a0${this.label}`
  }

  private answer(index: number) {
    const value = this.values[index] ?? null
    const link =
      value === null ? undefined : this.link?.(this.date(index), value)
    return {
      day: reportDateMarkup(this.date(index)),
      lines: html`<p>${this.valueText(index)}</p>`,
      ...(link ? { link } : {}),
    }
  }

  /** The days are counted from the first value, because nothing is known before it. */
  private name(points: readonly Point[], lowest: Point, highest: Point) {
    const first = points[0] as Point
    const last = points.at(-1) as Point
    const days =
      Math.round((Date.parse(this.end) - Date.parse(this.start)) / 86_400_000) +
      (this.compared ? 0 : 1) -
      first.index
    const change =
      lowest.value === highest.value
        ? `unchanged at ${formatValue(first.value)}`
        : `${formatValue(first.value)} to ${formatValue(last.value)}, lowest ${formatValue(lowest.value)} on ${this.day(lowest.index)}, highest ${formatValue(highest.value)} on ${this.day(highest.index)}`
    return `${this.label}, ${days} ${days === 1 ? 'day' : 'days'}: ${change}`
  }

  override render() {
    const points = this.points()
    if (points.length < this.minimum) {
      return nothing
    }
    const lowest = points.reduce((low, point) =>
      point.value < low.value ? point : low,
    )
    const highest = points.reduce((high, point) =>
      point.value > high.value ? point : high,
    )
    const span = highest.value - lowest.value
    const x = (index: number) => (index / (this.values.length - 1)) * width
    const y = (value: number) =>
      span === 0
        ? height / 2
        : height -
          inset -
          ((value - lowest.value) / span) * (height - 2 * inset)
    // A day alone between two gaps is a line of no length, which its round caps draw as a point.
    const line = points
      .map(({ index, value }) => {
        const at = `${x(index)} ${y(value)}`
        if ((this.values[index - 1] ?? null) !== null) {
          return `L${at}`
        }
        return (this.values[index + 1] ?? null) === null ? `M${at}h0` : `M${at}`
      })
      .join('')
    const last = points.at(-1) as Point
    const { day, open } = this.pointer
    return html`<svg class="days ${this.link ? 'leads' : ''} tone-${this.tone}" viewBox="0 0 ${width} ${height}"
      preserveAspectRatio="none" role="slider" tabindex="0" aria-label=${this.name(points, lowest, highest)}
      aria-valuemin="1" aria-valuemax=${this.values.length} aria-valuenow=${day + 1}
      aria-valuetext=${`${this.day(day)}: ${this.valueText(day)}`}>
      ${svg`${open ? svg`<line class="pointed" x1=${x(day)} x2=${x(day)} y1="0" y2=${height}></line>` : nothing}<path class="line" d=${line}></path>
        <path class="point" d="M${x(last.index)} ${y(last.value)}h0"></path>`}
    </svg>${this.pointer.popupOf(() => this.answer(day))}`
  }
}

customElements.define('pb-sparkline', Sparkline)
