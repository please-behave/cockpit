import {
  type DataTableColumn,
  type DataTableRow,
  minimumWidthOf,
} from './components/pb-data-table'
import { effectiveProportions } from './column-widths'
import { lineWidth, textHeight } from './text-lines'
import { columnWidth } from './tile-layout'

/** The height of a tile around its content, by what stands beside its heading. */
export const tileFrame = { plain: 57, link: 62, control: 67 }

/** The height of a button below a list, with the gap above it. */
export const listButton = 38

/** An error with its message and the button that tries again. */
export const errorHeight = 121

export const lineGap = 8

const tilePadding = 30
const cellPadding = 20
const cellSpace = 9
const sortedHeader = 33
const plainHeader = 28.6
const headerLine = 17.4
const sortControl = 28
const barRow = 33
const wordGap = 4

/** The width in CSS pixels that the content of a tile has in one of the two columns. */
export const contentWidth = () => columnWidth() - tilePadding

/** How many lines a header takes, which breaks between its words only. */
function headerLines(label: string, width: number) {
  let lines = 1
  let used = 0
  for (const word of label.split(' ')) {
    const extent = lineWidth(word)
    if (used > 0 && used + extent > width) {
      lines += 1
      used = 0
    }
    used += extent + wordGap
  }
  return lines
}

/** The height of a table in a tile of the two columns, estimated from the texts of its cells. */
export function tableHeight<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  rows: readonly Row[],
) {
  const width = contentWidth()
  const shares = columns.map(({ share }) => share)
  const total = shares.reduce((sum, share) => sum + share, 0)
  const minimums = columns.map(minimumWidthOf)
  const widths = (
    effectiveProportions(
      shares.map((share) => share / total),
      width,
      minimums,
    ) ?? minimums.map((minimum) => minimum / width)
  ).map((share) => share * width - cellPadding)
  const sortable = columns.some(({ compare }) => compare !== undefined)
  const header = Math.max(
    ...columns.map(({ label, compare }, index) =>
      headerLines(label, (widths[index] ?? 0) - (compare ? sortControl : 0)),
    ),
  )
  const cellHeight = (cell: unknown, index: number) =>
    columns[index]?.holds === 'bar'
      ? barRow
      : cellSpace +
        textHeight(
          cell,
          columns[index]?.overflow === 'wrap'
            ? (widths[index] ?? 0)
            : Number.POSITIVE_INFINITY,
        )
  return rows.reduce(
    (sum, { cells }) => sum + Math.max(...cells.map(cellHeight)),
    (sortable ? sortedHeader : plainHeader) + (header - 1) * headerLine,
  )
}
