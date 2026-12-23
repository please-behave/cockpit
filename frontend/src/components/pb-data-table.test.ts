import { html } from 'lit'
import { afterEach, expect, test, vi } from 'vitest'
import { DataTable, type DataTableRow } from './pb-data-table'
import type { ColumnDivider } from './pb-column-divider'
import './pb-status-pill'

afterEach(() => document.body.replaceChildren())

const sized = (...labels: string[]) =>
  labels.map((label) => ({ label, share: 100 / labels.length }))

function named<Row extends DataTableRow = DataTableRow>() {
  const table = new DataTable<Row>()
  table.name = 'sample'
  return table
}

test('exposes a named table with column and optional row headers in a focusable scroller', async () => {
  const table = named()
  table.label = 'Reported checks'
  table.columns = sized('Status', 'Check', 'Details')
  table.rowHeaderColumn = 1
  table.rows = [
    {
      key: 'format',
      cells: [
        html`<pb-status-pill status="PASS"></pb-status-pill>`,
        'Format',
        html`<a href="/attestations">View evidence</a>`,
      ],
    },
  ]
  document.body.append(table)
  await table.updateComplete

  const root = table.shadowRoot!
  const caption = root.querySelector('table caption')!
  const scroller = root.querySelector<HTMLElement>('[role="region"]')!
  expect(caption.textContent).toBe('Reported checks')
  expect(scroller.getAttribute('aria-labelledby')).toBe(caption.id)
  expect(scroller.tabIndex).toBe(0)
  scroller.focus()
  expect(root.activeElement).toBe(scroller)
  expect(DataTable.styles.cssText).toMatch(/overflow-x:\s*auto/u)
  expect(
    [...root.querySelectorAll('thead th[scope="col"]')].map(
      (cell) => cell.textContent,
    ),
  ).toEqual(['Status', 'Check', 'Details'])
  expect(root.querySelector('tbody th[scope="row"]')?.textContent).toBe(
    'Format',
  )
  expect(DataTable.styles.cssText).toMatch(
    /thead th, th\[scope='rowgroup'\]\s*\{\s*font-weight: var\(--weight-semibold\)/u,
  )
  expect(DataTable.styles.cssText).toMatch(
    /tbody th\[scope='row'\]\s*\{\s*font-weight: normal/u,
  )
  expect(root.querySelector('tbody td pb-status-pill')).not.toBeNull()
  expect(root.querySelector('tbody td a')?.getAttribute('href')).toBe(
    '/attestations',
  )

  expect(caption.classList.contains('assistive')).toBe(false)
  table.hideCaption = true
  table.rowHeaderColumn = -1
  await table.updateComplete
  expect(caption.classList.contains('assistive')).toBe(true)
  expect(caption.textContent).toBe('Reported checks')
  expect(root.querySelector('table')?.caption).toBe(caption)
  expect(scroller.getAttribute('aria-labelledby')).toBe(caption.id)
  expect(root.querySelector('tbody th')).toBeNull()
  expect(root.querySelectorAll('tbody td')).toHaveLength(3)
})

// @verifies REQ-0018.
test('pins the original column headers to the page viewport within the table bounds', async () => {
  const component = named()
  component.columns = sized('Name')
  document.body.append(component)
  await component.updateComplete

  const root = component.shadowRoot!
  const table = root.querySelector('table')!
  const header = table.tHead!
  const caption = vi.spyOn(table.caption!, 'getBoundingClientRect')
  const bounds = vi.spyOn(table, 'getBoundingClientRect')
  vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ height: 40 }),
  )
  const rule = root.adoptedStyleSheets.at(-1)!.cssRules[0] as CSSStyleRule

  function pageScroll(start: number, end: number) {
    caption.mockReturnValue(DOMRect.fromRect({ y: start }))
    bounds.mockReturnValue(DOMRect.fromRect({ y: start, height: end - start }))
    window.dispatchEvent(new Event('scroll'))
    return rule.style.getPropertyValue('--header-offset')
  }

  expect(pageScroll(-90, 210)).toBe('90px')
  expect(pageScroll(-275, 25)).toBe('260px')
  expect(pageScroll(15, 315)).toBe('0px')
  expect(header.hasAttribute('style')).toBe(false)
})

