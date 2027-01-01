// @verifies REQ-0030, REQ-0033, REQ-0042, REQ-0048, REQ-0071.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  readOnlyRepository,
  respond,
  reviewTargets,
  sharedRowRepository,
  unpolicedAdministeredRepository,
  unpolicedRepository,
  withConditions,
} from '../../../tools/preview/fixtures.mjs'
import type { NextSteps } from '../components/pb-next-steps'
import type {
  Deployment,
  HookCoverageReport,
  PointSummary,
  RegisteredRule,
  RepositoryRuleSets,
  RuleIdentity,
  Summary,
} from '../api/client'
import { CockpitApp } from '../components/app'
import type { CommitLink } from '../components/pb-commit-link'
import type { CalendarDate } from '../components/pb-date'
import type { Tooltip } from '../components/pb-tooltip'
import type { DataTable } from '../components/pb-data-table'
import type { FactStrip } from '../components/pb-fact-strip'
import type { RelativeTime } from '../components/pb-relative-time'
import type { SectionNav } from '../components/pb-section-nav'
import {
  ruleSetChipStyles,
  type RuleSetChip,
} from '../components/pb-rule-set-chip'
import { ruleSetListStyles } from '../components/pb-rule-set-summary'
import type { RuleSetSummary } from '../components/pb-rule-set-summary'
import type { StatusPill } from '../components/pb-status-pill'
import type { Breadcrumb } from '../components/pb-breadcrumb'
import type { RepositoryOverviewEntry, RequiredSet } from '../api/client'
import { repositoryState, repositoryStateLabels } from '../repository-state'
import { repositoryPath, rulePath, ruleSetPath } from './router'
import { parseClass } from '../scope'
import { appliesThrough, requirementsTable } from './repository-policy'
import type { Widget } from '../components/pb-widget'
import { LocalChecksView } from './local-checks'
import { releasePath } from './evidence-address'
import type { RepositoryView } from './repository'
import { repositoryVerdict } from './repository-verdict'
import { relativeTime } from '../relative-time'
import { render } from 'lit'
import { currentDay } from '../time-zone'
import { periodRange } from '../period'
import { collapsedDateIn } from '../../../tools/preview/fixture-days.mjs'

const repository = 'github.com/acme/return-navigation'

const newestPath = (name: string) =>
  `/v1/attestations/newest-by-point?${new URLSearchParams({ repository: name })}`

const coverageQuery = (name: string) =>
  new URLSearchParams({
    repository: name,
    from: periodRange(30, currentDay()).from,
    to: currentDay(),
  })

function overviewTable(root: ShadowRoot) {
  return root.querySelector<DataTable>(
    'pb-data-table[name="repository-checkpoints"]',
  )!
}

function overviewGroups(table: DataTable) {
  return (table.groups ?? []).map((group) => ({
    key: group.key,
    runs: group.rows.map(
      (row) => (row as unknown as { summary: PointSummary }).summary,
    ),
    contexts: group.rows.map(
      (row) =>
        (row as unknown as { summary: PointSummary }).summary.context ?? '',
    ),
  }))
}

function groupHeadings(table: DataTable) {
  return [...table.shadowRoot!.querySelectorAll('th[scope="rowgroup"]')].map(
    (cell) => cell.textContent?.replace(/\s+/gu, ' ').trim(),
  )
}

const originalShowModal = HTMLDialogElement.prototype.showModal
const originalClose = HTMLDialogElement.prototype.close

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  HTMLDialogElement.prototype.showModal = originalShowModal
  HTMLDialogElement.prototype.close = originalClose
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const headOf = (name: string) =>
  overviewEntries().find((entry) => entry.repository === name)!.head!.commit

async function open(
  path: string,
  write: (target: string, init: RequestInit) => Response = () =>
    new Response(null, { status: 204 }),
  overviewPreview?: string,
  answer: (target: string) => Promise<Response | undefined> = async () =>
    undefined,
) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const fetch = vi.fn(async (target: string, init: RequestInit = {}) => {
    if (init.method === 'POST') {
      return write(target, init)
    }
    const answered = await answer(target)
    if (answered) {
      return answered
    }
    const fixture = respond(
      overviewPreview && target.includes('/overview')
        ? `${target}${target.includes('?') ? '&' : '?'}preview=${overviewPreview}`
        : target,
    )!
    return Response.json(fixture.body, { status: fixture.status })
  })
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector('pb-repository')!
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('.sections')).not.toBeNull(),
  )
  return { app, root: view.shadowRoot!, fetch }
}

