import { css, html, LitElement, nothing, type TemplateResult } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  effectiveProportions,
  headerWidth,
  storedColumnProportions,
  storeColumnProportions,
} from '../column-widths'
import { moreStyles } from '../styles/controls'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'
import type { ColumnDividerDrag, ColumnDividerStep } from './pb-column-divider'
import './pb-column-divider'
import './pb-icon'
import { repositoryReferenceStyles } from './repository-reference'

interface DataTableFilter {
  value: string
  /** Display text of the value when it differs from the value itself. */
  label?: string
}

export interface DataTableRow {
  /** Unique within the table and stable across updates. */
  key: string
  cells: readonly (string | TemplateResult)[]
  /** Filter values by key. A cell offers a button per value when its column declares the key. */
  filters?: Readonly<
    Record<string, DataTableFilter | readonly DataTableFilter[]>
  >
  /** Shows a healthy row in muted text. */
  muted?: boolean
  /** The row the viewer asked for, such as the day chosen in the chart above. */
  chosen?: boolean
}

export interface DataTableGroup<Row extends DataTableRow = DataTableRow> {
  key: string
  /** A group without one shows its rows alone. */
  heading?: string | TemplateResult
  /** The first cell of the group's rows says the same and shows in its first row only. */
  namedOnce?: boolean
  rows: readonly Row[]
}

/**
 * What a column holds besides text, from which the table derives its readable minimum width, with
 * the cell padding: a date in full such as "30 September 2026" on one line, a number of up to six
 * digits, a status pill with its icon such as "Not recorded", a short identifier such as a commit
 * of seven characters or a version, or a repository reference with the start of its organization,
 * the end of its name and a filter button, a bar whose length can be compared, with its number, or a
 * count with its share bar, a run as its verdict, commit and age,
 * or the state of a repository with a filter button.
 */
export type ColumnContent =
  | 'date'
  | 'number'
  | 'status'
  | 'identifier'
  | 'commit'
  | 'repository'
  | 'bar'
  | 'share'
  | 'run'
  | 'state'
  | 'stamp'
  | 'verdict'

const contentMinimumWidths: Record<ColumnContent, number> = {
  date: 160,
  number: 64,
  status: 112,
  identifier: 88,
  commit: 112,
  repository: 176,
  bar: 160,
  share: 120,
  run: 264,
  state: 144,
  /** A short value with its age beside it. */
  stamp: 200,
  /** "Not in full, 3 of 5 not met" on one line. */
  verdict: 200,
}

/** About nine characters of text plus the cell padding, so a cut value still reads as a word. */
const truncatingMinimumWidth = 96

/** About twelve characters plus the cell padding, so a wrapping value breaks at word or path boundaries. */
const wrappingMinimumWidth = 120

/** The width in CSS pixels below which a column no longer shows what it holds, or a word of its header. */
export function minimumWidthOf(column: DataTableColumn<never>) {
  return Math.max(
    contentMinimumWidthOf(column),
    headerWidth(
      column.label,
      column.compare !== undefined || column.sorted !== undefined,
    ),
  )
}

function contentMinimumWidthOf(column: DataTableColumn<never>) {
  if (column.overflow === 'wrap') {
    return Math.max(
      wrappingMinimumWidth,
      column.holds ? contentMinimumWidths[column.holds] : 0,
    )
  }
  return column.holds
    ? contentMinimumWidths[column.holds]
    : truncatingMinimumWidth
}

export interface DataTableColumn<Row extends DataTableRow = DataTableRow> {
  label: string
  /** Default share of the table width in percent. The shares of a table add up to 100. */
  share: number
  /** Ends overflowing text in an ellipsis (default) or lets it continue on the next line. */
  overflow?: 'truncate' | 'wrap'
  /** What the column holds besides text; the table derives the column's minimum width from it. */
  holds?: ColumnContent
  /** Optional CSS part name for the column header and cells, for the typography of their content. */
  part?: string
  /** Only opt in when the table contains the complete data set. */
  compare?: (left: Row, right: Row) => number
  /** Filter key. Cells with a row filter of this key offer to add it to the page filter bar. */
  filterKey?: string
  /** Marks a column already sorted by the data source. */
  sorted?: Sort['direction']
  /** Names the column in an order kept in the address; required for a table with `addressedOrder`. */
  key?: string
}

interface Sort {
  index: number
  direction: 'ascending' | 'descending'
}

