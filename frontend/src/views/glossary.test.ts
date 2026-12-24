import { afterEach, expect, test, vi } from 'vitest'
import { anchorOf, glossary, notHeld, recordWorth } from '../glossary'
import { compareText } from '../repository-health'
import { readTimeZone } from '../time-zone'
import './glossary'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const text = (element: Element | ShadowRoot) =>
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

const section = (root: ShadowRoot, id = 'what-the-cockpit-does-not-hold') =>
  root.querySelector(`#${id}`)!.closest('section')!

// @verifies REQ-0064.
test('says below the entries what the cockpit does not hold, whatever the filter holds', async () => {
  const { root, view } = await open('/glossary')
  const input = root.querySelector<HTMLInputElement>('input[type="search"]')!
  input.value = 'no such word'
  input.dispatchEvent(new InputEvent('input'))
  await (view as HTMLElement & { updateComplete: Promise<unknown> })
    .updateComplete
  expect(terms(root)).toEqual([])
  const held = section(root)
  expect(text(held.querySelector('h2')!)).toBe('What the cockpit does not hold')
  expect(text(held.querySelector('p')!)).toBe(
    'The cockpit shows what was reported to the ledger. It does not hold:',
  )
  expect([...held.querySelectorAll('li')].map(text)).toEqual(notHeld.items)
  expect(notHeld.items).toHaveLength(6)
  expect(root.querySelector('dl')!.nextElementSibling).toBe(held)
})

// @verifies REQ-0064.
test('opens at the section of the fragment with the focus on its heading', async () => {
  const { root, scrolled } = await open(
    '/glossary#what-the-cockpit-does-not-hold',
  )
  await vi.waitFor(() =>
    expect(root.activeElement?.id).toBe('what-the-cockpit-does-not-hold'),
  )
  expect(scrolled).toEqual([root.activeElement])
  expect(root.querySelector('.marked')).toBeNull()
})

// @verifies REQ-0064.
test('says beside it what a record is worth, with an address of its own', async () => {
  const { root } = await open('/glossary#what-a-record-is-worth')
  await vi.waitFor(() =>
    expect(root.activeElement?.id).toBe('what-a-record-is-worth'),
  )
  const worth = section(root, 'what-a-record-is-worth')
  expect(section(root).nextElementSibling).toBe(worth)
  expect([...worth.querySelectorAll('li')].map(text)).toEqual(recordWorth.items)
  const said = text(worth)
  expect(said).toContain('No request to the ledger changes or deletes one')
  expect(said).toContain('No retention period applies')
  expect(said).toContain('Established:')
  expect(said).toContain('Self-asserted:')
})

// @verifies REQ-0084.
test('names the time zone of the calendar days', async () => {
  const { root } = await open('/glossary')
  expect(text(root)).toContain('Calendar days are days in the time zone UTC')
})

// @verifies REQ-0064.
test.each([
  ['4.22.0', '3.4.0', 'Cockpit 4.22.0 · Ledger 3.4.0'],
  ['4.22.0', undefined, 'Cockpit 4.22.0'],
  ['', '3.4.0', 'Ledger 3.4.0'],
  ['', undefined, undefined],
])(
  'ends with the known versions of cockpit %s and ledger %s',
  async (cockpit, ledger, line) => {
    vi.stubEnv('VITE_COCKPIT_VERSION', cockpit)
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        Response.json({ eligible: true, ledger_version: ledger }),
      ),
    )
    await readTimeZone(new AbortController().signal)
    const { root } = await open('/glossary')
    const versions = root.querySelector('#versions')
    expect(versions ? text(versions) : undefined).toBe(line)
  },
)
