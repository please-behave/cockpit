import { css, html, LitElement, nothing } from 'lit'
import { formatValue, rankItems, type RankedItem } from '../charts'
import { OpenLists } from '../open-lists'
import { scoped } from '../scope'
import { controlStyles } from '../styles/controls'
import {
  columnWidths,
  fittedColumns,
  closedRows,
  type Tile,
} from '../tile-layout'
import type { DataTableColumn } from './pb-data-table'
import './pb-data-table'
import './pb-ranked-bar'

/** What the columns of a ranking are called; without `note` the ranking has no third column. */
export interface RankingHeadings {
  label: string
  value: string
  note?: string
}

function rankingColumns(headings: RankingHeadings): DataTableColumn[] {
  return [
    { label: headings.label, share: 30, overflow: 'wrap' },
    { label: headings.value, share: 40, holds: 'bar', sorted: 'descending' },
    ...(headings.note === undefined
      ? []
      : [{ label: headings.note, share: 30, overflow: 'wrap' as const }]),
  ]
}

function rankingWidths(
  items: readonly RankedItem[],
  headings: RankingHeadings,
) {
  return columnWidths(
    rankingColumns(headings),
    items.map((item) => [item.label, '', item.note ?? '']),
  )
}

/** The widest a name counts for the shares of the columns, so that a very long one leaves room for the bars. */
const longestName = 400

/** The columns with their shares for the items shown. */
export const shownColumns = (
  items: readonly RankedItem[],
  headings: RankingHeadings,
) =>
  fittedColumns(
    rankingColumns(headings),
    rankingWidths(items, headings).map((width) => Math.min(width, longestName)),
  )

/** What the arrangement of tiles needs to know about a ranking. */
export function rankingTile(
  items: readonly RankedItem[],
  headings: RankingHeadings,
): Tile | undefined {
  if (items.length === 0) {
    return
  }
  const extent = (shown: readonly RankedItem[]) => ({
    rows: shown.length,
    width: rankingWidths(shown, headings).reduce((sum, width) => sum + width),
  })
  const ranked = rankItems(items)
  return {
    ...extent(ranked.slice(0, closedRows(items.length))),
    opens: items.length > closedRows(items.length),
    opened: extent(ranked),
  }
}

/**
 * A ranking as one table in descending order: the label at the start of each row, its bar with the number
 * at the end. It shows the first rows and opens the others in place.
 */
export class RankedBars extends LitElement {
  static override properties = {
    heading: { type: String },
    items: { attribute: false },
    headings: { attribute: false },
    unit: { type: String },
    noun: { type: String },
    total: { type: Number },
    open: { attribute: false },
  }

  static override styles = [
    controlStyles,
    css`
      @layer components {
        :host {
          display: block;
          min-inline-size: 0;
        }

        .see-all { margin-block: var(--space-2) 0; }

        button:focus-visible {
          outline: var(--focus-ring);
          outline-offset: var(--focus-offset);
        }
      }
    `,
  ]

  /** The question the ranking answers, the name of its table. */
  declare heading: string
  declare items: readonly RankedItem[]
  declare headings: RankingHeadings
  /** Shown after each number, such as "%". */
  declare unit: string
  /** What the items are, in the plural, such as "rules". */
  declare noun: string
  /** How many there are where `items` holds only the highest of them. */
  declare total: number | undefined

  /** Whether all rows show, where a control outside opens the ranking; without it the ranking has its own. */
  declare open: boolean | undefined

  private readonly lists = new OpenLists(this)

  constructor() {
    super()
    this.heading = ''
    this.items = []
    this.headings = { label: 'Name', value: 'Value' }
    this.unit = ''
    this.noun = 'entries'
  }

  private cells(item: RankedItem, highest: number) {
    const number = `${formatValue(item.value)}${this.unit ? `\u00a0${this.unit}` : ''}`
    return [
      item.href
        ? html`<a data-route href=${scoped(item.href)}>${item.label}</a>`
        : item.label,
      html`<pb-ranked-bar .value=${item.value} .highest=${highest} .tone=${item.tone ?? 'neutral'}>${
        item.valueHref
          ? html`<a data-route href=${scoped(item.valueHref)}>${number}</a>`
          : number
      }</pb-ranked-bar>`,
      ...(this.headings.note === undefined ? [] : [item.note ?? '']),
    ]
  }

  override render() {
    const items = rankItems(this.items)
    const highest = items[0]?.value ?? 0
    const { headings } = this
    const own = this.open === undefined
    const rows = own
      ? this.lists.rowsOf('ranked', items.length)
      : closedRows(items.length)
    const shown = this.open ? items : items.slice(0, rows)
    return html`<pb-data-table .label=${this.heading} hide-caption row-header-column="0"
      .name=${`ranking:${Object.values(headings).join('|')}`}
      .columns=${shownColumns(shown, headings)}
      .rows=${shown.map((item) => ({
        key: item.key,
        cells: this.cells(item, highest),
      }))}></pb-data-table>
      ${own ? this.lists.button('ranked', items.length, this.noun, this.total) : nothing}`
  }
}

customElements.define('pb-ranked-bars', RankedBars)
