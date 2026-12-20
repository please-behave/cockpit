import { afterEach, expect, test, vi } from 'vitest'
import { anchorOf, glossary } from '../glossary'
import { compareText } from '../repository-health'
import './glossary'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const text = (element: Element) =>
  element.textContent?.trim().replace(/\s+/gu, ' ')

async function open(address: string) {
  window.history.replaceState(null, '', address)
  const scrolled: Element[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  const view = document.createElement('pb-glossary')
  document.body.append(view)
  await (view as HTMLElement & { updateComplete: Promise<unknown> })
    .updateComplete
  return { root: view.shadowRoot!, view, scrolled }
}

const terms = (root: ShadowRoot) =>
  [...root.querySelectorAll('dl dt')].map((term) => text(term)!)

// @verifies REQ-0064.
test('lists every entry by its display term in alphabetical order', async () => {
  const { root } = await open('/glossary')
  expect(text(root.querySelector('h1')!)).toBe('Glossary')
  expect(terms(root)).toEqual(
    glossary.map(({ term }) => term).toSorted(compareText),
  )
  const run = root.querySelector('[id="run"]')!.closest('div')!
  expect(run.querySelector('a')!.getAttribute('href')).toBe('#run')
  expect([...run.querySelectorAll('dd p')].map((line) => text(line))).toEqual([
    'Product term: attestation',
    glossary.find(({ term }) => term === 'Run')!.meaning,
  ])
  const renamed = glossary.find(({ previously }) => previously)!
  const entry = root
    .querySelector(`[id="${anchorOf(renamed.term)}"]`)!
    .closest('div')!
  expect(text(entry.querySelector('dd p')!)).toBe(
    `Previously in the cockpit: ${renamed.previously}`,
  )
  expect(root.querySelector('.marked')).toBeNull()
})

// @verifies REQ-0064.
test('narrows the entries to those holding every typed word and says when none does', async () => {
  const { root, view } = await open('/glossary')
  const input = root.querySelector<HTMLInputElement>('input[type="search"]')!
  expect(root.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(
    'Filter',
  )
  const type = async (value: string) => {
    input.value = value
    input.dispatchEvent(new InputEvent('input'))
    await (view as HTMLElement & { updateComplete: Promise<unknown> })
      .updateComplete
  }
  const status = () => text(root.querySelector('[role="status"]')!)

  await type('ATTESTATION record')
  expect(terms(root)).toEqual(['Run'])
  expect(status()).toBe('')

  await type('hook')
  expect(terms(root)).toEqual(
    glossary
      .filter((entry) => JSON.stringify(entry).toLowerCase().includes('hook'))
      .map(({ term }) => term)
      .toSorted(compareText),
  )

  await type('no such word')
  expect(terms(root)).toEqual([])
  expect(status()).toBe('No term matches the filter.')

  await type('')
  expect(terms(root)).toHaveLength(glossary.length)
})

// @verifies REQ-0064.
test('opens with the entry of the fragment in view, focused and marked', async () => {
  const { root, scrolled } = await open('/glossary#run')
  await vi.waitFor(() => expect(root.activeElement?.id).toBe('run'))
  const term = root.querySelector('[id="run"]')!
  expect(scrolled).toEqual([term.closest('div')])
  expect(root.querySelector('.marked dt')).toBe(term.closest('dt'))

  const target = anchorOf('Local reruns')
  window.history.pushState(null, '', `#${target}`)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  await vi.waitFor(() => expect(root.activeElement?.id).toBe(target))
  expect(root.querySelectorAll('.marked')).toHaveLength(1)
  expect(text(root.querySelector('.marked dt')!)).toBe('Local reruns')
})

// @verifies REQ-0064.
test('shows the whole list without a mark for an unknown fragment', async () => {
  const { root, scrolled } = await open('/glossary#no-such-term')
  await new Promise((resolve) => setTimeout(resolve))
  expect(terms(root)).toHaveLength(glossary.length)
  expect(root.querySelector('.marked')).toBeNull()
  expect(scrolled).toEqual([])
  expect(root.activeElement).toBe(root.querySelector('h1'))
})
