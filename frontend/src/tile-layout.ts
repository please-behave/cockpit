import {
  css,
  html,
  type ReactiveController,
  type ReactiveControllerHost,
  type TemplateResult,
} from 'lit'
import { repeat } from 'lit/directives/repeat.js'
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

/** The page is wide enough for the lists of two columns, so that no cell is cut off. */
const twoColumns = '(min-width: 80rem)'
const narrowestPage = 1280
const widestContent = 1376
const pageMargins = 32
const tileGap = 14

/** Two charts side by side, and two columns of tiles that end on the same line. */
export const columnStyles = css`
  @layer components {
    .tile-columns, .tile-column, .tile {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      min-inline-size: 0;
    }

    .tile-columns, .tile-column { gap: var(--space-3-5); }

    @media (min-width: 60rem) {
      .tile-columns.charts {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: start;
      }
    }

    @media (min-width: 80rem) {
      .tile-columns.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .two > .tile-column { display: flex; flex-direction: column; }

      /* The tiles of the shorter column take what it has left in proportion to their heights. */
      .two > .tile-column > .tile { flex: var(--tile-height) 0 auto; }

      .two.held > .tile-column > .tile {
        flex: none;
        min-block-size: var(--tile-held, 0);
      }
    }
  }
`

/** A chart beside another one, both drawn alike; opening the table of one leaves the other as it is. */
export function chartColumns(left: TemplateResult, right: TemplateResult) {
  return html`<div class="tile-columns charts">${left}${right}</div>`
}

/** A tile of the two columns with its height in CSS pixels, estimated from the texts it shows. */
export interface ColumnTile {
  id: string
  height: number
  content: TemplateResult
}

/** The width in CSS pixels of a tile in one of the two columns. */
export const columnWidth = () =>
  (Math.min(
    Math.max(window.innerWidth, narrowestPage) - pageMargins,
    widestContent,
  ) -
    tileGap) /
  2

const stackHeight = (tiles: readonly ColumnTile[]) =>
  tiles.reduce((sum, { height }) => sum + Math.round(height) + tileGap, 0)

const compareNumbers = (left: readonly number[], right: readonly number[]) => {
  const index = left.findIndex((part, at) => part !== right[at])
  return index < 0
    ? left.length - right.length
    : (left[index] ?? 0) - (right[index] ?? -1)
}

/**
 * The tiles that stand in the left column: of all splits into two columns the one whose heights are
 * closest. The tiles come by priority, the highest first, and the first one is always on the left. Only
 * an exact tie prefers the second one on the right, then the left column with the higher priorities.
 */
function leftTiles(tiles: readonly ColumnTile[]): ReadonlySet<string> {
  const [first, ...others] = tiles
  if (!first) {
    return new Set()
  }
  const splits = Array.from({ length: 2 ** others.length }, (_, chosen) => {
    // The bits of the number say which of the other tiles join the first one.
    const joins = (index: number) => Math.floor(chosen / 2 ** index) % 2 === 1
    const left = [first, ...others.filter((_tile, index) => joins(index))]
    const right = others.filter((_tile, index) => !joins(index))
    return {
      left,
      rank: [
        Math.abs(stackHeight(left) - stackHeight(right)),
        joins(0) ? 1 : 0,
        ...left.map((tile) => tiles.indexOf(tile)),
      ],
    }
  })
  const best = splits.reduce((found, split) =>
    compareNumbers(split.rank, found.rank) < 0 ? split : found,
  )
  return new Set(best.left.map(({ id }) => id))
}

/**
 * Two columns of tiles for one scope. The split follows from the loaded data and stays once all of it is
 * there. The shorter column's tiles grow until the viewer uses something in the columns or new data
 * arrives; from then on every tile keeps at least its height, so that the other column does not move.
 */
export class TileColumns implements ReactiveController {
  private readonly wide = window.matchMedia?.(twoColumns)
  private left: ReadonlySet<string> = new Set()
  private known: ReadonlySet<string> = new Set()
  private decided = false
  /** The heights the tiles keep, by their name; absent while they may grow. */
  private held: ReadonlyMap<string, number> | undefined

  constructor(
    private readonly host: ReactiveControllerHost & {
      readonly renderRoot: HTMLElement | DocumentFragment
    },
  ) {
    host.addController(this)
  }

  hostConnected() {
    this.wide?.addEventListener('change', this.update)
  }

  hostDisconnected() {
    this.wide?.removeEventListener('change', this.update)
  }

  private readonly update = () => this.host.requestUpdate()

  /** Keeps the heights and the columns of the tiles shown side by side. */
  readonly hold = () => {
    const tiles = this.host.renderRoot?.querySelectorAll<HTMLElement>(
      '.two > .tile-column > .tile',
    )
    if (this.held || !tiles?.length || this.wide?.matches === false) {
      return
    }
    this.held = new Map(
      [...tiles].map((tile) => [
        tile.dataset.tile ?? '',
        tile.getBoundingClientRect().height,
      ]),
    )
    this.decided = true
    this.host.requestUpdate()
  }

  /** Splits the tiles anew, for a page that shows something else. */
  release() {
    this.held = undefined
    this.decided = false
  }

  /** The tiles by priority, the highest first; `settled` says that no read behind them is still loading. */
  render(tiles: readonly ColumnTile[], settled: boolean) {
    this.split(tiles, settled)
    const stacks =
      this.wide?.matches === false
        ? [tiles]
        : [
            tiles.filter(({ id }) => this.left.has(id)),
            tiles.filter(({ id }) => !this.left.has(id)),
          ].filter((stack) => stack.length > 0)
    const classes = `tile-columns${stacks.length > 1 ? ' two' : ''}${this.held ? ' held' : ''}`
    return html`<div class=${classes}
      @pointerdown=${{ handleEvent: this.hold, capture: true }}
      @keydown=${{ handleEvent: this.hold, capture: true }}
      @click=${{ handleEvent: this.hold, capture: true }}>${stacks.map(
        (stack) =>
          html`<div class="tile-column">${repeat(
            stack,
            ({ id }) => id,
            (tile) => this.tile(tile),
          )}</div>`,
      )}</div>`
  }

  private split(tiles: readonly ColumnTile[], settled: boolean) {
    if (!this.decided) {
      this.left = leftTiles(tiles)
      this.known = new Set(tiles.map(({ id }) => id))
      this.decided = settled
      return
    }
    // A tile that gets its first entry later joins the shorter column.
    for (const { id } of tiles.filter((tile) => !this.known.has(tile.id))) {
      const others = tiles.filter((tile) => this.known.has(tile.id))
      const left = others.filter((tile) => this.left.has(tile.id))
      const right = others.filter((tile) => !this.left.has(tile.id))
      this.known = new Set([...this.known, id])
      if (stackHeight(left) <= stackHeight(right)) {
        this.left = new Set([...this.left, id])
      }
    }
  }

  private tile({ id, height, content }: ColumnTile) {
    const held = this.held?.get(id)
    const style = `--tile-height: ${Math.round(height)};${
      held === undefined ? '' : ` --tile-held: ${held}px`
    }`
    return html`<div class="tile" data-tile=${id} .style=${style}>${content}</div>`
  }
}

/** One line for the empty parts of a section, which get no tile of their own. */
export function emptyParts(names: readonly string[]) {
  return `No ${new Intl.ListFormat('en', { type: 'disjunction' }).format(names)} reported.`
}
