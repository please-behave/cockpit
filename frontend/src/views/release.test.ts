// @verifies REQ-0004, REQ-0015, REQ-0016, REQ-0032.
import { afterEach, expect, test, vi } from 'vitest'
import { respond } from '../../../tools/preview/fixtures.mjs'
import type { NextSteps } from '../components/pb-next-steps'
import type {
  PointInTimeReport,
  ReleaseDetail,
  RepositoryOverview,
  RequiredRuleSet,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { Crumb } from '../components/pb-breadcrumb'
import type { DataTable } from '../components/pb-data-table'
import type { FactStrip } from '../components/pb-fact-strip'
import { releasePath } from './evidence-address'
import type { ReleaseView } from './release'
import { routeFor } from './router'

const repository = 'github.com/acme/return-navigation'
const markup = '<img src=x onerror=alert(1)>'

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Answers each read from the fixtures, or from a replacement for the reads whose path starts with its key. */
async function mount(path: string, replacements: Record<string, unknown> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const replaced = Object.entries(replacements).find(([prefix]) =>
        target.startsWith(prefix),
      )
      if (replaced) {
        return replaced[1] instanceof Error
          ? Response.json({ code: 'ledger_unavailable' }, { status: 503 })
          : Response.json(replaced[1])
      }
      const fixture = respond(target)!
      return Response.json(fixture.body, { status: fixture.status })
    }),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return app.shadowRoot!.querySelector<ReleaseView>('pb-release')!.shadowRoot!
}

async function open(path: string, replacements?: Record<string, unknown>) {
  const root = await mount(path, replacements)
  await vi.waitFor(() =>
    expect(
      root.querySelector('#verdict, pb-error-state, #candidates'),
    ).not.toBeNull(),
  )
  return root
}

const textOf = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

const detailOf = (version: string, repo = repository) =>
  respond(
    `/v1/releases/detail?${new URLSearchParams({ repository: repo, version })}`,
  )!.body as ReleaseDetail

const released = detailOf('2.0')
const day = released.received_at.slice(0, 10)
const short = released.commit.slice(0, 7)
const reportPath = '/v1/reports/point-in-time?'
const fixtureReport = respond(
  `${reportPath}${new URLSearchParams({ repository, date: day })}`,
)!.body as PointInTimeReport

function required(
  id: string,
  minimum: string,
  waiver: PointInTimeReport['sets'][number]['waiver'] = null,
): PointInTimeReport['sets'][number] {
  const bound = released.evidence!.rule_sets.find((set) => set.id === id)
  return {
    ...fixtureReport.sets[0]!,
    set: bound
      ? { source: bound.source, path: bound.path, id }
      : { ...fixtureReport.sets[0]!.set, id },
    minimum_version: minimum,
    waiver,
    outcome: 'met',
  }
}

const report = (sets: PointInTimeReport['sets'], history = true) => ({
  ...fixtureReport,
  history,
  sets,
})

test('places the release under its repository, offers no return link and states the two limits', async () => {
  const root = await open(releasePath(repository, '2.0'))
  expect(root.querySelector('h1:not(.assistive)')?.textContent).toBe(
    'Release 2.0',
  )
  expect(
    root.querySelector<HTMLElement & { crumbs: Crumb[] }>('pb-breadcrumb')!
      .crumbs,
  ).toEqual([
    { label: 'Repositories', href: '/repositories' },
    { label: 'acme', href: '/repositories?org=acme' },
    {
      label: 'return-navigation',
      href: '/repositories/acme/return-navigation',
    },
    { label: '2.0' },
  ])
  expect(root.textContent).not.toContain('Back to')
  const notes = root.querySelector<HTMLDetailsElement>('#counting')!
  expect(notes.open).toBe(false)
  expect(textOf(notes)).toContain(
    'A requirement that started later on the day of the release counts as required, and “verified” is judged against the rules as they are registered today.',
  )
  expect(root.textContent).not.toMatch(/approved|allowed/iu)
})

