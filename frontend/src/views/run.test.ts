// @verifies REQ-0004, REQ-0010, REQ-0016, REQ-0017, REQ-0018, REQ-0024, REQ-0027.
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  ApiError,
  type Attestation,
  attestationPage,
  getAttestation,
  type RegisteredRuleSetVersion,
  type RepositoryPolicy,
  registeredRuleSetVersions,
  repositoryPolicy,
} from '../api/client'
import type { Crumb } from '../components/pb-breadcrumb'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import type { DataTable } from '../components/pb-data-table'
import type { ErrorState } from '../components/pb-error-state'
import type { FactStrip } from '../components/pb-fact-strip'
import type { Tooltip } from '../components/pb-tooltip'
import { DetailView } from './detail'
import { repositoryPath, rulePath, ruleSetPath } from './router'

vi.mock(import('../api/client'), async (original) => ({
  ...(await original()),
  attestationPage: vi.fn(),
  getAttestation: vi.fn(),
  registeredRuleSetVersions: vi.fn(),
  repositoryPolicy: vi.fn(),
}))

const runs = vi.mocked(attestationPage)
const detail = vi.mocked(getAttestation)
const setVersions = vi.mocked(registeredRuleSetVersions)
const policy = vi.mocked(repositoryPolicy)

const repository = 'github.com/acme/widget'
const commit = '0123456789abcdef0123456789abcdef01234567'
const catalog = 'github.com/team/catalog'
const runId = '00000000-0000-4000-8000-000000000001'

type Result = Attestation['results'][number]

function result(
  id: string,
  status: Result['status'],
  rule?: Result['rule'],
  verification: Result['verification'] = { status: 'verified' },
  kind: Result['kind'] = 'check',
): Result {
  return {
    id,
    name: id,
    kind,
    status,
    verification,
    ...(rule === undefined ? {} : { rule }),
  }
}

const member = (id: string) => ({
  source: catalog,
  path: `rules/${id}`,
  id,
  version: '1.0',
})

function binding(id: string) {
  return {
    source: catalog,
    path: `sets/${id}`,
    id,
    version: '1.0',
    execution_points: ['check'],
  }
}

function registration(
  id: string,
  name: string,
  members: ReturnType<typeof member>[],
): RegisteredRuleSetVersion {
  return {
    ...binding(id),
    name,
    members: members.map((entry) => ({
      ...entry,
      digest: 'digest',
      enabled: true,
    })),
    digest: 'digest',
    commit,
    registered_at: '2026-11-01T00:00:00Z',
  }
}

function run(overrides: Partial<Attestation> = {}): Attestation {
  return {
    id: runId,
    repository,
    commit,
    sender: '<img src=x onerror=alert(1)>',
    execution_points: ['check'],
    received_at: '2026-11-22T11:18:19Z',
    overall: 'FAIL',
    warn_count: 0,
    not_run_count: 0,
    result_count: 0,
    rule_sets: [binding('baseline'), binding('quality')],
    results: [
      result('License', 'PASS', member('license')),
      result('Build', 'FAIL', member('build')),
      result('Lint', 'ERROR', member('lint')),
      result(
        'Review',
        'PASS',
        member('review'),
        { status: 'verified' },
        'review',
      ),
      result('Format', 'PASS', member('format'), {
        status: 'unverified',
        reason: 'mismatch',
      }),
      result('Local', 'PASS', { ...member('local'), source: repository }),
      result('Loose', 'PASS'),
    ],
    ...overrides,
  }
}

function deciding(id = runId): RepositoryPolicy {
  return {
    latest_check: {
      id,
      commit,
      overall: 'FAIL',
      received_at: '2026-11-22T11:18:19Z',
    },
    sets: [
      {
        set: { source: catalog, path: 'sets/baseline', id: 'baseline' },
        minimum: {
          version: '1.0',
          date: '2026-10-01',
          policy: {
            source: catalog,
            path: 'policies/p',
            id: 'p',
            version: '1',
          },
          assignment: 0,
        },
        bound_version: '1.0',
        outcome: 'met',
        non_passing_members: [],
        waiver: null,
        announced: [],
      },
    ],
  } as unknown as RepositoryPolicy
}

