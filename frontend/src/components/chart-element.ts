import {
  css,
  type CSSResultGroup,
  html,
  LitElement,
  nothing,
  svg,
  type TemplateResult,
} from 'lit'
import type { ChartPattern, ChartTone, DayTick } from '../charts'
import { dayPointerStyles } from './day-pointer'
import type { DataTable, DataTableColumn, DataTableRow } from './pb-data-table'
import './pb-data-table'
import { toneStyles } from '../styles/tones'

const fallbackWidth = 640

/** Character width as a share of the font size, to reserve room for labels. */
export const characterWidth = 0.6

export interface LegendEntry {
  label: string
  tone: ChartTone
  forecast?: boolean
  pattern?: ChartPattern | undefined
  /** An area, whose pattern fills it instead of stroking a line. */
  area?: boolean
  /** Drawn faint, as the whole behind the bars in front of it. */
  faint?: boolean
  /** A line across the chart, such as a marked day, rather than an area. */
  line?: boolean
  /** A thin line across the chart, such as a day on which something started. */
  thin?: boolean
}

/**
 * The frame of every chart: a title, a legend, the SVG hidden from assistive technology and
 * a table with the same data, folded under the drawing and printed in full. The SVG takes the measured width in CSS pixels, so its text keeps
 * the size of the surrounding text at every width and zoom level.
 */
export abstract class ChartElement extends LitElement {
  static override properties = {
    heading: { type: String },
    titled: { type: Boolean },
    width: { state: true },
  }

  static override styles: CSSResultGroup = [
    toneStyles,
    dayPointerStyles,
    css`

    @layer components {
      :host {
        display: block;
        min-inline-size: 0;
      }

      figure {
        display: grid;
        gap: var(--space-2);
        margin: 0;
      }

      figcaption {
        color: var(--text);
        font-size: var(--type-subsection);
        font-weight: var(--weight-semibold);
        line-height: var(--line-heading);
      }

      .assistive {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }

      .empty {
        margin: 0;
        color: var(--text-muted);
      }

      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-3);
        margin: 0;
        padding: 0;
        list-style: none;
        color: var(--text-muted);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }

      .legend li {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        white-space: nowrap;
      }

      /* An SVG, not a background: forced colors keep SVG fill and stroke but drop backgrounds. */
      .swatch {
        display: inline-block;
        flex: none;
        inline-size: 0.75rem;
        block-size: 0.75rem;
        overflow: visible;
      }

      .swatch.hatched,
      .swatch.dotted {
        inline-size: 1.5rem;
      }

      .swatch.area {
        inline-size: 1rem;
        block-size: 1rem;
      }

      .pattern-mark {
        fill: var(--chart-pattern-mark);
      }

      .overlay.forced-stripes {
        display: none;
      }

      @media (forced-colors: active) {
        path.area,
        .swatch.area .mark {
          fill: var(--chart-area-forced);
          stroke: var(--chart-area-forced);
          fill-opacity: 1;
        }

        .overlay.forced-stripes {
          display: inline;
        }
      }

      .swatch .mark {
        fill: var(--tone);
        stroke: var(--tone);
      }

      .swatch.forecast .mark {
        fill: none;
        stroke-dasharray: 2 1.5;
      }

      .swatch.faint .mark {
        fill-opacity: 0.3;
        stroke: none;
      }

      .swatch.hatched .mark {
        stroke-width: 2;
        stroke-dasharray: 8 3;
      }

      .swatch.dotted .mark {
        stroke-width: 3;
        stroke-dasharray: 0.1 5;
        stroke-linecap: round;
      }

      .swatch.line .mark {
        stroke: var(--text);
        stroke-width: 2;
        stroke-dasharray: 3 2;
      }

      .swatch.line.thin .mark {
        stroke: var(--text-muted);
        stroke-width: 1;
        stroke-dasharray: 2 2;
      }

      figure > svg {
        display: block;
        overflow: visible;
        font-size: var(--type-meta);
      }

      text {
        fill: var(--text-muted);
      }

      .label {
        fill: var(--text);
        font-size: var(--type-data);
      }

      a .label {
        fill: var(--accent-link);
      }

      a:hover .label {
        fill: var(--accent-link-hover);
        text-decoration: underline;
      }

      .axis, .tick {
        stroke: var(--border);
      }

      .grid {
        stroke: var(--border-subtle);
        stroke-dasharray: 2 3;
      }

      summary {
        inline-size: fit-content;
        min-block-size: var(--target-min-size);
        cursor: pointer;
        color: var(--accent-link);
      }

      summary:hover {
        color: var(--accent-link-hover);
      }

      summary:focus-visible {
        outline: var(--focus-ring);
        outline-offset: var(--focus-offset);
      }

      .foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0 var(--space-4);
        min-inline-size: 0;
      }

      details { min-inline-size: 0; }
      details[open] { flex-basis: 100%; }

      .sampled {
        margin-block: var(--space-1) var(--space-2);
        color: var(--text-muted);
        font-size: var(--type-meta);
        line-height: var(--line-meta);
      }

      .print-only {
        display: none;
      }

      @media print {
        summary, .sampled, .screen-only {
          display: none;
        }

        .print-only {
          display: block;
        }

        details::details-content {
          content-visibility: visible;
        }
      }
    }
  `,
  ]

