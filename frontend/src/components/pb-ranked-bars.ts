import { css, html, nothing, svg } from 'lit'
import { formatValue, rankItems, valueScale, type RankedItem } from '../charts'
import type { DataTableColumn, DataTableRow } from './pb-data-table'
import { ChartElement, characterWidth, rootFontSize } from './chart-element'
import { scoped } from '../scope'

/** A ranking as horizontal bars in descending order, the label at the start and the number at the end. */
export class RankedBars extends ChartElement {
  static override properties = {
    ...ChartElement.properties,
    items: { attribute: false },
    labelHeading: { type: String, attribute: 'label-heading' },
    valueHeading: { type: String, attribute: 'value-heading' },
    unit: { type: String },
    limit: { type: Number },
  }

  static override styles = [
    ChartElement.styles,
    css`
      @layer components {
        .bar { fill: var(--tone); }
      }
    `,
  ]

  declare items: readonly RankedItem[]
  /** Names what the items are, such as "Rule". */
  declare labelHeading: string
  /** Names the ranked quantity, such as "Failures". */
  declare valueHeading: string
  /** Shown after the number at each bar, such as "%"; the table names it in its heading. */
  declare unit: string
  /** The most bars drawn; the table holds every item. */
  declare limit: number | undefined

  constructor() {
    super()
    this.items = []
    this.labelHeading = 'Name'
    this.valueHeading = 'Value'
    this.unit = ''
  }

  /** The number at a bar, with its unit on the same line. */
  private barValue(value: number) {
    return this.unit
      ? `${formatValue(value)}\u00a0${this.unit}`
      : formatValue(value)
  }

  protected override get empty() {
    return this.items.length === 0
  }

  protected override renderChart() {
    const { width } = this
    const rem = rootFontSize()
    const items = rankItems(this.items).slice(0, this.limit)
    const maximum = Math.max(0, ...items.map((item) => item.value))
    const valueWidth =
      Math.max(...items.map((item) => this.barValue(item.value).length)) *
      characterWidth *
      rem *
      0.875
    const x = valueScale(maximum, [
      0,
      Math.max(width - valueWidth - rem * 0.5, rem),
    ])
    const labelHeight = rem * 1.25
    const barHeight = rem * 0.75
    const noteHeight = items.some((item) => item.note) ? rem * 1.25 : 0
    const rowHeight = labelHeight + barHeight + noteHeight + rem * 0.5
    const height = rowHeight * items.length
    return html`<svg aria-hidden="true" width=${width} height=${height} viewBox="0 0 ${width} ${height}">
      ${items.map((item, index) => {
        const top = index * rowHeight
        const label = svg`<svg width=${width} height=${labelHeight} y=${top}><text class="label" y=${labelHeight * 0.75}>${item.label}</text></svg>`
        const number = svg`<text class="label" x=${x(item.value) + rem * 0.25} y=${top + labelHeight + barHeight / 2} dy="0.35em">${this.barValue(item.value)}</text>`
        const note = item.note
          ? svg`<text y=${top + labelHeight + barHeight + noteHeight * 0.75}>${item.note}</text>`
          : ''
        return svg`<g class="tone-${item.tone ?? 'neutral'}">
          ${item.href ? svg`<a href=${scoped(item.href)} tabindex="-1">${label}</a>` : label}
          <rect class="bar" x="0" y=${top + labelHeight} width=${x(item.value)} height=${barHeight}></rect>
          ${item.valueHref ? svg`<a href=${scoped(item.valueHref)} tabindex="-1">${number}</a>` : number}
          ${note}
        </g>`
      })}
    </svg>`
  }

  protected override renderTable() {
    const columns: DataTableColumn[] = [
      { label: this.labelHeading, share: 70 },
      { label: this.valueHeading, share: 30, sorted: 'descending' },
    ]
    const rows: DataTableRow[] = rankItems(this.items).map((item) => ({
      key: item.key,
      cells: [
        html`${
          item.href
            ? html`<a data-route href=${scoped(item.href)}>${item.label}</a>`
            : item.label
        }${item.note ? html` <span class="muted">${item.note}</span>` : nothing}`,
        item.valueHref
          ? html`<a data-route href=${scoped(item.valueHref)}>${formatValue(item.value)}</a>`
          : formatValue(item.value),
      ],
    }))
    return this.dataTable(columns, rows)
  }
}

customElements.define('pb-ranked-bars', RankedBars)