function serve(
  value: Attestation,
  requirements: RepositoryPolicy | Error = deciding(),
) {
  detail.mockResolvedValue(value)
  runs.mockResolvedValue([])
  setVersions.mockImplementation(async (query) => {
    switch (query.get('id')) {
      case 'baseline':
        return [registration('baseline', 'Baseline', [member('license')])]
      case 'quality':
        return [
          registration('quality', 'Quality', [
            member('build'),
            member('lint'),
            member('review'),
            member('format'),
          ]),
        ]
      default:
        throw new ApiError('rule_set_not_found')
    }
  })
  if (requirements instanceof Error) {
    policy.mockRejectedValue(requirements)
  } else {
    policy.mockResolvedValue(requirements)
  }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.resetAllMocks()
})

async function mount(value = run(), requirements?: RepositoryPolicy | Error) {
  serve(value, requirements)
  const view = new DetailView()
  view.attestationId = value.id
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#verdict')).not.toBeNull(),
  )
  return view.shadowRoot!
}

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

test('titles the run by its time and checkpoint and places it under its repository and commit', async () => {
  const root = await mount(run({ context: 'linux <b>x64</b>' }))
  const title = root.querySelector('h1')!.textContent!
  expect(title).toMatch(/^Run of .+ · CI · linux <b>x64<\/b>$/u)
  expect(root.querySelector('b')).toBeNull()
  expect(title).not.toMatch(/\d[ \u202f][AP]M/u)
  const crumbs = root.querySelector<HTMLElement & { crumbs: Crumb[] }>(
    'pb-breadcrumb',
  )!.crumbs
  expect(crumbs).toEqual([
    { label: 'Repositories', href: '/repositories' },
    { label: 'acme', href: '/repositories?org=acme' },
    { label: 'widget', href: repositoryPath(repository) },
    {
      label: commit.slice(0, 7),
      href: `/commits/detail?${new URLSearchParams({ repository, commit })}`,
    },
    { label: 'Run' },
  ])
  expect(root.textContent).not.toContain('Back to')
})

// @verifies REQ-0010, REQ-0067.
test.each([
  [
    'failures and errors',
    run(),
    'Failed: 1 of 7 rules failed, 1 could not run.',
  ],
  [
    'only passes',
    run({
      overall: 'PASS',
      results: [result('a', 'PASS'), result('b', 'PASS')],
    }),
    'Passed: all 2 rules passed.',
  ],
  [
    'one pass',
    run({ overall: 'PASS', results: [result('a', 'PASS')] }),
    'Passed: the 1 rule passed.',
  ],
  [
    'warnings and skipped rules',
    run({
      overall: 'PASS',
      results: [
        result('a', 'WARN'),
        result('b', 'NOT_RUN'),
        result('c', 'PASS'),
      ],
    }),
    'Passed: 1 of 3 rules passed with a warning, 1 did not run.',
  ],
  [
    'no results',
    run({ overall: 'ERROR', results: [] }),
    'Error: the run reported no rule results.',
  ],
] as const)(
  'states the result with numbers for %s',
  async (_, value, sentence) => {
    const root = await mount(value)
    expect(text(root.querySelector('#verdict'))).toMatch(
      new RegExp(`^${sentence.replaceAll('.', '\\.')} `, 'u'),
    )
  },
)

// @verifies REQ-0010.
test.each([
  ['the deciding run', run(), deciding(), 'It decides Baseline.', undefined],
  [
    'an earlier CI run',
    run(),
    deciding('later'),
    'It decides no requirement; the requirements rest on the latest CI run.',
    '/runs/later',
  ],
  [
    'a local run',
    run({ execution_points: ['pre-commit'] }),
    deciding(),
    'A local run; it decides no requirement.',
    undefined,
  ],
  [
    'a run whose requirements cannot be read',
    run(),
    new ApiError('ledger_unavailable'),
    'Whether it decides a requirement is unknown: the requirements could not be read.',
    undefined,
  ],
  [
    'the latest CI run without a required Rule Set',
    run(),
    { ...deciding(), sets: [] } as RepositoryPolicy,
    'It is the latest CI run, and no policy requires a Rule Set.',
    undefined,
  ],
] as const)(
  'says whether %s decides a requirement',
  async (_, value, requirements, sentence, link) => {
    const root = await mount(value, requirements)
    const verdict = root.querySelector('#verdict')!
    expect(text(verdict)).toContain(sentence)
    expect(verdict.querySelector('a')?.getAttribute('href') ?? undefined).toBe(
      link,
    )
  },
)

