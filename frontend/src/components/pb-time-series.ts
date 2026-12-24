import { css, html, nothing, svg } from 'lit'
import { area, line } from 'd3-shape'
import {
  columnShares,
  dayScale,
  dayTicks,
  formatValue,
  groupMarks,
  periodDays,
  spreadLabels,
  stackSeries,
  utcDay,
  valueScale,
  type DayMark,
  type Series,
} from '../charts'
import type { DataTableColumn, DataTableRow } from './pb-data-table'
import { type DayAnswer, DayPointer } from './day-pointer'
import { reportDateMarkup, reportDateText } from './pb-date'
import { scoped } from '../scope'
import {
  ChartElement,
  characterWidth,
  dayAxis,
  legend,
  patternDefs,
  patternFill,
  rootFontSize,
  swatch,
  tickCount,
  type LegendEntry,
} from './chart-element'

type Layer = readonly (readonly [number, number])[]
type Scale = (value: number) => number

interface Segment {
  from: number
  to: number
  forecast: boolean
}

/** The first series from zero, as the whole behind the bars; the others stacked from zero in front of it. */
function barLayers(series: readonly Series[], days: number): Layer[] {
  const [whole, ...parts] = series
  const totals = Array.from({ length: days }, () => 0)
  return [
    Array.from({ length: days }, (_, day): [number, number] => [
      0,
      whole?.values[day] ?? 0,
    ]),
    ...parts.map((entry) =>
      Array.from({ length: days }, (_, day): [number, number] => {
        const lower = totals[day] ?? 0
        const upper = lower + (entry.values[day] ?? 0)
        totals[day] = upper
        return [lower, upper]
      }),
    ),
  ]
}

/**
 * A quantity per day as lines, as stacked areas when the parts add up to a whole, or as bars for a
 * count per day that has empty days: the first series drawn faint behind the others, which stack in front.
 */
export class TimeSeries extends ChartElement {
  static override properties = {
    ...ChartElement.properties,
    start: { type: String },
    end: { type: String },
    series: { attribute: false },
    stacked: { type: Boolean },
    bars: { type: Boolean },
    forecastFrom: { type: String, attribute: 'forecast-from' },
    valueLabel: { type: String, attribute: 'value-label' },
    markers: { attribute: false },
    dayLink: { attribute: false },
    tableDay: { state: true },
  }

  static override styles = [
    ChartElement.styles,
    css`
      @layer components {
        .line {
          fill: none;
          stroke: var(--tone);
          stroke-width: 2;
          stroke-linejoin: round;
        }

        .point { fill: var(--tone); }
        .area { fill: var(--tone); fill-opacity: 0.85; }
        .area.forecast { fill-opacity: 0.35; }
        .bar { fill: var(--tone); }
        .bar.faint { fill-opacity: 0.3; }
        .line.forecast { stroke-dasharray: 5 4; }
        .line.hatched { stroke-dasharray: 8 3; }
        .line.dotted { stroke-dasharray: 0.1 5; stroke-linecap: round; stroke-width: 3; }

        .forecast-mark, .day-mark {
          stroke: var(--text-muted);
          stroke-dasharray: 3 3;
        }

        .mark-leader { stroke: var(--text-muted); }

        .marks {
          margin: 0;
          padding: 0;
          list-style: none;
          font-size: var(--type-meta);
          line-height: var(--line-meta);
        }
      }
    `,
  ]

  /** First calendar date of the period. */
  declare start: string
  /** Last calendar date of the period, included. */
  declare end: string
  declare series: readonly Series[]
  declare stacked: boolean
  /** Draws one bar per day instead of lines; a day without a count has no bar. */
  declare bars: boolean
  /** First day that holds forecast values, if any. */
  declare forecastFrom?: string
  /** Names the quantity on the value axis, such as "Repositories". */
  declare valueLabel: string
  /** Days that changed what is counted, drawn as numbered vertical marks and listed under the drawing. */
  declare markers: readonly DayMark[]

  /** The page behind a day, or behind the number of one series on it; without one a day opens the table. */
  declare dayLink:
    | { label: string; href: (day: string, series?: string) => string }
    | undefined
  /** The day the viewer opened the table at. */
  declare private tableDay: string | undefined
  private plot: readonly [number, number] = [0, 0]
  private readonly pointer = new DayPointer(this, {
    days: () => (this.empty ? 0 : this.days.length),
    dayAt: (x) => {
      const [left, right] = this.plot
      const last = this.days.length - 1
      return Math.max(
        0,
        Math.min(last, Math.round(((x - left) / (right - left)) * last)),
      )
    },
    position: (day) => {
      const [left, right] = this.plot
      return left + (day / Math.max(this.days.length - 1, 1)) * (right - left)
    },
  })

