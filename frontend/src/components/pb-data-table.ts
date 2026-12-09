import { css, html, LitElement, nothing, type TemplateResult } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import {
  storedColumnProportions,
  storeColumnProportions,
} from '../column-widths'
import { linkStyles } from '../styles/links'
import { textStyles } from '../styles/text'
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
}

export interface DataTableGroup<Row extends DataTableRow = DataTableRow> {
  key: string
  heading: string | TemplateResult
  rows: readonly Row[]
}

interface ColumnWidth {
  min?: string
  share?: number
  max?: string
}

const resizeStep = 16
/** About three characters plus the cell padding. */
const minimumColumnWidth = 48

function headerWidth(handle: Element) {
  return Number.parseFloat(getComputedStyle(handle.closest('th')!).inlineSize)
}

function isRightToLeft(handle: Element) {
  return getComputedStyle(handle).direction === 'rtl'
}

function boundedWidth(chosen: number, { min, max }: ColumnWidth) {
  const lower = min ? `max(${min}, ${chosen}px)` : `${chosen}px`
  return max ? `min(${max}, ${lower})` : lower
}

function widthRule(index: number, width: ColumnWidth, chosen?: number) {
  const { min, share, max } = width
  const declarations =
    chosen === undefined
      ? [
          min && `min-inline-size: ${min}`,
          share !== undefined && `inline-size: ${share}%`,
          max && `max-inline-size: ${max}`,
        ]
      : ['min-inline-size', 'inline-size', 'max-inline-size'].map(
          (property) => `${property}: ${boundedWidth(chosen, width)}`,
        )
  return `.column-${index} { ${declarations.filter(Boolean).join('; ')} }`
}

export interface DataTableColumn<Row extends DataTableRow = DataTableRow> {
  label: string
  /** Optional CSS part name for the column header and cells. */
  part?: string
  /**
   * `content` keeps the column on one line at its natural width. `fill` takes the
   * remaining width and truncates with an ellipsis. Omit it to let content wrap.
   */
  mode?: 'content' | 'fill'
  /**
   * Declares the width the column needs. `min` and `max` are CSS lengths and
   * `share` is the preferred percentage of the table width. Columns without a
   * declaration keep their mode. A column with a declaration offers a handle
   * that lets the viewer change its width within `min` and `max`. A table
   * with `columnStorage` uses the `share` as its default proportion instead.
   */
  width?: ColumnWidth
  /** Only opt in when the table contains the complete data set. */
  compare?: (left: Row, right: Row) => number
  /** Filter key. Cells with a row filter of this key offer to add it to the page filter bar. */
  filterKey?: string
  /** Marks a column already sorted by the data source. */
  sorted?: Sort['direction']
}

interface Sort {
  index: number
  direction: 'ascending' | 'descending'
}

