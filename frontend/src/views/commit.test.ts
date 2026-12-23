// @verifies REQ-0037, REQ-0038, REQ-0050.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type {
  CommitAttestation,
  CommitPush,
  Deployment,
  ReleaseSummary,
} from '../api/client'
import type { Crumb } from '../components/pb-breadcrumb'
import { CockpitApp } from '../components/app'
import type { OptionGroup } from '../components/pb-option-group'
import type { StatusPill } from '../components/pb-status-pill'
import { reportedCheckpoints } from '../reported-attestation'
import { verificationExplanations } from '../components/value-explanations'
import { repositoryPath } from './router'
import { releasePath } from './evidence-address'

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

async function open(page: string, data?: CommitAttestation[]) {
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      data && url.startsWith('/v1/commits/detail?') ? data : respond(url)!.body,
    ),
  )
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', page)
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

const textOf = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

function run(
  overrides: Partial<CommitAttestation> & { id: string },
): CommitAttestation {
  return { ...attestations[0]!, ...overrides }
}

test('reads the commit, its pushes and the delivery of its repository and links the commit', async () => {
  const { facts, fetch } = await open(path)
  const urls = fetch.mock.calls.map(([url]) => url)
  expect(urls.slice(0, 2)).toEqual([target, `/v1/commits/pushes?${params}`])
  expect(urls.some((url) => url.startsWith('/v1/releases?'))).toBe(true)
  expect(urls.some((url) => url.startsWith('/v1/deployments?'))).toBe(true)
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
})

test('places the commit under its repository and offers no return link', async () => {
  const { root, shell } = await open(path)
  expect(root.querySelector('h1')?.textContent).toBe(
    `Commit ${commit.slice(0, 7)}`,
  )
  const crumbs = root.querySelector<HTMLElement & { crumbs: Crumb[] }>(
    'pb-breadcrumb',
  )!.crumbs
  expect(crumbs).toEqual([
    { label: 'Repositories', href: '/repositories' },
    { label: 'acme', href: '/repositories?org=acme' },
    { label: 'widget', href: repositoryPath(repository) },
    { label: commit.slice(0, 7) },
  ])
  expect(root.textContent).not.toContain('Back to')
  const active = [...shell.querySelectorAll('pb-nav-tab')].filter((item) =>
    item.shadowRoot!.querySelector('[aria-current="page"]'),
  )
  expect(active.map((item) => item.getAttribute('label'))).toEqual(['Evidence'])
})

type VerdictCase = [string, () => CommitAttestation[], () => string]

// @verifies REQ-0037, REQ-0067.
test.each<VerdictCase>([
  [
    'runs at several checkpoints with a CI run',
    () => attestations,
    () => {
      const failing = attestations.filter(
        ({ overall }) => overall !== 'PASS',
      ).length
      const points = new Set(attestations.flatMap((a) => a.execution_points))
      const ci = attestations.find((a) => a.execution_points.includes('check'))!
      return `${attestations.length} runs at ${points.size} checkpoints, ${failing} did not pass. Its CI run: ${ci.overall === 'PASS' ? 'Passed' : 'Failed'}.`
    },
  ],
  [
    'one passed run',
    () => [run({ id: 'one', overall: 'PASS', execution_points: ['check'] })],
    () => '1 run at 1 checkpoint, it passed. Its CI run: Passed.',
  ],
  [
    'two CI runs',
    () => [
      run({ id: 'new', overall: 'FAIL', execution_points: ['check'] }),
      run({ id: 'old', overall: 'PASS', execution_points: ['check'] }),
    ],
    () => '2 runs at 1 checkpoint, 1 did not pass. Its latest CI run: Failed.',
  ],
  [
    'local runs only',
    () => [
      run({ id: 'a', overall: 'PASS', execution_points: ['pre-commit'] }),
      run({ id: 'b', overall: 'PASS', execution_points: ['pre-push'] }),
    ],
    () =>
      '2 runs at 2 checkpoints, all passed. No run is recorded at the CI check, the checkpoint that decides; the runs below are from other checkpoints.',
  ],
  ['nothing reported', () => [], () => 'Nothing is reported for this commit.'],
  [
    'more runs than the read returns',
    () =>
      Array.from({ length: 100 }, (_, index) =>
        run({
          id: `run-${index}`,
          overall: 'PASS',
          execution_points: ['pre-commit'],
        }),
      ),
    () =>
      '100 runs at 1 checkpoint, all passed. No run is recorded at the CI check, the checkpoint that decides; the runs below are from other checkpoints. The ledger returns the newest 100 runs of a commit; older runs are not counted.',
  ],
])('states the verdict for %s', async (_, data, sentence) => {
  const { root } = await open(path, data())
  expect(
    textOf(root.querySelector('#verdict'))?.replaceAll('\u00a0', ' '),
  ).toBe(sentence())
})