  constructor() {
    super()
    this.start = ''
    this.end = ''
    this.series = []
    this.stacked = false
    this.bars = false
    this.valueLabel = ''
    this.markers = []
  }

  private get days() {
    return this.start && this.end ? periodDays(this.start, this.end) : []
  }

  /** Index of the first forecast day, or the day count without forecast. */
  private forecastIndex(days: readonly string[]) {
    const index = this.forecastFrom ? days.indexOf(this.forecastFrom) : -1
    return index === -1 ? days.length : index
  }

  private get drawn() {
    return this.series.filter((entry) => !entry.tableOnly)
  }

  /** The marked days inside the drawn days, one per day; their numbers count from the earliest. */
  private get marked() {
    return groupMarks(
      this.markers.filter(({ date }) => date >= this.start && date <= this.end),
    )
  }

  protected override get empty() {
    return this.days.length === 0 || this.series.length === 0
  }

  private seriesEntries(): LegendEntry[] {
    return this.drawn.map(({ label, tone, pattern }, index) => ({
      label,
      tone,
      pattern,
      area: this.stacked,
      ...(this.bars && index === 0 ? { faint: true } : {}),
    }))
  }

  private valueText(series: Series | undefined, day: number) {
    const value = series?.values[day]
    return value == null ? 'No value' : formatValue(value)
  }

  /** What happened on a marked day. */
  private happened(day: string) {
    return this.marked.find(({ date }) => date === day)?.labels ?? []
  }

  private dayText(index: number) {
    const day = this.days[index] ?? ''
    return `${reportDateText(day)}: ${[
      ...this.drawn.map(
        (series) => `${series.label} ${this.valueText(series, index)}`,
      ),
      ...this.happened(day),
    ].join(', ')}`
  }

  private answer(index: number): DayAnswer {
    const day = this.days[index] ?? ''
    const { dayLink } = this
    const number = (series: Series | undefined) =>
      dayLink && series?.values[index]
        ? html`<a data-route tabindex="-1" href=${scoped(dayLink.href(day, series.key))}>${this.valueText(series, index)}</a>`
        : html`<span>${this.valueText(series, index)}</span>`
    const forecast = index >= this.forecastIndex(this.days)
    return {
      day: html`${reportDateMarkup(day)}${forecast ? ' (forecast)' : nothing}`,
      lines: html`<ul>${this.seriesEntries().map(
        (entry, position) =>
          html`<li class="tone-${entry.tone}">${swatch(entry)}<span>${entry.label}</span>${number(this.drawn[position])}</li>`,
      )}</ul>${this.happened(day).map((label) => html`<p>${label}</p>`)}`,
      link: dayLink
        ? { label: dayLink.label, href: dayLink.href(day) }
        : { label: 'Show in table', action: () => this.openTable(day) },
    }
  }

  private openTable(day: string) {
    this.tableDay = day
    this.showInTable()
  }

  private legendEntries(): LegendEntry[] {
    const entries: LegendEntry[] = this.seriesEntries()
    if (this.forecastIndex(this.days) < this.days.length) {
      entries.push({ label: 'Forecast', tone: 'not-run', forecast: true })
    }
    if (this.marked.length > 0) {
      entries.push({
        label: 'Requirement started',
        tone: 'neutral',
        line: true,
      })
    }
    return entries
  }