function cellClass(
  column: Pick<DataTableColumn, 'mode' | 'width'>,
  index: number,
  proportional: boolean,
) {
  const names = [
    column.mode,
    (proportional || column.width) && `column-${index}`,
  ]
  return names.filter(Boolean).join(' ') || nothing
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
    columnStorage: { type: String, attribute: 'column-storage' },
    sort: { state: true },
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
        overflow-wrap: anywhere;
      }

      thead th { position: relative; }

      .resize-handle {
        position: absolute;
        inset-block: 0;
        inset-inline-end: 0;
        inline-size: var(--space-2);
        border-inline-end: 1px solid var(--border);
        cursor: col-resize;
        touch-action: none;
      }

      .resize-handle:hover { background: var(--surface-hover); }

      .resize-handle:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      .fixed { table-layout: fixed; }

      .fixed tbody :is(td, th[scope='row']) {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .fixed thead th { overflow: visible; }

      .header-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .divider {
        --divider-hit: 10px;
        position: absolute;
        inset-block: 0;
        inset-inline-end: calc(-1 * var(--divider-hit) / 2);
        inline-size: var(--divider-hit);
        z-index: 1;
        cursor: col-resize;
        touch-action: none;
      }

      .divider::after {
        content: '';
        position: absolute;
        inset-block: 0;
        inset-inline-start: 50%;
        border-inline-start: 1px solid var(--border-subtle);
      }

      .divider:hover::after,
      .divider:focus-visible::after { border-inline-start-color: var(--border); }

      .divider:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      @media (pointer: coarse) {
        .divider { --divider-hit: var(--target-min-size); }
      }

      .content {
        inline-size: 1%;
        white-space: nowrap;
      }

      .fill {
        inline-size: 100%;
        min-inline-size: var(--target-min-size);
        max-inline-size: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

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
      .fill :is(a:not(.repository-name), span[tabindex="0"]) {
        display: inline-block;
        max-inline-size: 100%;
        overflow: clip;
        text-overflow: ellipsis;
      }

      [part="identity"] { min-inline-size: 16ch; }
      [part="version"] { inline-size: 20%; min-inline-size: 14ch; }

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

      @container (max-width: 44rem) {
        table:has([part="identity"]) { --control-padding-inline: calc(1.5 * var(--space-1)); }
        [part="identity"] { min-inline-size: 14ch; }
        [part="version"] {
          inline-size: auto;
          min-inline-size: 12ch;
        }

        thead :is([part="version"], [part="completed-sets"]) {
          overflow-wrap: normal;
          white-space: normal;
        }
      }

      @container (max-width: 27rem) {
        [part="identity"] {
          inline-size: var(--narrow-identity-width, 13ch);
          min-inline-size: var(--narrow-identity-width, 13ch);
        }

        .group-unit {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
      }

      .fill span[tabindex="0"]:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      .scroll:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }

      table {
        inline-size: 100%;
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

      caption, thead th, th[scope='rowgroup'] {
        font-weight: var(--weight-semibold);
      }

      caption { overflow-wrap: anywhere; }

      tbody th[scope='row'] { font-weight: normal; }
      tr.muted { color: var(--text-muted); }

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

      button:focus-visible {
        outline: var(--focus-ring);
        outline-offset: calc(-1 * var(--focus-offset));
      }
    }
  `

  declare label: string
  declare hideCaption: boolean
  declare columns: readonly (string | DataTableColumn<Row>)[]
  declare rows: readonly Row[]
  declare groups?: readonly DataTableGroup<Row>[]
  /** Zero-based column index. Use -1 for a table without row headers. */
  declare rowHeaderColumn: number
  /** Opts in to fixed layout with proportional widths and dividers, kept in local storage under this name. */
  declare columnStorage?: string

  declare private sort?: Sort
  private horizontalScroll = 0
  private headerOffset = 0
  private headerStyle?: CSSStyleDeclaration
  private resizeObserver?: ResizeObserver
  private readonly widthSheet = new CSSStyleSheet()
  private readonly chosenWidths = new Map<number, number>()
  private proportions: number[] = []
  declare private restoredProportions: boolean

  constructor() {
    super()
    this.label = 'Results'
    this.hideCaption = false
    this.columns = []
    this.rows = []
    this.rowHeaderColumn = -1
    this.restoredProportions = false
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
    super.disconnectedCallback()
  }

  private watchHeader() {
    const root = this.shadowRoot!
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

    const table = root.querySelector('table')!
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver ??= new ResizeObserver(this.pinHeader)
      this.resizeObserver.observe(table)
      this.resizeObserver.observe(table.caption!)
      this.resizeObserver.observe(table.tHead!)
    }
    viewport.addEventListener('scroll', this.pinHeader, { passive: true })
    viewport.addEventListener('resize', this.pinHeader)
    this.pinHeader()
  }

  private readonly pinHeader = () => {
    const table = this.renderRoot.querySelector('table')!
    const bounds = table.getBoundingClientRect()
    const start = this.hideCaption
      ? bounds.top
      : table.caption!.getBoundingClientRect().bottom
    const end = bounds.bottom - table.tHead!.getBoundingClientRect().height
    const offset = Math.max(0, Math.min(-start, end - start))
    if (offset === this.headerOffset) {
      return
    }
    this.headerOffset = offset
    this.headerStyle!.setProperty('--header-offset', `${offset}px`)
  }

  private rememberScroll(event: Event) {
    this.horizontalScroll = (event.currentTarget as HTMLDivElement).scrollLeft
  }

  private revealFocus(event: FocusEvent) {
    const path = event.composedPath()
    const target = path[0] as Element
    const table = this.renderRoot.querySelector('table')!
    if (
      !(
        target.matches(':focus-visible') &&
        Array.from(table.tBodies).some((body) => path.includes(body))
      )
    ) {
      return
    }
    const { top, bottom } = target.getBoundingClientRect()
    const header = table.tHead!.getBoundingClientRect()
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
    const content = row.cells[index]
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

  private sortDirection(column: DataTableColumn<Row>, index: number) {
    if (column.compare && this.sort) {
      return this.sort.index === index ? this.sort.direction : undefined
    }
    return column.sorted
  }

  private sortBy(column: DataTableColumn<Row>, index: number) {
    const current = this.sortDirection(column, index)
    const direction = current === 'ascending' ? 'descending' : 'ascending'
    this.sort = { index, direction }
  }

  protected override willUpdate() {
    const rules = this.columnStorage
      ? this.proportionRules()
      : this.columns.flatMap((column, index) =>
          typeof column === 'string' || !column.width
            ? []
            : [widthRule(index, column.width, this.chosenWidths.get(index))],
        )
    this.widthSheet.replaceSync(rules.join('\n'))
  }

  private proportionRules() {
    if (this.proportions.length !== this.columns.length) {
      const stored = storedColumnProportions(
        this.columnStorage!,
        this.columns.length,
      )
      this.restoredProportions = stored !== undefined
      this.proportions = stored ?? this.defaultProportions()
    }
    return this.proportions.map(
      (part, index) =>
        `.column-${index} { inline-size: ${(part * 100).toFixed(4)}% }`,
    )
  }

  private defaultProportions() {
    const shares = this.columns.map((column) =>
      typeof column === 'string' ? undefined : column.width?.share,
    )
    const total = shares.reduce<number>((sum, share) => sum + (share ?? 0), 0)
    const declared =
      shares.every((share): share is number => share !== undefined) &&
      Math.abs(total - 100) < 1
    return declared
      ? shares.map((share) => share! / total)
      : this.columns.map(() => 1 / this.columns.length)
  }

  private tableWidth() {
    return (
      this.renderRoot.querySelector('table')?.getBoundingClientRect().width ?? 0
    )
  }

  private minimumShare() {
    const width = this.tableWidth()
    return width > 0
      ? Math.min(minimumColumnWidth / width, 1 / this.proportions.length)
      : 0
  }

  protected override updated() {
    if (this.columnStorage) {
      this.discardStoredBelowMinimum()
      return
    }
    for (const handle of this.renderRoot.querySelectorAll<HTMLElement>(
      '.resize-handle',
    )) {
      handle.setAttribute(
        'aria-valuenow',
        String(Math.round(headerWidth(handle))),
      )
    }
  }

  private discardStoredBelowMinimum() {
    const minimum = this.minimumShare()
    if (
      this.restoredProportions &&
      minimum > 0 &&
      this.proportions.some((part) => part < minimum - 0.001)
    ) {
      this.proportions = this.defaultProportions()
      this.restoredProportions = false
      this.requestUpdate()
    }
  }

  private moveBoundary(index: number, delta: number, base: number[]) {
    const minimum = this.minimumShare()
    const left = base[index]!
    const right = base[index + 1]!
    const moved = Math.max(
      Math.min(0, minimum - left),
      Math.min(Math.max(0, right - minimum), delta),
    )
    const next = [...base]
    next[index] = left + moved
    next[index + 1] = right - moved
    this.proportions = next
    this.requestUpdate()
  }

  private startBoundaryDrag(event: PointerEvent, index: number) {
    const divider = event.currentTarget as HTMLElement
    const sign = isRightToLeft(divider) ? -1 : 1
    const start = event.clientX
    const base = this.proportions
    const width = Math.max(this.tableWidth(), 1)
    event.preventDefault()
    divider.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) =>
      this.moveBoundary(index, (sign * (next.clientX - start)) / width, base)
    const stop = () => {
      divider.removeEventListener('pointermove', move)
      divider.removeEventListener('pointerup', stop)
      divider.removeEventListener('pointercancel', stop)
      storeColumnProportions(this.columnStorage!, this.proportions)
    }
    divider.addEventListener('pointermove', move)
    divider.addEventListener('pointerup', stop)
    divider.addEventListener('pointercancel', stop)
  }

  private moveBoundaryByKey(event: KeyboardEvent, index: number) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return
    }
    const toward = event.key === 'ArrowRight' ? 1 : -1
    const sign = isRightToLeft(event.currentTarget as Element)
      ? -toward
      : toward
    event.preventDefault()
    this.moveBoundary(
      index,
      (sign * resizeStep) / Math.max(this.tableWidth(), 1),
      this.proportions,
    )
    storeColumnProportions(this.columnStorage!, this.proportions)
  }

  private divider(columns: readonly { label: string }[], index: number) {
    const next = columns[index + 1]
    if (!next) {
      return nothing
    }
    const minimum = this.minimumShare()
    const [left, right] = [
      this.proportions[index]!,
      this.proportions[index + 1]!,
    ]
    const percent = (share: number) => String(Math.round(share * 100))
    return html`<span class="divider" role="separator" tabindex="0"
      aria-orientation="vertical"
      aria-label=${`Resize boundary between ${columns[index]!.label} and ${next.label}`}
      aria-valuenow=${percent(left)} aria-valuemin=${percent(minimum)}
      aria-valuemax=${percent(left + right - minimum)}
      @pointerdown=${(event: PointerEvent) => this.startBoundaryDrag(event, index)}
      @keydown=${(event: KeyboardEvent) => this.moveBoundaryByKey(event, index)}></span>`
  }

  private resizeTo(index: number, width: number) {
    this.chosenWidths.set(index, Math.max(0, Math.round(width)))
    this.requestUpdate()
  }

  private startResize(event: PointerEvent, index: number) {
    const handle = event.currentTarget as HTMLElement
    const sign = isRightToLeft(handle) ? -1 : 1
    const start = event.clientX
    const base = headerWidth(handle)
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) =>
      this.resizeTo(index, base + sign * (next.clientX - start))
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  private resizeByKey(event: KeyboardEvent, index: number) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return
    }
    const handle = event.currentTarget as HTMLElement
    const toward = event.key === 'ArrowRight' ? 1 : -1
    const sign = isRightToLeft(handle) ? -toward : toward
    event.preventDefault()
    this.resizeTo(index, headerWidth(handle) + sign * resizeStep)
  }

  private resizeHandle(column: DataTableColumn<Row>, index: number) {
    return column.width
      ? html`<span class="resize-handle" role="separator" tabindex="0"
          aria-orientation="vertical" aria-label=${`Resize ${column.label} column`}
          aria-valuenow="0"
          @pointerdown=${(event: PointerEvent) => this.startResize(event, index)}
          @keydown=${(event: KeyboardEvent) => this.resizeByKey(event, index)}></span>`
      : nothing
  }

  override render() {
    const columns = this.columns.map((column) =>
      typeof column === 'string' ? { label: column } : column,
    )
    const compare = this.sort && columns[this.sort.index]?.compare
    const order = this.sort?.direction === 'descending' ? -1 : 1
    const proportional = Boolean(this.columnStorage)
    const rows = (items: readonly Row[]) =>
      repeat(
        compare
          ? [...items].sort((left, right) => order * compare(left, right))
          : items,
        (row) => row.key,
        (row) =>
          html`<tr class=${row.muted ? 'muted' : nothing}>${columns.map(
            (column, index) => {
              const { part } = column
              const classes = cellClass(column, index, proportional)
              return index === this.rowHeaderColumn
                ? html`<th scope="row" class=${classes} part=${part ?? nothing}>${this.cell(row, column, index)}</th>`
                : html`<td class=${classes} part=${part ?? nothing}>${this.cell(row, column, index)}</td>`
            },
          )}</tr>`,
      )
    return html`
      <div class="scroll" role="region" aria-labelledby="caption" tabindex="0"
        @scroll=${this.rememberScroll} @focusin=${this.revealFocus}>
        <table class=${proportional ? 'fixed' : nothing}>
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
                  <th scope="col" class=${cellClass(column, index, proportional)} part=${part ?? nothing}
                    aria-sort=${direction ?? nothing}>${
                      proportional
                        ? html`<div class="header-label">${content}</div>${this.divider(columns, index)}`
                        : html`${content}${this.resizeHandle(column, index)}`
                    }</th>`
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
                <tr><th scope="rowgroup" colspan=${columns.length}><div part="group-heading">${group.heading}</div></th></tr>
                ${rows(group.rows)}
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