test('retains rows by key through reordering, updates, insertion and removal', async () => {
  const table = named()
  table.columns = sized('Name')
  document.body.append(table)
  await table.updateComplete

  const body = table.shadowRoot!.querySelector('tbody')!
  expect(body.rows).toHaveLength(0)
  table.rows = [
    { key: 'one', cells: ['One'] },
    { key: 'two', cells: ['Two'] },
    { key: 'three', cells: ['Three'] },
  ]
  await table.updateComplete
  const [one, two] = Array.from(body.rows)

  table.rows = [
    { key: 'two', cells: ['Updated two'] },
    { key: 'four', cells: ['Four'] },
    { key: 'one', cells: ['One'] },
  ]
  await table.updateComplete
  expect(body.rows).toHaveLength(3)
  expect(body.rows[0]).toBe(two)
  expect(body.rows[0]!.cells[0]!.textContent).toBe('Updated two')
  expect(body.rows[1]!.cells[0]!.textContent).toBe('Four')
  expect(body.rows[2]).toBe(one)
})

// @verifies REQ-0018.
test('truncates by default, lets declared columns wrap and gives each column its width class', async () => {
  const table = named()
  table.columns = [
    { label: 'Rule', share: 50 },
    { label: 'Kind', share: 20, overflow: 'truncate' },
    { label: 'Notes', share: 30, overflow: 'wrap' },
  ]
  table.rowHeaderColumn = 0
  table.rows = [
    { key: 'one', cells: ['A very long rule', 'check', 'Wraps\nhere'] },
  ]
  document.body.append(table)
  await table.updateComplete

  const root = table.shadowRoot!
  expect(
    [...root.querySelectorAll('thead th')].map((cell) => cell.className),
  ).toEqual(['column-0 truncate', 'column-1 truncate', 'column-2 wrap'])
  const row = root.querySelector('tbody tr')!
  expect(Array.from(row.children).map((cell) => cell.className)).toEqual([
    'column-0 truncate',
    'column-1 truncate',
    'column-2 wrap',
  ])
  expect(row.querySelector('th')?.getAttribute('scope')).toBe('row')
  expect(row.querySelector('td.wrap .plain')?.textContent).toBe('Wraps\nhere')
  const css = DataTable.styles.cssText
  expect(css).toMatch(/\.truncate\s*\{[^}]*white-space:\s*nowrap/u)
  expect(css).toMatch(/\.truncate\s*\{[^}]*text-overflow:\s*ellipsis/u)
  expect(css).toMatch(/\.plain\s*\{\s*white-space:\s*pre-wrap/u)
})

// @verifies REQ-0018.
test('sorts opt-in columns stably within each group and keeps focus on the header button', async () => {
  const table = named<{ key: string; cells: string[]; rank: number }>()
  table.columns = [
    {
      label: 'Name',
      share: 40,
      compare: (a, b) => a.cells[0]!.localeCompare(b.cells[0]!),
    },
    { label: 'Rank', share: 30, compare: (a, b) => a.rank - b.rank },
    { label: 'Notes', share: 30 },
  ]
  const original = [
    { key: 'first-tie', cells: ['Zulu', '2', 'First'], rank: 2 },
    { key: 'low', cells: ['Alpha', '1', ''], rank: 1 },
    { key: 'second-tie', cells: ['Beta', '2', 'Second'], rank: 2 },
  ]
  table.groups = [
    { key: 'first', heading: 'First group', rows: original },
    {
      key: 'second',
      heading: 'Second group',
      rows: [{ key: 'other', cells: ['Other', '0', ''], rank: 0 }],
    },
  ]
  document.body.append(table)
  await table.updateComplete

  const root = table.shadowRoot!
  const [name, rank, notes] = root.querySelectorAll('thead th')
  const names = () =>
    Array.from(
      root.querySelectorAll('tbody tr td:first-child'),
      (cell) => cell.textContent,
    )
  const sort = (button: HTMLButtonElement) => {
    button.click()
    return table.updateComplete
  }
  expect(notes!.querySelector('button')).toBeNull()
  expect(root.querySelector('[aria-sort]')).toBeNull()
  expect(names()).toEqual(['Zulu', 'Alpha', 'Beta', 'Other'])
  const rankButton = rank!.querySelector('button')!
  expect(rankButton.querySelector('pb-icon')?.getAttribute('name')).toBe('sort')
  rankButton.focus()

  await sort(rankButton)
  expect(rank!.getAttribute('aria-sort')).toBe('ascending')
  expect(rankButton.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'sort-ascending',
  )
  expect(root.activeElement).toBe(rankButton)
  expect(names()).toEqual(['Alpha', 'Zulu', 'Beta', 'Other'])

  await sort(rankButton)
  expect(rank!.getAttribute('aria-sort')).toBe('descending')
  expect(rankButton.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'sort-descending',
  )
  expect(root.activeElement).toBe(rankButton)
  expect(names()).toEqual(['Zulu', 'Beta', 'Alpha', 'Other'])

  await sort(name!.querySelector('button')!)
  expect(name!.getAttribute('aria-sort')).toBe('ascending')
  expect(rank!.hasAttribute('aria-sort')).toBe(false)
  expect(rankButton.querySelector('pb-icon')?.getAttribute('name')).toBe('sort')
  expect(notes!.hasAttribute('aria-sort')).toBe(false)
  expect(names()).toEqual(['Alpha', 'Beta', 'Zulu', 'Other'])
  expect(original.map((row) => row.key)).toEqual([
    'first-tie',
    'low',
    'second-tie',
  ])
})

// @verifies REQ-0018. A view may keep the order of a complete list in the address.
test('sorts by an order the view keeps and announces a header activation instead of sorting', async () => {
  const table = named<{ key: string; cells: string[]; rank: number }>()
  table.addressedOrder = true
  table.columns = [
    {
      key: 'name',
      label: 'Name',
      share: 50,
      compare: (a, b) => a.cells[0]!.localeCompare(b.cells[0]!),
    },
    {
      key: 'rank',
      label: 'Rank',
      share: 50,
      compare: (a, b) => a.rank - b.rank,
      sorted: 'descending',
    },
  ]
  table.rows = [
    { key: 'b', cells: ['Beta', '1'], rank: 1 },
    { key: 'a', cells: ['Alpha', '3'], rank: 3 },
    { key: 'c', cells: ['Gamma', '2'], rank: 2 },
  ]
  const orders: unknown[] = []
  table.addEventListener('order-change', (event) =>
    orders.push((event as CustomEvent).detail),
  )
  document.body.append(table)
  await table.updateComplete
  const root = table.shadowRoot!
  const names = () =>
    Array.from(root.querySelectorAll('tbody td:first-child'), (cell) =>
      cell.textContent?.trim(),
    )
  const [name, rank] = root.querySelectorAll('thead th')
  expect(names()).toEqual(['Beta', 'Alpha', 'Gamma'])
  expect(rank!.getAttribute('aria-sort')).toBe('descending')

  rank!.querySelector('button')!.click()
  name!.querySelector('button')!.click()
  await table.updateComplete
  expect(orders).toEqual([
    { key: 'rank', direction: 'ascending' },
    { key: 'name', direction: 'ascending' },
  ])
  expect(names()).toEqual(['Beta', 'Alpha', 'Gamma'])

  table.order = { key: 'name', direction: 'descending' }
  await table.updateComplete
  expect(names()).toEqual(['Gamma', 'Beta', 'Alpha'])
  expect(name!.getAttribute('aria-sort')).toBe('descending')
  expect(rank!.hasAttribute('aria-sort')).toBe(false)
  name!.querySelector('button')!.click()
  expect(orders.at(-1)).toEqual({ key: 'name', direction: 'ascending' })

  table.order = { key: 'unknown', direction: 'ascending' }
  await table.updateComplete
  expect(names()).toEqual(['Beta', 'Alpha', 'Gamma'])
  expect(rank!.getAttribute('aria-sort')).toBe('descending')
})

function proportionalTable() {
  const table = named()
  table.columns = [
    { label: 'Name', share: 50 },
    { label: 'Kind', share: 30 },
    { label: 'Notes', share: 20 },
  ]
  table.rows = [{ key: 'a', cells: ['A', 'B', 'C'] }]
  return table
}

const proportionRules = (table: DataTable) =>
  table
    .shadowRoot!.adoptedStyleSheets.flatMap((sheet) =>
      [...sheet.cssRules].map((rule) => rule.cssText),
    )
    .join('\n')

const dividersOf = (table: DataTable) =>
  table.shadowRoot!.querySelectorAll<ColumnDivider>('pb-column-divider')

// @verifies REQ-0018.
test('offers a divider on every boundary between neighbouring columns and keeps them proportional', async () => {
  window.localStorage.clear()
  const table = proportionalTable()
  document.body.append(table)
  await table.updateComplete

  const dividers = dividersOf(table)
  expect(dividers).toHaveLength(2)
  await Promise.all([...dividers].map((divider) => divider.updateComplete))
  expect(dividers[0]!.getAttribute('role')).toBe('separator')
  expect(dividers[0]!.getAttribute('aria-label')).toBe(
    'Resize boundary between Name and Kind',
  )
  expect(dividers[1]!.getAttribute('aria-label')).toBe(
    'Resize boundary between Kind and Notes',
  )
  expect(dividers[0]!.getAttribute('aria-valuenow')).toBe('50')
  expect(proportionRules(table)).toMatch(/column-0 \{ inline-size: 50%/u)
})

// @verifies REQ-0018.
test('moves one boundary by pointer and key without changing the table width and stores the result', async () => {
  window.localStorage.clear()
  const table = proportionalTable()
  document.body.append(table)
  await table.updateComplete
  vi.spyOn(
    table.shadowRoot!.querySelector('table')!,
    'getBoundingClientRect',
  ).mockReturnValue({ width: 1000 } as DOMRect)
  const divider = dividersOf(table)[0]!
  divider.setPointerCapture = vi.fn()

  divider.dispatchEvent(
    new PointerEvent('pointerdown', { clientX: 100, cancelable: true }),
  )
  divider.dispatchEvent(new PointerEvent('pointermove', { clientX: 150 }))
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-0 \{ inline-size: 55%/u)
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 25%/u)
  expect(proportionRules(table)).toMatch(/column-2 \{ inline-size: 20%/u)

  divider.dispatchEvent(new PointerEvent('pointermove', { clientX: 900 }))
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 9\.6%/u)
  divider.dispatchEvent(new PointerEvent('pointerup', { clientX: 900 }))
  expect(
    JSON.parse(window.localStorage.getItem('cockpit-columns-sample')!),
  ).toHaveLength(3)

  divider.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }),
  )
  await table.updateComplete
  await divider.updateComplete
  expect(divider.getAttribute('aria-valuenow')).toBe('69')
  const stored = JSON.parse(
    window.localStorage.getItem('cockpit-columns-sample')!,
  )
  expect(
    stored.reduce((sum: number, part: number) => sum + part, 0),
  ).toBeCloseTo(1)
  vi.restoreAllMocks()
})