  declare heading: string
  /** The tile around the chart carries its title, so the heading is only read out. */
  declare titled: boolean
  declare width: number
  private resizeObserver?: ResizeObserver

  constructor() {
    super()
    this.heading = ''
    this.titled = false
    this.width = fallbackWidth
  }

  override connectedCallback() {
    super.connectedCallback()
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver ??= new ResizeObserver(([entry]) => {
        const width = Math.floor(entry?.contentRect.width ?? 0)
        if (width > 0 && width !== this.width) {
          // A redraw can toggle the page scrollbar; resizing in the next frame keeps it out of this observation.
          requestAnimationFrame(() => {
            this.width = width
          })
        }
      })
      this.resizeObserver.observe(this)
    }
  }

  override disconnectedCallback() {
    this.resizeObserver?.disconnect()
    super.disconnectedCallback()
  }

  protected abstract get empty(): boolean
  protected abstract renderChart(): TemplateResult
  protected abstract renderTable(): TemplateResult

  /** The table of the chart's data. Charts with the same columns share their column proportions. */
  protected dataTable(
    columns: readonly DataTableColumn[],
    rows: readonly DataTableRow[],
  ) {
    const name = `${this.localName}:${columns.map((column) => column.label).join('|')}`
    return html`<pb-data-table .label=${this.heading} .name=${name} hide-caption .columns=${columns} .rows=${rows} row-header-column="0"></pb-data-table>`
  }

  /** Opens the table under the drawing at its chosen row. */
  protected showInTable() {
    const details = this.renderRoot.querySelector('details')
    if (details) {
      details.open = true
    }
    void this.updateComplete.then(async () => {
      const table =
        this.renderRoot.querySelector<DataTable>(
          '.screen-only pb-data-table',
        ) ?? this.renderRoot.querySelector<DataTable>('pb-data-table')
      await table?.showChosen()
    })
  }

  override render() {
    const title = html`<figcaption class=${this.titled ? 'assistive' : nothing}>${this.heading}</figcaption>`
    if (this.empty) {
      return html`<figure>${title}<p class="empty">No data in this period.</p></figure>`
    }
    return html`<figure>
      ${title}
      ${this.renderChart()}
      <div class="foot">
        <details>
          <summary>Show as table</summary>
          ${this.renderTable()}
        </details>
        <slot></slot>
      </div>
    </figure>`
  }
}

/** The root font size in CSS pixels, the unit of all spacing in a chart. */
export function rootFontSize(): number {
  return (
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  )
}

