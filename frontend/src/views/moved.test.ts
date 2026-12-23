// @verifies REQ-0081.
import { afterEach, expect, test, vi } from 'vitest'
import { respond } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import { routeFor } from './router'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(path: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const fixture = respond(target)!
      return Response.json(fixture.body, { status: fixture.status })
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app
}

test('lists every former address with a working link, the seven former reports and the two that nothing answers any more', async () => {
  const app = await open('/moved')
  const root = app.shadowRoot!.querySelector('pb-moved')!.shadowRoot!
  await vi.waitFor(() => expect(root.querySelector('#verdict')).not.toBeNull())
  expect(root.querySelector('h1')?.textContent).toBe('Where things moved')
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
  expect(rows.length).toBeGreaterThanOrEqual(20)
  const entries = [...root.querySelectorAll('dl > div')]
  expect(entries).toHaveLength(9)
  expect(entries.filter((entry) => !entry.querySelector('a'))).toHaveLength(2)
  expect(
    entries
      .filter((entry) => !entry.querySelector('a'))
      .map((entry) => entry.id),
  ).toEqual([
    'report-rule-numbers-of-a-repository',
    'report-local-checks-by-policy',
  ])
  const successors = [
    ...rows.map((row) => row.querySelector('a')),
    ...entries.map((entry) => entry.querySelector('a')),
  ].filter((link) => link !== null)
  expect(successors).toHaveLength(rows.length + 7)
  for (const link of successors) {
    const { pathname } = new URL(link.href)
    expect(routeFor(pathname).view, pathname).not.toBe('not-found')
  }
})

test('is reachable by its address and not linked from the footer', async () => {
  const app = await open('/glossary')
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!
  const footer = () =>
    [...shell.shadowRoot!.querySelectorAll('footer a')].map(
      (link) => new URL((link as HTMLAnchorElement).href).pathname,
    )
  await vi.waitFor(() => expect(footer()).toContain('/glossary'))
  expect(footer()).not.toContain('/moved')
  expect(routeFor('/moved').view).toBe('moved')
})

function recordScrolls() {
  const scrolled: { id: string; shown: boolean }[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) {
    const host = (this.getRootNode() as ShadowRoot).host
    scrolled.push({ id: this.id, shown: host?.assignedSlot != null })
  }
  return {
    scrolled,
    restore: () => {
      Element.prototype.scrollIntoView = original
    },
  }
}

test.each([
  ['/reports/violations?owner=acme', 'report-violations'],
  [
    '/reports/hook-coverage?rule_set_source=s&rule_set_path=p&rule_set_id=i',
    'report-local-checks-by-policy',
  ],
  ['/reports/point-in-time?date=2026-01-01', 'report-point-in-time'],
])(
  'brings the entry that the redirect of %s names into view once the page shows it',
  async (path, id) => {
    const { scrolled, restore } = recordScrolls()
    try {
      await open(path)
      expect(window.location.hash).toBe(`#${id}`)
      await vi.waitFor(() =>
        expect(scrolled.map((entry) => entry.id)).toContain(id),
      )
      expect(scrolled.find((entry) => entry.id === id)?.shown).toBe(true)
    } finally {
      restore()
    }
  },
)

test('brings every entry of a former report into view when the address names it', async () => {
  const listed = await open('/moved')
  const ids = [
    ...listed
      .shadowRoot!.querySelector('pb-moved')!
      .shadowRoot!.querySelectorAll('dl > div[id]'),
  ].map((entry) => entry.id)
  expect(ids).toHaveLength(9)
  for (const id of ids) {
    document.body.replaceChildren()
    const { scrolled, restore } = recordScrolls()
    try {
      await open(`/moved#${id}`)
      await vi.waitFor(() =>
        expect(scrolled.map((entry) => entry.id)).toContain(id),
      )
      expect(scrolled.find((entry) => entry.id === id)?.shown).toBe(true)
    } finally {
      restore()
    }
  }
})

test('keeps the entry in view while the page still grows and lets go once the viewer scrolls', async () => {
  const resized = new Set<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: (entries: []) => void) {}
      observe(target: Element) {
        if (target.localName === 'pb-moved') {
          resized.add(this.grow)
        }
      }
      unobserve() {}
      disconnect() {
        resized.delete(this.grow)
      }
      private readonly grow = () => this.callback([])
    },
  )
  const { scrolled, restore } = recordScrolls()
  try {
    await open('/moved#report-violations')
    await vi.waitFor(() => expect(scrolled).toHaveLength(1))
    for (const grow of [...resized]) {
      grow()
    }
    expect(scrolled.map((entry) => entry.id)).toEqual([
      'report-violations',
      'report-violations',
    ])
    window.dispatchEvent(new WheelEvent('wheel'))
    for (const grow of [...resized]) {
      grow()
    }
    expect(scrolled).toHaveLength(2)
  } finally {
    restore()
  }
})