// @verifies REQ-0018.
test('restores stored proportions and ignores inconsistent ones', async () => {
  window.localStorage.setItem('cockpit-columns-sample', '[0.2,0.3,0.5]')
  const restored = proportionalTable()
  document.body.append(restored)
  await restored.updateComplete
  expect(proportionRules(restored)).toMatch(/column-0 \{ inline-size: 20%/u)

  window.localStorage.setItem('cockpit-columns-sample', '[0.2,0.3]')
  const fallback = proportionalTable()
  document.body.append(fallback)
  await fallback.updateComplete
  expect(proportionRules(fallback)).toMatch(/column-0 \{ inline-size: 50%/u)
  window.localStorage.clear()
})

// @verifies REQ-0018.
test('keeps the proportions per name and falls back to equal shares when the declared ones do not add up', async () => {
  window.localStorage.setItem('cockpit-columns-other', '[0.1,0.1,0.8]')
  const other = proportionalTable()
  other.name = 'other'
  document.body.append(other)
  await other.updateComplete
  expect(proportionRules(other)).toMatch(/column-2 \{ inline-size: 80%/u)

  const uneven = proportionalTable()
  uneven.columns = [
    { label: 'Name', share: 10 },
    { label: 'Kind', share: 10 },
  ]
  document.body.append(uneven)
  await uneven.updateComplete
  expect(proportionRules(uneven)).toMatch(/column-0 \{ inline-size: 50%/u)
  window.localStorage.clear()
})

function wrappingTable() {
  const table = named()
  table.columns = [
    { label: 'Name', share: 50 },
    { label: 'Source', share: 30, overflow: 'wrap' },
    { label: 'Notes', share: 20 },
  ]
  table.rows = [{ key: 'a', cells: ['A', 'B', 'C'] }]
  return table
}

// @verifies REQ-0018.
test('stops a divider at about twelve characters for a wrapping column and at about nine for a truncating one', async () => {
  window.localStorage.clear()
  const table = wrappingTable()
  document.body.append(table)
  await table.updateComplete
  vi.spyOn(
    table.shadowRoot!.querySelector('table')!,
    'getBoundingClientRect',
  ).mockReturnValue({ width: 1000 } as DOMRect)
  const [first, second] = [...dividersOf(table)]
  first!.setPointerCapture = vi.fn()
  second!.setPointerCapture = vi.fn()

  first!.dispatchEvent(
    new PointerEvent('pointerdown', { clientX: 500, cancelable: true }),
  )
  first!.dispatchEvent(new PointerEvent('pointermove', { clientX: 900 }))
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 12%/u)
  first!.dispatchEvent(new PointerEvent('pointerup', { clientX: 900 }))

  second!.dispatchEvent(
    new PointerEvent('pointerdown', { clientX: 900, cancelable: true }),
  )
  second!.dispatchEvent(new PointerEvent('pointermove', { clientX: 1500 }))
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-2 \{ inline-size: 9\.6%/u)
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 22\.4%/u)
  vi.restoreAllMocks()
  window.localStorage.clear()
})

// @verifies REQ-0018.
test('stops a divider where a column that holds a date in full keeps that date on one line', async () => {
  window.localStorage.clear()
  const table = named()
  table.columns = [
    { label: 'Name', share: 50 },
    { label: 'Required since', share: 30, holds: 'date' },
    { label: 'Notes', share: 20, overflow: 'wrap', holds: 'date' },
  ]
  table.rows = [{ key: 'a', cells: ['A', '30 September 2026', 'C'] }]
  document.body.append(table)
  await table.updateComplete
  vi.spyOn(
    table.shadowRoot!.querySelector('table')!,
    'getBoundingClientRect',
  ).mockReturnValue({ width: 1000 } as DOMRect)
  const [first] = [...dividersOf(table)]
  first!.setPointerCapture = vi.fn()

  first!.dispatchEvent(
    new PointerEvent('pointerdown', { clientX: 500, cancelable: true }),
  )
  first!.dispatchEvent(new PointerEvent('pointermove', { clientX: 900 }))
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 16%/u)
  first!.dispatchEvent(new PointerEvent('pointerup', { clientX: 900 }))
  vi.restoreAllMocks()
  window.localStorage.clear()
})

// @verifies REQ-0018.
test('falls back to the defaults when stored proportions undercut the minimum of a wrapping column', async () => {
  window.localStorage.setItem('cockpit-columns-sample', '[0.6,0.05,0.35]')
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 1000,
  } as DOMRect)
  const table = wrappingTable()
  document.body.append(table)
  await table.updateComplete
  await table.updateComplete
  expect(proportionRules(table)).toMatch(/column-1 \{ inline-size: 30%/u)
  vi.restoreAllMocks()
  window.localStorage.clear()
})

