import { css, html, type TemplateResult } from 'lit'
import {
  type DataTableColumn,
  type DataTableRow,
  minimumWidthOf,
} from './components/pb-data-table'

/** Rows a list shows before the reader asks for all of them. */
export const shownRows = 5

/** Width in CSS pixels that a table has in a tile of half the content width, where two tiles may share a row. */
const halfWidth = 640
const characterWidth = 7.5
const cellPadding = 20
const sortControl = 28

/** What a tile shows, as far as it decides whether another tile fits beside it. */
export interface Tile {
  /** The rows of its table and every line beside it. */
  rows: number
  /** The width in CSS pixels at which no cell is cut off. */
  width: number
  /** Whether something in the tile opens in place, which would move its neighbour. */
  opens: boolean
}

const textWidth = (text: string) => text.length * characterWidth + cellPadding

function longestWord(text: string) {
  return text
    .split(/\s+/u)
    .reduce((longest, word) => (word.length > longest.length ? word : longest))
}

/** The width a column needs for its texts; a wrapping one may use two lines. */
function columnWidth(
  column: DataTableColumn<never>,
  texts: readonly string[],
): number {
  const header = textWidth(column.label) + (column.compare ? sortControl : 0)
  const cells = texts.map((text) =>
    column.overflow === 'wrap'
      ? Math.max(
          textWidth(longestWord(text)),
          textWidth(text.slice(Math.floor(text.length / 2))),
        )
      : textWidth(text),
  )
  return Math.max(minimumWidthOf(column), header, ...cells)
}

/** The widths of the columns of a table from the texts of its rows. */
export function columnWidths<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  rows: readonly (readonly string[])[],
): number[] {
  return columns.map((column, index) =>
    columnWidth(
      column,
      rows.map((row) => row[index] ?? ''),
    ),
  )
}

/** The widths at which every text stays on one line, so that tiles with equally many rows are equally high. */
export function lineWidths<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  rows: readonly (readonly string[])[],
): number[] {
  return columnWidths(
    columns.map((column) => ({ ...column, overflow: 'truncate' as const })),
    rows,
  )
}

/** The columns with shares that follow their widths, so that none is cut off while another has room. */
export function fittedColumns<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  widths: readonly number[],
): DataTableColumn<Row>[] {
  const total = widths.reduce((sum, width) => sum + width, 0)
  return columns.map((column, index) => ({
    ...column,
    share: ((widths[index] ?? 0) / total) * 100,
  }))
}

function fits(left: Tile, right: Tile) {
  return (
    Math.abs(left.rows - right.rows) <= 1 &&
    [left, right].every(({ width, opens }) => !opens && width <= halfWidth)
  )
}

/**
 * Whether two tiles of a section share a row, decided once from the data the page opened with: a
 * refresh must not move the tiles under the reader. Only a tile that gained something to open leaves its
 * neighbour. A tile without records is `undefined`.
 */
export class TileArrangement {
  private readonly decided = new Map<string, boolean>()

  shareRow(key: string, left: Tile | undefined, right: Tile | undefined) {
    const both = left !== undefined && right !== undefined
    const shared = this.decided.get(key) ?? (both && fits(left, right))
    this.decided.set(key, shared)
    return shared && both && !left.opens && !right.opens
  }
}

/** Two tiles in one row at equal width and height, under each other where the page is narrow. */
export const tileStyles = css`
  @layer components {
    .tile-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-4);
      min-inline-size: 0;
    }

    @media (min-width: 90rem) {
      .tile-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  }
`

/** Two tiles in one row; both carry the attribute fill, so that the shorter one takes the height of the row. */
export function tileRow(left: TemplateResult, right: TemplateResult) {
  return html`<div class="tile-row">${left}${right}</div>`
}

/** One line for the empty parts of a section, which get no tile of their own. */
export function emptyParts(names: readonly string[]) {
  return `No ${new Intl.ListFormat('en', { type: 'disjunction' }).format(names)} reported.`
}
