import { afterEach, expect, test, vi } from 'vitest'
import { Router } from '../views/router'
import {
  type FilterChange,
  type FilterField,
  readFilters,
} from './filter-state'
import { FilterBar } from './pb-filter-bar'

const fields: FilterField[] = [
  { key: 'kind', fixed: ['check', 'review'] },
  { key: 'target', values: ['test', 'Shared environment', 'A "quoted" path'] },
  { key: 'evidence', fixed: ['PASS', 'No evidence'], preset: ['PASS'] },
]

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
})

async function mount(search = '') {
  const bar = new FilterBar()
  bar.fields = fields
  bar.search = search
  bar.addEventListener('filter-change', (event) => {
    bar.search = (event as CustomEvent<FilterChange>).detail.search
  })
  document.body.append(bar)
  await bar.updateComplete
  return {
    bar,
    root: bar.shadowRoot!,
    input: bar.shadowRoot!.querySelector('input')!,
  }
}

function edit(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input'))
}

function press(input: HTMLInputElement, key: string) {
  return input.dispatchEvent(
    new KeyboardEvent('keydown', { key, cancelable: true }),
  )
}

// @verifies REQ-0036.
test('suggests keys and then loaded values, with an active option for assistive technology', async () => {
  const { bar, input, root } = await mount('?preview=long')
  input.focus()
  await bar.updateComplete
  expect(input.getAttribute('aria-label')).toBe('Filter')
  expect(input.placeholder).toBe('Filter')
  expect(input.getAttribute('aria-expanded')).toBe('true')
  edit(input, 'MY search tar')
  await bar.updateComplete
  expect(root.querySelector('[role=option]')?.textContent).toBe('target:')
  press(input, 'ArrowDown')
  await bar.updateComplete
  expect(
    root.getElementById(input.getAttribute('aria-activedescendant')!)
      ?.textContent,
  ).toBe('target:')
  press(input, 'Enter')
  await bar.updateComplete
  expect(input.value).toBe('MY search target:')
  expect(
    [...root.querySelectorAll('[role=option]')].map(
      (option) => option.textContent,
    ),
  ).toContain('Shared environment')
  edit(input, 'MY search target:sha')
  press(input, 'ArrowDown')
  await bar.updateComplete
  press(input, 'Enter')
  await bar.updateComplete
  expect(readFilters(bar.search, fields)).toEqual({
    query: 'MY search',
    chips: [
      { key: 'evidence', value: 'PASS' },
      { key: 'target', value: 'Shared environment' },
    ],
  })
  expect(new URLSearchParams(bar.search).get('preview')).toBe('long')
  expect(input.value).toBe('MY search')
  expect(root.activeElement).toBe(input)
  expect(input.getAttribute('aria-expanded')).toBe('false')
})

// @verifies REQ-0036.
test('confirms complete tokens by space or Enter and removes chips by button or Backspace', async () => {
  const { bar, input, root } = await mount('?evidence=')
  edit(input, 'kind:check')
  expect(press(input, ' ')).toBe(false)
  await bar.updateComplete
  edit(input, 'kind:review')
  press(input, 'Enter')
  await bar.updateComplete

  edit(input, 'target:"A')
  expect(press(input, ' ')).toBe(true)
  edit(input, 'target:"A \\"quoted\\" path"')
  expect(press(input, ' ')).toBe(false)
  await bar.updateComplete
  const params = new URLSearchParams(bar.search)
  expect(params.getAll('kind')).toEqual(['check', 'review'])
  expect(params.getAll('target')).toEqual(['A "quoted" path'])
  expect(root.querySelector('.chip .muted')?.textContent).toBe('kind:')
  expect(root.querySelector('.chip .strong')?.textContent).toBe('check')

  press(input, 'Backspace')
  await bar.updateComplete
  expect(new URLSearchParams(bar.search).has('target')).toBe(false)
  const remove = root.querySelector<HTMLButtonElement>(
    'button[aria-label="Remove kind: check"]',
  )!
  remove.focus()
  remove.click()
  await bar.updateComplete
  expect(root.activeElement).toBe(input)
  expect(new URLSearchParams(bar.search).getAll('kind')).toEqual(['review'])
})

// @verifies REQ-0036.
test('honors fixed values, Escape and pointer selection', async () => {
  const { bar, input, root } = await mount()
  edit(input, 'kind:')
  await bar.updateComplete
  expect(
    [...root.querySelectorAll('[role=option]')].map(
      (option) => option.textContent,
    ),
  ).toEqual(['check', 'review'])
  press(input, 'ArrowUp')
  await bar.updateComplete
  expect(root.querySelector('[aria-selected=true]')?.textContent).toBe('review')
  press(input, 'Escape')
  await bar.updateComplete
  expect(input.getAttribute('aria-expanded')).toBe('false')
  edit(input, 'kind:invalid')
  expect(press(input, 'Enter')).toBe(true)
  edit(input, 'kind:rev')
  await bar.updateComplete
  root.querySelector<HTMLElement>('[role=option]')!.click()
  await bar.updateComplete
  expect(new URLSearchParams(bar.search).getAll('kind')).toEqual(['review'])
})