test.each([repositoryPath(repository)])(
  'opens %s directly with release history and repository attestations',
  async (path) => {
    const { root, fetch } = await open(path)
    expect(root.querySelector('h1')?.textContent).toBe('return-navigation')
    const link = root.querySelector<HTMLAnchorElement>('.canonical a')!
    expect(link.getAttribute('href')).toBe(`https://${repository}`)
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    expect(link.textContent?.trim().replace(/\s+/gu, ' ')).toBe(
      `${repository} (opens in a new tab)`,
    )
    expect(link.querySelector('pb-icon')?.getAttribute('name')).toBe(
      'external-link',
    )
    expect(root.querySelector('section > h2')?.textContent).toBe('State')
    expect(
      [...root.querySelectorAll('.sections > section[id]')].map((section) => [
        section.id,
        section.getAttribute('aria-label') ??
          section.querySelector(':scope > h2')?.textContent,
      ]),
    ).toEqual([
      ['requirements', 'Requirements'],
      ['history', 'History'],
      ['checks', 'Checks'],
      ['delivery', 'Delivery'],
    ])
    expect(
      [...root.querySelectorAll<Widget>('.sections pb-widget')].map(
        (block) => block.heading,
      ),
    ).toEqual([
      'Requirements',
      'History',
      'Latest run per checkpoint',
      'Latest runs',
      'Rules of its own',
      'Releases',
      'Deployments',
    ])
    for (const table of root.querySelectorAll<DataTable>('pb-data-table')) {
      expect(table.hideCaption).toBe(true)
    }
    const table = root.querySelector<DataTable>('#releases pb-data-table')!
    await table.updateComplete
    expect(table.label).toBe('Release history')
    expect(
      [...table.shadowRoot!.querySelectorAll('thead button')].map((button) =>
        button.textContent?.trim(),
      ),
    ).toEqual([
      'Version',
      'CI run',
      'Requirements',
      'Commit',
      'Reported',
      'Rule Sets',
    ])
    expect(table.shadowRoot?.querySelector('[aria-sort]')).toBeNull()
    const rows = [...table.shadowRoot!.querySelectorAll('tbody tr')]
    const versions = rows.map((row) => row.querySelector('th a')!)
    expect(versions.map((anchor) => anchor.textContent)).toEqual([
      '2.0',
      '1.11',
      '1.9',
      '1.8',
      '1.7.0-release-candidate-2026.09.14-build.4711+retention-audit-hotfix',
    ])
    expect(versions[0]!.getAttribute('href')).toBe(
      releasePath(repository, '2.0'),
    )
    expect(
      rows.map(
        (row) => row.querySelector<StatusPill>('pb-status-pill')!.status,
      ),
    ).toEqual(['PASS', 'ERROR', 'PASS', 'No evidence', 'No evidence'])
    expect(
      rows.map(
        (row) =>
          row.querySelector<RuleSetSummary>('pb-rule-set-summary')!.sets.length,
      ),
    ).toEqual([2, 0, 0, 0, 0])
    const commit = rows[0]!.querySelector<CommitLink>('td pb-commit-link')!
    await commit.updateComplete
    expect(commit.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(commit.shadowRoot?.querySelector('code')?.textContent).toBe(
      commit.commit.slice(0, 7),
    )
    expect(root.querySelector<Widget>('#releases')!.link).toBeUndefined()

    const [overview, history] = [
      overviewTable(root),
      root.querySelector<DataTable>('#latest-runs pb-data-table')!,
    ]
    expect(overview!.label).toBe('Latest run per checkpoint')
    expect(overviewGroups(overview!).map((group) => group.key)).toEqual([
      'point:pre-push',
      'point:check',
      'point:commit-msg',
    ])
    // No run of the default repository has a variant, so neither table has that column.
    expect(overview!.columns.map((column) => column.label)).toEqual([
      'Checkpoint',
      'Reported',
      'Result',
      'Commit',
      'Reported by',
    ])
    expect(history!.label).toBe('Latest runs')
    expect(history!.shadowRoot?.querySelectorAll('thead button')).toHaveLength(
      5,
    )
    expect(history!.shadowRoot?.querySelector('[aria-sort]')).toBeNull()
    const filteredHistory =
      '/v1/attestations?limit=6&repository=github.com%2Facme%2Freturn-navigation'
    const all = respond(filteredHistory)!.body as Summary[]
    const expected = all.slice(0, 5)
    expect(history!.rows.map((row) => row.key)).toEqual(
      expected.map((summary) => summary.id),
    )
    expect(all).toHaveLength(6)
    await vi.waitFor(() =>
      expect(root.querySelector<Widget>('#latest-runs')!.link?.label).toMatch(
        /^All \d+\sruns$/u,
      ),
    )
    expect(root.querySelector<Widget>('#latest-runs')!.link).toMatchObject({
      href: '/evidence?period=400&repository=github.com%2Facme%2Freturn-navigation',
    })
    expect(
      history!.shadowRoot
        ?.querySelector('tbody pb-relative-time')
        ?.shadowRoot?.querySelector('a')
        ?.getAttribute('href'),
    ).toBe(`/runs/${expected[0]!.id}`)
    const filteredDeployments =
      '/v1/deployments?limit=100&repository=github.com%2Facme%2Freturn-navigation'
    const firstPage = respond(filteredDeployments)!.body as Deployment[]
    const targets = fetch.mock.calls.map(([target]) => target)
    expect(
      targets.filter((target) => target.startsWith('/v1/rules?')),
    ).not.toHaveLength(0)
    expect(
      targets.filter((target) => !target.startsWith('/v1/rules?')),
    ).toEqual([
      '/v1/repositories/overview?include_archived=true',
      ...['compliance', 'violations', 'exemptions'].map(
        (report) =>
          `/v1/reports/${report}?${new URLSearchParams({
            repository,
            from: periodRange(30, currentDay()).from,
            to: currentDay(),
            ...(report === 'violations' ? { outcomes: 'all' } : {}),
          })}`,
      ),
      `/v1/reports/hook-coverage?${coverageQuery(repository)}`,
      `/v1/repositories/commit-verdict?${new URLSearchParams({ repository, commit: headOf(repository) })}`,
      '/v1/releases?limit=6&repository=github.com%2Facme%2Freturn-navigation',
      newestPath(repository),
      filteredHistory,
      filteredDeployments,
      '/v1/repositories/completed-rule-sets',
      `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
      `/v1/reports/point-in-time?${new URLSearchParams({ repository, date: currentDay() })}`,
      `/v1/repositories/monitoring-history?${new URLSearchParams({ repository, limit: '11' })}`,
      `${filteredDeployments}&before=${firstPage.at(-1)!.id}`,
      // The versions of the sets whose version in use is older than one needed.
      ...['baseline', 'security'].map(
        (id) =>
          `/v1/rule-sets/detail?${new URLSearchParams({ source: 'github.com/please-behave/rules', path: `sets/${id}`, id })}`,
      ),
      '/v1/releases?limit=5&repository=github.com%2Facme%2Freturn-navigation&verdict=true',
      `${judgedDeployments}&repository=${encodeURIComponent(repository)}`,
      `/v1/attestations/count?${new URLSearchParams({ repository, ...periodRange(400, currentDay()) })}`,
      `/v1/attestations/${policyOf(repository).latest_check!.id}`,
      `${judgedDeployments}&repository=${encodeURIComponent(repository)}&before=${firstPage.at(-1)!.id}`,
    ])
  },
)

const judgedDeployments = '/v1/deployments?limit=100&verdict=true'

// @verifies REQ-0033.
test('states the verdict of each deployment and mutes only what passed and was evidenced in full', async () => {
  const { root } = await open(repositoryPath(repository))
  const table = root.querySelector<DataTable>('#deployments pb-data-table')!
  const requirements = () =>
    table.rows.map(({ cells }) => {
      const cell = document.createElement('div')
      render(cells[2], cell)
      return cell.textContent?.replaceAll('\u00a0', ' ').trim()
    })
  await vi.waitFor(() => expect(requirements()).not.toContain('Loading…'))
  expect(table.columns[2]!.label).toBe('Requirements')
  const [rollback] = requirements()
  expect(rollback).toBe('Not in full, 5 of 5 not met')
  expect(requirements()).toContain('Not knowable')
  expect(table.rows.some(({ muted }) => muted)).toBe(false)
})

test('lists only this repository’s completed sets with links to their bound versions', async () => {
  const { root } = await open(repositoryPath(repository))
  expect(root.querySelector('.passed-sets p')?.textContent).toBe(
    'Rule Sets passed in full in the latest CI run:',
  )
  const list = root.querySelector('#by-checkpoint ul.rule-sets.row')!
  const chipElements = [
    ...list.querySelectorAll<RuleSetChip>('li > pb-rule-set-chip:not([wrap])'),
  ]
  expect(list.getAttribute('role')).toBe('list')
  expect(ruleSetListStyles.cssText).toMatch(/list-style: none/u)
  expect(ruleSetListStyles.cssText).toMatch(
    /\.rule-sets\.row\s*\{\s*display: flex;\s*flex-wrap: wrap;/u,
  )
  expect(ruleSetListStyles.cssText).toContain(
    '--rule-set-chip-link-decoration: none',
  )
  expect(ruleSetChipStyles.cssText).toContain(
    'text-decoration: var(--rule-set-chip-link-decoration, underline)',
  )
  for (const chip of chipElements) {
    await chip.updateComplete
    expect(chip.shadowRoot!.querySelector('a.chip')?.getAttribute('href')).toBe(
      chip.href,
    )
  }
  const completed = respond('/v1/repositories/completed-rule-sets')!
    .body as RepositoryRuleSets[]
  const { sets } = completed.find((entry) => entry.repository === repository)!
  expect(chipElements).toHaveLength(3)
  expect(chipElements.map((chip) => [chip.label, chip.href])).toEqual(
    sets.map((set) => [
      `${set.name}\u00a0·\u00a0${set.version}`,
      ruleSetPath(set, set.version),
    ]),
  )
})

test('shows each current target with its release or commit and reported evidence', async () => {
  const { app, root } = await open(repositoryPath(repository))
  const section = root.querySelector('#deployments')!
  const table = section.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(table.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(5)
  expect(section.querySelector('button')).toBeNull()
  const rows = [
    ...table.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
  const headings = rows.map((row) => row.cells[0]!.textContent?.trim())
  expect(new Set(headings).size).toBe(rows.length)
  expect(headings).toContain('production · infrastructure')
  expect(
    new Set(
      rows.map(
        (list) => list.querySelector<StatusPill>('pb-status-pill')?.status,
      ),
    ),
  ).toEqual(new Set(['ERROR', 'release not recorded', 'No evidence', 'PASS']))
  expect(headings[0]).toBe('rollback · infrastructure')
  const exceptions = rows.filter(
    (row) => row.querySelector<StatusPill>('pb-status-pill')?.status !== 'PASS',
  )
  expect(exceptions.every((row) => !row.classList.contains('muted'))).toBe(true)

  const [, missingRelease] = rows
  expect(missingRelease!.cells[4]!.textContent?.trim()).toMatch(
    /^unrecorded-<img/u,
  )
  expect(missingRelease!.cells[4]!.querySelector('a, img')).toBeNull()
  expect(missingRelease!.querySelector('pb-rule-set-summary')).toHaveProperty(
    'sets',
    [],
  )
  const [, , missingEvidence] = rows
  const commit =
    missingEvidence!.cells[4]!.querySelector<CommitLink>('pb-commit-link')!
  await commit.updateComplete
  expect(commit.commit).toBe('9'.repeat(40))
  expect(commit.shadowRoot?.querySelector('code')?.textContent).toBe('9999999')
  expect(missingEvidence!.querySelector('pb-rule-set-summary')).toHaveProperty(
    'sets',
    [],
  )

  const production = rows[headings.indexOf('production · infrastructure')]
  const version = production!.querySelector('a')!
  expect(version.textContent).toBe('2.0')
  expect(version.getAttribute('href')).toBe(releasePath(repository, '2.0'))
  const time = production!.querySelector<RelativeTime>('pb-relative-time')!
  expect(time.shadowRoot?.querySelector('time')?.dateTime).toBe(time.value)
  const summary = production!.querySelector<RuleSetSummary>(
    'pb-rule-set-summary',
  )!
  const entries = respond('/v1/deployments')!.body as Deployment[]
  expect(summary.sets).toEqual(entries[0]!.evidence!.completed_rule_sets)
  version.click()
  await app.updateComplete
  expect(app.shadowRoot!.querySelector('pb-release')).not.toBeNull()
})

const longHistory = 'github.com/acme/long-history'

test('limits releases and deployments to five rows with a link to each filtered list', async () => {
  const { root } = await open(repositoryPath(longHistory, true))
  const sections = ['releases', 'deployments'].map((name) => {
    const block = root.querySelector<Widget>(`#${name}`)!
    return {
      table: block.querySelector<DataTable>('pb-data-table')!,
      link: block.link!,
    }
  })
  const filter = `repository=${encodeURIComponent(longHistory)}`
  for (const { table } of sections) {
    await table.updateComplete
    expect(table.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(5)
  }
  expect(sections.map(({ link }) => [collapse(link.label), link.href])).toEqual(
    [
      ['All releases', `/evidence?tab=releases&${filter}`],
      [
        `All ${(respond(`/v1/deployments?limit=100&${filter}`)!.body as Deployment[]).length} deployments`,
        `/evidence?tab=deployments&${filter}`,
      ],
    ],
  )
  expect(root.querySelector('#deployments button')).toBeNull()
})

function localRulesOf(source: string) {
  const everything = respond('/v1/rules?limit=200&include_archived=true')!
    .body as RegisteredRule[]
  return {
    shown: everything.filter(
      (rule) =>
        rule.source === source &&
        !rule.archived &&
        (rule.rule_sets ?? []).length === 0,
    ),
    archived: everything.filter(
      (rule) => rule.source === source && rule.archived,
    ),
  }
}

test('lists exactly the repository’s non-archived rules that belong to no Rule Set', async () => {
  const { root } = await open(repositoryPath(repository))
  const { shown, archived } = localRulesOf(repository)
  expect(shown.length).toBeGreaterThan(1)
  expect(archived.length).toBeGreaterThan(0)
  const section = root.querySelector('#rules-of-its-own')!
  const table = section.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(table.label).toBe('Rules of its own')
  const cells = table.shadowRoot!
  expect(
    [...cells.querySelectorAll('thead button')].map((button) =>
      button.textContent?.trim(),
    ),
  ).toEqual(['Rule', 'Kind', 'Description'])
  const rows = [...cells.querySelectorAll('tbody tr')]
  expect(rows.map((row) => row.querySelector('a')?.textContent)).toEqual(
    shown.map((rule) => `${rule.name}\u00a0·\u00a0${rule.version}`),
  )
  const link = new URL(rows[0]!.querySelector('a')!.href)
  expect(link.pathname).toBe('/rules/detail')
  expect(link.searchParams.get('source')).toBe(repository)
  for (const rule of archived) {
    expect(section.textContent).not.toContain(rule.name)
  }
  expect(section.querySelector('p.muted')).toBeNull()
})

// @verifies REQ-0033.
test('names the empty parts of a section in one line without tiles', async () => {
  const other = 'github.com/acme/widget'
  expect(localRulesOf(other).shown).toEqual([])
  const { root } = await open(repositoryPath(other))
  expect(emptyLine(root, 'checks')).toBe('No rules of its own reported.')
  expect(emptyLine(root, 'delivery')).toBe(
    'No releases or deployments reported.',
  )
  expect(
    root.querySelector('#rules-of-its-own, #releases, #deployments'),
  ).toBeNull()
  expect(root.querySelector('pb-empty-state')).toBeNull()
})

test('shows every reported variant of a checkpoint as its own row', async () => {
  const widget = 'github.com/acme/widget'
  const { root } = await open(repositoryPath(widget))
  root.querySelector<HTMLButtonElement>('#all-checkpoints')!.click()
  const overview = overviewTable(root)
  await vi.waitFor(() =>
    expect(overview.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(
      (respond(newestPath(widget))!.body as PointSummary[]).length,
    ),
  )
  const entries = respond(newestPath(widget))!.body as PointSummary[]
  const release = overviewGroups(overview).find(
    (group) => group.key === 'point:release',
  )!
  const releaseEntries = entries.filter(
    (entry) => entry.execution_point === 'release',
  )
  expect(release.runs.map((run) => run.id)).toEqual(
    releaseEntries.map((entry) => entry.id),
  )
  expect(release.contexts).toEqual(
    releaseEntries.map((entry) => entry.context ?? ''),
  )
  const links = [...overview.shadowRoot!.querySelectorAll('tbody tr')]
    .filter((row) => row.querySelector('td'))
    .map((row) =>
      row
        .querySelector('pb-relative-time')
        ?.shadowRoot?.querySelector('a')
        ?.getAttribute('href'),
    )
  expect(links).toEqual(
    overviewGroups(overview).flatMap((group) =>
      group.runs.map((run) => `/runs/${run.id}`),
    ),
  )
})

// @verifies REQ-0033.
test('groups the newest runs by checkpoint in lifecycle order with the age of each checkpoint', async () => {
  const name = new URLSearchParams(reviewTargets.repositoryPoints).get(
    'repository',
  )!
  const entries = respond(newestPath(name))!.body as PointSummary[]
  // The fixture ages with the calendar: judge staleness from its newest run.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(
    Math.max(...entries.map((entry) => Date.parse(entry.received_at))),
  )
  const { root } = await open(
    `/repositories/detail${reviewTargets.repositoryPoints}`,
  )
  const overview = overviewTable(root)
  await overview.updateComplete
  // At most eight rows show at once, without a button for so few more.
  expect(entries.length).toBeLessThanOrEqual(8)
  expect(overview.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(
    entries.length,
  )
  expect(root.querySelector('#all-checkpoints')).toBeNull()
  const groups = overviewGroups(overview)
  expect(groups.map((group) => group.key)).toEqual([
    'point:pre-commit',
    'point:pre-push',
    'point:check',
    'point:build',
    'point:deploy',
    'none',
  ])
  expect(groupHeadings(overview)).toEqual([])
  expect(overview.columns[0]!.label).toBe('Checkpoint')
  // Every row names its checkpoint, shown in the first row of its group only.
  expect(
    [...overview.shadowRoot!.querySelectorAll('tbody')].map((body) =>
      [...body.querySelectorAll('th')].map((cell) => [
        cell.textContent?.trim(),
        cell.querySelector('.repeated') === null,
      ]),
    ),
  ).toEqual(
    groups.map((group, index) =>
      group.runs.map((_run, position) => [
        ['pre-commit', 'pre-push', 'CI', 'build', 'deploy', 'No checkpoint'][
          index
        ],
        position === 0,
      ]),
    ),
  )
  expect(
    [...overview.shadowRoot!.querySelectorAll('tbody tr')]
      .map((row) => row.textContent?.replace(/\s+/gu, ' ').trim())
      .filter((text) => text?.includes('Nothing for over 30 days')),
  ).toEqual([expect.stringContaining('deploy')])
  expect(groups.flatMap((group) => group.runs).length).toBe(entries.length)
  const lastRuns = groups.map(
    (group) =>
      group.runs
        .map((run) => run.received_at)
        .sort()
        .at(-1)!,
  )
  const [preCommit] = groups[0]!.runs
  expect(preCommit!.commit).toBeUndefined()
  expect(Date.parse(lastRuns[1]!) - Date.parse(lastRuns[0]!)).toBeGreaterThan(
    21 * 24 * 60 * 60_000,
  )
  const build = groups.find((group) => group.key === 'point:build')!
  expect(build.contexts).toEqual(['Linux', 'macOS'])
  expect(new Set(build.runs.map((run) => run.overall)).size).toBe(2)
  const shared = groups.find((group) => group.key === 'point:pre-push')!
    .runs[0]!
  expect(shared.execution_points.length).toBeGreaterThan(1)
  expect(build.runs.map((run) => run.id)).toContain(shared.id)
  expect(groups.at(-1)!.contexts).toEqual([''])
  const stopped = groups.find((group) => group.key === 'point:deploy')!
  expect(Date.now() - Date.parse(stopped.runs[0]!.received_at)).toBeGreaterThan(
    30 * 24 * 60 * 60_000,
  )

  const overall = [
    ...overview.shadowRoot!.querySelectorAll<HTMLButtonElement>('thead button'),
  ].find((button) => button.textContent?.trim() === 'Result')!
  const buildOrder = () =>
    [
      ...overview.shadowRoot!.querySelectorAll<HTMLTableSectionElement>(
        'tbody',
      ),
    ][3]!.querySelectorAll('pb-status-pill')
  overall.click()
  await overview.updateComplete
  expect(
    overview.shadowRoot!.querySelector('tbody th')?.textContent?.trim(),
  ).toBe('pre-commit')
  expect([...buildOrder()].map((pill) => (pill as StatusPill).status)).toEqual([
    'FAIL',
    'PASS',
  ])
})

// @verifies REQ-0033.
test('shows hook runs with who reported them beside the passing CI run', async () => {
  const { root } = await open(repositoryPath('github.com/acme/widget'))
  const [latest, recent] = [
    overviewTable(root),
    root.querySelector<DataTable>('#latest-runs pb-data-table')!,
  ]
  const headings = [...recent!.shadowRoot!.querySelectorAll('thead th')].map(
    (cell) => cell.textContent?.trim(),
  )
  expect(headings).toEqual([
    'Reported',
    'Commit',
    'Result',
    'Checkpoint',
    'Reported by',
  ])
  const rows = recent!.rows.map((row) => row.cells.slice(3, 5))
  expect(rows).toContainEqual(['pre-commit', 'MacBook/Claude'])
  expect(rows).toContainEqual(['pre-push', 'MacBook'])
  const hookRows = [
    ...recent!.shadowRoot!.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  ]
  const linked = hookRows.find(
    (row) => row.cells[3]?.textContent?.trim() === 'pre-commit',
  )
  expect(linked?.cells[1]?.querySelector('pb-commit-link')).toHaveProperty(
    'commit',
    'e'.repeat(40),
  )
  const preCommit = overviewGroups(latest!).find(
    (group) => group.key === 'point:pre-commit',
  )!
  expect(preCommit.runs.map((run) => run.commit)).toEqual([undefined])
  const preCommitCommit = latest!
    .shadowRoot!.querySelectorAll('tbody')[0]!
    .querySelector<CommitLink>('pb-commit-link')
  expect(preCommitCommit?.commit).toBe('e'.repeat(40))
})

test('shows the newest run without a checkpoint in its own group', async () => {
  const { root } = await open(repositoryPath('github.com/acme/gadget'))
  const overview = overviewTable(root)
  await overview.updateComplete
  expect(groupHeadings(overview)).toEqual([])
  expect(
    overview.shadowRoot!.querySelector('tbody th')?.textContent?.trim(),
  ).toBe('No checkpoint')
  expect(overviewGroups(overview)[0]!.contexts).toEqual([''])
})

const emptyLine = (root: ShadowRoot, id: string) =>
  collapse(root.querySelector(`#${id} > .empty-parts`)?.textContent ?? null)

const nextSteps = (root: ShadowRoot) =>
  root.querySelector<NextSteps>('.verdict > pb-next-steps')

// @verifies REQ-0033.
test('shows the next steps and one line per empty section of a never set up repository', async () => {
  const { root } = await open(repositoryPath('github.com/acme/no-records'))
  expect(nextSteps(root)).not.toBeNull()
  expect(nextSteps(root)!.policies).toBe('/policies/acme')
  expect(emptyLine(root, 'checks')).toBe(
    'No runs or rules of its own reported. Local checks of this repository',
  )
  expect(emptyLine(root, 'delivery')).toBe(
    'No releases or deployments reported.',
  )
  expect(root.querySelector('#checks .part, #delivery .part')).toBeNull()
})

// @verifies REQ-0033.
test('keeps the section that holds a local run of a never set up repository', async () => {
  const { root } = await open(
    repositoryPath('github.com/acme/hooks-only'),
    undefined,
    'dashboard-capped',
  )
  expect(nextSteps(root)).not.toBeNull()
  expect(root.querySelector('#latest-runs pb-data-table')).not.toBeNull()
  expect(emptyLine(root, 'delivery')).toBe(
    'No releases or deployments reported.',
  )
})

// @verifies REQ-0033.
test('shows no next steps for a repository that reported a CI run', async () => {
  const { root } = await open(repositoryPath('github.com/acme/gadget'))
  expect(nextSteps(root)).toBeNull()
})

test('links the long canonical GitHub path', async () => {
  const path = `/repositories/detail${reviewTargets.repositoryLong}`
  const { root } = await open(path)
  const canonicalName = new URLSearchParams(reviewTargets.repositoryLong).get(
    'repository',
  )
  expect(root.querySelector('.canonical a')?.getAttribute('href')).toBe(
    `https://${canonicalName}`,
  )
})

function ownershipLink(root: ShadowRoot) {
  return root.querySelector<HTMLAnchorElement>('.canonical a.ownership')
}

test.each([
  ['github.com/acme/return-navigation', '.github/CODEOWNERS'],
  ['github.com/acme/widget', 'CODEOWNERS'],
  ['github.com/acme/gadget', 'docs/CODEOWNERS'],
])('links the CODEOWNERS file of %s', async (name, path) => {
  const { root } = await open(repositoryPath(name))
  const branch = (
    respond('/v1/repositories/overview')!.body as {
      repositories: { repository: string; head: { branch: string } | null }[]
    }
  ).repositories.find((entry) => entry.repository === name)!.head!.branch
  const link = ownershipLink(root)!
  expect(link.getAttribute('href')).toBe(
    `https://${name}/blob/${branch}/${path}`,
  )
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
  expect(link.getAttribute('aria-label')).toBe(
    'CODEOWNERS file on GitHub (opens in a new tab)',
  )
  expect(link.textContent?.trim()).toBe('CODEOWNERS')
  expect(link.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'external-link',
  )
})

test('links the CODEOWNERS file at HEAD when the entry reports no head', async () => {
  const { root } = await open(repositoryPath('github.com/acme/never-synced'))
  expect(ownershipLink(root)?.getAttribute('href')).toBe(
    'https://github.com/acme/never-synced/blob/HEAD/CODEOWNERS',
  )
})

test.each([
  ['a null path', 'github.com/acme/no-records'],
  ['an absent value', 'github.com/acme/policy-met'],
])('shows no CODEOWNERS link for %s', async (_case, name) => {
  const { root } = await open(repositoryPath(name))
  expect(ownershipLink(root)).toBeNull()
  expect(root.querySelector('.canonical')?.textContent).not.toContain(
    'CODEOWNERS',
  )
})

test('leaves repository names with markup as plain text', async () => {
  const summaries = respond('/v1/attestations?limit=200')!.body as Summary[]
  const markup = summaries.find((summary) =>
    summary.repository.includes('<img'),
  )!.repository
  for (const canonicalName of [markup]) {
    const { root } = await open(repositoryPath(canonicalName))
    expect(root.querySelector('h1')?.textContent).toBe(
      canonicalName.split('/').at(-1),
    )
    expect(root.querySelector('.canonical')?.textContent).toBe(canonicalName)
    expect(root.querySelector('.canonical a')).toBeNull()
    expect(root.querySelector('img, b')).toBeNull()
    document.body.replaceChildren()
  }
})

const monitoringPath = (name: string) =>
  repositoryPath(`github.com/acme/${name}`)

const collapse = (text: string | null) =>
  (text ?? '').replace(/\s+/gu, ' ').trim()

/** The text a viewer reads, with the text of custom elements such as times and dates. */
function readText(node: Node): string {
  if (node instanceof Element && node.shadowRoot) {
    const shown = node.shadowRoot.querySelector('time, code, a')
    if (shown) {
      return shown.textContent ?? ''
    }
  }
  return [...node.childNodes]
    .map((child) =>
      child.nodeType === Node.TEXT_NODE ? child.textContent : readText(child),
    )
    .join('')
}

async function verdictOf(root: ShadowRoot) {
  const verdict = root.querySelector('#verdict')!
  await Promise.all(
    [...verdict.querySelectorAll<CalendarDate>('pb-date')].map(
      (date) => date.updateComplete,
    ),
  )
  return collapse(readText(verdict))
}

function factsOf(root: ShadowRoot) {
  const facts = root.querySelector('#facts')
  return facts ? collapse(readText(facts)) : undefined
}

function overviewEntries() {
  return (
    respond('/v1/repositories/overview?include_archived=true')!.body as {
      repositories: RepositoryOverviewEntry[]
    }
  ).repositories
}

// @verifies REQ-0042, REQ-0067.
test.each(
  overviewEntries()
    .filter((entry) => !entry.archived)
    .map((entry) => entry.repository),
)('states the state of %s as the repository list does', async (name) => {
  const { root } = await open(repositoryPath(name))
  const entry = overviewEntries().find(
    (candidate) => candidate.repository === name,
  )!
  expect(await verdictOf(root)).toMatch(
    new RegExp(
      `^${repositoryStateLabels[repositoryState(entry)!.state]}: `,
      'u',
    ),
  )
  expect(root.querySelector('pb-fact-chip')).toBeNull()
})

// @verifies REQ-0042, REQ-0067.
test.each([
  [
    'return-navigation',
    `To fix: 4 of 5 requirements are not met, the oldest at least since ${collapsedDateIn(-106)}.`,
  ],
  ['gadget', 'To fix: The latest CI run ended with an error.'],
  ['no-records', 'Not checked: Never set up.'],
  ['stale-sync', 'Not checked: The repository list is out of date.'],
  [
    'never-synced',
    'Exempt: this repository is ignored and the Overview does not count it. Without the exemption it would be Not checked: No commit observed yet.',
  ],
  [
    'policy-met',
    /^In order: its 1 requirement is met, and the latest commit was checked /u,
  ],
  [
    'policy-waived',
    /^In order: all 2 requirements are waived, and the latest commit was checked /u,
  ],
  [
    'pending',
    'In order: no requirement is in force yet, and the latest commit has been waiting for a CI run for 10 minutes, within its grace period.',
  ],
  ['archived', 'Archived: the repository counts in no state, list or report.'],
] as const)(
  'states the verdict of %s in one sentence',
  async (name, verdict) => {
    const { root } = await open(monitoringPath(name))
    if (typeof verdict === 'string') {
      expect(await verdictOf(root)).toBe(verdict)
    } else {
      expect(await verdictOf(root)).toMatch(verdict)
    }
  },
)

const requiredSets = (name: string) =>
  (
    respond(
      `/v1/repositories/policy?${new URLSearchParams({ repository: name })}`,
    )!.body as { sets: RequiredSet[] }
  ).sets

// @verifies REQ-0042, REQ-0067.
test.each([
  ['policy-ignored', 'To fix'],
  ['policy-ignored-met', 'In order'],
  ['never-synced', 'Not checked'],
])(
  'says what the exemption of %s hides and states its reason, who and when once',
  async (name, state) => {
    const { root } = await open(monitoringPath(name))
    const entry = overviewEntries().find(
      (candidate) => candidate.repository === `github.com/acme/${name}`,
    )!
    const container = document.createElement('p')
    document.body.append(container)
    render(
      repositoryVerdict(
        {
          ...entry,
          monitoring: 'full',
          monitoring_note: null,
          monitoring_set_by: null,
          monitoring_set_by_name: null,
          monitoring_set_at: null,
        },
        requiredSets(entry.repository),
        true,
      ),
      container,
    )
    const underFull = collapse(container.textContent)
    expect(underFull).toMatch(new RegExp(`^${state}: `, 'u'))
    expect(collapse(root.querySelector('#verdict')!.textContent)).toBe(
      `Exempt: this repository is ignored and the Overview does not count it. Without the exemption it would be ${underFull}`,
    )
    // The monitoring line stands in the title row, the rest below it.
    const head = document.createElement('div')
    head.append(
      root.querySelector('.headline')!.cloneNode(true),
      root.querySelector('.verdict')!.cloneNode(true),
    )
    head.querySelector('dialog')?.remove()
    for (const once of [
      entry.monitoring_note!,
      entry.monitoring_set_by_name!,
    ]) {
      expect(head.textContent!.split(once)).toHaveLength(2)
    }
    expect(head.querySelectorAll('pb-time')).toHaveLength(1)
    expect(root.querySelector('#facts pb-time')).toHaveProperty(
      'value',
      entry.monitoring_set_at,
    )
  },
)

// @verifies REQ-0067.
test('states the verdict of a repository without a policy with its latest CI run', async () => {
  const { root } = await open(repositoryPath(unpolicedRepository))
  expect(await verdictOf(root)).toMatch(
    /^In order: the latest CI run passed, reported .+\. No policy applies\.$/u,
  )
})

// @verifies REQ-0042, REQ-0067.
test('states a lenient repository whose latest commit is unchecked as in order', async () => {
  const { root } = await open(
    repositoryPath('github.com/acme/lenient-overdue'),
    undefined,
    'dashboard-capped',
  )
  expect(await verdictOf(root)).toMatch(
    /^In order: the latest CI run passed, reported .+\. No policy applies\.$/u,
  )
})

// @verifies REQ-0067.
test('counts in the verdict the oldest day since which a requirement is open', async () => {
  const entry = overviewEntries().find(
    (candidate) => candidate.repository === repository,
  )!
  const { sets } = respond(
    `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
  )!.body as { sets: RequiredSet[] }
  const dated = sets.filter(({ since }) => since)
  const unmetSets = dated.filter(({ outcome }) => outcome !== 'met')
  const [oldest] = unmetSets
    .map(({ since }) => since!.slice(0, 10))
    .sort((left, right) => left.localeCompare(right))
  const container = document.createElement('p')
  document.body.append(container)
  render(repositoryVerdict(entry, dated, true), container)
  expect(collapse(container.textContent)).toBe(
    `To fix: ${unmetSets.length} of ${dated.length} requirements are not met, the oldest since .`,
  )
  expect(container.querySelector<CalendarDate>('pb-date')?.value).toBe(oldest)
})

// @verifies REQ-0042, REQ-0065. A lenient repository whose latest commit is unchecked is In order and does not claim it was checked.
test('says what holds for a lenient repository with an unchecked head and every requirement met', () => {
  const entry = withConditions({
    ...overviewEntries().find(
      (candidate) => candidate.repository === repository,
    )!,
    state: 'overdue',
    pending_since: '2026-12-01T08:00:00Z',
    monitoring: 'lenient',
    policy: null,
  })
  const sets = (
    respond(`/v1/repositories/policy?${new URLSearchParams({ repository })}`)!
      .body as { sets: RequiredSet[] }
  ).sets.filter(({ outcome }) => outcome === 'met')
  const container = document.createElement('p')
  document.body.append(container)
  render(repositoryVerdict(entry, sets, true), container)
  expect(collapse(container.textContent)).toBe(
    `In order: ${sets.length === 1 ? 'its 1 requirement is' : `all ${sets.length} requirements are`} met, and the latest commit has been unchecked for , which is no finding under lenient monitoring.`,
  )
  expect(container.querySelector<RelativeTime>('pb-relative-time')?.value).toBe(
    entry.pending_since,
  )
  expect(container.textContent).not.toContain('was checked')
})

// @verifies REQ-0042.
test.each([
  ['return-navigation', 'Monitoring: Full. Change monitoring'],
  [
    'stale-sync',
    /^Monitoring: Lenient: Not part of the release process\. Set by Ada Lovelace .+\. Change monitoring$/u,
  ],
  [
    'policy-waiver-soon',
    new RegExp(
      `^Monitoring: Full\\. At risk: Waiver expires ${collapsedDateIn(20)}: security `,
      'u',
    ),
  ],
  [
    'policy-stage-soon',
    new RegExp(
      `^Monitoring: Full\\. At risk: Stage takes effect ${collapsedDateIn(10)}`,
      'u',
    ),
  ],
] as const)(
  'states the monitoring of %s in one line of facts',
  async (name, facts) => {
    const { root } = await open(monitoringPath(name))
    await Promise.all(
      [...root.querySelectorAll<CalendarDate>('#facts pb-date')].map(
        (date) => date.updateComplete,
      ),
    )
    if (typeof facts === 'string') {
      expect(factsOf(root)).toBe(facts)
    } else {
      expect(factsOf(root)).toMatch(facts)
    }
  },
)

// @verifies REQ-0068, REQ-0069.
test('places the breadcrumb above the title and links the requirements of the verdict to the glossary', async () => {
  const { root } = await open(repositoryPath(repository))
  const breadcrumb = root.querySelector<Breadcrumb>('pb-breadcrumb')!
  await breadcrumb.updateComplete
  const items = [...breadcrumb.shadowRoot!.querySelectorAll('li')]
  expect(
    items.map((item) => [
      collapse(item.textContent),
      item.querySelector('a')?.getAttribute('href') ?? null,
    ]),
  ).toEqual([
    ['Repositories', '/repositories'],
    ['acme', '/repositories?org=acme'],
    ['return-navigation', null],
  ])
  expect(
    breadcrumb.shadowRoot!.querySelector('nav')?.getAttribute('aria-label'),
  ).toBe('Breadcrumb')
  expect(items.at(-1)!.querySelector('[aria-current="page"]')).not.toBeNull()
  expect(
    breadcrumb.compareDocumentPosition(root.querySelector('h1')!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(root.querySelector('#verdict a')?.getAttribute('href')).toBe(
    '/glossary#requirements',
  )
})

// @verifies REQ-0033.
test.each([
  '/repositories/detail?repository=github.com%2Facme%2Freturn-navigation',
])('replaces the address %s by the address of the repository', async (path) => {
  const { root } = await open(path)
  expect(window.location.pathname).toBe('/repositories/acme/return-navigation')
  expect(window.location.search).toBe('?host=github.com')
  expect(root.querySelector('h1')?.textContent).toBe('return-navigation')
})

async function openUnresolved(path: string, extra: string[]) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: string) => {
      const fixture = respond(target)!
      const body = target.startsWith('/v1/repositories/overview')
        ? {
            ...(fixture.body as object),
            repositories: [
              ...(fixture.body as { repositories: object[] }).repositories,
              ...extra.map((name) => ({
                ...overviewEntries().find(
                  (entry) => entry.repository === repository,
                ),
                repository: name,
              })),
            ],
          }
        : fixture.body
      return Response.json(body, { status: fixture.status })
    }),
  )
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const view = app.shadowRoot!.querySelector('pb-repository')!
  await vi.waitFor(() =>
    expect(
      view.shadowRoot!.querySelector('.unresolved, .sections'),
    ).not.toBeNull(),
  )
  return view.shadowRoot!
}

// @verifies REQ-0033.
test('lists the candidates when two hosts hold the organization and name, and opens one by its host', async () => {
  const other = 'gitlab.com/acme/return-navigation'
  const root = await openUnresolved('/repositories/acme/return-navigation', [
    other,
  ])
  expect(
    [...root.querySelectorAll<HTMLAnchorElement>('.unresolved li a')].map(
      (link) => [link.textContent, link.getAttribute('href')],
    ),
  ).toEqual([
    [repository, '/repositories/acme/return-navigation?host=github.com'],
    [other, '/repositories/acme/return-navigation?host=gitlab.com'],
  ])
  document.body.replaceChildren()
  const chosen = await openUnresolved(
    '/repositories/acme/return-navigation?host=gitlab.com',
    [other],
  )
  expect(chosen.querySelector('.canonical')?.textContent?.trim()).toBe(other)
})

// @verifies REQ-0033.
test('says that the ledger knows no repository of the address', async () => {
  const root = await openUnresolved('/repositories/acme/nothing', [])
  expect(collapse(root.querySelector('.unresolved')!.textContent)).toBe(
    'The ledger knows no repository acme/nothing, or you cannot see it.',
  )
})

function edit(root: ShadowRoot) {
  root.querySelector<HTMLButtonElement>('#change-monitoring')!.click()
}

const reasonOf = (root: ShadowRoot) =>
  root.querySelector<HTMLTextAreaElement>('#monitoring-reason')

// @verifies REQ-0042, REQ-0073.
test('opens the dialog from the Change monitoring button in the monitoring line', async () => {
  const { root } = await open(repositoryPath(repository))
  const button = root.querySelector<HTMLButtonElement>(
    '#facts #change-monitoring',
  )!
  expect(button.textContent).toBe('Change monitoring')
  expect(button.getAttribute('aria-haspopup')).toBe('dialog')
  const dialog = root.querySelector('dialog')!
  expect(dialog.hasAttribute('open')).toBe(false)
  expect(
    collapse(
      root.querySelector(`#${dialog.getAttribute('aria-labelledby')}`)!
        .textContent,
    ),
  ).toBe('Change monitoring')
  button.click()
  expect(dialog.hasAttribute('open')).toBe(true)
  expect(reasonOf(root)).toBeNull()
  expect(collapse(root.textContent)).not.toContain('Monitored')
})

// @verifies REQ-0042.
test.each([
  ['full', 'Every finding counts.'],
  [
    'lenient',
    'An unchecked latest commit is no finding; unmet requirements and failed runs still count.',
  ],
  ['ignored', 'The repository is exempt and the Overview does not count it.'],
])(
  'states the consequence of %s and the state after saving',
  async (mode, consequence) => {
    const { app, root } = await open(monitoringPath('stale-sync'))
    const { view } = await fillOpen(app, root, mode, 'Mirror only')
    await view.updateComplete
    const radio = root.querySelector(`#mode-${mode}`)!
    expect(
      collapse(
        root.querySelector(`#${radio.getAttribute('aria-describedby')}`)!
          .textContent,
      ),
    ).toBe(consequence)
    const entry = overviewEntries().find(
      (candidate) => candidate.repository === 'github.com/acme/stale-sync',
    )!
    const after = repositoryState({
      ...entry,
      monitoring: mode as RepositoryOverviewEntry['monitoring'],
      monitoring_note: mode === 'full' ? null : 'Mirror only',
    })!
    expect(
      collapse(root.querySelector('#monitoring-result')!.textContent),
    ).toBe(
      `After saving, the state is ${repositoryStateLabels[after.state]}${after.sentence ? `: ${after.sentence}` : ''}.`,
    )
  },
)

// @verifies REQ-0073.
test('shows the reason field only for Lenient and Ignored and discards changes on Cancel', async () => {
  const { app, root } = await open(monitoringPath('stale-sync'))
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  edit(root)
  expect(reasonOf(root)).not.toBeNull()
  fill(root, 'full')
  await view.updateComplete
  expect(reasonOf(root)).toBeNull()
  root
    .querySelector<HTMLButtonElement>('.actions button[type="button"]')!
    .click()
  await view.updateComplete
  const dialog = root.querySelector('dialog')!
  expect(dialog.hasAttribute('open')).toBe(false)
  expect(root.querySelector<HTMLInputElement>('#mode-lenient')!.checked).toBe(
    true,
  )
  expect(root.activeElement).toBe(root.querySelector('#change-monitoring'))
})

function fill(root: ShadowRoot, mode: string, text?: string) {
  const radio = root.querySelector<HTMLInputElement>(`#mode-${mode}`)!
  radio.checked = true
  radio.dispatchEvent(new Event('change'))
  if (text === undefined) {
    return null
  }
  const field = reasonOf(root)
  if (!field) {
    return null
  }
  field.value = text
  field.dispatchEvent(new InputEvent('input'))
  return field
}

async function submit(
  view: ShadowRoot,
  host: { updateComplete: Promise<unknown> },
) {
  view
    .querySelector('form')!
    .dispatchEvent(new SubmitEvent('submit', { cancelable: true }))
  await host.updateComplete
}

async function fillOpen(
  app: CockpitApp,
  root: ShadowRoot,
  mode: string,
  reason?: string,
) {
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  edit(root)
  await view.updateComplete
  fill(root, mode)
  await view.updateComplete
  const field = reason === undefined ? undefined : fill(root, mode, reason)
  await view.updateComplete
  return { view, field }
}

// @verifies REQ-0042, REQ-0073.
test('requires a reason for Lenient and Ignored before writing and clears the problem while typing', async () => {
  const { app, root, fetch } = await open(repositoryPath(repository))
  const { view, field } = await fillOpen(app, root, 'lenient', '   ')
  await submit(root, view)
  await vi.waitFor(() =>
    expect(root.querySelector('#monitoring-reason-problem')?.textContent).toBe(
      'Enter a reason that says why this mode applies.',
    ),
  )
  expect(field!.getAttribute('aria-invalid')).toBe('true')
  expect(field!.getAttribute('aria-describedby')).toBe(
    'monitoring-reason-problem',
  )
  expect(root.activeElement).toBe(field)
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false,
  )
  fill(root, 'lenient', 'M')
  await view.updateComplete
  expect(root.querySelector('#monitoring-reason-problem')).toBeNull()
  expect(field!.getAttribute('aria-invalid')).toBe('false')
})

// @verifies REQ-0042, REQ-0073.
test('sets a mode with its reason, reads the overview again past the cache and announces the new mode', async () => {
  const write = vi.fn(() => new Response(null, { status: 204 }))
  const { app, root, fetch } = await open(repositoryPath(repository), write)
  const { view } = await fillOpen(app, root, 'ignored', ' Mirror only ')
  const before = fetch.mock.calls.length
  await submit(root, view)
  await vi.waitFor(() =>
    expect(root.querySelector('#monitoring-status')?.textContent).toBe(
      'Monitoring is now Ignored.',
    ),
  )
  expect(root.querySelector('#monitoring-status')!.getAttribute('role')).toBe(
    'status',
  )
  expect(root.querySelector('dialog')!.hasAttribute('open')).toBe(false)
  expect(root.activeElement).toBe(root.querySelector('#change-monitoring'))
  const [target, init] = write.mock.calls[0] as unknown as [string, RequestInit]
  expect(target).toBe('/v1/repositories/monitoring')
  expect(JSON.parse(init.body as string)).toEqual({
    repository,
    mode: 'ignored',
    note: ' Mirror only ',
  })
  const reread = fetch.mock.calls
    .slice(before)
    .find(([called]) => String(called).startsWith('/v1/repositories/overview'))
  expect(reread).toBeDefined()
  expect(new Headers(reread![1]?.headers).get('cache-control')).toBe('no-cache')
})

// @verifies REQ-0042.
test('choosing Full clears the setting without a reason', async () => {
  const write = vi.fn(() => new Response(null, { status: 204 }))
  const { app, root } = await open(monitoringPath('stale-sync'), write)
  const { view } = await fillOpen(app, root, 'full')
  expect(reasonOf(root)).toBeNull()
  await submit(root, view)
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1))
  const [target, init] = write.mock.calls[0] as unknown as [string, RequestInit]
  expect(target).toBe('/v1/repositories/monitoring/clear')
  expect(JSON.parse(init.body as string)).toEqual({
    repository: 'github.com/acme/stale-sync',
  })
})

