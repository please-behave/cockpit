// @verifies REQ-0037, REQ-0038, REQ-0050.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type { CommitAttestation, CommitPush } from '../api/client'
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
    Response.json(
      data && url.startsWith('/v1/commits/detail?') ? data : respond(url)!.body,
    ),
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
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    target,
    `/v1/commits/pushes?${params}`,
  ])
  for (const [, init] of fetch.mock.calls as unknown as [
    string,
    RequestInit,
  ][]) {
    expect(init).toEqual(
      expect.objectContaining({
        credentials: 'same-origin',
        mode: 'same-origin',
      }),
    )
  }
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

    const historyBack = vi
      .spyOn(window.history, 'back')
      .mockImplementation(() => {})
    if (origin) {
      back.click()
    }
    expect(historyBack).toHaveBeenCalledTimes(origin ? 1 : 0)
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

const pushedPath = reviewTargets.commitPushed.slice(3)
const pushedCommit = new URLSearchParams(pushedPath.split('?')[1]).get(
  'commit',
)!
const pushes = respond(
  `/v1/commits/pushes?${new URLSearchParams({ repository, commit: pushedCommit })}`,
)!.body as CommitPush[]

function pushSections(root: ShadowRoot) {
  return [...root.querySelectorAll<HTMLElement>('section.push')]
}

function commitLinks(section: Element) {
  return [...section.querySelectorAll('pb-commit-link')].map(
    (link) =>
      link.shadowRoot!.querySelector('a[data-route]')?.getAttribute('href') ??
      null,
  )
}

test('shows no push section for a commit without push records', async () => {
  const { root } = await open(path)
  expect(pushSections(root)).toEqual([])
  expect(root.textContent).not.toContain('pre-push run')
})

test('shows every push of the commit newest first, above the attestations, without claiming acceptance', async () => {
  const { root } = await open(pushedPath)
  const sections = pushSections(root)
  expect(sections).toHaveLength(pushes.length)
  expect(pushes.length).toBeGreaterThan(1)
  expect(
    sections.every(
      (section) =>
        section.compareDocumentPosition(
          root.querySelector('.execution-points')!,
        ) === Node.DOCUMENT_POSITION_FOLLOWING,
    ),
  ).toBe(true)
  sections.forEach((section, index) => {
    const text = (section.textContent ?? '').replace(/\s+/gu, ' ')
    expect(text).toContain('Outgoing commits of a pre-push run by')
    expect(text).toContain('Reported')
    expect(text).toContain('Whether the remote accepted them is not recorded')
    expect(text).not.toMatch(/\baccepted by\b/u)
    expect(text).toContain(pushes[index]!.sender)
    expect(
      (section.querySelector('pb-relative-time') as { value?: string }).value,
    ).toBe(pushes[index]!.received_at)
  })
})

test('lists the outgoing commits in push order, marks the current one and links the others', async () => {
  const { root } = await open(pushedPath)
  pushSections(root).forEach((section, index) => {
    const push = pushes[index]!
    const items = [...section.querySelectorAll('ol > li')]
    expect(items).toHaveLength(push.commits.length)
    const current = push.commits.findIndex(
      (outgoing) => outgoing.commit === pushedCommit,
    )
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual(
      push.commits.map((_, at) => (at === current ? 'true' : null)),
    )
    expect(items[current]!.textContent).toContain('(this commit)')
    expect(items[current]!.querySelector('pb-commit-link')).toBeNull()
    const others = push.commits.filter(
      (outgoing) => outgoing.commit !== pushedCommit,
    )
    expect(
      items
        .filter((_, at) => at !== current)
        .map((item) => commitLinks(item)[0]),
    ).toEqual(
      others.map(
        (outgoing) =>
          `/commits/detail?${new URLSearchParams({ repository, commit: outgoing.commit })}`,
      ),
    )
  })
})

test('shows the run counts per execution point with the runs that did not pass', async () => {
  const { root } = await open(pushedPath)
  const [newest] = pushSections(root)
  const push = pushes[0]!
  const items = [...newest!.querySelectorAll('ol > li')].map((item) =>
    item.textContent!.replace(/\s+/gu, ' '),
  )
  push.commits.forEach(({ runs }, index) => {
    expect(items[index]?.includes('no linked runs')).toBe(runs.length === 0)
    for (const { execution_point, count, not_passed } of runs) {
      expect(items[index]).toContain(
        `${execution_point}: ${count} ${count === 1 ? 'run' : 'runs'}`,
      )
      expect(items[index]!.includes(`${not_passed} not passed`)).toBe(
        not_passed > 0,
      )
    }
  })
  expect(
    push.commits.some(({ runs }) => runs.some((run) => run.not_passed > 0)),
  ).toBe(true)
})

test('links the pre-push run and the check at each tip, or says that there is none', async () => {
  const { root } = await open(pushedPath)
  pushSections(root).forEach((section, index) => {
    const push = pushes[index]!
    const prePush = [...section.querySelectorAll('p > a')].find(
      (link) => link.textContent === 'Pre-push run',
    )
    expect(prePush === undefined).toBe(!push.pre_push)
    expect(prePush?.getAttribute('href')).toBe(
      push.pre_push ? `/attestations/${push.pre_push.id}` : undefined,
    )
    expect(section.textContent?.includes('No pre-push run was reported')).toBe(
      !push.pre_push,
    )
    const updates = [...section.querySelectorAll('ul > li')]
    expect(updates).toHaveLength(push.ref_updates.length)
    push.ref_updates.forEach((update, at) => {
      const item = updates[at]!
      expect(item.querySelector('code')?.textContent).toBe(update.ref)
      const checkLink = item.querySelector(':scope > a')
      expect(checkLink?.getAttribute('href') ?? null).toBe(
        update.check ? `/attestations/${update.check.id}` : null,
      )
      expect(item.textContent?.includes('no check yet')).toBe(!update.check)
      expect(
        (item.querySelector('pb-status-pill') as StatusPill | null)?.status,
      ).toBe(update.check?.overall)
    })
  })
  expect(pushes.some((push) => push.pre_push === null)).toBe(true)
  expect(
    pushes.some((push) => push.ref_updates.some(({ check }) => check === null)),
  ).toBe(true)
})

test('notes a truncated record only when the record says so', async () => {
  const { root } = await open(pushedPath)
  const note = 'more outgoing commits than this record lists'
  pushSections(root).forEach((section, index) => {
    expect(section.textContent?.includes(note)).toBe(
      pushes[index]!.truncated === true,
    )
  })
  expect(pushes.some((push) => push.truncated)).toBe(true)
})

test('shows the push of a commit that has no attestations of its own', async () => {
  const { root } = await open(reviewTargets.commitPushedOnce.slice(3))
  expect(pushSections(root)).toHaveLength(1)
  expect(root.querySelector('pb-empty-state')).toHaveProperty(
    'heading',
    'No attestations',
  )
})