  protected override renderChart() {
    const { width } = this
    const rem = rootFontSize()
    const { days } = this
    const forecast = this.forecastIndex(days)
    const layers = this.layersOf(days.length)
    const series = this.drawn
    const recorded = (index: number, day: number) =>
      series[index]?.values[day] != null
    const maximum = Math.max(0, ...layers.flat().map(([, upper]) => upper))
    const plotHeight = rem * 12
    const marked = this.marked
    const valueTicks = valueScale(maximum, [1, 0]).ticks(4)
    const labelWidth =
      Math.max(...valueTicks.map((tick) => formatValue(tick).length)) *
      characterWidth *
      rem *
      0.75
    const left = labelWidth + rem * 0.75
    const right = width - rem
    this.plot = [left, right]
    const scale = dayScale(this.start, this.end, [left, right])
    const x = (day: string) => scale(utcDay(day))
    const numbers = spreadLabels(
      marked.map(({ date }, index) => ({
        at: x(date),
        width: `${index + 1}`.length * characterWidth * rem * 0.875,
      })),
      width,
      rem * 0.25,
    )
    const numberRows = Math.max(0, ...numbers.map(({ row }) => row + 1))
    // The numbers of the marked days take rows of their own between the value label and the plot.
    const top = rem * 1.5 + numberRows * rem * 1.25
    const bottom = top + plotHeight
    const y = valueScale(maximum, [bottom, top])
    const ticks = dayTicks(this.start, this.end, tickCount(right - left, rem))
    const height = bottom + rem * 3
    const segments = [
      ...(forecast > 0 ? [{ from: 0, to: forecast - 1, forecast: false }] : []),
      ...(forecast < days.length
        ? [
            {
              from: Math.max(forecast - 1, 0),
              to: days.length - 1,
              forecast: true,
            },
          ]
        : []),
    ]
    const marks = this.bars
      ? this.barMarks(layers, days, x, y, (right - left) / days.length)
      : this.lineMarks(layers, segments, days, x, y)
    // A day without neighbours that have a value draws no line, so it gets a point.
    const points =
      this.stacked || this.bars
        ? []
        : layers.flatMap((layer, index) =>
            days.flatMap((day, dayIndex) =>
              recorded(index, dayIndex) &&
              !recorded(index, dayIndex - 1) &&
              !recorded(index, dayIndex + 1)
                ? [
                    svg`<circle class="point tone-${series[index]?.tone ?? 'neutral'}" cx=${x(day)} cy=${y(layer[dayIndex]?.[1] ?? 0)} r=${rem * 0.25}></circle>`,
                  ]
                : [],
            ),
          )
    // The forecast part starts where the recorded part ends, so the mark sits on the last recorded day.
    const forecastDay =
      forecast < days.length ? days[Math.max(forecast - 1, 0)] : undefined
    const { day: pointed, open } = this.pointer
    const drawing = html`<svg class="days leads" role="slider" tabindex="0" aria-label=${`${this.heading} Choose a day`}
      aria-valuemin="1" aria-valuemax=${days.length} aria-valuenow=${pointed + 1} aria-valuetext=${this.dayText(pointed)}
      width=${width} height=${height} viewBox="0 0 ${width} ${height}">
      ${this.stacked ? patternDefs() : ''}
      <text x="0" y=${rem * 0.75}>${this.valueLabel}</text>
      ${valueTicks.map(
        (tick) => svg`
          <line class="grid" x1=${left} x2=${right} y1=${y(tick)} y2=${y(tick)}></line>
          <text x=${left - rem * 0.5} y=${y(tick)} dy="0.35em" text-anchor="end">${formatValue(tick)}</text>`,
      )}
      ${dayAxis({ ticks, x, range: [left, right], top, bottom, rem })}
      ${marks}
      ${points}
      ${marked.map(({ date }, index) => {
        const { at, row } = numbers[index] ?? { at: x(date), row: 0 }
        const baseline = top - rem * 0.5 - row * rem * 1.25
        return svg`<line class="day-mark" x1=${x(date)} x2=${x(date)} y1=${top} y2=${bottom}></line>
          <line class="mark-leader" x1=${at} x2=${x(date)} y1=${baseline + rem * 0.2} y2=${top}></line>
          <text class="mark-number" x=${at} y=${baseline} text-anchor="middle">${index + 1}</text>`
      })}
      ${
        forecastDay
          ? svg`<line class="forecast-mark" x1=${x(forecastDay)} x2=${x(forecastDay)} y1=${top - rem * 0.5} y2=${bottom}></line>
            ${
              right - x(forecastDay) < rem * 4.5
                ? svg`<text x=${right} y=${top - rem * 0.25} text-anchor="end">Forecast</text>`
                : svg`<text x=${x(forecastDay) + rem * 0.25} y=${top - rem * 0.25}>Forecast</text>`
            }`
          : ''
      }
      <line class="axis" x1=${left} x2=${right} y1=${bottom} y2=${bottom}></line>
      <text x=${right} y=${bottom + rem * 2.4} text-anchor="end">Day</text>
      ${open ? svg`<line class="pointed" x1=${x(days[pointed] ?? this.start)} x2=${x(days[pointed] ?? this.start)} y1=${top} y2=${bottom}></line>` : nothing}
    </svg>${this.pointer.popupOf(() => this.answer(pointed))}`
    return html`${legend(this.legendEntries())}${drawing}${
      marked.length > 0
        ? html`<ol class="marks">${marked.map(
            ({ date, labels }, index) =>
              html`<li>${index + 1} · ${reportDateMarkup(date)}: ${labels.join(', ')}</li>`,
          )}</ol>`
        : ''
    }`
  }