// @verifies REQ-0073.
test.each([
  [400, 'The ledger rejected this setting. Check the reason and try again.'],
  [404, 'The ledger knows no such repository.'],
  [
    403,
    'The change was refused. Only administrators of this repository can change its monitoring.',
  ],
  [503, 'The change could not be saved. Try again.'],
])(
  'reports a write answered with HTTP %i as an alert inside the open dialog',
  async (status, message) => {
    const { app, root } = await open(
      repositoryPath(repository),
      () => new Response(null, { status }),
    )
    const { view } = await fillOpen(app, root, 'lenient', 'Reason')
    await submit(root, view)
    await vi.waitFor(() =>
      expect(root.querySelector('dialog [role="alert"]')?.textContent).toBe(
        message,
      ),
    )
    expect(root.querySelector('dialog')!.hasAttribute('open')).toBe(true)
  },
)

// @verifies REQ-0042, REQ-0044.
test('offers the monitoring controls only to an administrator and tells others why not', async () => {
  const administered = await open(repositoryPath(repository))
  expect(administered.root.querySelector('#change-monitoring')).not.toBeNull()
  expect(administered.root.querySelector('dialog')).not.toBeNull()

  const readOnly = await open(repositoryPath(readOnlyRepository))
  expect(readOnly.root.querySelector('#change-monitoring')).toBeNull()
  expect(readOnly.root.querySelector('dialog')).toBeNull()
  expect(factsOf(readOnly.root)).toBe(
    'Monitoring: Full. Only administrators can change it.',
  )
})