// @verifies REQ-0078.
test('states who reported, that the authentication is not recorded and how many results are verified', async () => {
  const root = await mount(run({ agent: 'please <i>cli</i>' }))
  const trust = root.querySelector('#trust')!
  expect(text(trust)).toBe(
    'Reported by <img src=x onerror=alert(1)> · authentication not recorded · 6 of 7 results verified · Agent please <i>cli</i> (self-reported)',
  )
  expect(trust.querySelector('img, i')).toBeNull()
  expect(text(trust.nextElementSibling)).toBe(
    'Runs reported before the ledger recorded how their sender was authenticated carry no authentication.',
  )
  expect(root.textContent).not.toMatch(/sender[^.]*self-reported/iu)

  document.body.replaceChildren()
  const absent = await mount(run({ auth_method: null }))
  expect(text(absent.querySelector('#trust'))).toContain(
    '· authentication not recorded ·',
  )
})

// @verifies REQ-0078.
test.each([
  ['github_oidc', 'authenticated by GitHub OIDC'],
  ['api_key', 'API key, self-asserted and not bound to the repository'],
] as const)(
  'states a run authenticated by %s in the words of the release page',
  async (method, words) => {
    const root = await mount(
      run({ sender: 'ci@example.com', auth_method: method }),
    )
    const trust = root.querySelector('#trust')!
    expect(text(trust)).toBe(
      `Reported by ci@example.com · ${words} · 6 of 7 results verified`,
    )
    expect(trust.nextElementSibling?.classList.contains('trust-note')).toBe(
      false,
    )
  },
)

// @verifies REQ-0010, REQ-0027.
test('lists the Rule Sets not passed in full first and folds those passed in full to one line', async () => {
  const root = await mount()
  const [open, outside] = [
    ...root.querySelectorAll<DataTable>('pb-data-table:not(details *)'),
  ]
  await open!.updateComplete
  const headings = [
    ...open!.shadowRoot!.querySelectorAll('th[scope="rowgroup"]'),
  ].map(text)
  expect(headings).toEqual(['Quality · 1.0 · Not passed in full'])
  expect(
    open!
      .shadowRoot!.querySelector('th[scope="rowgroup"] a')
      ?.getAttribute('href'),
  ).toBe(ruleSetPath(binding('quality'), '1.0'))

  const rows = [...open!.shadowRoot!.querySelectorAll('tbody tr:has(td)')]
  // A status pill draws its label in its own shadow root.
  const cells = (name: string) =>
    [
      ...rows
        .find((row) => text(row.querySelector('th'))?.startsWith(name))!
        .querySelectorAll('td'),
    ].map((cell) =>
      [
        cell.querySelector<HTMLElement & { status: string }>('pb-status-pill')
          ?.status,
        text(cell),
      ]
        .filter(Boolean)
        .join(' '),
    )
  expect(cells('Review')).toEqual(['AI review', 'PASS', 'Verified'])
  expect(cells('Format')).toEqual([
    'check',
    'PASS',
    'Unverified : files differ',
  ])

  const passed = [...root.querySelectorAll('.passed > li summary')].map(text)
  expect(passed).toEqual(['Baseline · 1.0 · Passed in full · 1 rule'])

  await outside!.updateComplete
  expect(
    [...outside!.shadowRoot!.querySelectorAll('th[scope="rowgroup"]')].map(
      text,
    ),
  ).toEqual(['Local rules', 'Unassigned'])
  expect(text(outside!.previousElementSibling)).toBe(
    'These results do not count for a requirement.',
  )
})

