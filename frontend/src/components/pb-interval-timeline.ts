import { css, html, svg } from 'lit'
import {
  clipInterval,
  dayScale,
  dayTicks,
  nextDay,
  utcDay,
  type ClippedInterval,
  type Interval,
} from '../charts'
import type { DataTableColumn, DataTableRow } from './pb-data-table'
import { reportDateMarkup } from './pb-date'
import {
  ChartElement,
  dayAxis,
  legend,
  rootFontSize,
  tickCount,
  type LegendEntry,
} from './chart-element'
import { scoped } from '../scope'

export interface TimelineRow {
  key: string
  label: string
  href?: string
  intervals: readonly Interval[]
}

interface VisibleInterval extends Interval {
  clipped: ClippedInterval
}

/** When a state held: one row per object and one segment per interval on a shared UTC day axis. */
/** The end of an interval in its table: open, or its last day with what followed. */
function ended({ end, endNote }: Interval) {
  if (end === undefined) {
    return 'Open'
  }
  return endNote
    ? html`${reportDateMarkup(end)} <span class="muted">${endNote}</span>`
    : reportDateMarkup(end)
}

export class IntervalTimeline extends ChartElement {
  static override properties = {
    ...ChartElement.properties,
    start: { type: String },
    end: { type: String },
    rows: { attribute: false },
    labelHeading: { type: String, attribute: 'label-heading' },
    marked: { type: String },
  }

  static override styles = [
    ChartElement.styles,
    css`
      @layer components {
        .segment {
          fill: var(--tone);
          stroke: var(--tone);
        }

        .segment.forecast {
          fill-opacity: 0.3;
          stroke-dasharray: 3 2;
        }

        .open-end { fill: var(--tone); }

        .marked {
          stroke: var(--text);
          stroke-width: 2;
          stroke-dasharray: 4 3;
        }
      }
    `,
  ]

  /** First calendar date of the period. */
  declare start: string
  /** Last calendar date of the period, included. */
  declare end: string
  declare rows: readonly TimelineRow[]
  /** Names what the rows are, such as "Repository". */
  declare labelHeading: string
  /** A calendar date drawn as a line across the rows, such as the day a page shows. */
  declare marked: string | undefined

  constructor() {
    super()
    this.start = ''
    this.end = ''
    this.rows = []
    this.labelHeading = 'Name'
  }

  /** The intervals of a row that overlap the period, clipped to it. */
  private visible(row: TimelineRow): VisibleInterval[] {
    return row.intervals.flatMap((interval) => {
      const clipped = clipInterval(interval, this.start, this.end)
      return clipped ? [{ ...interval, clipped }] : []
    })
  }

  protected override get empty() {
    return !(this.start && this.end) || this.rows.length === 0
  }

  private legendEntries(): LegendEntry[] {
    const entries = new Map<string, LegendEntry>()
    for (const row of this.rows) {
      for (const interval of this.visible(row)) {
        entries.set(`${interval.state} ${interval.tone}`, {
          label: interval.state,
          tone: interval.tone,
        })
      }
    }
    if (this.markedVisible) {
      entries.set('marked', {
        label: 'Day shown',
        tone: 'neutral',
        line: true,
      })
    }
    if (
      this.rows.some((row) =>
        this.visible(row).some((interval) => interval.forecast),
      )
    ) {
      entries.set('forecast', {
        label: 'Forecast',
        tone: 'not-run',
        forecast: true,
      })
    }
    return [...entries.values()]
  }

  private get markedVisible() {
    return (
      this.marked !== undefined &&
      this.marked >= this.start &&
      this.marked <= this.end
    )
  }

  protected override renderChart() {
    const { width } = this
    const rem = rootFontSize()
    const right = width - rem * 0.75
    const limit = nextDay(this.end)
    const scale = dayScale(this.start, limit, [0, right])
    const x = (day: string) => scale(utcDay(day))
    const labelHeight = rem * 1.25
    const barHeight = rem * 0.75
    const rowHeight = labelHeight + barHeight + rem * 0.5
    const bottom = rowHeight * this.rows.length
    const ticks = dayTicks(this.start, this.end, tickCount(right, rem))
    return html`${legend(this.legendEntries())}<svg aria-hidden="true" width=${width} height=${bottom + rem * 1.5} viewBox="0 0 ${width} ${bottom + rem * 1.5}">
      ${dayAxis({ ticks, x, range: [0, right], top: 0, bottom, rem })}
      ${this.rows.map((row, index) => {
        const top = index * rowHeight
        const barTop = top + labelHeight
        const label = svg`<svg width=${width} height=${labelHeight} y=${top}><text class="label" y=${labelHeight * 0.75}>${row.label}</text></svg>`
        return svg`<g>
          ${row.href ? svg`<a href=${scoped(row.href)} tabindex="-1">${label}</a>` : label}
          ${this.visible(row).map(({ clipped, tone, forecast }) => {
            const from = x(clipped.start)
            const to = x(clipped.end)
            return svg`<g class="tone-${tone}">
              <rect class="segment ${forecast ? 'forecast' : ''}" x=${from} y=${barTop} width=${Math.max(to - from, 2)} height=${barHeight}></rect>
              ${
                clipped.open
                  ? svg`<path class="open-end" d="M${to} ${barTop - rem * 0.125}l${rem * 0.5} ${barHeight / 2 + rem * 0.125}l${-rem * 0.5} ${barHeight / 2 + rem * 0.125}z"></path>`
                  : ''
              }
            </g>`
          })}
        </g>`
      })}
      ${
        this.markedVisible && this.marked
          ? svg`<line class="marked" x1=${(x(this.marked) + x(nextDay(this.marked))) / 2} x2=${(x(this.marked) + x(nextDay(this.marked))) / 2} y1="0" y2=${bottom}></line>`
          : ''
      }
      <line class="axis" x1="0" x2=${right} y1=${bottom} y2=${bottom}></line>
    </svg>`
  }

  protected override renderTable() {
    const columns: DataTableColumn[] = [
      { label: this.labelHeading, share: 32 },
      { label: 'State', share: 20, overflow: 'wrap' },
      { label: 'From', share: 16, overflow: 'wrap', fullDate: true },
      { label: 'Ended', share: 16, overflow: 'wrap', fullDate: true },
      { label: 'Kind', share: 16 },
    ]
    const rows: DataTableRow[] = this.rows.flatMap((row) => {
      const name = row.href
        ? html`<a data-route href=${scoped(row.href)}>${row.label}</a>`
        : row.label
      const intervals = this.visible(row)
      if (intervals.length === 0) {
        return [
          { key: row.key, cells: [name, 'None', '', '', ''], muted: true },
        ]
      }
      return intervals.map((interval) => ({
        key: `${row.key} ${interval.start}`,
        cells: [
          name,
          interval.state,
          interval.startNote
            ? html`${reportDateMarkup(interval.start)} <span class="muted">${interval.startNote}</span>`
            : reportDateMarkup(interval.start),
          ended(interval),
          interval.forecast ? 'Forecast' : 'Recorded',
        ],
      }))
    })
    return this.dataTable(columns, rows)
  }
}

customElements.define('pb-interval-timeline', IntervalTimeline)
