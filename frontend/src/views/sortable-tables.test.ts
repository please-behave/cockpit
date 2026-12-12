// @verifies REQ-0018.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function tableAt(path: string, tag: string, name?: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: string) => {
      const { body, status } = respond(request)!
      return Response.json(body, { status })
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector<
    HTMLElement & { updateComplete: Promise<boolean> }
  >(tag)!
  await view.updateComplete
  let table: DataTable | null = null
  await vi.waitFor(() => {
    table = view.shadowRoot!.querySelector<DataTable>(
      name ? `pb-data-table[name="${name}"]` : 'pb-data-table',
    )
    expect(table?.shadowRoot?.querySelector('tbody tr')).toBeTruthy()
  })
  return table as unknown as DataTable
}

const baselinePage = `/rule-sets/detail${reviewTargets.ruleSet.slice(reviewTargets.ruleSet.indexOf('?'))}`
const complete: [string, string, string?][] = [
  ['/releases', 'pb-releases'],
  ['/deployments', 'pb-deployments'],
  ['/rules', 'pb-rules', 'rule-sets'],
  ['/rules', 'pb-rules', 'registered-rules'],
  [`${baselinePage}`, 'pb-rule-set', 'rule-set-adoption'],
  [`${baselinePage}`, 'pb-rule-set', 'rule-set-repositories'],
  [`${baselinePage}`, 'pb-rule-set', 'rule-set-members'],
]

test.each(complete)(
  'every column of %s has a sort control',
  async (path, tag, name) => {
    const table = await tableAt(path, tag, name)
    const headers = table.shadowRoot!.querySelectorAll('thead th')
    expect(headers.length).toBeGreaterThan(0)
    for (const header of headers) {
      expect(header.querySelector('button')).not.toBeNull()
    }
  },
)

test('sorting the releases keeps every row and flips with a second activation', async () => {
  const table = await tableAt('/releases', 'pb-releases')
  const names = () =>
    [...table.shadowRoot!.querySelectorAll('tbody tr th')].map((row) =>
      row.textContent?.trim(),
    )
  const initial = names()
  const button =
    table.shadowRoot!.querySelector<HTMLButtonElement>('thead button')!
  button.click()
  await table.updateComplete
  const ascending = names()
  expect([...ascending].sort()).toEqual([...initial].sort())
  button.click()
  await table.updateComplete
  expect(names()).toEqual([...ascending].reverse())
})
