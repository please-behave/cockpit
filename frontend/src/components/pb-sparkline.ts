import { css, html, LitElement, nothing, svg } from 'lit'
import { type ChartTone, formatValue } from '../charts'
import { toneStyles } from '../styles/tones'
import { reportDateText } from './pb-date'

const width = 100
const height = 24
/** Keeps the line and the last point inside the drawing. */
const inset = 3
/** A sparkline of fewer values shows no trend. */
const minimumValues = 7

interface Point {
  index: number
  value: number
}

/**
 * One series of a number per UTC day as a small line beside its number. Without axes and table, so its
 * accessible name states the period, the first and last value and the extremes. With fewer than
 * seven values it renders nothing.
 */
export class Sparkline extends LitElement {
  static override properties = {
    values: { attribute: false },
    start: { type: String },
    end: { type: String },
    label: { type: String },
    tone: { type: String },
  }

  static override styles = [
    toneStyles,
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

        path {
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
        path { stroke: currentColor; }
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

  constructor() {
    super()
    this.values = []
    this.start = ''
    this.end = ''
    this.label = ''
    this.tone = 'neutral'
  }

  private points(): Point[] {
    return this.values.flatMap((value, index) =>
      value === null ? [] : [{ index, value }],
    )
  }

  private day(index: number) {
    const day = new Date(Date.parse(this.start) + index * 86_400_000)
    return reportDateText(day.toISOString().slice(0, 10))
  }

  /** The days are counted from the first value, because nothing is known before it. */
  private name(points: readonly Point[], lowest: Point, highest: Point) {
    const first = points[0] as Point
    const last = points.at(-1) as Point
    const days =
      Math.round((Date.parse(this.end) - Date.parse(this.start)) / 86_400_000) +
      1 -
      first.index
    const change =
      lowest.value === highest.value
        ? `unchanged at ${formatValue(first.value)}`
        : `${formatValue(first.value)} to ${formatValue(last.value)}, lowest ${formatValue(lowest.value)} on ${this.day(lowest.index)}, highest ${formatValue(highest.value)} on ${this.day(highest.index)}`
    return `${this.label}, ${days} days: ${change}`
  }

  override render() {
    const points = this.points()
    if (points.length < minimumValues) {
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
    return html`<svg class="tone-${this.tone}" viewBox="0 0 ${width} ${height}"
      preserveAspectRatio="none" role="img" aria-label=${this.name(points, lowest, highest)}>
      ${svg`<path class="line" d=${line}></path>
        <path class="point" d="M${x(last.index)} ${y(last.value)}h0"></path>`}
    </svg>`
  }
}

customElements.define('pb-sparkline', Sparkline)