// @verifies REQ-0033.
test('lists runs in ledger order without attention order or muting', async () => {
  const { root } = await open(repositoryPath('github.com/acme/recovered', true))
  const [latest, recent] = [
    overviewTable(root),
    root.querySelector<DataTable>('#latest-runs pb-data-table')!,
  ]
  const statuses = (table: DataTable) =>
    [...table.shadowRoot!.querySelectorAll('tbody tr:has(td)')].map(
      (row) => row.querySelector<StatusPill>('pb-status-pill')!.status,
    )
  expect(statuses(recent!).slice(0, 4)).toEqual([
    'PASS',
    'PASS',
    'PASS',
    'FAIL',
  ])
  expect(statuses(latest!)).toEqual(['PASS'])
  for (const table of [latest!, recent!]) {
    expect(table.shadowRoot!.querySelector('tr.muted')).toBeNull()
  }
  expect(root.querySelector('#latest-runs .show-all')).toBeNull()
})

// @verifies REQ-0033.
test('shows no link to all runs when five or fewer exist', async () => {
  const { root } = await open(
    repositoryPath('github.com/acme/hooks-only'),
    undefined,
    'dashboard-capped',
  )
  const latest = root.querySelector<Widget>('#latest-runs')!
  expect(
    latest.querySelector<DataTable>('pb-data-table')!.rows.length,
  ).toBeLessThanOrEqual(5)
  expect(latest.link).toBeUndefined()
})