// @verifies REQ-0032.
test.each([
  ['2.0', releasePath(repository, '2.0')],
  ['1.8', releasePath(repository, '1.8')],
])(
  'says under the verdict of release %s that it is no approval',
  async (_, path) => {
    const root = await open(path)
    const sentence = root.querySelector('#verdict ~ .records')!
    expect(textOf(sentence)).toBe(
      'Evidence, not an approval. What the cockpit does not hold',
    )
    expect(sentence.querySelector('a')?.getAttribute('href')).toBe(
      '/glossary#what-the-cockpit-does-not-hold',
    )
  },
)

const detailPath = '/v1/releases/detail'
type RequiredSet = RequiredRuleSet

const listed = (
  id: string,
  minimum: string,
  facts: Partial<RequiredSet> = {},
): RequiredSet => ({
  ...released.verdict.sets![0]!,
  set: { ...released.verdict.sets![0]!.set, path: `sets/${id}`, id },
  minimum_version: minimum,
  waiver: null,
  met: false,
  bound: null,
  ...facts,
})

/** A detail whose verdict lists the given Rule Sets and counts them as the ledger does. */
const withSets = (sets: RequiredSet[]) => {
  const met = sets.filter((entry) => entry.met).length
  const waived = sets.filter((entry) => entry.waiver).length
  return {
    ...released,
    verdict: {
      state: met + waived === sets.length ? 'full' : 'not_full',
      required: sets.length,
      met,
      waived,
      sets,
    },
  }
}

const passed = { version: '1.0', complete: true }
const plannedWaiver = { reason: 'Migration planned.', expires: '2099-01-31' }
const withVerdict = (requiredSets: number, metSets: number, waivedSets = 0) =>
  withSets(
    Array.from({ length: requiredSets }, (_, index) =>
      listed(`set-${index}`, '1.0', {
        met: index < metSets,
        bound: index < metSets ? passed : null,
        waiver:
          index >= metSets && index < metSets + waivedSets
            ? plannedWaiver
            : null,
      }),
    ),
  )

// @verifies REQ-0032, REQ-0067.
test.each([
  [
    'every required Rule Set met',
    withVerdict(1, 1),
    `Evidenced in full: the 1 Rule Set required on was met for commit ${short}.`,
  ],
  [
    'a waiver',
    withVerdict(2, 1, 1),
    `Evidenced in full: all 2 Rule Sets required on were met for commit ${short}, 1 of them by a waiver.`,
  ],
  [
    'one Rule Set not met',
    withVerdict(2, 1),
    `Not evidenced in full: 1 of 2 Rule Sets required on was not met for commit ${short}.`,
  ],
  [
    'no Rule Set met',
    withVerdict(2, 0),
    `Not evidenced in full: 2 of 2 Rule Sets required on were not met for commit ${short}.`,
  ],
  [
    'nothing required',
    withVerdict(0, 0),
    'Nothing was required of return-navigation on .',
  ],
] as const)(
  'states the verdict of the ledger for %s',
  async (_, detail, sentence) => {
    const root = await open(releasePath(repository, '2.0'), {
      [detailPath]: detail,
    })
    const verdict = root.querySelector('#verdict')!
    expect(textOf(verdict)).toBe(sentence)
    expect(
      verdict.querySelector<HTMLElement & { value: string }>('pb-date')?.value,
    ).toBe(day)
    if (detail.verdict.required > 0) {
      expect(verdict.querySelector('a')?.getAttribute('href')).toBe(
        `/commits/detail?${new URLSearchParams({ repository, commit: released.commit })}`,
      )
    }
  },
)

