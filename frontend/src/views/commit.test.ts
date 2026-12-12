// @verifies REQ-0037, REQ-0038.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type { CommitAttestation } from '../api/client'
import { CockpitApp } from '../components/app'
import type { StatusPill } from '../components/pb-status-pill'
import { verificationExplanations } from '../components/value-explanations'
import { repositoryPath } from './router'

const target = reviewTargets.commit
const path = target.slice(3)
const params = new URLSearchParams(path.split('?')[1])
const repository = params.get('repository')!
const commit = params.get('commit')!
const attestations = respond(target)!.body as CommitAttestation[]

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(page: string, origin?: string, data?: CommitAttestation[]) {
  const fetch = vi.fn(async (url: string) =>
    Response.json(data ?? respond(url)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(
    origin ? { origin: { commitFrom: origin } } : null,
    '',
    page,
  )
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector('pb-commit')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('pb-fact-strip')).not.toBeNull(),
  )
  const shell = app.shadowRoot!.querySelector('pb-app-shell')!.shadowRoot!
  return {
    root,
    shell,
    fetch,
    facts: root.querySelector('pb-fact-strip')!.shadowRoot!,
  }
}

test('reads the commit and shows verified links, all attestations and all results', async () => {
  const { root, facts, fetch } = await open(path)
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    target,
    expect.objectContaining({
      credentials: 'same-origin',
      mode: 'same-origin',
    }),
  )
  const github = facts
    .querySelector('pb-commit-link')!
    .shadowRoot!.querySelector('a')!
  expect(github.href).toBe(`https://${repository}/commit/${commit}`)
  expect(github.querySelector('code')?.textContent).toBe(commit)
  expect(facts.querySelector('a[data-route]')?.getAttribute('href')).toBe(
    repositoryPath(repository),
  )

  const groups = [...root.querySelectorAll('.execution-points h3')]
  expect(groups.map((group) => group.textContent)).toEqual([
    'check',
    'pre-commit',
  ])
  const links = [...root.querySelectorAll('.execution-points li pb-time')].map(
    (time) => time.shadowRoot!.querySelector('a')?.getAttribute('href'),
  )
  expect(links).toEqual(attestations.map(({ id }) => `/attestations/${id}`))

  const table = root.querySelector('pb-data-table')!.shadowRoot!
  expect(
    [...table.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual(['Rule', 'Kind', 'Status', 'Verification'])
  expect(table.querySelectorAll('tbody tr:has(td)')).toHaveLength(
    attestations.reduce(
      (count, attestation) => count + attestation.results.length,
      0,
    ),
  )
  expect(table.textContent).toContain('review')
  expect(table.textContent).toContain('check')
})

test('shows the verification of every result with its explanation', async () => {
  const { root } = await open(reviewTargets.commitVerification.slice(3))
  const table = root.querySelector('pb-data-table')!.shadowRoot!
  const rows = [...table.querySelectorAll('tbody tr:has(td)')]
  const verification = rows.map((row) => row.querySelectorAll('td')[2]!)
  const pills = verification.map(
    (cell) => cell.querySelector<StatusPill>('pb-status-pill')!,
  )
  await Promise.all(pills.map((pill) => pill.updateComplete))
  expect(
    pills.map(
      (pill) =>
        pill.shadowRoot!.querySelector('.pill span:last-child')?.textContent,
    ),
  ).toEqual(['Verified', 'Unverified', 'Unverified'])
  expect(
    verification.map(
      (cell) =>
        (cell.querySelector('pb-tooltip') as { description?: string })
          .description,
    ),
  ).toEqual([
    verificationExplanations.verified,
    verificationExplanations.mismatch,
    verificationExplanations.unregistered,
  ])
})

test('shows an empty state and no evidence links for an unknown commit', async () => {
  const { root, facts } = await open(reviewTargets.commitUnknown.slice(3))
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'heading',
    'Commit not found',
  )
  expect(facts.querySelector('a, pb-commit-link')).toBeNull()
  expect(root.querySelector('pb-data-table')).toBeNull()
})

test('shows the reported values as plain text when the repository cannot form a trusted link', async () => {
  const repo = 'https://elsewhere.example/team/repo'
  const { facts } = await open(
    `/commits/detail?${new URLSearchParams({ repository: repo, commit })}`,
    undefined,
    [{ ...attestations[0]!, repository: repo }],
  )
  expect(facts.textContent).toContain(repo)
  expect(facts.textContent).toContain(commit)
  expect(facts.querySelector('a, pb-commit-link')).toBeNull()
})

test.each([
  [undefined, '/attestations', 'Attestations', 'Back to attestations'],
  ['/attestations', '/attestations', 'Attestations', 'Back to attestations'],
  [
    '/attestations/run',
    '/attestations/run',
    'Attestations',
    'Back to attestation',
  ],
  [
    repositoryPath(repository),
    repositoryPath(repository),
    'Repositories',
    'Back to repository',
  ],
])(
  'keeps the originating tab and back destination for %s',
  async (origin, destination, tab, label) => {
    const { root, shell } = await open(path, origin)
    const back = root.querySelector('a')!
    expect(back.getAttribute('href')).toBe(destination)
    expect(back.textContent).toBe(label)
    const active = [...shell.querySelectorAll('pb-nav-tab')].filter((item) =>
      item.shadowRoot!.querySelector('[aria-current="page"]'),
    )
    expect(active.map((item) => item.getAttribute('label'))).toEqual([tab])

    if (origin) {
      const historyBack = vi
        .spyOn(window.history, 'back')
        .mockImplementation(() => {})
      back.click()
      expect(historyBack).toHaveBeenCalledOnce()
    }
  },
)

test('tells attestations of one execution point apart by their escaped context', async () => {
  const markup = '<img src=x onerror=alert(1)>'
  const [first, ...rest] = attestations
  const data = [
    { ...first!, context: 'JDK 21' },
    { ...first!, id: 'second', context: markup },
    ...rest,
  ]
  const { root } = await open(path, undefined, data)
  const [group] = root.querySelectorAll('.execution-points ul')
  const items = [...group!.querySelectorAll('li')].map(
    (item) => item.textContent ?? '',
  )
  expect(items).toHaveLength(2)
  expect(items[0]).toContain('· JDK 21')
  expect(items[1]).toContain(`· ${markup}`)
  expect(root.querySelector('img')).toBeNull()
})