function policyTable(root: ShadowRoot, name: string) {
  return root.querySelector<DataTable>(`pb-data-table[name="${name}"]`)
}

/** The text a viewer reads: a calendar date shows in full, not its popup. */
function shownText(node: Node): string {
  if (node instanceof Element && node.localName === 'pb-date') {
    return node.shadowRoot!.querySelector('time')?.textContent ?? ''
  }
  if (node instanceof Element && node.localName === 'pb-commit-link') {
    return node.shadowRoot!.querySelector('code')?.textContent ?? ''
  }
  if (node instanceof Element && node.localName === 'pb-relative-time') {
    return relativeTime(
      new Date((node as RelativeTime).value),
      new Date(),
      false,
    )
  }
  return [...node.childNodes]
    .filter((child) => !(child instanceof Element && child.matches('.since')))
    .map((child) =>
      child.nodeType === Node.TEXT_NODE ? child.textContent : shownText(child),
    )
    .join('')
}

async function datesRendered(root: ParentNode) {
  await Promise.all(
    [...root.querySelectorAll<CalendarDate>('pb-date')].map(
      (date) => date.updateComplete,
    ),
  )
}

async function tableRows(table: DataTable) {
  await table.updateComplete
  await datesRendered(table.shadowRoot!)
  return [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) =>
      collapse(shownText(cell)),
    ),
  )
}

/** The rows of a grouped table under the heading of their group. */
async function groupRows(table: DataTable) {
  const groups = new Map<string, string[][]>()
  let current: string[][] = []
  const rows = await tableRows(table)
  const elements = [...table.shadowRoot!.querySelectorAll('tbody tr')]
  for (const [index, element] of elements.entries()) {
    if (element.querySelector('th[scope="rowgroup"]')) {
      current = []
      groups.set(rows[index]![0]!, current)
    } else {
      current.push(rows[index]!)
    }
  }
  return groups
}

const policyOf = (name: string) =>
  respond(
    `/v1/repositories/policy?${new URLSearchParams({ repository: name })}`,
  )!.body as {
    sets: {
      since?: string | null
      minimum: unknown
      waiver: unknown
      outcome: string
      non_passing_members?: (RuleIdentity & { version: string })[]
    }[]
    latest_check: { id: string; commit: string } | null
  }