// @verifies REQ-0016, REQ-0024.
test('explains the kind and the verification of a result in a popup', async () => {
  const root = await mount()
  const table = root.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  const row = table.shadowRoot!.querySelector('tbody tr:has(td)')!
  const tooltip = row.querySelector<Tooltip>('td pb-tooltip')!
  await tooltip.updateComplete
  const trigger = tooltip.shadowRoot!.querySelector('button')!
  expect(
    tooltip
      .shadowRoot!.getElementById(trigger.getAttribute('aria-describedby')!)
      ?.textContent?.trim(),
  ).toBe(
    'A check runs a command and determines the outcome from its exit status.',
  )
})

// @verifies REQ-0010.
test('links the CI log of a run that names it, in a new tab', async () => {
  const log = 'https://github.com/acme/widget/actions/runs/42'
  const root = await mount(run({ auth_method: 'github_oidc', ci_run_url: log }))
  const links = root.querySelectorAll<HTMLAnchorElement>('#output a')
  expect(links).toHaveLength(1)
  expect(links[0]!.href).toBe(log)
  expect(links[0]!.target).toBe('_blank')
  expect(links[0]!.rel).toBe('noopener noreferrer')
  expect(text(root.querySelector('#output'))).toBe(
    'Output: CI log (opens in a new tab)',
  )
})

// @verifies REQ-0010.
test('points to the checks of the commit on GitHub for the output, or says where the run took place', async () => {
  const root = await mount()
  const link = root.querySelector<HTMLAnchorElement>('#output a')!
  expect(link.href).toBe(`https://${repository}/commit/${commit}/checks`)
  expect(link.target).toBe('_blank')
  expect(text(root.querySelector('#output'))).toBe(
    'Output: checks of the commit on GitHub (opens in a new tab)',
  )
  expect(
    root
      .querySelector('#output')!
      .compareDocumentPosition(root.querySelector('#results')!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()

  document.body.replaceChildren()
  const unstored = await mount(run({ ci_run_url: null }))
  expect(unstored.querySelector<HTMLAnchorElement>('#output a')!.href).toBe(
    `https://${repository}/commit/${commit}/checks`,
  )

  document.body.replaceChildren()
  const other = await mount(run({ repository: 'gitlab.com/acme/widget' }))
  expect(other.querySelector('#output a')).toBeNull()
  expect(text(other.querySelector('#output'))).toContain(
    'in the CI job or the developer',
  )
})

test('keeps the record of the attestation at the end', async () => {
  const root = await mount(run({ linked_commit: 'e'.repeat(40) }))
  const strip = root.querySelector<FactStrip>('#record ~ pb-fact-strip')!
  expect(strip.items.map(({ term }) => term)).toEqual([
    'Attestation ID',
    'Received',
    'Commit',
    "Commit linked by the sender's local hook",
    'Repository',
  ])
})

test('names a run without a commit without a commit crumb', async () => {
  const value = run({ execution_points: ['commit-msg'] })
  delete value.commit
  const root = await mount(value)
  const crumbs = root.querySelector<HTMLElement & { crumbs: Crumb[] }>(
    'pb-breadcrumb',
  )!.crumbs
  expect(crumbs.map(({ label }) => label)).toEqual([
    'Repositories',
    'acme',
    'widget',
    'Run',
  ])
})

test.each([
  ['invalid_identifier', 'Invalid run identifier', false],
  ['attestation_not_found', 'Run not found', false],
  ['ledger_unavailable', 'Ledger unavailable', true],
] as const)('shows %s as its own state', async (code, heading, retryable) => {
  detail.mockRejectedValue(new ApiError(code))
  const view = new DetailView()
  view.attestationId = 'id'
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot?.querySelector('pb-error-state')).not.toBeNull(),
  )
  const error = view.shadowRoot!.querySelector<ErrorState>('pb-error-state')!
  expect(error.heading).toBe(heading)
  expect(error.retryable).toBe(retryable)
  if (code === 'attestation_not_found') {
    expect(error.message).toContain('a repository you cannot see')
  }
})

test('reports loading and cancels work on disposal', async () => {
  detail.mockReturnValue(new Promise(() => {}))
  const view = new DetailView()
  view.attestationId = 'id'
  document.body.append(view)
  await view.updateComplete
  expect(view.shadowRoot!.querySelector('[role=status]')?.textContent).toBe(
    'Loading…',
  )
  const [, signal] = detail.mock.calls[0]!
  view.remove()
  expect(signal.aborted).toBe(true)
})