  /** The lower and upper bound of each series on each day in the form of the chart. */
  private layersOf(days: number): Layer[] {
    if (this.stacked) {
      return stackSeries(this.drawn, days)
    }
    if (this.bars) {
      return barLayers(this.drawn, days)
    }
    return this.drawn.map((entry) =>
      Array.from({ length: days }, (_, day): [number, number] => [
        0,
        entry.values[day] ?? 0,
      ]),
    )
  }

  private lineMarks(
    layers: readonly Layer[],
    segments: readonly Segment[],
    days: readonly string[],
    x: (day: string) => number,
    y: Scale,
  ) {
    const series = this.drawn
    const recorded = (index: number, day: number) =>
      series[index]?.values[day] != null
    return layers.map((layer, index) => {
      const tone = series[index]?.tone ?? 'neutral'
      const pattern = series[index]?.pattern
      return segments.map(({ from, to, forecast: isForecast }) => {
        const indices = days.map((_, day) => day).slice(from, to + 1)
        const path = this.stacked
          ? area<number>()
              .x((day) => x(days[day] ?? this.start))
              .y0((day) => y(layer[day]?.[0] ?? 0))
              .y1((day) => y(layer[day]?.[1] ?? 0))(indices)
          : line<number>()
              .defined((day) => recorded(index, day))
              .x((day) => x(days[day] ?? this.start))
              .y((day) => y(layer[day]?.[1] ?? 0))(indices)
        const kind = this.stacked ? 'area' : 'line'
        return svg`<path class="${kind} tone-${tone} ${kind === 'line' ? (pattern ?? '') : ''} ${isForecast ? 'forecast' : ''}" d=${path ?? ''}></path>
          ${
            this.stacked && pattern
              ? svg`<path class="overlay ${pattern}" fill=${patternFill(pattern)} d=${path ?? ''}></path>`
              : ''
          }`
      })
    })
  }

  /** One bar per day and series, centred on the day; a day without a count draws none. */
  private barMarks(
    layers: readonly Layer[],
    days: readonly string[],
    x: (day: string) => number,
    y: Scale,
    step: number,
  ) {
    const width = Math.max(step * 0.7, 1)
    return layers.map((layer, index) => {
      const tone = this.drawn[index]?.tone ?? 'neutral'
      return days.flatMap((day, dayIndex) => {
        const [lower = 0, upper = 0] = layer[dayIndex] ?? []
        return upper > lower
          ? [
              svg`<rect class="bar tone-${tone} ${index === 0 ? 'faint' : ''}" x=${x(day) - width / 2} y=${y(upper)} width=${width} height=${y(lower) - y(upper)}></rect>`,
            ]
          : []
      })
    })
  }

  /** One row per week on the page, from the last day backwards; every day in print. */
  protected override renderTable() {
    const { days } = this
    if (days.length <= 7) {
      return this.dayTable(days.map((_, index) => index))
    }
    const weekly = days
      .map((_, index) => index)
      .filter(
        (index) =>
          (days.length - 1 - index) % 7 === 0 || days[index] === this.tableDay,
      )
    return html`<p class="sampled">One day per week is shown. Every day is in the export and in print.</p>
      <div class="screen-only">${this.dayTable(weekly)}</div>
      <div class="print-only">${this.dayTable(days.map((_, index) => index))}</div>`
  }

  private dayTable(shown: readonly number[]) {
    const { days } = this
    const forecast = this.forecastIndex(days)
    const hasForecast = forecast < days.length
    const valueColumns = this.series.length + (hasForecast ? 1 : 0)
    const [dayShare = 100, ...shares] = columnShares(25, valueColumns)
    const columns: DataTableColumn[] = [
      { label: 'Day', share: dayShare, overflow: 'wrap', holds: 'date' },
      ...this.series.map((entry, index) => ({
        label: entry.label,
        share: shares[index] ?? 0,
      })),
      ...(hasForecast ? [{ label: 'Kind', share: shares.at(-1) ?? 0 }] : []),
    ]
    const rows: DataTableRow[] = shown.map((index) => ({
      key: days[index] ?? '',
      ...(days[index] === this.tableDay ? { chosen: true } : {}),
      cells: [
        reportDateMarkup(days[index] ?? ''),
        ...this.series.map((entry) => {
          const value = entry.values[index]
          return value == null ? 'No value' : formatValue(value)
        }),
        ...(hasForecast ? [index < forecast ? 'Recorded' : 'Forecast'] : []),
      ],
    }))
    return this.dataTable(columns, rows)
  }
}

customElements.define('pb-time-series', TimeSeries)