// @verifies REQ-0032.
test('states the verdict and what was required from the release detail even when the point in time report cannot be read', async () => {
  const root = await open(releasePath(repository, '2.0'), {
    [reportPath]: new Error('ledger unavailable'),
  })
  const { required: requiredSets, met, waived } = released.verdict
  expect(textOf(root.querySelector('#verdict'))).toBe(
    `Not evidenced in full: ${requiredSets! - met! - waived!} of ${requiredSets} Rule Sets required on were not met for commit ${short}.`,
  )
  const table = root.querySelector<DataTable>('#required ~ pb-data-table')!
  await table.updateComplete
  expect(table.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(
    requiredSets!,
  )
})

const notKnowable = {
  state: 'not_knowable',
  required: null,
  met: null,
  waived: null,
} as const

// @verifies REQ-0032.
test.each([
  [
    'no CI run',
    () => releasePath(repository, '1.8'),
    {},
    `Not knowable: no CI run is recorded for commit ${detailOf('1.8').commit.slice(0, 7)}.`,
  ],
  [
    'no state recorded by the end of the day',
    () => releasePath(repository, '2.0'),
    { [detailPath]: { ...released, verdict: { ...notKnowable, sets: null } } },
    'Not knowable: no state of return-navigation is recorded by the end of .',
  ],
] as const)(
  'says that it cannot be known for %s',
  async (_, path, replacements, sentence) => {
    const root = await open(path(), replacements)
    expect(textOf(root.querySelector('#verdict'))).toBe(sentence)
  },
)

// @verifies REQ-0032, REQ-0078.
test('states who reported the release, how it was authenticated and how many results of its CI run are verified', async () => {
  const runs = respond(
    `/v1/commits/detail?${new URLSearchParams({ repository, commit: released.commit })}`,
  )!.body as { id: string; results: { verification: { status: string } }[] }[]
  const ci = runs.find(({ id }) => id === released.evidence!.id)!
  const verified = ci.results.filter(
    ({ verification }) => verification.status === 'verified',
  ).length
  const root = await open(releasePath(repository, '2.0'))
  expect(textOf(root.querySelector('#trust'))).toBe(
    `Reported by ${released.sender} · authenticated by GitHub OIDC · ${verified} of ${ci.results.length} results verified`,
  )

  const { repository: markupRepository, version } = (
    respond('/v1/releases/latest')!.body as {
      repository: string
      version: string
    }[]
  ).find((entry) => entry.version.startsWith('release-<'))!
  document.body.replaceChildren()
  const keyed = await open(releasePath(markupRepository, version, true))
  expect(textOf(keyed.querySelector('#trust'))).toContain(
    'API key, self-asserted and not bound to the repository',
  )
  expect(keyed.textContent).toContain(markup)
  expect(keyed.querySelector('img')).toBeNull()
})

// @verifies REQ-0032.
test('states that a CI run is recorded whenever the release evidence names one, also when the commit read leaves it out', async () => {
  const releases = respond('/v1/releases/latest?limit=100')!.body as {
    repository: string
    version: string
    commit: string
    evidence: unknown
  }[]
  const withEvidence = releases.filter((entry) => entry.evidence !== null)
  const beyond = withEvidence.find((entry) => {
    const detail = detailOf(entry.version, entry.repository)
    const runs = respond(
      `/v1/commits/detail?${new URLSearchParams({ repository: entry.repository, commit: entry.commit })}`,
    )!.body as { id: string }[]
    return !runs.some(({ id }) => id === detail.evidence!.id)
  })!
  const root = await open(releasePath(beyond.repository, beyond.version))
  const evidence = textOf(
    root.querySelector('section[aria-labelledby="evidence"]'),
  )
  expect(textOf(root.querySelector('#trust'))).toContain('results not read')
  expect(evidence).toContain(
    'The ledger records a CI run as the evidence of this release, with the result . It is not among the 100 runs of this commit that the ledger returns',
  )
  const pills = root.querySelectorAll<HTMLElement & { status: string }>(
    'section[aria-labelledby="evidence"] > p pb-status-pill',
  )
  expect([...pills].map(({ status }) => status)).toEqual([
    detailOf(beyond.version, beyond.repository).evidence!.overall,
  ])
  expect(evidence).not.toContain('No run is recorded')

  document.body.replaceChildren()
  const unread = await open(releasePath(repository, '2.0'), {
    '/v1/commits/detail': new Error('unavailable'),
  })
  expect(textOf(unread.querySelector('#trust'))).toContain('results not read')
  expect(
    textOf(unread.querySelector('section[aria-labelledby="evidence"]')),
  ).toContain(
    'The runs of this commit could not be read. The ledger records a CI run as the evidence of this release, with the result . Its results could not be read.',
  )
})

test('names when it was released, its commit, where it runs and the previous release', async () => {
  const root = await open(releasePath(repository, '2.0'))
  const strip = root.querySelector<FactStrip>('pb-fact-strip')!
  expect(strip.items.map(({ term }) => term)).toEqual([
    'Released',
    'Commit',
    'Where it runs',
    'Previous release',
  ])
  await strip.updateComplete
  const facts = strip.shadowRoot!
  expect(facts.textContent?.replaceAll('\u00a0', ' ')).toMatch(
    /production, test-001, test-002 and \d+ more targets/u,
  )
  expect(facts.querySelector('dd a[data-route]')?.getAttribute('href')).toBe(
    releasePath(repository, '1.11'),
  )
})

const columnsOf = (table: DataTable) =>
  [...table.shadowRoot!.querySelectorAll('thead th')].map(textOf)

const outcomeCells = (table: DataTable) =>
  [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    textOf(row.querySelector('td')),
  )

// @verifies REQ-0032.
test('names no rules of a failing Rule Set for a ledger that does not list them', async () => {
  const { sets } = released.verdict
  const root = await open(releasePath(repository, '2.0'), {
    '/v1/releases/detail?': {
      ...released,
      verdict: {
        ...released.verdict,
        sets: sets!.map(({ non_passing_members: _, ...entry }) => entry),
      },
    },
  })
  const table = root.querySelector<DataTable>('#required ~ pb-data-table')!
  await table.updateComplete
  expect(outcomeCells(table).at(-1)).toMatch(/^Not passed in full: used 1\.0/u)
  expect(outcomeCells(table).join()).not.toContain('Not passed:')
})

// @verifies REQ-0032.
test('explains the verdict with the Rule Sets it lists, naming each outcome from the facts of the ledger', async () => {
  const root = await open(releasePath(repository, '2.0'))
  const table = root.querySelector<DataTable>('#required ~ pb-data-table')!
  await table.updateComplete
  expect(columnsOf(table)).toEqual(['Rule Set', 'Outcome for this commit'])
  expect(textOf(table.previousElementSibling)).toMatch(/^Policy: acme\//u)
  expect(
    [...table.shadowRoot!.querySelectorAll('tbody th')].map((cell) =>
      textOf(cell)?.replaceAll('\u00a0', ' '),
    ),
  ).toEqual(
    released.verdict.sets!.map(
      ({ set, minimum_version }) => `${set.id} · ${minimum_version}`,
    ),
  )
  expect(
    outcomeCells(table).map((cell) => cell?.replaceAll('\u00a0', ' ')),
  ).toEqual([
    'Waived: The move to the new baseline waits for the next build image. Until .1.11: Not passed in full',
    'Met: used 2.01.11: Not passed in full',
    'Version too old: needed 2.0 or newer, used 1.01.11: Not adopted',
    // The previous release had the same outcome, so it is not repeated.
    'Not adopted',
    expect.stringMatching(
      /^Not passed in full: used 1\.0 · Not passed: .+ FAIL, license-file .+, no-secrets .+\.1\.11: Not adopted$/u,
    ),
  ])
  const met = [...table.shadowRoot!.querySelectorAll('tbody tr')].find((row) =>
    textOf(row)?.includes('Met'),
  )!
  const used = met.querySelector('td a')!
  expect(textOf(used)).toBe('2.0')
  expect(
    new URL(used.getAttribute('href')!, location.origin).searchParams.get(
      'version',
    ),
  ).toBe('2.0')
  expect(root.textContent).not.toContain('could not be matched')
})

// @verifies REQ-0032.
test('names the policy of each Rule Set once they come from different policy states', async () => {
  const other = listed('security', '1.0')
  const root = await open(releasePath(repository, '2.0'), {
    [detailPath]: withSets([
      listed('baseline', '1.0'),
      { ...other, policy: { ...other.policy, commit: 'f'.repeat(40) } },
    ]),
  })
  const table = root.querySelector<DataTable>('#required ~ pb-data-table')!
  await table.updateComplete
  expect(columnsOf(table)).toEqual([
    'Rule Set',
    'Outcome for this commit',
    'Policy',
  ])
  expect(root.querySelector('.policy')).toBeNull()
})

// @verifies REQ-0032.
test('says that nothing was used without being required', async () => {
  const root = await open(releasePath(repository, '2.0'), {
    [detailPath]: withSets(
      released.evidence!.rule_sets.map(({ source, path, id, version }) => ({
        ...listed(id, version, { met: true, bound: passed }),
        set: { source, path, id },
      })),
    ),
  })
  const section = requiredSection(root)
  expect(section.textContent).toContain(
    'No Rule Set was used without being required.',
  )
  expect(section.querySelector('h3')).toBeNull()
})

// @verifies REQ-0032.
test('lists the Rule Sets the CI run bound that the verdict does not list', async () => {
  const root = await open(releasePath(repository, '2.0'), {
    [detailPath]: withSets([
      listed('baseline', '1.0', { met: true, bound: passed }),
    ]),
  })
  const security = released.evidence!.rule_sets.find(
    ({ id }) => id === 'security',
  )!
  const items = [...root.querySelectorAll('.unrequired li')].map((item) =>
    textOf(item)?.replaceAll('\u00a0', ' '),
  )
  expect(items).toHaveLength(1)
  expect(items[0]).toContain(security.name || security.id)
  expect(items[0]).toMatch(/· Passed in full$/u)
})

const unevidenced = 'github.com/acme/missing-evidence'
const unevidencedPath = releasePath(unevidenced, '1.0')
const requiredSection = (root: ShadowRoot) =>
  root.querySelector('section[aria-labelledby="required"]')!

// @verifies REQ-0032.
test('lists what was required on the day of a release without a CI run, never with a recorded outcome', async () => {
  const root = await open(unevidencedPath)
  const section = requiredSection(root)
  expect(textOf(section.querySelector('p'))).toBe(
    '2 Rule Sets were required of missing-evidence on . Whether this release met them cannot be said.',
  )
  const table = section.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(columnsOf(table)).toEqual(['Rule Set', 'Outcome for this commit'])
  expect(
    outcomeCells(table).map((cell) => cell?.replaceAll('\u00a0', ' ')),
  ).toEqual([
    'Not knowable',
    'Waived: The scanner is replaced next month Until .',
  ])
  expect(root.querySelector('.unrequired')).toBeNull()
})

// @verifies REQ-0032.
test.each([
  [
    'one required Rule Set',
    report([required('security', '1.5')]),
    '1 Rule Set was required of missing-evidence on . Whether this release met it cannot be said.',
  ],
  [
    'only a Rule Set no stage requires',
    report([{ ...required('security', '1.5'), outcome: 'not_required' }]),
    'Nothing was required of missing-evidence on .',
  ],
  [
    'no recorded state',
    report([], false),
    'What was required is not knowable: no state of missing-evidence is recorded by the end of .',
  ],
  [
    'a failed read',
    new Error('unavailable'),
    'What was required on could not be read.',
  ],
] as const)(
  'says what was required of a release without a CI run for %s',
  async (_, replacement, sentence) => {
    const root = await open(unevidencedPath, { [reportPath]: replacement })
    expect(textOf(requiredSection(root).querySelector('p'))).toBe(sentence)
  },
)

// @verifies REQ-0032.
test('lists nothing for a release with a CI run but no recorded state on its day', async () => {
  const root = await open(
    releasePath('github.com/acme/unverified-baseline', '1.0'),
  )
  const section = requiredSection(root)
  expect(textOf(section.querySelector('p'))).toBe(
    'What was required is not knowable: no state of unverified-baseline is recorded by the end of .',
  )
  expect(section.querySelector('pb-data-table, .unrequired')).toBeNull()
})

const nextLine = (root: ShadowRoot) =>
  textOf(requiredSection(root).querySelector('.next'))

// @verifies REQ-0032.
test.each([
  [
    'gadget',
    releasePath('github.com/acme/gadget', '1.0'),
    'Next requirement : repository ready.',
  ],
  [
    'return-navigation',
    releasePath(repository, '2.0'),
    'Next requirement : repository not ready (privacy not adopted and 1 more).',
  ],
])(
  'names the next change of the requirements of %s',
  async (_, path, sentence) => {
    const root = await open(path)
    expect(nextLine(root)).toBe(sentence)
  },
)

// @verifies REQ-0032.
test('names the end of a waiver as the next change', async () => {
  const overview = respond('/v1/repositories/overview?include_archived=true')!
    .body as RepositoryOverview
  const date = '2099-01-31'
  const root = await open(releasePath(repository, '2.0'), {
    '/v1/repositories/overview': {
      ...overview,
      repositories: overview.repositories.map((entry) =>
        entry.repository === repository
          ? {
              ...entry,
              policy: {
                outcome: 'waived',
                reasons: [
                  {
                    set: fixtureReport.sets[0]!.set,
                    outcome: 'waived',
                    reason: 'Migration planned.',
                    expires: date,
                  },
                ],
              },
              policy_next: { date, outcome: 'met', reasons: [] },
            }
          : entry,
      ),
    },
  })
  expect(nextLine(root)).toBe('Waiver ends : repository ready.')
})

// @verifies REQ-0032.
test.each([
  [
    'without a next change',
    releasePath('github.com/acme/unverified-baseline', '1.0'),
  ],
  ['outside the overview', '/releases/acme/unrequired/1.0'],
])('names no next change for a repository %s', async (_, path) => {
  const root = await open(path)
  expect(root.querySelector('.next')).toBeNull()
})

const historyOf = () =>
  respond(`/v1/releases?${new URLSearchParams({ limit: '100', repository })}`)!
    .body as { version: string; commit: string }[]

async function compareLink(root: ShadowRoot) {
  const strip = root.querySelector<FactStrip>('pb-fact-strip')!
  await strip.updateComplete
  return strip.shadowRoot!.querySelector<
    HTMLElement & { href: string; text: string }
  >('pb-external-link')
}

// @verifies REQ-0032.
test('links the comparison of the commits of the previous release and this one', async () => {
  const root = await open(releasePath(repository, '2.0'))
  const previous = historyOf().find(({ version }) => version === '1.11')!
  const link = await compareLink(root)
  expect(link?.text).toBe('Compare 1.11…2.0')
  expect(link?.href).toBe(
    `https://github.com/acme/return-navigation/compare/${previous.commit}...${released.commit}`,
  )
})

// @verifies REQ-0032.
test('leaves the previous outcomes out when the previous verdict is not knowable', async () => {
  let details = 0
  const root = await open(releasePath(repository, '2.0'), {
    [detailPath]: {
      toJSON() {
        details += 1
        return details === 1
          ? released
          : { ...released, verdict: { state: 'not_knowable', sets: null } }
      },
    },
  })
  const table = root.querySelector<DataTable>('#required ~ pb-data-table')!
  await table.updateComplete
  expect(outcomeCells(table).join()).not.toContain('1.11:')
})

// @verifies REQ-0032.
test.each([
  ['without an earlier release', { '/v1/releases?': [] }],
  [
    'for another repository form',
    {
      [detailPath]: {
        ...released,
        repository: 'gitlab.com/acme/return-navigation',
      },
    },
  ],
  [
    'when both releases name the same commit',
    {
      '/v1/releases?': historyOf().map((entry) => ({
        ...entry,
        commit: released.commit,
      })),
    },
  ],
])('links no comparison %s', async (_, replacements) => {
  const root = await open(releasePath(repository, '2.0'), replacements)
  expect(await compareLink(root)).toBeNull()
})

async function previousFact(root: ShadowRoot) {
  const strip = root.querySelector<FactStrip>('pb-fact-strip')!
  await strip.updateComplete
  return textOf([...strip.shadowRoot!.querySelectorAll('dd')].at(-1))
}

test('says that the requirements of the previous release are not recorded', async () => {
  const root = await open(releasePath(repository, '2.0'), {
    [reportPath]: report([], false),
  })
  expect(await previousFact(root)).toMatch(
    /^1\.11, its requirements are not recorded/u,
  )
  expect(root.querySelector('#previous')).toBeNull()
})

test('says that the previous release had the same requirements', async () => {
  const root = await open(releasePath(repository, '2.0'))
  expect(await previousFact(root)).toMatch(/^1\.11, same requirements/u)
  expect(root.querySelector('#previous')).toBeNull()
})

test('names what was required for one release and not the other', async () => {
  const now = report([required('security', '1.5'), required('release', '2.0')])
  const then = report([
    required('security', '1.5'),
    required('baseline', '1.0'),
  ])
  const previousDay = '2026-01-02'
  const history = (
    respond(
      `/v1/releases?${new URLSearchParams({ limit: '100', repository })}`,
    )!.body as { version: string; received_at: string }[]
  ).map((entry) =>
    entry.version === '1.11'
      ? { ...entry, received_at: `${previousDay}T10:00:00Z` }
      : entry,
  )
  const root = await open(releasePath(repository, '2.0'), {
    [`${reportPath}${new URLSearchParams({ repository, date: previousDay })}`]:
      then,
    [reportPath]: now,
    '/v1/releases?': history,
  })
  await vi.waitFor(() =>
    expect(root.querySelectorAll('#previous ~ p')).toHaveLength(2),
  )
  expect([...root.querySelectorAll('#previous ~ p')].map(textOf)).toEqual([
    'Required for 2.0 and not for 1.11: release · 2.0.',
    'Required for 1.11 and not for 2.0: baseline · 1.0.',
  ])
})

test('says when no earlier release is recorded', async () => {
  const oldest = (
    respond(
      `/v1/releases?${new URLSearchParams({ limit: '100', repository })}`,
    )!.body as { version: string }[]
  ).at(-1)!.version
  const root = await open(releasePath(repository, oldest))
  expect(await previousFact(root)).toBe('None recorded')
  expect(root.querySelector('#previous')).toBeNull()
})

test('lists the runs of the commit and tells checks from reviews in its CI run', async () => {
  const root = await open(releasePath(repository, '2.0'))
  const runs = [...root.querySelectorAll('.runs li')]
  expect(runs.length).toBeGreaterThan(0)
  const evidence = textOf(root.querySelector('#evidence')!.parentElement)!
  expect(evidence).toMatch(
    /^Evidence CI · (?:.* )?· \d+ checks?, \d+ AI reviews?/u,
  )
  expect(
    root.querySelector('#evidence ~ p:last-child a')?.getAttribute('href'),
  ).toBe(
    `/commits/detail?${new URLSearchParams({ repository, commit: released.commit })}`,
  )
})

test('reports an unknown release and an unknown repository alike', async () => {
  for (const path of [
    releasePath(repository, 'unknown'),
    '/releases/acme/nothing/1.0',
  ]) {
    document.body.replaceChildren()
    const root = await open(path)
    expect(root.querySelector('pb-error-state')).toHaveProperty(
      'heading',
      'Release not found',
    )
  }
})

test('lists the candidates when two hosts hold the organization and name', async () => {
  const overview = respond('/v1/repositories/overview?include_archived=true')!
    .body as RepositoryOverview
  const other = 'gitlab.com/acme/return-navigation'
  const root = await open('/releases/acme/return-navigation/2.0', {
    '/v1/repositories/overview': {
      ...overview,
      repositories: [
        ...overview.repositories,
        { ...overview.repositories[0]!, repository: other },
      ],
    },
  })
  expect(
    [...root.querySelectorAll('#candidates ~ ul a')].map((link) =>
      link.getAttribute('href'),
    ),
  ).toEqual([
    '/releases/acme/return-navigation/2.0?host=github.com',
    '/releases/acme/return-navigation/2.0?host=gitlab.com',
  ])
})

// @verifies REQ-0063.
test('round-trips a release address whose tag holds a slash and URL delimiters', () => {
  const version = 'feature/v1 +?&#%'
  expect(routeFor(releasePath(repository, version, true))).toEqual({
    view: 'release',
    organization: 'acme',
    name: 'return-navigation',
    host: 'github.com',
    version,
  })
  expect(routeFor('/releases/acme/return-navigation/2.0?extra=1').view).toBe(
    'not-found',
  )
})

// @verifies REQ-0063.
test.each([
  ['2.0', '/releases/acme/return-navigation/2.0?host=github.com&org=acme'],
  [
    'feature/x',
    '/releases/acme/return-navigation/feature%2Fx?host=github.com&org=acme',
  ],
])(
  'leads the former address of release %s to the new one',
  async (version, target) => {
    await mount(
      `/releases/detail?${new URLSearchParams({ repository, version, org: 'acme' })}`,
    )
    expect(window.location.pathname + window.location.search).toBe(target)
  },
)

// @verifies REQ-0032.
test('finds the release of a repository the overview does not hold among the latest releases', async () => {
  const root = await open('/releases/acme/unrequired/1.0')
  expect(textOf(root.querySelector('#verdict'))).toBe(
    'Nothing was required of unrequired on .',
  )
})

// @verifies REQ-0024, REQ-0032.
test('says what to do for each reason the CI run has unverified results', async () => {
  const root = await open(
    releasePath('github.com/acme/unverified-baseline', '1.0'),
  )
  await vi.waitFor(() => expect(root.querySelector('.advice')).not.toBeNull())
  expect([...root.querySelectorAll('.advice li')].map(textOf)).toEqual([
    expect.stringMatching(/^No registered rule matches: /u),
    expect.stringMatching(
      /^The files that ran differ from the registered rule: /u,
    ),
  ])
  expect(
    textOf(root.querySelector('.advice')!.previousElementSibling),
  ).toContain('Unverified: ')
})

// @verifies REQ-0032.
test('names why a release has no CI run and shows the CI step, beside the runs of other checkpoints', async () => {
  const root = await open(releasePath(repository, '1.8'))
  const evidence = root.querySelector('section[aria-labelledby="evidence"]')!
  expect(textOf(evidence)).toContain(
    'No CI run is recorded for this commit. The usual causes: CI did not run for this commit, the run did not send its result, or the result names another commit. Once a CI run of this commit arrives, the verdict follows on the next read.',
  )
  expect(evidence.querySelector<NextSteps>('pb-next-steps')!.steps).toEqual([
    'publish',
  ])

  document.body.replaceChildren()
  const other = await open(releasePath(repository, '1.8'), {
    '/v1/commits/detail': [
      {
        id: '1',
        execution_points: ['pre-push'],
        received_at: released.received_at,
        overall: 'PASS',
        results: [],
      },
    ],
  })
  const recorded = other.querySelector('section[aria-labelledby="evidence"]')!
  expect(recorded.querySelectorAll('.runs li')).toHaveLength(1)
  expect(recorded.querySelector('pb-next-steps')).not.toBeNull()

  document.body.replaceChildren()
  const evidenced = await open(releasePath(repository, '2.0'))
  expect(evidenced.querySelector('pb-next-steps')).toBeNull()
})
