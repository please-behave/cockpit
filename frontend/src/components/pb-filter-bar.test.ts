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
  expect(input.labels?.[0]?.textContent).toBe('Filter')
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
    expect(bar.shadowRoot!.querySelector('button')?.ariaLabel).toBe(
      'Remove evidence: PASS',
    )
    press(input, 'Backspace')
    await bar.updateComplete
    expect(location.search).toBe('?preview=empty&evidence=')
    const reloaded = await mount(location.search)
    expect(reloaded.root.querySelector('button')).toBeNull()

    window.history.back()
    await vi.waitFor(() =>
      expect(bar.shadowRoot!.querySelector('button')?.ariaLabel).toBe(
        'Remove evidence: PASS',
      ),
    )
    expect(location.search).toBe('?preview=empty')
    window.history.forward()
    await vi.waitFor(() =>
      expect(location.search).toBe('?preview=empty&evidence='),
    )
    expect(bar.shadowRoot!.querySelector('button')).toBeNull()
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
