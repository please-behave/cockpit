import {
  css,
  html,
  nothing,
  type ReactiveControllerHost,
  type TemplateResult,
} from 'lit'
import { sortControl, textWidth } from './column-widths'
import {
  type DataTableColumn,
  type DataTableRow,
  minimumWidthOf,
} from './components/pb-data-table'

/** Rows a list shows before the reader asks for all of them. */
export const shownRows = 5

/** A list up to this length shows all its rows, as a button for so few more would only be in the way. */
const wholeRows = 8

/** How many rows a closed list of `count` rows shows. */
export function closedRows(count: number) {
  return count <= wholeRows ? count : shownRows
}

/** Width in CSS pixels that a table has in a tile of half the content width, where two tiles may share a row. */
const halfWidth = 640

/** What a tile shows, as far as it decides whether another tile fits beside it. */
export interface Tile {
  /** The rows of its table and every line beside it. */
  rows: number
  /** The width in CSS pixels at which no cell is cut off or wraps. */
  width: number
  /** Whether something in the tile opens in place, which would move its neighbour. */
  opens: boolean
  /** The tile with its list opened, for a list that one control opens together with its neighbour. */
  opened?: Pick<Tile, 'rows' | 'width'>
}

/**
 * The widths at which every text of a table stays on one line. A row that wraps in one of two tiles would
 * leave a gap in the other, so a tile fits only at these widths.
 */
export function columnWidths<Row extends DataTableRow>(
  columns: readonly DataTableColumn<Row>[],
  rows: readonly (readonly string[])[],
): number[] {
  return columns.map((column, index) =>
    Math.max(
      minimumWidthOf(column),
      textWidth(column.label) + (column.compare ? sortControl : 0),
      ...rows.map((row) => textWidth(row[index] ?? '')),
    ),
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

type Extent = Pick<Tile, 'rows' | 'width'>

const fits = (left: Extent, right: Extent) =>
  Math.abs(left.rows - right.rows) <= 1 &&
  left.width <= halfWidth &&
  right.width <= halfWidth

/**
 * Whether two tiles of a section share a row, decided once from the data the page opened with: a
 * refresh must not move the tiles under the reader. Only a tile that gained something to open leaves its
 * neighbour. A tile without records is `undefined`.
 */
export class TileArrangement {
  private readonly decided = new Map<string, boolean>()

  private once(key: string, decide: () => boolean) {
    const shared = this.decided.get(key) ?? decide()
    this.decided.set(key, shared)
    return shared
  }

  shareRow(key: string, left: Tile | undefined, right: Tile | undefined) {
    const both = left !== undefined && right !== undefined
    const shared = this.once(
      key,
      () => both && !left.opens && !right.opens && fits(left, right),
    )
    return shared && both && !left.opens && !right.opens
  }

  /**
   * The arrangement of two lists that one control opens and closes together: `apart` where they do not fit
   * beside each other, `stacked` where only the opened lists do not.
   */
  shareLists(
    key: string,
    left: Tile | undefined,
    right: Tile | undefined,
    open: boolean,
  ): 'row' | 'stacked' | 'apart' {
    const both = left !== undefined && right !== undefined
    if (!(this.once(key, () => both && fits(left, right)) && both)) {
      return 'apart'
    }
    return !open || fits(left.opened ?? left, right.opened ?? right)
      ? 'row'
      : 'stacked'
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
      .tile-row:not(.stacked) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  }
`

/**
 * Two tiles in one row, or below each other while `stacked`; both carry the attribute fill, so that the
 * shorter one takes the height of the row.
 */
export function tileRow(
  left: TemplateResult,
  right: TemplateResult,
  stacked = false,
) {
  return html`<div class=${stacked ? 'tile-row stacked' : 'tile-row'}>${left}${right}</div>`
}

/** Two columns of tiles of unequal height, under each other where their cells would not fit. */
export const columnStyles = css`
  @layer components {
    .tile-columns {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-3-5);
      min-inline-size: 0;
    }

    .tile-column {
      display: flex;
      flex-direction: column;
      min-inline-size: 0;
    }

    .tile-gap { flex: none; block-size: var(--space-3-5); }

    @media (min-width: 60rem) {
      .tile-columns.charts {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: start;
      }
    }

    @media (min-width: 80rem) {
      .tile-columns.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }

      /* The shorter column spreads what it has left over its gaps, each up to the limit. */
      .two > .tile-column > .tile-gap {
        flex: 1 0 var(--space-3-5);
        max-block-size: var(--space-12);
      }

      .two > .tile-column.held > .tile-gap { flex: 0 0 var(--held-gap, var(--space-3-5)); }
    }
  }
`

type Part = TemplateResult | typeof nothing

/** A chart beside another one, both drawn alike; opening the table of one leaves the other as it is. */
export function chartColumns(left: TemplateResult, right: TemplateResult) {
  return html`<div class="tile-columns charts">${left}${right}</div>`
}

/**
 * Two columns of tiles, the left one first in reading order. A tile that is `nothing` leaves no gap, and
 * the tiles of one column alone take the full width. `touched` runs before the viewer changes anything
 * in a tile.
 */
export function tileColumns(
  left: readonly Part[],
  right: readonly Part[],
  touched: () => void,
) {
  const columns = [left, right]
    .map((tiles) => tiles.filter((tile) => tile !== nothing))
    .filter((tiles) => tiles.length > 0)
  return html`<div class=${columns.length > 1 ? 'tile-columns two' : 'tile-columns'}
    @pointerdown=${{ handleEvent: touched, capture: true }}
    @keydown=${{ handleEvent: touched, capture: true }}
    @click=${{ handleEvent: touched, capture: true }}>${columns.map(
      (tiles) =>
        html`<div class="tile-column">${tiles.map(
          (tile, index) =>
            html`${index > 0 ? html`<div class="tile-gap"></div>` : nothing}${tile}`,
        )}</div>`,
    )}</div>`
}

/**
 * Keeps the gaps of the columns as they are. The style sheet spreads them, but only until something opens
 * or new data arrives: spreading them again would move the tiles of the other column.
 */
export class ColumnGaps {
  constructor(
    private readonly host: ReactiveControllerHost & {
      readonly renderRoot: HTMLElement | DocumentFragment
    },
  ) {}

  private get columns() {
    return this.host.renderRoot?.querySelectorAll<HTMLElement>('.tile-column')
  }

  readonly hold = () => {
    for (const column of this.columns ?? []) {
      const gap = column.querySelector(':scope > .tile-gap')
      if (gap && !column.classList.contains('held')) {
        column.style.setProperty(
          '--held-gap',
          `${gap.getBoundingClientRect().height}px`,
        )
      }
      column.classList.add('held')
    }
  }

  /** Spreads the gaps again, for a page that shows something else. */
  release() {
    for (const column of this.columns ?? []) {
      column.classList.remove('held')
      column.style.removeProperty('--held-gap')
    }
  }
}

/** One line for the empty parts of a section, which get no tile of their own. */
export function emptyParts(names: readonly string[]) {
  return `No ${new Intl.ListFormat('en', { type: 'disjunction' }).format(names)} reported.`
}