/** The fill patterns of the areas, referenced by `patternFill` from anywhere in the same shadow tree. */
export function patternDefs() {
  const tile = (name: ChartPattern, mark: unknown, turn = 0) =>
    svg`<pattern id="fill-${name}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(${turn})">${mark}</pattern>`
  return svg`<defs>
    ${tile('hatched', svg`<rect class="pattern-mark" width="2" height="6"></rect>`, 45)}
    ${tile('dotted', svg`<circle class="pattern-mark" cx="3" cy="3" r="1.5"></circle>`)}
    ${tile('forced-stripes', svg`<rect class="pattern-mark" width="6" height="2"></rect>`)}
  </defs>`
}

export function patternFill(pattern: ChartPattern) {
  return `url(#fill-${pattern})`
}

/** The swatch of an entry drawn like its series: a pattern as a stroke or a fill, a marked day as a rule. */
export function swatch(entry: LegendEntry) {
  if (entry.area) {
    return html`<svg class="swatch area" viewBox="0 0 16 16"><rect class="mark" x="0.5" y="0.5" width="15" height="15"></rect>${
      entry.pattern
        ? svg`<rect class="overlay ${entry.pattern}" width="16" height="16" fill=${patternFill(entry.pattern)}></rect>`
        : ''
    }</svg>`
  }
  const kind = `${entry.forecast ? 'forecast' : ''} ${entry.faint ? 'faint' : ''} ${entry.pattern ?? ''} ${entry.line ? 'line' : ''} ${entry.thin ? 'thin' : ''}`
  if (entry.pattern) {
    return html`<svg class="swatch ${kind}" viewBox="0 0 24 12"><line class="mark" x1="1.5" y1="6" x2="22.5" y2="6"></line></svg>`
  }
  if (entry.line) {
    return html`<svg class="swatch ${kind}" viewBox="0 0 12 12"><line class="mark" x1="6" y1="0" x2="6" y2="12"></line></svg>`
  }
  return html`<svg class="swatch ${kind}" viewBox="0 0 12 12"><rect class="mark" x="0.5" y="0.5" width="11" height="11"></rect></svg>`
}

/** A legend of the tones in a chart, hidden like the drawing it explains. */
export function legend(entries: readonly LegendEntry[]) {
  return html`<ul class="legend" aria-hidden="true">${entries.map(
    (entry) =>
      html`<li class="tone-${entry.tone}">${swatch(entry)}${entry.label}</li>`,
  )}</ul>`
}

interface DayAxis {
  ticks: readonly DayTick[]
  x: (day: string) => number
  /** Horizontal extent of the axis. */
  range: readonly [number, number]
  top: number
  bottom: number
  rem: number
}

/**
 * A horizontal day axis at `bottom` with ticks, labels and dotted grid lines up to `top`.
 * A label near an end of the axis aligns to that end, so it stays inside the drawing.
 */
export function dayAxis({ ticks, x, range, top, bottom, rem }: DayAxis) {
  const [start, end] = range
  const anchor = (position: number) => {
    if (position - start < rem * 1.5) {
      return 'start'
    }
    return end - position < rem * 1.5 ? 'end' : 'middle'
  }
  return svg`<g>
    ${ticks.map((tick) => {
      const position = x(tick.day)
      return svg`
        <line class="grid" x1=${position} x2=${position} y1=${top} y2=${bottom}></line>
        <line class="tick" x1=${position} x2=${position} y1=${bottom} y2=${bottom + rem * 0.25}></line>
        <text x=${position} y=${bottom + rem * 1.1} text-anchor=${anchor(position)}>${tick.label}</text>`
    })}
  </g>`
}

/** The number of day ticks that fit a plot of `width` pixels, with room for a "Dec 31" label between them. */
export function tickCount(width: number, rem: number) {
  return Math.max(2, Math.floor(width / (rem * 6)))
}
