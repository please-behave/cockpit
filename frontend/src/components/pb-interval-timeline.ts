import { css, html, nothing, svg } from 'lit'
import {
  clipInterval,
  type DayMark,
  dayScale,
  dayTicks,
  nextDay,
  periodDays,
  utcDay,
  type ClippedInterval,
  type Interval,
} from '../charts'
import type { DataTableColumn, DataTableRow } from './pb-data-table'
import { type DayAnswer, DayPointer } from './day-pointer'
import { reportDateMarkup, reportDateText } from './pb-date'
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
  /** The labelled group of the legend the row's states belong to; without one they follow the groups. */
  group?: string
  /** Drawn taller than the other rows, for the row that carries the answer of the chart. */
  tall?: boolean
}

/** A day drawn as a thin vertical mark across the rows, such as a requirement starting. */
export interface TimelineMark extends DayMark {
  /** The row label of the mark in the table, with its page. */
  row: string
  href?: string
}

interface VisibleInterval extends Interval {
  clipped: ClippedInterval
}

/** When a state held: one row per object and one segment per interval on a shared day axis. */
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
    markers: { attribute: false },
    markersLabel: { type: String, attribute: 'markers-label' },
    dayLink: { attribute: false },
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

        .day-mark {
          stroke: var(--text-muted);
          stroke-dasharray: 2 2;
        }

        .legend-groups {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-1) var(--space-4);
        }

        .legend-group {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: var(--space-2);
        }

        .legend-label {
          font-size: var(--type-meta);
          font-weight: var(--weight-semibold);
          line-height: var(--line-meta);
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
  /** Named by the legend entry `markersLabel` and one by one in the table. */
  declare markers: readonly TimelineMark[]
  declare markersLabel: string
  /** The page behind a day, or nothing for a day that has none. */
  declare dayLink:
    | ((day: string) => { label: string; href: string } | undefined)
    | undefined
  private extent = 0
  private tops: readonly number[] = []
  private readonly pointer = new DayPointer(this, {
    days: () => (this.empty ? 0 : this.days.length),
    dayAt: (x) =>
      Math.max(
        0,
        Math.min(
          this.days.length - 1,
          Math.floor((x / this.extent) * this.days.length),
        ),
      ),
    position: (day) => ((day + 0.5) / this.days.length) * this.extent,
    rows: () => this.rows.length,
    rowAt: (y) =>
      Math.max(
        0,
        Math.min(
          this.rows.length - 1,
          this.tops.findLastIndex((top) => top <= y),
        ),
      ),
  })

  constructor() {
    super()
    this.start = ''
    this.end = ''
    this.rows = []
    this.labelHeading = 'Name'
    this.markers = []
    this.markersLabel = 'Marked day'
  }

  private get days() {
    return this.start && this.end ? periodDays(this.start, this.end) : []
  }

  /** The interval of the row pointed at that holds on the day. */
  private intervalOn(row: TimelineRow | undefined, day: string) {
    return row?.intervals.find(
      ({ start, end }) => start <= day && (end === undefined || end > day),
    )
  }

  /** What happened on the day to the object of the row, or to any on the row that answers for all. */
  private happened(day: string) {
    return this.visibleMarkers.filter(({ date }) => date === day)
  }

  private dayText(index: number, position: number) {
    const day = this.days[index] ?? ''
    const row = this.rows[position]
    return `${reportDateText(day)}, ${row?.label ?? ''}: ${[
      this.intervalOn(row, day)?.state ?? 'None',
      ...this.happened(day).map((mark) => `${mark.row} ${mark.label}`),
    ].join(', ')}`
  }

  private answer(index: number, position: number): DayAnswer {
    const day = this.days[index] ?? ''
    const row = this.rows[position]
    const interval = this.intervalOn(row, day)
    const link = this.dayLink?.(day)
    return {
      day: reportDateMarkup(day),
      lines: html`<p>${row?.label}: ${interval?.state ?? 'None'}${interval?.forecast ? ' (forecast)' : nothing}</p>${
        interval
          ? html`<p>From ${reportDateMarkup(interval.start)}${interval.startNote ? ` ${interval.startNote}` : nothing}${
              interval.end === undefined
                ? ', still open'
                : html`, ended ${ended(interval)}`
            }</p>`
          : nothing
      }${this.happened(day).map((mark) => html`<p>${mark.row}: ${mark.label}</p>`)}`,
      ...(link ? { link } : {}),
    }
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

  /** The legend entries of each group of rows in order, the rows without a group last under no label. */
  private legendGroups(): { label?: string; entries: LegendEntry[] }[] {
    const groups = new Map<string, Map<string, LegendEntry>>()
    for (const row of this.rows) {
      const group = row.group ?? ''
      const entries = groups.get(group) ?? new Map<string, LegendEntry>()
      for (const interval of this.visible(row)) {
        const label = interval.legend ?? interval.state
        entries.set(`${label} ${interval.tone}`, { label, tone: interval.tone })
      }
      groups.set(group, entries)
    }
    const others = groups.get('') ?? new Map<string, LegendEntry>()
    groups.delete('')
    if (this.markedVisible) {
      others.set('marked', { label: 'Day shown', tone: 'neutral', line: true })
    }
    if (this.visibleMarkers.length > 0) {
      others.set('markers', {
        label: this.markersLabel,
        tone: 'neutral',
        line: true,
        thin: true,
      })
    }
    if (
      this.rows.some((row) =>
        this.visible(row).some((interval) => interval.forecast),
      )
    ) {
      others.set('forecast', {
        label: 'Forecast',
        tone: 'not-run',
        forecast: true,
      })
    }
    return [
      ...[...groups].map(([label, entries]) => ({
        label,
        entries: [...entries.values()],
      })),
      { entries: [...others.values()] },
    ].filter(({ entries }) => entries.length > 0)
  }

  private renderLegend() {
    const groups = this.legendGroups()
    if (groups.every(({ label }) => label === undefined)) {
      return legend(groups.flatMap(({ entries }) => entries))
    }
    return html`<div class="legend-groups" aria-hidden="true">${groups.map(
      ({ label, entries }) =>
        html`<div class="legend-group">${label ? html`<span class="legend-label">${label}</span>` : ''}${legend(entries)}</div>`,
    )}</div>`
  }

  private get visibleMarkers() {
    return this.markers.filter(
      ({ date }) => date >= this.start && date <= this.end,
    )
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
    const barHeight = (row: TimelineRow) => rem * (row.tall ? 1.5 : 0.75)
    const tops = [0]
    for (const row of this.rows) {
      tops.push((tops.at(-1) ?? 0) + labelHeight + barHeight(row) + rem * 0.5)
    }
    const bottom = tops.at(-1) ?? 0
    const ticks = dayTicks(this.start, this.end, tickCount(right, rem))
    this.extent = right
    this.tops = tops.slice(0, -1)
    const { day: pointed, row: pointedRow, open } = this.pointer
    const pointedAt = ((pointed + 0.5) / this.days.length) * right
    const pointedTop = (tops[pointedRow] ?? 0) + labelHeight
    return html`${this.renderLegend()}<svg class="days ${this.dayLink ? 'leads' : ''}" role="slider" tabindex="0"
      aria-label=${`${this.heading} Choose a day and a row`} aria-valuemin="1" aria-valuemax=${this.days.length}
      aria-valuenow=${pointed + 1} aria-valuetext=${this.dayText(pointed, pointedRow)} width=${width} height=${bottom + rem * 1.5} viewBox="0 0 ${width} ${bottom + rem * 1.5}">
      ${dayAxis({ ticks, x, range: [0, right], top: 0, bottom, rem })}
      ${this.visibleMarkers.map(
        ({ date }) =>
          svg`<line class="day-mark" x1=${x(date)} x2=${x(date)} y1="0" y2=${bottom}></line>`,
      )}
      ${this.rows.map((row, index) => {
        const top = tops[index] ?? 0
        const barTop = top + labelHeight
        const height = barHeight(row)
        const label = svg`<svg width=${width} height=${labelHeight} y=${top}><text class="label" y=${labelHeight * 0.75}>${row.label}</text></svg>`
        return svg`<g>
          ${row.href ? svg`<a href=${scoped(row.href)} tabindex="-1">${label}</a>` : label}
          ${this.visible(row).map(({ clipped, tone, forecast }) => {
            const from = x(clipped.start)
            const to = x(clipped.end)
            return svg`<g class="tone-${tone}">
              <rect class="segment ${forecast ? 'forecast' : ''}" x=${from} y=${barTop} width=${Math.max(to - from, 2)} height=${height}></rect>
              ${
                clipped.open
                  ? svg`<path class="open-end" d="M${to} ${barTop - rem * 0.125}l${rem * 0.5} ${height / 2 + rem * 0.125}l${-rem * 0.5} ${height / 2 + rem * 0.125}z"></path>`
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
      ${
        open
          ? svg`<line class="pointed" x1=${pointedAt} x2=${pointedAt} y1="0" y2=${bottom}></line>
            <rect class="pointed" fill="none" x=${pointedAt - rem * 0.25} y=${pointedTop - rem * 0.125} width=${rem * 0.5}
              height=${barHeight(this.rows[pointedRow] ?? { key: '', label: '', intervals: [] }) + rem * 0.25}></rect>`
          : nothing
      }
    </svg>${this.pointer.popupOf(() => this.answer(pointed, pointedRow))}`
  }

  protected override renderTable() {
    const columns: DataTableColumn[] = [
      { label: this.labelHeading, share: 32 },
      { label: 'State', share: 20, overflow: 'wrap' },
      { label: 'From', share: 16, overflow: 'wrap', holds: 'date' },
      { label: 'Ended', share: 16, overflow: 'wrap', holds: 'date' },
      { label: 'Kind', share: 16 },
    ]
    const link = (label: string, href?: string) =>
      href ? html`<a data-route href=${scoped(href)}>${label}</a>` : label
    const rows: DataTableRow[] = this.rows.flatMap((row) => {
      const name = link(row.label, row.href)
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
    const marks = this.visibleMarkers.map(({ date, label, row, href }) => ({
      key: `mark ${row} ${date}`,
      cells: [link(row, href), label, reportDateMarkup(date), '', 'Recorded'],
    }))
    return this.dataTable(columns, [...rows, ...marks])
  }
}

customElements.define('pb-interval-timeline', IntervalTimeline)