// @verifies REQ-0018.
test('derives each minimum from what the column holds and scrolls inside its region, saying so, where they do not fit', async () => {
  const observers: (() => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        observers.push(callback)
      }
      observe() {}
      disconnect() {}
    },
  )
  window.localStorage.clear()
  const table = named()
  table.columns = [
    { label: 'Name', share: 20 },
    { label: 'Repository', share: 10, holds: 'repository' },
    { label: 'Since', share: 20, holds: 'date' },
    { label: 'Runs', share: 10, holds: 'number' },
    { label: 'Result', share: 15, holds: 'status' },
    { label: 'Commit', share: 10, holds: 'identifier' },
    { label: 'Notes', share: 15, overflow: 'wrap' },
  ]
  table.rows = [
    {
      key: 'a',
      cells: [
        'A',
        'acme/widget',
        '30 September 2026',
        '12',
        'PASS',
        'abcdef0',
        'Note',
      ],
    },
  ]
  document.body.append(table)
  await table.updateComplete
  const region = table.shadowRoot!.querySelector<HTMLElement>('.scroll')!
  const resize = (width: number) => {
    Object.defineProperty(region, 'clientWidth', {
      value: width,
      configurable: true,
    })
    for (const observe of observers) {
      observe()
    }
  }

  resize(320)
  await vi.waitFor(() =>
    expect(proportionRules(table)).toContain('--table-minimum-width: 816px'),
  )
  expect(region.getAttribute('aria-labelledby')).toBe('caption scroll-note')
  expect(table.shadowRoot!.getElementById('scroll-note')?.textContent).toBe(
    'scrolls sideways',
  )
  expect(region.tabIndex).toBe(0)

  resize(1000)
  await vi.waitFor(() =>
    expect(region.getAttribute('aria-labelledby')).toBe('caption'),
  )
  expect(proportionRules(table)).toContain('--table-minimum-width: 0px')
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

// @verifies REQ-0018.
test('widens a column to the longest word of its header, which wraps instead of being cut off', async () => {
  const table = named()
  const minimum = async (label: string) => {
    table.columns = [{ label, share: 100, holds: 'number' }]
    await table.updateComplete
    return Number(
      table.shadowRoot!.querySelector<HTMLElement>('th')!.dataset.minimum,
    )
  }
  document.body.append(table)
  expect(await minimum('Runs')).toBe(64)
  const word = await minimum('repositories')
  expect(word).toBeGreaterThan(64)
  expect(await minimum('Required of repositories')).toBe(word)
  const css = DataTable.styles.cssText
  expect(css).not.toMatch(/\.header-label\s*\{[^}]*(?:nowrap|ellipsis)/u)
})