const unregisteredAdvice =
  'No registered rule matches: register this rule version; if the run used an older CLI than the registration, update the CLI and run again.'
const mismatchAdvice =
  'The files that ran differ from the registered rule: run the registered files without local changes, or give the changed files a new version and register it.'

// @verifies REQ-0010, REQ-0024.
test('counts the unverified results of bound Rule Sets and says what to do for each reason', async () => {
  const unverified = (reason: 'unregistered' | 'mismatch') =>
    ({ status: 'unverified', reason }) as const
  const root = await mount(
    run({
      results: [
        result('Format', 'PASS', member('format'), unverified('mismatch')),
        result('Build', 'PASS', member('build'), unverified('unregistered')),
        result(
          'Local',
          'PASS',
          { ...member('local'), source: repository },
          unverified('unregistered'),
        ),
        result('Loose', 'PASS', undefined, unverified('unregistered')),
      ],
    }),
  )
  const sentence = root.querySelector('.unverified')!
  expect(text(sentence)).toBe(
    '2 results are unverified and do not count for a requirement.',
  )
  expect([...root.querySelectorAll('.advice li')].map(text)).toEqual([
    unregisteredAdvice,
    mismatchAdvice,
  ])
  expect(
    sentence.compareDocumentPosition(root.querySelector('#results')!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

// @verifies REQ-0010, REQ-0024.
test('names one unverified result in the singular with only its reason', async () => {
  const root = await mount()
  expect(text(root.querySelector('.unverified'))).toBe(
    '1 result is unverified and does not count for a requirement.',
  )
  expect([...root.querySelectorAll('.advice li')].map(text)).toEqual([
    mismatchAdvice,
  ])
})

// @verifies REQ-0010.
test('says nothing about unverified results that are only local rules or unassigned', async () => {
  const root = await mount(
    run({
      results: [
        result(
          'Local',
          'PASS',
          { ...member('local'), source: repository },
          { status: 'unverified', reason: 'unregistered' },
        ),
        result('Loose', 'PASS', undefined, {
          status: 'unverified',
          reason: 'mismatch',
        }),
      ],
    }),
  )
  expect(root.querySelector('.unverified, .advice')).toBeNull()
})

const earlierId = '00000000-0000-4000-8000-000000000000'

/** The lines under the names of the rules that did not pass. */
const passLines = (root: ShadowRoot) =>
  [...root.querySelectorAll<DataTable>('pb-data-table')]
    .flatMap((table) => [...table.shadowRoot!.querySelectorAll('th .meta')])
    .map(text)

// @verifies REQ-0010.
test('says when each rule that did not pass last passed, linked to that run, and whether its version changed since', async () => {
  const value = run()
  const earlier = run({
    id: earlierId,
    execution_points: ['pre-push'],
    results: [
      result('Build', 'PASS', { ...member('build'), version: '0.9' }),
      result('Lint', 'PASS', member('lint')),
    ],
  })
  const view = new DetailView()
  serve(value)
  detail.mockImplementation(async (id) => (id === earlierId ? earlier : value))
  runs.mockResolvedValue([earlier])
  view.attestationId = value.id
  document.body.append(view)
  const root = view.shadowRoot!
  await vi.waitFor(() =>
    expect(passLines(root)).toEqual([
      'Last passed at pre-push with version 0.9; the version changed since',
      'Last passed at pre-push with the same version',
    ]),
  )
  const time = root
    .querySelector('pb-data-table')!
    .shadowRoot!.querySelector('th .meta pb-relative-time') as HTMLElement & {
    href: string
  }
  expect(time.href).toBe(`/runs/${earlierId}`)
  expect(runs.mock.calls.map(([options]) => options)).toEqual(
    ['build', 'lint'].map((id) => ({
      repository,
      rule_source: catalog,
      rule_path: `rules/${id}`,
      rule_id: id,
      rule_status: 'PASS',
      before: runId,
      limit: 1,
    })),
  )
  // One read of the run shown and one of the earlier run both rules passed in.
  expect(detail).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0010.
test('says that no earlier pass is recorded, and reads nothing for a run that passed', async () => {
  const root = await mount()
  await vi.waitFor(() =>
    expect(passLines(root)).toEqual([
      'No earlier pass recorded',
      'No earlier pass recorded',
    ]),
  )
  document.body.replaceChildren()
  runs.mockClear()
  await mount(run({ overall: 'PASS', results: [result('a', 'PASS')] }))
  expect(runs).not.toHaveBeenCalled()
})

// @verifies REQ-0010.
test('keeps the results when the last passes cannot be read', async () => {
  serve(run())
  runs.mockRejectedValue(new ApiError('ledger_unavailable'))
  const view = new DetailView()
  view.attestationId = runId
  document.body.append(view)
  const root = view.shadowRoot!
  await vi.waitFor(() =>
    expect(root.textContent).toContain(
      'When the failed rules last passed could not be read.',
    ),
  )
  expect(passLines(root)).toEqual([])
  expect(root.querySelector('pb-data-table')).not.toBeNull()
})

// @verifies REQ-0010.
test('bounds the reads of the last passes and says so', async () => {
  const root = await mount(
    run({
      results: Array.from({ length: 12 }, (_, index) =>
        result(`r${index}`, 'FAIL', member(`r${index}`)),
      ),
    }),
  )
  await vi.waitFor(() => expect(passLines(root)).toHaveLength(10))
  expect(runs).toHaveBeenCalledTimes(10)
  expect(root.textContent).toContain(
    'The last pass is shown for 10 of 12 rules that did not pass.',
  )
})

// @verifies REQ-0010.
test.each([
  ['a check beside AI reviews', {}, 'please run --at check --checks-only'],
  ['checks only', { results: [result('a', 'FAIL')] }, 'please run --at check'],
  [
    'an AI review before a push',
    {
      execution_points: ['pre-push'],
      results: [result('a', 'FAIL', undefined, undefined, 'review')],
    },
    'please run --at pre-push',
  ],
  [
    'an AI review in CI, which needs a commit to compare with',
    { results: [result('a', 'FAIL', undefined, undefined, 'review')] },
    undefined,
  ],
  [
    'a commit message',
    { execution_points: ['commit-msg'], results: [result('a', 'FAIL')] },
    undefined,
  ],
  [
    'several checkpoints',
    { execution_points: ['pre-push', 'check'], results: [result('a', 'FAIL')] },
    undefined,
  ],
  [
    'a passed run',
    { overall: 'PASS', results: [result('a', 'PASS')] },
    undefined,
  ],
] as const)(
  'gives the exact command to repeat %s',
  async (_, value, command) => {
    const root = await mount(run(value as Partial<Attestation>))
    expect(root.querySelector('#run-locally code')?.textContent).toBe(command)
  },
)

// @verifies REQ-0010, REQ-0089.
describe('rules that were not triggered', () => {
  const triggered = {
    file_change_triggers: true,
    execution_points: ['pre-commit', 'check'],
  }

  function registered(extra: Partial<RegisteredRuleSetVersion['members'][0]>) {
    const set = registration('baseline', 'Baseline', [
      member('license'),
      member('review'),
    ])
    return {
      ...set,
      members: set.members.map((entry) =>
        entry.id === 'review' ? { ...entry, ...extra } : entry,
      ),
    }
  }

  async function mounted(
    extra: Parameters<typeof registered>[0],
    results = [result('License', 'PASS', member('license'))],
  ) {
    const value = run({
      overall: 'PASS',
      rule_sets: [binding('baseline')],
      results,
    })
    serve(value)
    setVersions.mockResolvedValue([registered(extra)])
    const view = new DetailView()
    view.attestationId = value.id
    document.body.append(view)
    await vi.waitFor(() =>
      expect(view.shadowRoot!.querySelector('#verdict')).not.toBeNull(),
    )
    return view.shadowRoot!
  }

  test('are named by Rule Set and count as passed', async () => {
    const root = await mounted(triggered)
    const block = root.querySelector('#not-triggered')!
    expect(text(block)).toBe('Not triggered: review · 1.0 (Baseline · 1.0)')
    expect(
      [...block.querySelectorAll('a')].map((link) => link.getAttribute('href')),
    ).toEqual([
      '/glossary#not-triggered',
      rulePath(member('review'), member('review').version),
    ])
    expect(text(root.querySelector('.passed summary'))).toBe(
      'Baseline · 1.0 · Passed in full · 1 rule',
    )
    expect(text(root.querySelector('#verdict'))).toMatch(
      /^Passed: the 1 rule passed\./u,
    )
  })

  test('are named and count as passed when registered without their checkpoints', async () => {
    const root = await mounted({ file_change_triggers: true })
    expect(text(root.querySelector('#not-triggered'))).toBe(
      'Not triggered: review · 1.0 (Baseline · 1.0)',
    )
    expect(root.querySelector('.passed')).not.toBeNull()
  })

  test('are named and count as passed when the run reports them as not run', async () => {
    const root = await mounted(triggered, [
      result('License', 'PASS', member('license')),
      result('Review', 'NOT_RUN', member('review')),
    ])
    expect(text(root.querySelector('#not-triggered'))).toBe(
      'Not triggered: review · 1.0 (Baseline · 1.0)',
    )
    expect(text(root.querySelector('.passed summary'))).toBe(
      'Baseline · 1.0 · Passed in full · 2 rules',
    )
    expect(text(root.querySelector('#verdict'))).toMatch(
      /^Passed: 1 of 2 rules passed, 1 did not run\./u,
    )
  })

  test.each([
    ['has no triggers', { execution_points: ['check'] }, undefined],
    [
      'has no triggers and is reported as not run',
      { execution_points: ['check'] },
      [
        result('License', 'PASS', member('license')),
        result('Review', 'NOT_RUN', member('review')),
      ],
    ],
    ['belongs to a run without results', triggered, []],
  ])('leave out a rule that %s', async (_, extra, results) => {
    const root = await mounted(extra, results)
    expect(root.querySelector('#not-triggered')).toBeNull()
    expect(root.querySelector('.passed')).toBeNull()
  })

  // @verifies REQ-0010.
  test.each([
    ['runs at another checkpoint', { execution_points: ['pre-push'] }],
    [
      'would be triggered at another checkpoint',
      { ...triggered, execution_points: ['pre-push'] },
    ],
    ['is disabled and declares triggers', { ...triggered, enabled: false }],
  ])(
    'and a Rule Set passes in full without a member that %s',
    async (_, extra) => {
      const root = await mounted(extra)
      expect(root.querySelector('#not-triggered')).toBeNull()
      expect(text(root.querySelector('.passed summary'))).toBe(
        'Baseline · 1.0 · Passed in full · 1 rule',
      )
    },
  )
})

// @verifies REQ-0010, REQ-0089.
describe('a Rule Set is judged as the ledger judges it', () => {
  const heading = async (root: ShadowRoot) => {
    const table = root.querySelector<DataTable>('pb-data-table')!
    await table.updateComplete
    return text(table.shadowRoot!.querySelector('th[scope="rowgroup"]'))
  }

  async function judged(
    members: Partial<RegisteredRuleSetVersion['members'][0]>[],
    results: Result[],
    registeredVersion = '1.0',
  ) {
    const set = registration('baseline', 'Baseline', [
      member('license'),
      member('review'),
    ])
    const value = run({ rule_sets: [binding('baseline')], results })
    serve(value)
    setVersions.mockResolvedValue([
      {
        ...set,
        version: registeredVersion,
        members: set.members.map((entry, index) => ({
          ...entry,
          ...members[index],
        })),
      },
    ])
    const view = new DetailView()
    view.attestationId = value.id
    document.body.append(view)
    await vi.waitFor(() =>
      expect(view.shadowRoot!.querySelector('#verdict')).not.toBeNull(),
    )
    return view.shadowRoot!
  }

  const license = result('License', 'PASS', member('license'))

  test.each([
    ['without a result', []],
    ['with a failure', [result('Review', 'FAIL', member('review'))]],
  ])(
    'a disabled member %s does not keep it from passing in full',
    async (_, results) => {
      const root = await judged(
        [{}, { enabled: false, execution_points: ['check'] }],
        [license, ...results],
      )
      expect(text(root.querySelector('.passed summary'))).toBe(
        'Baseline · 1.0 · Passed in full · 1 rule',
      )
      expect(root.querySelector('#not-triggered')).toBeNull()
      expect(
        root.textContent?.includes('do not count for a requirement') ?? false,
      ).toBe(results.length > 0)
    },
  )

  test('a version whose members are all disabled passed in full', async () => {
    const root = await judged(
      [{ enabled: false }, { enabled: false }],
      [result('Local', 'PASS', member('local'))],
    )
    expect(root.querySelector('.passed')).not.toBeNull()
  })

  test('a verified pass of another version of a member counts and stands under its Rule Set', async () => {
    const root = await judged(
      [],
      [
        license,
        result('Review', 'PASS', { ...member('review'), version: '1.1' }),
      ],
    )
    expect(text(root.querySelector('.passed summary'))).toBe(
      'Baseline · 1.0 · Passed in full · 2 rules',
    )
    expect(root.textContent).not.toContain('do not count for a requirement')
  })

  test('every result of a member has to pass', async () => {
    const root = await judged(
      [],
      [
        license,
        result('Review', 'PASS', member('review')),
        result('Review again', 'PASS', member('review'), {
          status: 'unverified',
          reason: 'mismatch',
        }),
      ],
    )
    expect(await heading(root)).toBe('Baseline · 1.0 · Not passed in full')
  })

  test('a version registered as A.B.0 is the bound version A.B', async () => {
    const root = await judged(
      [],
      [license, result('Review', 'PASS', member('review'))],
      '1.0.0',
    )
    expect(root.querySelector('.passed')).not.toBeNull()
  })
})

/** Opens a run of the preview with the Rule Sets its fixtures register. */
async function mountFixture(target: string) {
  const value = respond(target)!.body as Attestation
  serve(value)
  setVersions.mockImplementation((identity) => {
    const { status, body } = respond(`/v1/rule-sets/detail?${identity}`)!
    return status === 200
      ? Promise.resolve(body as RegisteredRuleSetVersion[])
      : Promise.reject(new ApiError('rule_set_not_found'))
  })
  const view = new DetailView()
  view.attestationId = value.id
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#verdict')).not.toBeNull(),
  )
  return { value, root: view.shadowRoot! }
}

/** The results that show without opening anything. */
function visibleResults(root: ShadowRoot) {
  return [...root.querySelectorAll<DataTable>('pb-data-table')]
    .filter((table) => !table.closest('details'))
    .flatMap(({ groups = [], rows = [] }) => [
      ...groups.flatMap((group) => group.rows),
      ...rows,
    ])
    .map((row) => (row as unknown as { result: Result }).result)
}

// @verifies REQ-0010.
test('shows a failed rule of a local run whose Rule Set registers it for other checkpoints', async () => {
  const { value, root } = await mountFixture(
    '/v1/attestations/00000000-0000-4000-8000-00000000007c',
  )
  const failed = value.results.filter(({ status }) => status === 'FAIL')
  expect(failed).toHaveLength(1)
  expect(visibleResults(root)).toContain(failed[0])
  expect(root.querySelector('.passed')).toBeNull()
})

// @verifies REQ-0010.
test('shows every failed rule and error of every run without opening anything', async () => {
  const hidden: string[] = []
  // Runs that differ only in their identity, sender and time render the same results.
  const targets = new Map(
    fixtureTargets.details.map((target) => {
      const { results, rule_sets, execution_points } = respond(target)!
        .body as Attestation
      return [JSON.stringify([results, rule_sets, execution_points]), target]
    }),
  )
  for (const target of targets.values()) {
    const { value, root } = await mountFixture(target)
    const visible = visibleResults(root)
    for (const reported of value.results) {
      if (
        ['FAIL', 'ERROR'].includes(reported.status) &&
        !visible.includes(reported)
      ) {
        hidden.push(`${target} ${reported.id}`)
      }
    }
    document.body.replaceChildren()
  }
  expect(hidden).toEqual([])
})