/** An order a view keeps outside the table, such as in the address. */
export interface DataTableOrder {
  key: string
  direction: Sort['direction']
}

function shareAt(shares: readonly number[], index: number) {
  return shares[index] ?? 0
}

function cellClass(column: DataTableColumn<never>, index: number) {
  return `column-${index} ${column.overflow ?? 'truncate'}`
}

export class DataTable<
  Row extends DataTableRow = DataTableRow,
> extends LitElement {
  static override properties = {
    label: { type: String },
    hideCaption: { type: Boolean, attribute: 'hide-caption' },
    columns: { attribute: false },
    rows: { attribute: false },
    groups: { attribute: false },
    rowHeaderColumn: { type: Number, attribute: 'row-header-column' },
    name: { type: String },
    sort: { state: true },
    addressedOrder: { type: Boolean, attribute: 'addressed-order' },
    order: { attribute: false },
  }

  static override styles = css`
    ${linkStyles}
    ${textStyles}
    ${repositoryReferenceStyles}

    @layer components {
      :host {
        display: block;
        min-inline-size: 0;
      }

      .scroll {
        /* Keep visually hidden cell labels inside the scrolling region. */
        position: relative;
        container-type: inline-size;
        overflow-x: auto;
        overflow-y: hidden;
      }

      td, th {
        box-sizing: border-box;
        overflow-wrap: anywhere;
      }

      thead th { position: relative; }

      table { table-layout: fixed; }

      tbody :is(td, th[scope='row']).truncate {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .plain { white-space: pre-wrap; }

      /* A single value that continues on the next line in a column whose other values stay on one. */
      .continued { white-space: normal; }

      /* A value with its sparkline after it, below it where the cell is narrow. */
      .trended {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        column-gap: var(--space-2);
      }

      .trended > pb-sparkline { flex: 1 1 6rem; }

      /* A zero without a link is as wide as the linked numbers around it. */
      .zero {
        display: inline-block;
        min-inline-size: var(--target-min-size);
        color: var(--text-muted);
      }

      /* A number with the total it belongs to; both keep their distance whether or not the number is a link. */
      .out-of { white-space: nowrap; }
      .out-of :is(a, .zero) { text-align: end; }

      thead th { overflow: visible; }

      .header-label { overflow-wrap: break-word; }

      .stamp {
        display: flex;
        align-items: baseline;
        gap: var(--space-1);
        min-inline-size: 0;
        white-space: nowrap;
      }

      .stamp > .stamp-value { min-inline-size: 0; }
      .stamp > .muted { flex: none; }

      .filterable {
        display: flex;
        align-items: baseline;
        gap: var(--space-1);
        min-inline-size: 0;
      }

      .filterable > .value {
        flex: 0 1 auto;
        min-inline-size: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .wrap .filterable { flex-wrap: wrap; }
      .wrap .filterable > .value { flex: 1 1 12ch; }

      .filter-cell {
        flex: none;
        justify-content: center;
        padding: 0;
        opacity: 0;
      }

      td:hover .filter-cell, th:hover .filter-cell,
      .filter-cell:focus-visible { opacity: 1; }

      @media (pointer: coarse) {
        .filter-cell { opacity: 1; }
      }

      /* Clipping the label preserves its inline baseline in the table row. */
      .truncate :is(a:not(.repository-name), span[tabindex="0"]) {
        display: inline-block;
        max-inline-size: 100%;
        overflow: clip;
        text-overflow: ellipsis;
      }

      [part="group-heading"] {
        /* Let the result cells size the columns independently of the heading link. */
        contain: inline-size;
        max-inline-size: calc(100cqi - 2 * var(--control-padding-inline));
      }

      [part="group-heading"]:has(.group-summary) {
        position: sticky;
        inset-inline-start: var(--control-padding-inline);
        inline-size: calc(100cqi - 2 * var(--control-padding-inline));
      }

      .group-summary {
        display: flex;
        align-items: baseline;
        gap: var(--space-1);
        white-space: nowrap;
      }

      .group-summary > pb-tooltip { min-inline-size: 0; }
      .group-count { flex: none; }

      @container (max-width: 27rem) {
        .group-unit {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      }

      .truncate span[tabindex="0"]:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      /* While the table scrolls inside its region, the first column stays in view. */
      /* Without a z-index of their own body cells stay below the header pinned over the rows. */
      :is(thead, tbody) > tr > :first-child:not([scope='rowgroup']) {
        position: sticky;
        inset-inline-start: 0;
      }

      /* Sticky positioning stacks the cell, so lift it to keep its divider above the next header. */
      thead > tr > :first-child {
        z-index: 1;
      }

      tbody > tr > :first-child:not([scope='rowgroup']) {
        background: var(--surface);
      }

      .scroll:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      table {
        inline-size: 100%;
        min-inline-size: var(--table-minimum-width, 0);
        border-collapse: separate;
        border-spacing: 0;
        background: var(--surface);
        color: var(--text);
      }

      caption, th, td {
        padding: var(--cell-padding-block) var(--control-padding-inline);
        text-align: start;
        vertical-align: baseline;
      }

      tbody :is(td, th) { vertical-align: top; }

      caption, thead th, th[scope='rowgroup'] {
        font-weight: var(--weight-semibold);
      }

      caption { overflow-wrap: anywhere; }

      tbody th[scope='row'] { font-weight: normal; }
      tr.muted { color: var(--text-muted); }
      tr[aria-current] > * { background: var(--accent-surface); }
      tbody > tr[aria-current] > :first-child { background: var(--accent-surface); }
      tr[aria-current]:focus { outline: none; }
      tr[aria-current]:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      /* Still read out in every row, though only the first one shows it. */
      .repeated { font-size: 0; }

      .assistive {
        position: absolute;
        inline-size: 1px;
        block-size: 1px;
        padding: 0;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }

      th, td {
        border-block-end: 1px solid var(--border-subtle);
      }

      thead {
        position: relative;
        z-index: 1;
        transform: translateY(var(--header-offset, 0px));
      }

      thead th, th[scope='rowgroup'] {
        background: var(--panel-surface);
      }

      button {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        min-inline-size: var(--target-min-size);
        min-block-size: var(--target-min-size);
        max-inline-size: 100%;
        padding: 0 var(--space-1);
        border: 0;
        border-radius: var(--radius-control);
        background: var(--surface-transparent);
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
      }

      button:hover {
        background: var(--surface-hover);
        outline: 1px solid var(--border);
        outline-offset: -1px;
      }

      ${moreStyles}

      /* An action of the row's object, drawn as a control unlike the quiet filter and sort buttons. */
      button.action {
        padding: 0 var(--control-padding-inline);
        border: 1px solid var(--border);
        background: var(--surface);
      }

      button:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }
    }
  `

  declare label: string
  declare hideCaption: boolean
  declare columns: readonly DataTableColumn<Row>[]
  declare rows: readonly Row[]
  declare groups?: readonly DataTableGroup<Row>[]
  /** Zero-based column index. Use -1 for a table without row headers. */
  declare rowHeaderColumn: number
  /**
   * Required. Decides the storage key of the proportions: tables with the same
   * columns share one name and therefore one set of proportions.
   */
  declare name: string

  /**
   * The view keeps the order: the table sorts by `order` and announces a header activation with
   * an `order-change` event instead of sorting by itself. Without `order` the rows keep the order
   * the view gives them.
   */
  declare addressedOrder: boolean
  declare order?: DataTableOrder
  declare private sort?: Sort
  private horizontalScroll = 0
  private headerOffset = 0
  private headerStyle?: CSSStyleDeclaration
  private resizeObserver?: ResizeObserver
  private regionObserver?: ResizeObserver
  private readonly widthSheet = new CSSStyleSheet()
  /** Whether the minimums of the columns exceed the region, so the table scrolls inside it. */
  private scrollsSideways = false
  private proportions: number[] = []
  private proportionsName = ''
  private dragBase: number[] = []
  declare private restoredProportions: boolean
  declare private regionWidth: number

  constructor() {
    super()
    this.label = 'Results'
    this.hideCaption = false
    this.addressedOrder = false
    this.columns = []
    this.rows = []
    this.rowHeaderColumn = -1
    this.name = ''
    this.restoredProportions = false
    this.regionWidth = 0
  }

  protected override createRenderRoot() {
    const root = super.createRenderRoot() as ShadowRoot
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.widthSheet]
    return root
  }

  override connectedCallback() {
    super.connectedCallback()
    const region = this.renderRoot.querySelector<HTMLDivElement>('.scroll')
    if (region) {
      region.scrollLeft = this.horizontalScroll
      this.watchHeader()
    }
  }

  protected override firstUpdated() {
    if (this.isConnected) {
      this.watchHeader()
    }
  }

  override disconnectedCallback() {
    const viewport = this.ownerDocument.defaultView
    viewport?.removeEventListener('scroll', this.pinHeader)
    viewport?.removeEventListener('resize', this.pinHeader)
    this.resizeObserver?.disconnect()
    this.regionObserver?.disconnect()
    super.disconnectedCallback()
  }

  private watchHeader() {
    const root = this.renderRoot as ShadowRoot
    const viewport = this.ownerDocument.defaultView
    if (!(viewport && root.adoptedStyleSheets)) {
      return
    }
    if (!this.headerStyle) {
      // The horizontal scroller captures native sticky positioning. Move the
      // original header with the page using an adopted rule for its offset.
      const sheet = new CSSStyleSheet()
      sheet.insertRule('thead {}')
      this.headerStyle = (sheet.cssRules[0] as CSSStyleRule).style
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    }

    const table = root.querySelector('table')
    const scroll = root.querySelector('.scroll')
    if (!(table?.caption && table.tHead && scroll)) {
      return
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver ??= new ResizeObserver(this.pinHeader)
      this.resizeObserver.observe(table)
      this.resizeObserver.observe(table.caption)
      this.resizeObserver.observe(table.tHead)
      this.regionObserver ??= new ResizeObserver(this.trackRegion)
      this.regionObserver.observe(scroll)
    }
    viewport.addEventListener('scroll', this.pinHeader, { passive: true })
    viewport.addEventListener('resize', this.pinHeader)
    this.pinHeader()
  }

  private readonly trackRegion = () => {
    const width =
      this.renderRoot.querySelector('.scroll')?.clientWidth ?? this.regionWidth
    if (Math.abs(width - this.regionWidth) >= 1) {
      this.regionWidth = width
      // Changing the widths inside the observer callback would resize the observed region again in the same frame.
      this.ownerDocument.defaultView?.requestAnimationFrame(() =>
        this.requestUpdate(),
      )
    }
  }

  private readonly pinHeader = () => {
    const table = this.renderRoot.querySelector('table')
    const style = this.headerStyle
    if (!(table?.caption && table.tHead && style)) {
      return
    }
    const bounds = table.getBoundingClientRect()
    const start = this.hideCaption
      ? bounds.top
      : table.caption.getBoundingClientRect().bottom
    const end = bounds.bottom - table.tHead.getBoundingClientRect().height
    const offset = Math.max(0, Math.min(-start, end - start))
    if (offset === this.headerOffset) {
      return
    }
    this.headerOffset = offset
    style.setProperty('--header-offset', `${offset}px`)
  }

  private rememberScroll(event: Event) {
    this.horizontalScroll = (event.currentTarget as HTMLDivElement).scrollLeft
  }

  private revealFocus(event: FocusEvent) {
    const path = event.composedPath()
    const target = path[0] as Element
    const table = this.renderRoot.querySelector('table')
    if (
      !(
        table?.tHead &&
        target.matches(':focus-visible') &&
        Array.from(table.tBodies).some((body) => path.includes(body))
      )
    ) {
      return
    }
    const { top, bottom } = target.getBoundingClientRect()
    const header = table.tHead.getBoundingClientRect()
    if (header.top <= 0 && bottom > 0 && top < header.bottom) {
      this.ownerDocument.defaultView?.scrollBy(0, top - header.bottom - 4)
    }
  }

  private addFilter(key: string, value: string) {
    this.dispatchEvent(
      new CustomEvent('filter-add', {
        detail: { key, value },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private cell(row: Row, column: DataTableColumn<Row>, index: number) {
    const raw = row.cells[index]
    const content =
      typeof raw === 'string' && column.overflow === 'wrap'
        ? html`<span class="plain">${raw}</span>`
        : raw
    const declared = column.filterKey && row.filters?.[column.filterKey]
    const filters = declared ? [declared].flat() : []
    if (!(column.filterKey && filters.length > 0)) {
      return content
    }
    const { filterKey } = column
    return html`<span class="filterable"><span class="value">${content}</span>${filters.map(
      (filter) => {
        const text = `Filter by ${filterKey}: ${filter.label ?? filter.value}`
        return html`<button type="button" class="filter-cell" aria-label=${text} title=${text}
          @click=${() => this.addFilter(filterKey, filter.value)}><pb-icon name="filter"></pb-icon></button>`
      },
    )}</span>`
  }

  /** The sort that applies: the order of the view, or the one the viewer chose here. */
  private activeSort(): Sort | undefined {
    if (!this.addressedOrder) {
      return this.sort
    }
    const index = this.columns.findIndex(
      (column) => column.compare && column.key === this.order?.key,
    )
    return index < 0 || !this.order
      ? undefined
      : { index, direction: this.order.direction }
  }

  private sortDirection(column: DataTableColumn<Row>, index: number) {
    const sort = this.activeSort()
    if (column.compare && sort) {
      return sort.index === index ? sort.direction : undefined
    }
    return column.sorted
  }

  private sortBy(column: DataTableColumn<Row>, index: number) {
    const current = this.sortDirection(column, index)
    const direction = current === 'ascending' ? 'descending' : 'ascending'
    if (!this.addressedOrder) {
      this.sort = { index, direction }
      return
    }
    if (column.key !== undefined) {
      this.dispatchEvent(
        new CustomEvent<DataTableOrder>('order-change', {
          detail: { key: column.key, direction },
          bubbles: true,
          composed: true,
        }),
      )
    }
  }

  protected override willUpdate() {
    if (!this.name) {
      throw new Error('A pb-data-table needs a name.')
    }
    if (
      this.proportionsName !== this.name ||
      this.proportions.length !== this.columns.length
    ) {
      this.loadProportions()
    }
    const minimums = this.minimumWidths()
    const squeezed = effectiveProportions(
      this.proportions,
      this.regionWidth,
      minimums,
    )
    const total = minimums.reduce((sum, width) => sum + width, 0)
    const effective = squeezed ?? minimums.map((width) => width / total)
    const scrolls = squeezed === null
    this.scrollsSideways = scrolls
    this.widthSheet.replaceSync(
      [
        `table { --table-minimum-width: ${scrolls ? total : 0}px }`,
        ...effective.map(
          (part, index) =>
            `.column-${index} { inline-size: ${(part * 100).toFixed(4)}% }`,
        ),
      ].join('\n'),
    )
  }

  private loadProportions() {
    const stored = storedColumnProportions(this.name, this.columns.length)
    this.proportionsName = this.name
    this.restoredProportions = stored !== undefined
    this.proportions = stored ?? this.defaultProportions()
  }

  private defaultProportions() {
    const total = this.columns.reduce((sum, column) => sum + column.share, 0)
    const declared =
      this.columns.every((column) => column.share > 0) &&
      Math.abs(total - 100) < 1
    return declared
      ? this.columns.map((column) => column.share / total)
      : this.columns.map(() => 1 / this.columns.length)
  }

  private tableWidth() {
    return (
      this.renderRoot.querySelector('table')?.getBoundingClientRect().width ?? 0
    )
  }

  private minimumWidths() {
    return this.columns.map(minimumWidthOf)
  }

  private minimumShares() {
    const width = this.tableWidth()
    return this.minimumWidths().map((minimum) =>
      width > 0 ? minimum / width : 0,
    )
  }

  /** Brings the chosen row into view and moves the focus to it. */
  async showChosen() {
    await this.updateComplete
    const row = this.renderRoot.querySelector<HTMLElement>('tr[aria-current]')
    row?.focus({ preventScroll: true })
    row?.scrollIntoView?.({ block: 'center' })
  }

  protected override updated() {
    this.discardStoredBelowMinimum()
  }

  private discardStoredBelowMinimum() {
    const minimums = this.minimumShares()
    if (
      this.restoredProportions &&
      this.proportions.some(
        (part, index) => part < shareAt(minimums, index) - 0.001,
      )
    ) {
      this.proportions = this.defaultProportions()
      this.restoredProportions = false
      this.requestUpdate()
    }
  }

  private moveBoundary(index: number, delta: number, base: number[]) {
    const minimums = this.minimumShares()
    const left = shareAt(base, index)
    const right = shareAt(base, index + 1)
    const moved = Math.max(
      Math.min(0, shareAt(minimums, index) - left),
      Math.min(Math.max(0, right - shareAt(minimums, index + 1)), delta),
    )
    const next = [...base]
    next[index] = left + moved
    next[index + 1] = right - moved
    this.proportions = next
    this.requestUpdate()
  }

  private dragBoundary(index: number, { phase, offset }: ColumnDividerDrag) {
    const width = Math.max(this.tableWidth(), 1)
    if (phase === 'start') {
      this.dragBase = this.proportions
      return
    }
    this.moveBoundary(index, offset / width, this.dragBase)
    if (phase === 'end') {
      storeColumnProportions(this.name, this.proportions)
    }
  }

  private stepBoundary(index: number, { offset }: ColumnDividerStep) {
    this.moveBoundary(
      index,
      offset / Math.max(this.tableWidth(), 1),
      this.proportions,
    )
    storeColumnProportions(this.name, this.proportions)
  }

  private divider(columns: readonly DataTableColumn<Row>[], index: number) {
    const column = columns[index]
    const next = columns[index + 1]
    if (!(column && next)) {
      return nothing
    }
    const minimums = this.minimumShares()
    const [left, right] = [
      shareAt(this.proportions, index),
      shareAt(this.proportions, index + 1),
    ]
    const percent = (share: number) => Math.round(share * 100)
    return html`<pb-column-divider
      .label=${`Resize boundary between ${column.label} and ${next.label}`}
      .value=${percent(left)} .minimum=${percent(shareAt(minimums, index))}
      .maximum=${percent(left + right - shareAt(minimums, index + 1))}
      @divider-drag=${(event: CustomEvent<ColumnDividerDrag>) => this.dragBoundary(index, event.detail)}
      @divider-step=${(event: CustomEvent<ColumnDividerStep>) => this.stepBoundary(index, event.detail)}></pb-column-divider>`
  }

  override render() {
    const { columns } = this
    const sort = this.activeSort()
    const compare = sort && columns[sort.index]?.compare
    const order = sort?.direction === 'descending' ? -1 : 1
    const rows = (items: readonly Row[], namedOnce = false) =>
      repeat(
        compare
          ? [...items].sort((left, right) => order * compare(left, right))
          : items,
        (row) => row.key,
        (row, position) =>
          html`<tr class=${row.muted ? 'muted' : nothing} aria-current=${row.chosen ? 'true' : nothing}
            tabindex=${row.chosen ? '-1' : nothing}>${columns.map(
              (column, index) => {
                const { part } = column
                const classes = cellClass(column, index)
                const content =
                  namedOnce && index === 0 && position > 0
                    ? html`<span class="repeated">${this.cell(row, column, index)}</span>`
                    : this.cell(row, column, index)
                return index === this.rowHeaderColumn
                  ? html`<th scope="row" class=${classes} part=${part ?? nothing}>${content}</th>`
                  : html`<td class=${classes} part=${part ?? nothing}>${content}</td>`
              },
            )}</tr>`,
      )
    return html`
      <span id="scroll-note" hidden>scrolls sideways</span>
      <div class="scroll" role="region"
        aria-labelledby=${this.scrollsSideways ? 'caption scroll-note' : 'caption'} tabindex="0"
        @scroll=${this.rememberScroll} @focusin=${this.revealFocus}>
        <table>
          <caption id="caption" class=${this.hideCaption ? 'assistive' : nothing}>${this.label}</caption>
          <thead>
              <tr>${columns.map((column, index) => {
                const { label, part, compare: compareColumn } = column
                const direction = this.sortDirection(column, index)
                const content = compareColumn
                  ? html`<button type="button" @click=${() => this.sortBy(column, index)}>${label}<pb-icon
                    name=${direction ? `sort-${direction}` : 'sort'}></pb-icon></button>`
                  : html`${label}${direction ? html` <pb-icon name=${`sort-${direction}`}></pb-icon>` : nothing}`
                return html`
                  <th scope="col" class=${cellClass(column, index)} part=${part ?? nothing}
                    data-minimum=${minimumWidthOf(column)}
                    aria-sort=${direction ?? nothing}><div class="header-label">${content}</div>${this.divider(columns, index)}</th>`
              })}</tr>
          </thead>
          ${
            this.groups === undefined
              ? html`<tbody>${rows(this.rows)}</tbody>`
              : repeat(
                  this.groups,
                  (group) => group.key,
                  (group) => html`
              <tbody>
                ${
                  group.heading === undefined
                    ? nothing
                    : html`<tr><th scope="rowgroup" colspan=${columns.length}><div part="group-heading">${group.heading}</div></th></tr>`
                }
                ${rows(group.rows, group.namedOnce)}
              </tbody>
            `,
                )
          }
        </table>
      </div>
    `
  }
}

customElements.define('pb-data-table', DataTable)