// @verifies REQ-0036.
test('records removal of a preset and restores the URL state on a new mount and history traversal', async () => {
  window.history.replaceState(null, '', '/rules?preview=empty')
  const bar = new FilterBar()
  bar.fields = fields
  const router = new Router(bar, () => {
    bar.search = location.search
  })
  bar.addEventListener('filter-change', (event) => {
    router.changeFilters((event as CustomEvent<FilterChange>).detail)
  })
  document.body.append(bar)
  router.connect()
  try {
    await bar.updateComplete
    const input = bar.shadowRoot!.querySelector('input')!
    expect(bar.shadowRoot!.querySelector('.chip button')?.ariaLabel).toBe(
      'Remove evidence: PASS',
    )
    press(input, 'Backspace')
    await bar.updateComplete
    expect(location.search).toBe('?preview=empty&evidence=')
    const reloaded = await mount(location.search)
    expect(reloaded.root.querySelector('.chip button')).toBeNull()

    window.history.back()
    await vi.waitFor(() =>
      expect(bar.shadowRoot!.querySelector('.chip button')?.ariaLabel).toBe(
        'Remove evidence: PASS',
      ),
    )
    expect(location.search).toBe('?preview=empty')
    window.history.forward()
    await vi.waitFor(() =>
      expect(location.search).toBe('?preview=empty&evidence='),
    )
    expect(bar.shadowRoot!.querySelector('.chip button')).toBeNull()
  } finally {
    router.disconnect()
  }
})

// @verifies REQ-0036.
test('stops offering a fixed key once every value is selected and reopens suggestions on click', async () => {
  const { bar, input, root } = await mount('?kind=check&kind=review')
  const options = () =>
    [...root.querySelectorAll('[role=option]')].map(
      (option) => option.textContent,
    )
  input.focus()
  edit(input, 'ki')
  await bar.updateComplete
  expect(options()).toEqual([])
  edit(input, 'ta')
  await bar.updateComplete
  expect(options()).toEqual(['target:'])
  press(input, 'Escape')
  await bar.updateComplete
  expect(input.getAttribute('aria-expanded')).toBe('false')
  input.click()
  await bar.updateComplete
  expect(input.getAttribute('aria-expanded')).toBe('true')
})

function lines(root: ShadowRoot) {
  return [...root.querySelectorAll('.keys li')].map((line) =>
    line.textContent?.replace(/\s+/gu, ' ').trim(),
  )
}

async function listing(definitions: FilterField[], search = '') {
  const mounted = await mount(search)
  mounted.bar.fields = definitions
  await mounted.bar.updateComplete
  return mounted
}

// @verifies REQ-0036.
test('lists one line for each definition in the declared order, closed by default', async () => {
  const { bar, input, root } = await listing(fields)
  const fold = root.querySelector<HTMLElement>('.keys')!
  const toggle = root.getElementById('filter-keys') as HTMLButtonElement
  expect(fold.hidden).toBe(true)
  expect(toggle.textContent).toBe('Filter keys')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(input.nextElementSibling).toBe(toggle)
  expect(input.getAttribute('aria-label')).toBe(input.placeholder)
  expect(input.placeholder).not.toBe('')
  toggle.click()
  await bar.updateComplete
  expect(fold.hidden).toBe(false)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(root.getElementById('filter-help')?.textContent).toContain(
    'Filter keys',
  )
  expect(input.getAttribute('aria-describedby')).toBe('filter-help')
  expect(lines(root).map((line) => line?.split(':')[0])).toEqual(
    fields.map(({ key }) => key),
  )
  expect(fold.querySelector('p')?.textContent).toBe(
    'Type a key, a colon and a value, as in kind:check. Put a value with spaces in double quotes. Text without a key searches the list.',
  )
})

// @verifies REQ-0036.
test('shows fixed values as typed with differing labels, the single value and the preset', async () => {
  const { root } = await listing([
    {
      key: 'result',
      fixed: ['FAIL', 'PASS', 'No evidence'],
      label: (value) => (value === 'FAIL' ? 'Failed' : value),
      max: 1,
      preset: ['PASS'],
    },
  ])
  expect(lines(root)).toEqual([
    'result: FAIL (Failed) · PASS · "No evidence" one at a time preset: PASS',
  ])
})

// @verifies REQ-0036.
test('shows ten loaded values, the number of further ones, and any value without a list or loaded value', async () => {
  const values = Array.from({ length: 12 }, (_, index) => `v${index}`)
  const { root } = await listing([
    { key: 'repository' },
    { key: 'sender', values: [] },
    { key: 'target', values },
  ])
  expect(lines(root)).toEqual([
    'repository: any value',
    'sender: any value',
    `target: ${values.slice(0, 10).join(' · ')} and 2 more from the loaded rows`,
  ])
  expect(root.querySelector('.keys code')?.textContent).toBe('target:v0')
})

// @verifies REQ-0036.
test('adds the chip of a listed value as choosing its suggestion does, as escaped text', async () => {
  const { bar, input, root } = await listing(fields)
  const changes: FilterChange[] = []
  bar.addEventListener('filter-change', (event) => {
    changes.push((event as CustomEvent<FilterChange>).detail)
  })
  edit(input, 'MY search kind:che')
  await bar.updateComplete
  root
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Filter by target: A \\"quoted\\" path"]',
    )!
    .click()
  await bar.updateComplete
  expect(changes.at(-1)).toEqual({ search: bar.search, history: 'push' })
  expect(readFilters(bar.search, fields)).toEqual({
    query: 'MY search',
    chips: [
      { key: 'evidence', value: 'PASS' },
      { key: 'target', value: 'A "quoted" path' },
    ],
  })
  expect(input.value).toBe('MY search')
  expect(root.activeElement).toBe(input)
  expect(input.getAttribute('aria-expanded')).toBe('false')

  bar.fields = [{ key: 'target', values: ['<img src=x>'] }]
  await bar.updateComplete
  expect(root.querySelector('img')).toBeNull()
  expect(root.querySelector('.keys button')?.textContent).toBe('"<img src=x>"')
})

// @verifies REQ-0036.
test('shows no fold without a filter definition', async () => {
  const { root } = await listing([])
  expect(root.querySelector('.keys, #filter-keys')).toBeNull()
  expect(root.getElementById('filter-help')?.textContent).not.toContain(
    'Filter keys',
  )
})