test('links the CI run from the verdict and states its trust once', async () => {
  const ci = run({
    id: 'ci',
    overall: 'FAIL',
    execution_points: ['check'],
    sender: 'ci@example.com',
    auth_method: 'github_oidc',
  })
  const local = run({ id: 'local', execution_points: ['pre-commit'] })
  const { root } = await open(path, [local, ci])
  expect(root.querySelector('#verdict a')?.getAttribute('href')).toBe(
    '/runs/ci',
  )
  expect(root.querySelectorAll('#trust')).toHaveLength(1)
  expect(textOf(root.querySelector('#trust'))).toMatch(
    /^Reported by ci@example\.com · authenticated by GitHub OIDC · \d+ of \d+ results verified$/u,
  )

  const { root: localOnly } = await open(path, [local])
  expect(localOnly.querySelector('#trust')).toBeNull()
})

test('lists the runs by checkpoint with their variant, result, rules not passed and sender, each linked', async () => {
  const markup = '<img src=x onerror=alert(1)>'
  const [first, ...rest] = attestations
  const data = [
    { ...first!, context: 'JDK 21' },
    { ...first!, id: 'second', context: markup },
    ...rest,
  ]
  const { root } = await open(path, data)
  const table = root.querySelector('#runs ~ pb-data-table')!
  await (table as HTMLElement & { updateComplete: Promise<unknown> })
    .updateComplete
  const shadow = table.shadowRoot!
  expect(
    [...shadow.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual(['Run', 'Variant', 'Result', 'Rules not passed', 'Reported by'])
  const points = new Set(data.map(reportedCheckpoints))
  expect(
    [...shadow.querySelectorAll('th[scope="rowgroup"]')].map(textOf),
  ).toEqual([...points])
  const links = [...shadow.querySelectorAll('tbody pb-time')].map((time) =>
    time.shadowRoot!.querySelector('a')?.getAttribute('href'),
  )
  expect(links.sort()).toEqual(data.map(({ id }) => `/runs/${id}`).sort())
  const rows = [...shadow.querySelectorAll('tbody tr:has(td)')]
  expect(textOf(rows[0]!.querySelector('td'))).toBe('JDK 21')
  expect(textOf(rows[1]!.querySelector('td'))).toBe(markup)
  const notPassed = first!.results.filter(
    ({ status }) => status !== 'PASS' && status !== 'WARN',
  ).length
  expect(textOf(rows[0]!.querySelectorAll('td')[2])).toBe(String(notPassed))
  expect(shadow.querySelector('img')).toBeNull()
})

test('leaves the variant out when no run of the commit names one', async () => {
  const { root } = await open(
    path,
    attestations.map(({ context: _, ...entry }) => entry),
  )
  const table = root.querySelector('#runs ~ pb-data-table')!
  await (table as HTMLElement & { updateComplete: Promise<unknown> })
    .updateComplete
  expect(
    [...table.shadowRoot!.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual(['Run', 'Result', 'Rules not passed', 'Reported by'])
})

test('shows every result of every run in the words of the run page', async () => {
  const { root } = await open(path)
  const table = root.querySelector('#results ~ pb-data-table')!.shadowRoot!
  expect(
    [...table.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.trim(),
    ),
  ).toEqual(['Rule', 'Kind', 'Result', 'Verification'])
  expect(table.querySelectorAll('tbody tr:has(td)')).toHaveLength(
    attestations.reduce(
      (count, attestation) => count + attestation.results.length,
      0,
    ),
  )
  expect(table.textContent).toContain('AI review')
  expect(table.textContent).toContain('check')
})

test('shows the verification of every result with its explanation', async () => {
  const { root } = await open(reviewTargets.commitVerification.slice(3))
  const table = root.querySelector('#results ~ pb-data-table')!.shadowRoot!
  const rows = [...table.querySelectorAll('tbody tr:has(td)')]
  const verification = rows.map((row) => row.querySelectorAll('td')[2]!)
  const pills = verification.map(
    (cell) => cell.querySelector<StatusPill>('pb-status-pill')!,
  )
  expect(pills.map((pill) => pill.status)).toEqual([
    'Verified',
    'Unverified',
    'Unverified',
  ])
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

test('shows no evidence links for a commit with nothing reported', async () => {
  const { root, facts } = await open(reviewTargets.commitUnknown.slice(3))
  expect(textOf(root.querySelector('#verdict'))).toBe(
    'Nothing is reported for this commit.',
  )
  expect(facts.querySelector('a, pb-commit-link')).toBeNull()
  expect(root.querySelector('pb-data-table')).toBeNull()
})

test('shows the reported values as plain text when the repository cannot form a trusted link', async () => {
  const repo = 'https://elsewhere.example/team/repo'
  const { facts } = await open(
    `/commits/detail?${new URLSearchParams({ repository: repo, commit })}`,
    [{ ...attestations[0]!, repository: repo }],
  )
  expect(facts.textContent).toContain(repo)
  expect(facts.textContent).toContain(commit)
  expect(facts.querySelector('a, pb-commit-link')).toBeNull()
})

/** Every deployment of a repository, page by page as the client reads them. */
function deploymentsOf(repo: string) {
  const all: Deployment[] = []
  let page: Deployment[] = []
  do {
    const query = new URLSearchParams({ limit: '100', repository: repo })
    if (all.length > 0) {
      query.set('before', all.at(-1)!.id)
    }
    page = respond(`/v1/deployments?${query}`)!.body as Deployment[]
    all.push(...page)
  } while (page.length === 100)
  return all
}

// @verifies REQ-0037.
test('names each release built from the commit and where it runs', async () => {
  const page = reviewTargets.commitDelivered.slice(3)
  const query = new URLSearchParams(page.split('?')[1])
  const [repo, built] = [query.get('repository')!, query.get('commit')!]
  const releases = (
    respond(
      `/v1/releases?${new URLSearchParams({ limit: '100', repository: repo })}`,
    )!.body as ReleaseSummary[]
  ).filter((release) => release.commit === built)
  const running = deploymentsOf(repo).filter(
    (deployment) => deployment.commit === built,
  )
  expect(releases.length).toBeGreaterThan(0)
  const { root } = await open(page)
  const items = [...root.querySelectorAll('.releases > li')]
  expect(items).toHaveLength(releases.length)
  expect(
    items.map((item) => item.querySelector('a')?.getAttribute('href')),
  ).toEqual(releases.map(({ version }) => releasePath(repo, version)))
  releases.forEach(({ version }, index) => {
    const targets = new Set(
      running
        .filter((deployment) => deployment.version === version)
        .map((deployment) => deployment.target.name),
    )
    const item = textOf(items[index])!.replaceAll('\u00a0', ' ')
    if (targets.size === 0) {
      expect(item).toContain('not deployed')
    } else if (targets.size > 3) {
      expect(item).toContain(`and ${targets.size - 3} more targets`)
    } else {
      for (const name of targets) {
        expect(item).toContain(name)
      }
    }
  })
  const unreleased = running.filter(({ version }) => version === null)
  expect(
    textOf(root.querySelector('#delivery ~ p'))?.startsWith(
      'Deployed without a release:',
    ),
  ).toBe(unreleased.length > 0)
})

test('says in one sentence that nothing was delivered from the commit', async () => {
  const { root } = await open(path)
  expect(textOf(root.querySelector('#delivery + p'))).toBe(
    'No release was built from this commit, and no deployment runs it.',
  )
})

test('keeps the runs when the delivery cannot be read', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.startsWith('/v1/releases') || url.startsWith('/v1/deployments')
      ? Response.json({ code: 'ledger_unavailable' }, { status: 503 })
      : Response.json(respond(url)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector('pb-commit')!.shadowRoot!
  await vi.waitFor(() => expect(root.querySelector('#delivery')).not.toBeNull())
  expect(textOf(root.querySelector('#delivery + p'))).toBe(
    `The releases and deployments of ${repository} could not be read.`,
  )
  expect(root.querySelector('#runs')).not.toBeNull()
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

test('shows every push of the commit newest first, after the results, without claiming acceptance', async () => {
  const { root } = await open(pushedPath)
  const sections = pushSections(root)
  expect(sections).toHaveLength(pushes.length)
  expect(pushes.length).toBeGreaterThan(1)
  expect(
    sections.every(
      (section) =>
        section.compareDocumentPosition(root.querySelector('#results')!) ===
        Node.DOCUMENT_POSITION_PRECEDING,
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
    push.commits.some(({ runs }) => runs.some((point) => point.not_passed > 0)),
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
      push.pre_push ? `/runs/${push.pre_push.id}` : undefined,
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
        update.check ? `/runs/${update.check.id}` : null,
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

test('shows the push of a commit that has no runs of its own', async () => {
  const { root } = await open(reviewTargets.commitPushedOnce.slice(3))
  expect(pushSections(root)).toHaveLength(1)
  expect(textOf(root.querySelector('#verdict'))).toBe(
    'Nothing is reported for this commit.',
  )
})

// @verifies REQ-0024, REQ-0037.
test('counts the unverified results of the commit and says what to do for each reason', async () => {
  const { root } = await open(reviewTargets.commitVerification.slice(3))
  const sentence = root.querySelector('.unverified')!
  expect(textOf(sentence)).toBe(
    '2 results are unverified and do not count for a requirement.',
  )
  expect([...root.querySelectorAll('.advice li')].map(textOf)).toEqual([
    expect.stringMatching(/^No registered rule matches: /u),
    expect.stringMatching(
      /^The files that ran differ from the registered rule: /u,
    ),
  ])
  expect(
    sentence.compareDocumentPosition(root.querySelector('#results')!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

// @verifies REQ-0037.
test('says nothing about unverified results when every result is verified', async () => {
  const { root } = await open(path, [
    run({
      id: attestations[0]!.id,
      results: attestations[0]!.results.filter(
        ({ verification }) => verification.status === 'verified',
      ),
    }),
  ])
  expect(root.querySelector('.unverified, .advice')).toBeNull()
})

const matrixPath = `${reviewTargets.commitMatrix.slice(3)}&results=matrix`
const matrixRunsRead = respond(reviewTargets.commitMatrix)!
  .body as CommitAttestation[]

async function matrixTable(root: ShadowRoot) {
  const table = root.querySelector<
    HTMLElement & { updateComplete: Promise<unknown> }
  >('#results ~ pb-data-table')!
  await table.updateComplete
  return table.shadowRoot!
}

const headings = (table: ShadowRoot) =>
  [...table.querySelectorAll('thead th')].map(textOf)

const plain = (element: Element | null) =>
  textOf(element)!.replaceAll('\u00a0', ' ')

/** Each row with what its cells say per checkpoint column. */
function matrix(table: ShadowRoot) {
  const columns = headings(table).slice(1)
  return [...table.querySelectorAll('tbody tr')].map((row) => ({
    rule: plain(row.querySelector('th')),
    cells: Object.fromEntries(
      [...row.querySelectorAll('td')].map((cell, index) => {
        const entry = {
          text: plain(cell),
          status: cell.querySelector<StatusPill>('a > pb-status-pill')?.status,
          href: cell.querySelector('a')?.getAttribute('href'),
          unverified: cell.querySelector<StatusPill>(
            'pb-tooltip > pb-status-pill',
          )?.status,
        }
        return [columns[index]!, entry] as const
      }),
    ),
  }))
}

// @verifies REQ-0037.
test('lists the results by run unless the address asks for the matrix', async () => {
  const page = reviewTargets.commitMatrix.slice(3)
  for (const address of [page, `${page}&results=other`]) {
    const { root } = await open(address)
    expect(headings(await matrixTable(root))[1]).toBe('Kind')
    expect(root.querySelector<OptionGroup>('pb-option-group')!.value).toBe(
      'run',
    )
  }
})

// @verifies REQ-0037.
test('writes the choice to the address with a history entry and reads nothing again', async () => {
  const { root, fetch } = await open(reviewTargets.commitMatrix.slice(3))
  const reads = fetch.mock.calls.length
  const entries = window.history.length
  const group = root.querySelector<OptionGroup>('pb-option-group')!
  await group.updateComplete
  const [byRun, byRule] = group.shadowRoot!.querySelectorAll('button')
  byRule!.click()
  await vi.waitFor(async () =>
    expect(headings(await matrixTable(root))[1]).toBe('pre-commit'),
  )
  expect(new URLSearchParams(window.location.search).get('results')).toBe(
    'matrix',
  )
  expect(window.history.length).toBe(entries + 1)
  byRun!.click()
  await vi.waitFor(async () =>
    expect(headings(await matrixTable(root))[1]).toBe('Kind'),
  )
  expect(new URLSearchParams(window.location.search).has('results')).toBe(false)
  expect(fetch.mock.calls).toHaveLength(reads)
})

// @verifies REQ-0037.
test('shows a column per reported checkpoint in the order of the repository page', async () => {
  const first = matrixRunsRead[0]!
  const data = ['deploy', 'check', 'build', 'pre-push', 'pre-commit'].map(
    (point) => ({ ...first, id: point, execution_points: [point] }),
  )
  const { root } = await open(matrixPath, [
    { ...first, id: 'none', execution_points: [] },
    ...data,
  ])
  expect(headings(await matrixTable(root))).toEqual([
    'Rule',
    'pre-commit',
    'pre-push',
    'CI',
    'build',
    'deploy',
    'No checkpoint',
  ])
})

// @verifies REQ-0016, REQ-0024, REQ-0037.
test('shows in each cell the newest run at the checkpoint that reports the rule', async () => {
  const { root } = await open(matrixPath)
  const rows = matrix(await matrixTable(root))
  const [ci, prePush, preCommit] = matrixRunsRead
  const row = (name: string) =>
    rows.find(({ rule }) => rule.startsWith(name))!.cells
  const license = row('License file present · 2.0')
  expect(license['pre-push']).toMatchObject({
    status: 'FAIL',
    href: `/runs/${prePush!.id}`,
  })
  expect(license.CI).toMatchObject({ status: 'PASS', href: `/runs/${ci!.id}` })
  // The newer of the two runs before the commit counts.
  expect(license['pre-commit']).toMatchObject({
    status: 'PASS',
    href: `/runs/${preCommit!.id}`,
    text: expect.stringContaining('of 2 runs'),
  })
  const design = row('Design review')
  expect(design['pre-commit']!.text).toBe('Not reported')
  expect(design['pre-push']!.text).toBe('Not reported')
  expect(design.CI!.status).toBe('PASS')
  expect(row('License file present (older) · 1.0').CI!.unverified).toBe(
    'Unverified',
  )
  expect(license.CI!.unverified).toBeUndefined()
})

// @verifies REQ-0037.
test('puts the rules with a result that did not pass first, then orders by name', async () => {
  const { root } = await open(matrixPath)
  const rows = matrix(await matrixTable(root))
  const failing = rows.map(({ cells }) =>
    Object.values(cells).some(({ status }) => status === 'FAIL'),
  )
  expect(failing).toEqual([...failing].sort((a, b) => Number(b) - Number(a)))
  expect(failing.filter(Boolean)).toHaveLength(2)
  for (const group of [true, false]) {
    const names = rows
      .filter((_, index) => failing[index] === group)
      .map(({ rule }) => rule)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
  }
})

// @verifies REQ-0037.
test('keeps a row per rule identity, and per result ID without rule metadata', async () => {
  const first = matrixRunsRead[0]!
  const license = first.results[0]!
  const bare = {
    id: 'bare',
    kind: 'integrity' as const,
    status: 'PASS' as const,
    verification: { status: 'verified' as const },
  }
  const { root } = await open(matrixPath, [
    { ...first, id: 'a', results: [license, bare] },
    {
      ...first,
      id: 'b',
      results: [
        { ...license, id: 'renamed', status: 'FAIL' },
        { ...license, rule: { ...license.rule!, version: '9.0' } },
        bare,
      ],
    },
  ])
  const rows = matrix(await matrixTable(root))
  expect(rows).toHaveLength(3)
  expect(rows.map(({ rule }) => rule)).toContain('bare')
})

// @verifies REQ-0037.
test('reads nothing again for a choice after returning from a run', async () => {
  const { root, shell, fetch } = await open(reviewTargets.commitMatrix.slice(3))
  const app = document.body.firstElementChild!.shadowRoot!
  const table = await matrixTable(root)
  table.querySelector('tbody pb-time')!.shadowRoot!.querySelector('a')!.click()
  await vi.waitFor(() =>
    expect(app.querySelector('pb-attestation')).not.toBeNull(),
  )
  window.history.back()
  await vi.waitFor(() =>
    expect(app.querySelector('pb-commit')?.shadowRoot).toBe(root),
  )
  expect(shell.isConnected).toBe(true)
  const reads = fetch.mock.calls.length
  const group = root.querySelector<OptionGroup>('pb-option-group')!
  const [byRun, byRule] = group.shadowRoot!.querySelectorAll('button')
  for (const [button, second] of [
    [byRule!, 'pre-commit'],
    [byRun!, 'Kind'],
  ] as const) {
    button.click()
    await vi.waitFor(async () =>
      expect(headings(await matrixTable(root))[1]).toBe(second),
    )
    expect(app.querySelector('pb-commit')?.shadowRoot).toBe(root)
  }
  expect(fetch.mock.calls).toHaveLength(reads)
})