// @verifies REQ-0048, REQ-0067.
test('lists every unmet requirement with its state, and folds the met ones', async () => {
  const { root, fetch } = await open(repositoryPath(repository))
  expect(fetch).toHaveBeenCalledWith(
    `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
    expect.anything(),
  )
  const table = policyTable(root, 'requirements')!
  await vi.waitFor(() =>
    expect(table.shadowRoot!.textContent).toContain('CI log'),
  )
  const rows = (await groupRows(table)).get('Not met 4')!
  expect(rows.map(([set, state]) => [set, state])).toEqual([
    ['security', 'Version too old: uses 1.2, needs 1.5 or newer'],
    [
      'release',
      'Not passed in full: lint 1.1 FAIL, audit 1.0 ERROR · CI run · CI log (opens in a new tab)',
    ],
    ['<img src=x onerror=alert(1)>', 'Not adopted, needs 1.0 or newer'],
    ['documentation', 'No CI run'],
  ])
  expect(table.columns.map(({ label }) => label)).toEqual([
    'Rule Set',
    'State',
    'Open since',
    'Required from',
  ])
  expect(table.columns.reduce((sum, { share }) => sum + share, 0)).toBe(100)
  const { sets } = policyOf(repository)
  const inForce = sets.filter((entry) => entry.minimum !== null)
  const met = root.querySelector<HTMLDetailsElement>(
    '#requirements details.met',
  )!
  expect(met.open).toBe(false)
  expect(collapse(met.querySelector('summary')!.textContent)).toBe(
    '1 requirement met',
  )
  const metRows = await tableRows(policyTable(root, 'met-requirements')!)
  expect(metRows).toEqual([
    ['baseline', 'Uses 2.1', collapsedDateIn(-15), collapsedDateIn(-15)],
  ])
  expect(rows.length + metRows.length).toBe(inForce.length)
  expect(await verdictOf(root)).toMatch(
    new RegExp(
      `^To fix: ${rows.length} of ${inForce.length} requirements`,
      'u',
    ),
  )
  const openSince = [
    ...table
      .shadowRoot!.querySelector('tbody')!
      .querySelectorAll<HTMLElement>('tr td:nth-of-type(2)'),
  ].map(
    (cell) =>
      cell.querySelector<CalendarDate>('pb-date')?.value ??
      cell.textContent?.trim(),
  )
  expect(openSince).toEqual(
    inForce
      .filter((entry) => entry.outcome !== 'met')
      .map((entry) =>
        entry.since ? entry.since.slice(0, 10) : 'Not recorded',
      ),
  )
  expect(rows.map(([, , , required]) => required)).toEqual([
    collapsedDateIn(-45),
    collapsedDateIn(-1),
    collapsedDateIn(-106),
    collapsedDateIn(0),
  ])
  expect(table.shadowRoot!.querySelector('img')).toBeNull()
})

// @verifies REQ-0048.
test('links each rule that did not pass, the CI run and its log beside the requirement', async () => {
  const { root } = await open(repositoryPath(repository))
  const table = policyTable(root, 'requirements')!
  const explained = () =>
    [...table.shadowRoot!.querySelectorAll('tbody tr')]
      .find((row) => row.textContent?.includes('Not passed in full'))!
      .querySelectorAll<HTMLAnchorElement>('td:first-of-type a')
  await vi.waitFor(() => expect(explained()).toHaveLength(4))
  const [lint, audit, run, log] = explained()
  const { sets, latest_check: check } = policyOf(repository)
  const members = sets.find(({ outcome }) => outcome === 'failing')!
    .non_passing_members!
  expect([lint, audit].map((link) => link!.getAttribute('href'))).toEqual(
    members.map((member) => rulePath(member, member.version)),
  )
  expect(run!.getAttribute('href')).toBe(`/runs/${check!.id}`)
  const attestation = respond(`/v1/attestations/${check!.id}`)!.body as {
    ci_run_url: string
  }
  expect(log!.getAttribute('href')).toBe(attestation.ci_run_url)
  expect(log!.rel).toBe('noopener noreferrer')
})

// @verifies REQ-0048.
test('keeps the state of a requirement when the CI run could not be read', async () => {
  const check = policyOf(repository).latest_check!
  const { root } = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    async (target) =>
      target === `/v1/attestations/${check.id}`
        ? new Response(null, { status: 503 })
        : undefined,
  )
  const [, release] = (await groupRows(policyTable(root, 'requirements')!)).get(
    'Not met 4',
  )!
  expect(release![1]).toBe(
    'Not passed in full: lint 1.1 FAIL, audit 1.0 ERROR · CI run',
  )
})

// @verifies REQ-0048.
test('names the source in each row once the requirements come from two policies', async () => {
  const { root } = await open(repositoryPath('github.com/acme/policy-waived'))
  const table = policyTable(root, 'requirements')!
  await tableRows(table)
  expect(table.columns.map(({ label }) => label).at(-1)).toBe('Source')
  expect(table.columns.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(
    100,
  )
  const cells = [
    ...table.shadowRoot!.querySelectorAll('tbody tr td:last-of-type'),
  ]
  expect(
    cells.map((cell) => cell.querySelector<CommitLink>('pb-commit-link')!.note),
  ).toEqual(cells.map(() => expect.stringMatching(/^registered .*2026/u)))
  expect(
    new Set(
      cells.map(
        (cell) => cell.querySelector<CommitLink>('pb-commit-link')!.commit,
      ),
    ).size,
  ).toBe(2)
  expect(cells[0]!.querySelector<Tooltip>('pb-tooltip')!.description).toContain(
    'policy.toml on ',
  )
})

// @verifies REQ-0048.
test.each([
  [
    'unverified-baseline',
    [
      [
        'baseline',
        'Not passed in full: license-file 2.0 PASS, unverified (unregistered), no-secrets 1.0 PASS, unverified (mismatch) · CI run · CI log (opens in a new tab)',
      ],
    ],
  ],
  [
    'policy-waived',
    [
      [
        'licensing',
        `Waived until ${collapsedDateIn(46)}: Vendored component is replaced in the next quarter. Not ready for that day: version too old, uses 0.9, needs 1.0 or newer.`,
      ],
      [
        'privacy',
        `Waived until ${collapsedDateIn(196)}: Covered by the audit of the parent project. Ready for that day.`,
      ],
    ],
  ],
  [
    'policy-waiver-soon',
    [
      [
        'security',
        `Waived until ${collapsedDateIn(20)}: The scanner is replaced next month. Not ready for that day: not passed in full, lint 1.0 FAIL.`,
      ],
    ],
  ],
  ['policy-waiver-expired', [['retention', 'Not adopted, needs 1.0 or newer']]],
] as const)(
  'states the state of each requirement of %s in its row',
  async (name, expected) => {
    const { root } = await open(monitoringPath(name))
    const table = policyTable(root, 'requirements')!
    const inForce = async () =>
      [...(await groupRows(table))]
        .filter(([group]) => !group.startsWith('Upcoming'))
        .flatMap(([, rows]) => rows.map(([set, state]) => [set, state]))
    await vi.waitFor(async () => expect(await inForce()).toEqual(expected))
  },
)

// @verifies REQ-0048.
test.each([
  ['return-navigation', 'critical and services of acme/governance at aaaaaaa'],
  ['policy-missing', 'critical of acme/governance at aaaaaaa'],
  ['overdue-final', 'No class of acme/governance at aaaaaaa'],
  [
    'policy-met',
    'services and class <img src=x onerror=alert(1)> of acme/governance at aaaaaaa',
  ],
  ['no-records', 'No policy'],
] as const)(
  'names the class through which the policy applies to %s',
  async (name, line) => {
    const { root, fetch } = await open(monitoringPath(name))
    const fact = await factOf(root, 'Applies through')
    expect(collapse(shownText(fact))).toBe(line)
    expect(fact.querySelector('img')).toBeNull()
    expect(fetch).toHaveBeenCalledWith(
      `/v1/reports/point-in-time?${new URLSearchParams({ repository: `github.com/acme/${name}`, date: currentDay() })}`,
      expect.anything(),
    )
  },
)

// @verifies REQ-0048.
test('links each class to the list of its members in the organization, which holds the repository', async () => {
  const { root } = await open(`${repositoryPath(repository)}?mine=1`)
  const links = [
    ...(
      await factOf(root, 'Applies through')
    ).querySelectorAll<HTMLAnchorElement>('a[href*="class="]'),
  ]
  expect(links.map((link) => link.textContent)).toEqual([
    'critical',
    'services',
  ])
  for (const link of links) {
    const { pathname, searchParams } = new URL(link.href)
    expect(pathname).toBe('/repositories')
    expect(searchParams.get('org')).toBe('acme')
    expect(searchParams.get('mine')).toBe('0')
    const { policy, id } = parseClass(searchParams.get('class')!)!
    expect(id).toBe(link.textContent)
    const listed = respond(
      `/v1/repositories/overview?${new URLSearchParams({
        class_source: policy.source,
        class_path: policy.path,
        class_ref: policy.ref,
        class_id: id,
      })}`,
    )!.body as { repositories: RepositoryOverviewEntry[] }
    expect(listed.repositories.map((entry) => entry.repository)).toContain(
      repository,
    )
  }
})

const boundPolicy = {
  source: 'github.com/acme/governance',
  path: '.',
  ref: 'refs/heads/main',
  registration: '2',
  version: null,
  commit: 'a'.repeat(40),
  registered_at: '2026-10-05T10:00:00Z',
  classes: ['critical'],
}

function appliesThroughOf(
  policies: (typeof boundPolicy)[],
  change: Partial<RepositoryOverviewEntry> = {},
  visible: string[] = [],
) {
  const entry = overviewEntries().find(
    (candidate) => candidate.repository === repository,
  )!
  const container = document.createElement('div')
  render(
    appliesThrough({
      repository,
      entry: { ...entry, ...change },
      policy: { sets: requiredSets(repository), latest_check: null },
      policies,
      policiesLink: undefined,
      visible: new Set(visible),
    }),
    container,
  )
  return container
}

// @verifies REQ-0048, REQ-0091.
test('links a policy to the code host only where the viewer can see its repository', () => {
  const commitSource = (fact: HTMLElement) =>
    fact.querySelector<CommitLink>('pb-commit-link')!.repository
  const seen = appliesThroughOf([boundPolicy], {}, [boundPolicy.source])
  expect(
    seen.querySelector(`a[href^="https://${boundPolicy.source}/"]`),
  ).not.toBeNull()
  expect(commitSource(seen)).toBe(boundPolicy.source)
  const hidden = appliesThroughOf([boundPolicy])
  expect(hidden.querySelector('a[href^="https:"]')).toBeNull()
  expect(commitSource(hidden)).toBe('')
  expect(collapse(hidden.textContent)).toContain('acme/governance')
})

// @verifies REQ-0048.
test('names each of several policies on its own line', () => {
  const several = appliesThroughOf([boundPolicy, { ...boundPolicy, path: 'b' }])
  expect(several.children).toHaveLength(2)
})

// @verifies REQ-0048.
test('names the classes of an archived repository without a link, because no class list holds it', () => {
  const fact = appliesThroughOf([boundPolicy], { archived: true })
  expect(collapse(fact.textContent)).toMatch(/^critical of /u)
  expect(fact.querySelector('a[href*="class="]')).toBeNull()
})

// @verifies REQ-0048.
test('names the CI run that the outcomes rest on, with links to the run and its commit', async () => {
  const { root } = await open(repositoryPath(repository))
  const check = policyOf(repository).latest_check!
  const line = await factOf(root, 'Judged on')
  expect(collapse(line.textContent)).toBe('CI run of ·')
  expect(line.querySelector('a')?.getAttribute('href')).toBe(
    `/runs/${check.id}`,
  )
  expect(line.querySelector<CommitLink>('pb-commit-link')?.commit).toBe(
    check.commit,
  )
  expect(line.querySelector<RelativeTime>('pb-relative-time')?.value).toEqual(
    expect.any(String),
  )
  document.body.replaceChildren()
  const unchecked = await open(monitoringPath('never-synced'))
  expect(policyOf('github.com/acme/never-synced').latest_check).toBeNull()
  expect(
    collapse((await factOf(unchecked.root, 'Judged on')).textContent),
  ).toBe('No CI run yet')
})

// @verifies REQ-0048.
test('lists the upcoming requirements with their readiness and its reason', async () => {
  const { root } = await open(repositoryPath(repository))
  const table = policyTable(root, 'requirements')!
  expect((await groupRows(table)).get('Upcoming 3')).toEqual([
    ['upcoming · 1.0', 'Not ready', '', collapsedDateIn(1)],
    ['baseline · 3.0', 'Ready', '', collapsedDateIn(16)],
    [
      'baseline · 4.0',
      'Not ready: version too old, uses 2.1',
      '',
      collapsedDateIn(106),
    ],
  ])
  const stage = [
    ...table.shadowRoot!.querySelectorAll<HTMLAnchorElement>('tbody a'),
  ].find((link) => collapse(link.textContent) === 'baseline · 3.0')
  expect(stage!.getAttribute('href')).toBe(
    ruleSetPath({
      source: 'github.com/please-behave/rules',
      path: 'sets/baseline',
      id: 'baseline',
    }),
  )
  document.body.replaceChildren()
  const none = await open(monitoringPath('policy-met'))
  expect(
    collapse(none.root.querySelector('#requirements p.muted')!.textContent),
  ).toBe('Nothing upcoming.')
})

// @verifies REQ-0048.
test('takes the reason of an upcoming requirement from the next change the ledger states', async () => {
  const { root } = await open(monitoringPath('policy-stage-soon'))
  expect(
    (await groupRows(policyTable(root, 'requirements')!)).get('Upcoming 2'),
  ).toEqual([
    ['baseline · 2.0', 'Not ready: version too old', '', collapsedDateIn(10)],
    ['licensing · 2.0', 'Not ready: not adopted', '', collapsedDateIn(10)],
  ])
})

/** The state cells of a repository with one required Rule Set, as the ledger describes it. */
function stateCells(
  required: Partial<RequiredSet>,
  next: RepositoryOverviewEntry['policy_next'] = null,
) {
  const entry = overviewEntries().find(
    (candidate) => candidate.repository === repository,
  )!
  const [set] = requiredSets(repository)
  const container = document.createElement('div')
  render(
    requirementsTable(
      {
        repository,
        entry: { ...entry, policy_next: next },
        policy: {
          sets: [{ ...set!, announced: [], ...required }],
          latest_check: entry.latest_check,
        },
        policies: [],
        policiesLink: undefined,
        visible: new Set(),
      },
      5,
      undefined,
    ),
    container,
  )
  return container
    .querySelector<DataTable>('pb-data-table')!
    .groups!.flatMap(({ rows }) => rows)
    .map(({ cells }) => {
      const cell = document.createElement('div')
      render(cells[1], cell)
      return collapse(cell.textContent)
    })
}

const failingMember = {
  source: 'github.com/please-behave/rules',
  path: 'checks/lint',
  id: 'lint',
  version: '1.1',
  status: 'FAIL' as const,
}
const stage = (minimum: string) => [
  { date: '2027-02-01', minimum_version: minimum, ready: false },
]

// @verifies REQ-0048. The version in use is judged against the later minimum, not today's.
test.each([
  [
    { bound_version: '2.1', non_passing_members: [failingMember] },
    '2.1',
    'Not ready: not passed in full, lint 1.1 FAIL',
  ],
  [
    { bound_version: '2.1', non_passing_members: [failingMember] },
    '3.0',
    'Not ready: version too old, uses 2.1',
  ],
  [{ bound_version: null }, '3.0', 'Not ready: not adopted'],
  [{ minimum: null, bound_version: null }, '3.0', 'Not ready'],
] as [Partial<RequiredSet>, string, string][])(
  'says for %j and the minimum %s what is missing',
  (required, minimum, expected) => {
    expect(
      stateCells({
        outcome: 'missing',
        ...required,
        announced: stage(minimum),
      }).at(-1),
    ).toBe(expected)
  },
)

// @verifies REQ-0048. A stage that starts before a waiver ends raises what the end asks for.
test('measures the end of a waiver against the minimum of that day', () => {
  const policy = requiredSets(repository)[0]!.minimum!.policy
  expect(
    stateCells({
      bound_version: '2.1',
      outcome: 'waived',
      waiver: { reason: 'Later', expires: '2027-03-01', policy, ready: false },
      announced: stage('3.0'),
    })[0],
  ).toBe(
    'Waived until : Later. Not ready for that day: version too old, uses 2.1, needs 3.0 or newer.',
  )
})

// @verifies REQ-0048.
test('says at Open since when the requirement itself started on that day', async () => {
  const { root } = await open(repositoryPath(repository))
  const rows = (await groupRows(policyTable(root, 'requirements')!)).get(
    'Not met 4',
  )!
  expect(
    rows
      .filter(([, , since]) => since!.includes('requirement started'))
      .map(([set]) => set),
  ).toEqual(['release', '<img src=x onerror=alert(1)>'])
})

// @verifies REQ-0048.
test('offers at the word unverified what to do about it', async () => {
  const { root } = await open(monitoringPath('unverified-baseline'))
  const table = policyTable(root, 'requirements')!
  await tableRows(table)
  const marks = [
    ...table.shadowRoot!.querySelectorAll<Tooltip>('td pb-tooltip'),
  ].filter((mark) => mark.textContent!.startsWith('unverified'))
  expect(marks.map(({ description }) => description)).toEqual([
    expect.stringContaining('register this rule version'),
    expect.stringContaining('run the registered files without local changes'),
  ])
})

/** The links to a policies page in the heading rows of the blocks and in their content. */
const policiesLinks = (root: ShadowRoot) => [
  ...[...root.querySelectorAll<Widget>('pb-widget')].flatMap((block) =>
    block.link?.href.startsWith('/policies/') ? [{ ...block.link, block }] : [],
  ),
  ...[...root.querySelectorAll<HTMLAnchorElement>('a[href^="/policies/"]')].map(
    (link) => ({
      label: collapse(link.textContent),
      href: link.getAttribute('href')!,
      block: link,
    }),
  ),
]

// @verifies REQ-0046, REQ-0048.
test('heads the Requirements with the only link to the policies of an owner with a policy', async () => {
  const { root } = await open(repositoryPath(repository))
  const links = policiesLinks(root)
  expect(links.map((link) => [link.label, link.href])).toEqual([
    ['Policies of acme', '/policies/acme'],
  ])
  expect(links[0]!.block.closest('#requirements')).not.toBeNull()
})

// @verifies REQ-0046, REQ-0048.
test('states in one muted line that no policy applies, without a policies link for an unprivileged viewer', async () => {
  const { root } = await open(repositoryPath(unpolicedRepository))
  const section = root.querySelector('#requirements')!
  expect(collapse(section.querySelector('p.muted')!.textContent)).toBe(
    'No policy applies to this repository.',
  )
  expect(section.querySelector('pb-widget')).toBeNull()
  expect(policiesLinks(root)).toEqual([])
})

// @verifies REQ-0046, REQ-0048.
test('links the policies page beside the line of an empty Requirements section for an administrator of the owner', async () => {
  const { root } = await open(repositoryPath(unpolicedAdministeredRepository))
  const section = root.querySelector('#requirements')!
  expect(collapse(section.querySelector('p.muted')!.textContent)).toBe(
    'No policy applies to this repository. Policies of unpolicied-admin',
  )
  expect(
    policiesLinks(root).map((link) => [
      link.label,
      link.block.closest('#requirements'),
    ]),
  ).toEqual([['Policies of unpolicied-admin', section]])
})

// @verifies REQ-0033.
test('places no policies link outside the sections', async () => {
  const { root } = await open(repositoryPath(repository))
  expect(
    policiesLinks(root).every(
      (link) => link.block.closest('.sections > *') !== null,
    ),
  ).toBe(true)
})

async function historyRows(root: ShadowRoot) {
  const table = root.querySelector<DataTable>(
    '#monitoring-history pb-data-table',
  )
  await table?.updateComplete
  return {
    table,
    rows: [...(table?.shadowRoot?.querySelectorAll('tbody tr') ?? [])].map(
      (row) => [...row.querySelectorAll('th, td')],
    ),
  }
}

// @verifies REQ-0042.
test('lists the monitoring history newest first with set, change and clear, escaped', async () => {
  const { root } = await open(repositoryPath(repository))
  const { table, rows } = await historyRows(root)
  expect(table!.columns.map(({ label }) => label)).toEqual([
    'Time',
    'Change',
    'Reason',
    'Changed by',
  ])
  expect(table!.columns.reduce((sum, { share }) => sum + share, 0)).toBe(100)
  expect(
    rows.map((cells) =>
      cells.slice(1).map((cell) => collapse(cell.textContent)),
    ),
  ).toEqual([
    ['Full (cleared)', '', 'Grace <img src=x onerror=alert(1)>'],
    [
      'Ignored',
      'Retired in favour of another service <img src=x onerror=alert(1)>',
      'Ada Lovelace',
    ],
    [
      'Lenient',
      expect.stringContaining('Migration to the shared pipeline'),
      'Ada Lovelace',
    ],
  ])
  expect(
    rows[0]![0]!.querySelector<RelativeTime>('pb-relative-time')?.value,
  ).toEqual(expect.any(String))
  expect(root.querySelector('#monitoring-history img')).toBeNull()
  expect(root.querySelector('#monitoring-history button')).toBeNull()
})

// @verifies REQ-0042.
test('shows no monitoring changes where none has been recorded', async () => {
  const { root } = await open(monitoringPath('pending'))
  expect(root.querySelector('#monitoring-history')).toBeNull()
})

// @verifies REQ-0042.
test('pages through the monitoring history ten at a time', async () => {
  const { root, fetch } = await open(monitoringPath('policy-lenient'))
  expect((await historyRows(root)).rows).toHaveLength(10)
  const button = root.querySelector<HTMLButtonElement>(
    '#monitoring-history button',
  )!
  expect(button.textContent).toBe('Load older changes')
  button.click()
  await vi.waitFor(async () =>
    expect((await historyRows(root)).rows).toHaveLength(14),
  )
  expect(root.querySelector('#monitoring-history button')).toBeNull()
  const requests = fetch.mock.calls
    .map(([target]) => target)
    .filter((target) =>
      target.startsWith('/v1/repositories/monitoring-history'),
    )
  const first = respond(requests[0]!)!.body as { id: string }[]
  expect(requests[1]).toBe(
    `/v1/repositories/monitoring-history?${new URLSearchParams({
      repository: 'github.com/acme/policy-lenient',
      limit: '11',
      before: first[9]!.id,
    })}`,
  )
})

// @verifies REQ-0020. The history loads apart, and the older changes stay when new ones arrive.
test('reads the page and its history again and keeps what is loaded and entered', async () => {
  let added = false
  const { root, fetch } = await open(
    monitoringPath('policy-lenient'),
    undefined,
    undefined,
    async (target) => {
      if (!(added && target.includes('/monitoring-history'))) {
        return
      }
      const events = respond(target)!.body as { id: string }[]
      return Response.json(
        [{ ...events[0]!, id: 'new' }, ...events].slice(0, 11),
      )
    },
  )
  await vi.waitFor(() =>
    expect(root.querySelector('pb-interval-timeline')).not.toBeNull(),
  )
  root.querySelector<HTMLButtonElement>('#monitoring-history button')!.click()
  await vi.waitFor(async () =>
    expect((await historyRows(root)).rows).toHaveLength(14),
  )
  const timeline = root.querySelector('pb-interval-timeline')
  added = true
  fetch.mockClear()
  const view = root.host as RepositoryView
  view.refresh()
  await vi.waitFor(async () =>
    expect((await historyRows(root)).rows).toHaveLength(15),
  )
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls.some(([target]) =>
        target.startsWith('/v1/reports/compliance'),
      ),
    ).toBe(true),
  )
  expect(root.querySelector('pb-interval-timeline')).toBe(timeline)
  expect(root.querySelector('#monitoring-history button')).toBeNull()
})

// @verifies REQ-0033.
test('names checks and delivery in the words of the cockpit', async () => {
  const { root } = await open(repositoryPath(repository))
  const tables = [
    ...root.querySelectorAll<DataTable>(
      '#checks pb-data-table, #delivery pb-data-table',
    ),
  ]
  await Promise.all(tables.map((table) => table.updateComplete))
  const words = [
    ...[...root.querySelectorAll('#checks, #delivery')].flatMap((section) => [
      ...section.querySelectorAll('h2, h3, p, a'),
    ]),
    ...tables.flatMap((table) => [
      ...table.shadowRoot!.querySelectorAll(
        'caption, thead th, th[scope="rowgroup"]',
      ),
    ]),
  ].map((element) => element.textContent ?? '')
  expect(words.length).toBeGreaterThan(10)
  for (const text of words) {
    expect(text).not.toMatch(/attestation|execution point|context|sender/iu)
  }
  expect(tables.map((table) => table.label)).toContain(
    'Latest run per checkpoint',
  )
})

const localChecksTerm = 'Local runs before the push'

const sectionLinks = (root: ShadowRoot, id: string) =>
  [...root.querySelectorAll<HTMLAnchorElement>(`#${id} > p a`)].map(
    (link) => new URL(link.href).pathname,
  )

const localChecksLink = (root: ShadowRoot) =>
  root.querySelector<Widget>('#by-checkpoint')!.link

/** The value of a fact below the verdict. */
async function factOf(root: ShadowRoot, term: string) {
  const strip = root.querySelector<FactStrip>('#basis')!
  await strip.updateComplete
  const name = [...strip.shadowRoot!.querySelectorAll('dt')].find(
    (candidate) => collapse(candidate.textContent) === term,
  )!
  return name.parentElement!.querySelector('dd')!
}

const isCoverage = (target: string) =>
  target.startsWith('/v1/reports/hook-coverage?')

// @verifies REQ-0033, REQ-0074.
test('states the share of commits with local runs that the Local checks page states', async () => {
  const { root } = await open(repositoryPath(repository))
  await vi.waitFor(async () =>
    expect((await factOf(root, localChecksTerm)).textContent).toContain('%'),
  )
  const line = collapse((await factOf(root, localChecksTerm)).textContent)
  const stated = /^(\d+ %) of (\d+ commits), 30 days$/u.exec(line)!
  expect(stated).not.toBeNull()
  const link = localChecksLink(root)!
  expect(link.label).toBe('Local checks of this repository')
  const { pathname, search, searchParams } = new URL(
    link.href,
    window.location.origin,
  )
  expect(pathname).toBe('/local-checks')
  expect(searchParams.get('repository')).toBe(repository)
  const page = new LocalChecksView()
  page.search = search
  document.body.append(page)
  await vi.waitFor(() =>
    expect(page.shadowRoot!.querySelector('.verdict')).not.toBeNull(),
  )
  const verdict = collapse(
    page.shadowRoot!.querySelector('.verdict')!.textContent,
  )
  expect(verdict).toContain(
    `${stated[1]} of ${stated[2]} had local runs before the push`,
  )
  const coverage = respond(
    `/v1/reports/hook-coverage?${coverageQuery(repository)}`,
  )!.body as HookCoverageReport
  for (const { sender } of coverage.by_sender.entries) {
    expect(line).not.toContain(sender)
  }
})

// @verifies REQ-0033.
test('says that no commit was checked and keeps the link', async () => {
  const { root } = await open(monitoringPath('without-commit'))
  await vi.waitFor(async () =>
    expect(collapse((await factOf(root, localChecksTerm)).textContent)).toBe(
      'No commit checked in 30 days',
    ),
  )
  expect(sectionLinks(root, 'checks')).toContain('/local-checks')
})

// @verifies REQ-0033.
test('says that the local checks are loading, then that they could not be read, and leaves the rest of the page', async () => {
  let fail: (reason: Error) => void = () => {}
  const pending = new Promise<Response>((_resolve, reject) => {
    fail = reject
  })
  const { root } = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    async (target) => (isCoverage(target) ? await pending : undefined),
  )
  expect(
    (await factOf(root, localChecksTerm)).querySelector('[role="status"]')!
      .textContent,
  ).toBe('Loading…')
  fail(new Error('unreachable'))
  await vi.waitFor(async () =>
    expect(collapse((await factOf(root, localChecksTerm)).textContent)).toBe(
      'Could not be read',
    ),
  )
  expect(localChecksLink(root)).toBeDefined()
  expect(await verdictOf(root)).toMatch(/^To fix: /u)
  expect(policyTable(root, 'requirements')).not.toBeNull()
  expect(overviewTable(root)).not.toBeNull()
  expect(root.querySelector('#latest-runs pb-data-table')).not.toBeNull()
})

// @verifies REQ-0033.
test('shows and reads no local checks for an archived repository', async () => {
  const { root, fetch } = await open(monitoringPath('archived'))
  expect(
    root.querySelector<FactStrip>('#basis')!.items.map(({ term }) => term),
  ).not.toContain(localChecksTerm)
  expect(fetch.mock.calls.some(([target]) => isCoverage(target))).toBe(false)
})

const navigation = (root: ShadowRoot) =>
  root.querySelector<SectionNav>('pb-section-nav')!

async function navigationLinks(root: ShadowRoot) {
  await navigation(root).updateComplete
  return [...navigation(root).shadowRoot!.querySelectorAll('a')]
}

const linkTexts = async (root: ShadowRoot) =>
  (await navigationLinks(root)).map((link) =>
    link.textContent!.replace(/\s+/gu, ' ').trim(),
  )

/** Answers the reads of the navigation's details with the given records. */
function detailReads(records: {
  sets?: RequiredSet[]
  points?: Partial<PointSummary>[]
  releases?: { version: string }[]
}) {
  const [release] = respond(
    `/v1/releases?${new URLSearchParams({ repository })}`,
  )!.body as object[]
  const answers = [
    [
      '/v1/repositories/policy?',
      records.sets && { sets: records.sets, latest_check: null },
    ],
    [newestPath(repository), records.points],
    [
      '/v1/releases?',
      records.releases?.map((entry) => ({ ...release, ...entry })),
    ],
  ] as const
  return async (target: string) => {
    const body = answers.find(
      ([path, value]) => value && target.startsWith(path),
    )?.[1]
    return body ? Response.json(body) : undefined
  }
}

test('shows four links between the verdict and the sections with the numbers the sections show', async () => {
  const { root } = await open(repositoryPath(repository))
  const links = await navigationLinks(root)
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '#requirements',
    '#history',
    '#checks',
    '#delivery',
  ])
  expect(navigation(root).previousElementSibling?.className).toBe('verdict')
  expect(navigation(root).nextElementSibling?.className).toBe('sections')
  const groups = overviewGroups(overviewTable(root)).length
  const [newest] = respond(
    `/v1/releases?${new URLSearchParams({ repository })}`,
  )!.body as { version: string }[]
  const texts = await linkTexts(root)
  expect(texts[1]).toBe('History')
  expect(texts[2]).toBe(`Checks · ${groups} checkpoints`)
  expect(texts[3]).toBe(`Delivery · latest ${newest!.version}`)
})

test('counts the unmet requirements, else the met requirements', async () => {
  const required: RequiredSet = {
    set: { source: 'github.com/acme/rules', path: 'baseline', id: 'baseline' },
    minimum: {
      version: '1.0',
      date: '2026-01-01',
      policy: {
        source: 'github.com/acme/policies',
        path: '.',
        ref: 'refs/heads/main',
        registration: '1',
        version: null,
        commit: 'a'.repeat(40),
        registered_at: '2026-10-05T10:00:00Z',
      },
      assignment: 0,
    },
    announced: [],
    bound_version: '1.0',
    outcome: 'met',
    since: '2026-01-01',
    waiver: null,
    non_passing_members: [],
  }
  const met = { ...required, outcome: 'met' as const, waiver: null }
  const missing = { ...required, outcome: 'missing' as const, waiver: null }
  for (const [given, expected] of [
    [[met, missing, missing], 'Requirements · 2 not met'],
    [[met], 'Requirements · 1 met'],
    [[{ ...required, minimum: null }], 'Requirements'],
    [[], 'Requirements'],
  ] as const) {
    const { root } = await open(
      repositoryPath(repository),
      undefined,
      undefined,
      detailReads({ sets: [...given] }),
    )
    expect((await linkTexts(root))[0]).toBe(expected)
    document.body.replaceChildren()
  }
})

test('leaves out the details of Checks and Delivery without records', async () => {
  const none = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    detailReads({ points: [], releases: [] }),
  )
  expect((await linkTexts(none.root)).slice(1)).toEqual([
    'History',
    'Checks',
    'Delivery',
  ])
  document.body.replaceChildren()
  const [point] = respond(newestPath(repository))!.body as PointSummary[]
  const one = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    detailReads({ points: [point!] }),
  )
  expect((await linkTexts(one.root))[2]).toBe('Checks · 1 checkpoint')
})

test('lists only the sections of a past day, without details', async () => {
  const { root } = await open(
    `${repositoryPath(repository)}?on=${periodRange(30, currentDay()).from}`,
  )
  expect(await linkTexts(root)).toEqual(['Requirements', 'History'])
})

test('shows no navigation for an address that resolves to no repository', async () => {
  const root = await openUnresolved('/repositories/acme/nothing-here', [])
  expect(root.querySelector('pb-section-nav')).toBeNull()
})

/** The heading a section focuses: its own, or for History the one of its block. */
const heading = (root: ShadowRoot, section: string) =>
  root.getElementById(`${section}-heading`) ??
  root
    .querySelector(`#${section} > pb-widget`)
    ?.shadowRoot?.querySelector('.heading')

test('writes the fragment of a chosen section, scrolls to it and focuses its heading', async () => {
  const scrolled: Element[] = []
  Element.prototype.scrollIntoView = function scrollIntoView() {
    scrolled.push(this)
  }
  const address = `${repositoryPath(repository)}?period=90`
  const { root } = await open(address)
  const before = window.history.state
  const delivery = (await navigationLinks(root))[3]!
  delivery.click()
  await vi.waitFor(() =>
    expect(root.activeElement).toBe(heading(root, 'delivery')),
  )
  expect(window.location.pathname + window.location.search).toBe(address)
  expect(window.location.hash).toBe('#delivery')
  expect(window.history.state).not.toEqual(before)
  expect(scrolled).toContain(root.getElementById('delivery'))
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

test.each(['requirements', 'checks', 'delivery', 'history'])(
  'opens an address with #%s at that section with its heading focused',
  async (section) => {
    const { root } = await open(`${repositoryPath(repository)}#${section}`)
    await vi.waitFor(() =>
      expect(
        root.activeElement?.shadowRoot?.activeElement ?? root.activeElement,
      ).toBe(heading(root, section)),
    )
  },
)

// @verifies REQ-0033.
test('lists the variants of Latest runs only while a listed run has one', async () => {
  const columns = async (name: string) => {
    const { root } = await open(repositoryPath(name))
    const table = root.querySelector<DataTable>('#latest-runs pb-data-table')!
    return table.columns.map(({ label }) => label)
  }
  const variant = (name: string) =>
    (
      respond(
        `/v1/attestations?${new URLSearchParams({ limit: '6', repository: name })}`,
      )!.body as { context?: string }[]
    )
      .slice(0, 5)
      .some((run) => run.context !== undefined)
  for (const name of ['github.com/acme/widget', 'github.com/acme/gadget']) {
    expect((await columns(name)).includes('Variant')).toBe(variant(name))
    document.body.replaceChildren()
  }
})

// @verifies REQ-0048.
test('links a version too old to its changes where both versions are registered', async () => {
  const { root } = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    async (target) =>
      target.startsWith('/v1/rule-sets/detail?') &&
      target.includes('id=security')
        ? Response.json([{ version: '1.2' }, { version: '1.5' }])
        : undefined,
  )
  await vi.waitFor(() =>
    expect(
      [...root.querySelectorAll<HTMLElement>('pb-data-table')].flatMap(
        (table) => [
          ...table.shadowRoot!.querySelectorAll('a[href*="#changes-since"]'),
        ],
      ),
    ).not.toHaveLength(0),
  )
  const link = [...root.querySelectorAll<HTMLElement>('pb-data-table')]
    .map((table) =>
      table.shadowRoot!.querySelector('a[href*="#changes-since"]'),
    )
    .find((found) => found !== null)!
  expect(link.textContent?.replace(/\s+/gu, ' ')).toBe(
    'Version too old: uses 1.2, needs 1.5 or newer',
  )
  expect(link.getAttribute('href')).toContain('version=1.5&compare=1.2')
})

// @verifies REQ-0033.
test('states the CI run and the verdict on the requirements of each release apart', async () => {
  let answer: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { root } = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    async (target) => {
      if (target.includes('verdict=true')) {
        await held
      }
    },
  )
  const table = root.querySelector<DataTable>('#releases pb-data-table')!
  const requirements = async () => {
    await table.updateComplete
    return [...table.shadowRoot!.querySelectorAll('tbody tr')].map((row) =>
      collapse(row.querySelectorAll('td')[1]!.textContent),
    )
  }
  expect(await requirements()).toEqual(new Array(5).fill('Loading…'))
  answer()
  await vi.waitFor(async () =>
    expect(await requirements()).toEqual([
      expect.stringMatching(/^Not in full/u),
      expect.stringMatching(/^Not in full/u),
      expect.stringMatching(/^Not in full/u),
      expect.stringMatching(/^Not knowable/u),
      expect.stringMatching(/^Not knowable/u),
    ]),
  )
})

// @verifies REQ-0033.
test('says that the verdicts could not be read and keeps the releases', async () => {
  const { root } = await open(
    repositoryPath(repository),
    undefined,
    undefined,
    async (target) =>
      target.includes('verdict=true')
        ? new Response(null, { status: 503 })
        : undefined,
  )
  const table = root.querySelector<DataTable>('#releases pb-data-table')!
  await vi.waitFor(() =>
    expect(
      collapse(
        table.shadowRoot!.querySelector('tbody tr td:nth-of-type(2)')!
          .textContent,
      ),
    ).toBe('Could not be read'),
  )
  expect(table.shadowRoot!.querySelectorAll('tbody tr')).toHaveLength(5)
})

const rowTiles = (root: ShadowRoot) =>
  [...root.querySelectorAll('.tile-row')].map((row) =>
    [...row.querySelectorAll<Widget>('pb-widget')].map(
      ({ heading: name }) => name,
    ),
  )

// @verifies REQ-0083.
test('places the checkpoints beside the rules of its own only where both fit', async () => {
  const fitting = await open(repositoryPath(sharedRowRepository))
  expect(rowTiles(fitting.root)).toEqual([
    ['Latest run per checkpoint', 'Rules of its own'],
  ])
  document.body.replaceChildren()
  const wide = await open(repositoryPath(repository))
  expect(rowTiles(wide.root)).toEqual([])
})

// @verifies REQ-0083.
test('keeps the arrangement when the page reads again and a tile has grown', async () => {
  let grown = false
  const { app, root } = await open(
    repositoryPath(sharedRowRepository),
    undefined,
    undefined,
    async (target) => {
      if (!(grown && target.startsWith('/v1/attestations/newest-by-point'))) {
        return
      }
      const [point] = respond(target)!.body as PointSummary[]
      return Response.json(
        ['build', 'check', 'release', 'pre-push'].map((name) => ({
          ...point,
          execution_point: name,
        })),
      )
    },
  )
  grown = true
  const view = app.shadowRoot!.querySelector<RepositoryView>('pb-repository')!
  await fillOpen(app, root, 'full')
  await submit(root, view)
  await vi.waitFor(() =>
    expect(overviewGroups(overviewTable(root))).toHaveLength(4),
  )
  expect(rowTiles(root)).toHaveLength(1)
})

const asideOverview =
  '/v1/repositories/overview?include_archived=true&include_deleted=true&include_unverified=true'

const pageOf = (name: string) => `${repositoryPath(name)}?host=github.com`

const unheld =
  'The repository list does not hold this repository, so it has no state.'

// @verifies REQ-0094.
test.each([
  [
    reviewTargets.repositoryDeleted,
    'Deleted',
    /^Deleted since .+ ago$/u,
    /^The last synchronization did not find the repository on the code host\./u,
  ],
  [
    reviewTargets.repositoryUnknown,
    'Unverified',
    /^Unverified$/u,
    /^No collector has found a repository of this name\./u,
  ],
])(
  'marks the repository of %s in place of the verdict',
  async (target, label, sentence, explanation) => {
    const name = new URLSearchParams(target).get('repository')!
    const { root, fetch } = await open(pageOf(name))
    const verdict = root.querySelector('#verdict')!
    await vi.waitFor(() =>
      expect(collapse(readText(verdict))).toMatch(sentence),
    )
    expect(verdict.querySelector('pb-badge')!.textContent).toBe(label)
    expect(verdict.querySelector<Tooltip>('pb-tooltip')!.description).toMatch(
      explanation,
    )
    expect(
      fetch.mock.calls.filter(([url]) => url === asideOverview),
    ).toHaveLength(1)
  },
)

// @verifies REQ-0094.
test.each([
  ['neither read holds', () => undefined],
  [
    'an older ledger rejects the second read for',
    () => Response.json({ code: 'invalid_query' }, { status: 400 }),
  ],
  [
    'only a deleted repository of a reused name matches',
    () => {
      const body = structuredClone(respond(asideOverview)!.body) as {
        repositories: RepositoryOverviewEntry[]
      }
      const reused = body.repositories.find((entry) => entry.repository_id)!
      return Response.json({
        ...body,
        repositories: [{ ...reused, repository: 'github.com/acme/nowhere' }],
      })
    },
  ],
])('keeps the sentence for a repository %s', async (_, second) => {
  const { root } = await open(
    pageOf('github.com/acme/nowhere'),
    undefined,
    undefined,
    async (target) => (target === asideOverview ? second() : undefined),
  )
  expect(collapse(root.querySelector('#verdict')!.textContent)).toBe(unheld)
  expect(root.querySelector('pb-error-state')).toBeNull()
  expect(root.querySelector('#requirements')).not.toBeNull()
})
