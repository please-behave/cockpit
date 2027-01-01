import { expect, test } from 'vitest'
import type {
  Attestation,
  CommitAttestation,
  CommitPush,
  Deployment,
  RegisteredRule,
  RegisteredRuleSet,
  RegisteredRuleSetVersion,
  RegisteredVersion,
  ReleaseDetail,
  ReleaseSummary,
  ReleasesReport,
  ReleaseVerdict,
  RepositoryOverview,
  RepositoryRuleSets,
  RuleEffectivenessReport,
  RuleFailures,
  RuleSetCompliance,
  RuleSetVersionsReport,
  PointSummary,
  ComplianceReport,
  PointInTimeReport,
  PoliciesAsOf,
  PolicyCompliance,
  StateChangesReport,
  Summary,
  ExemptionReport,
  ViolationReport,
} from '../../frontend/src/api/client'
import {
  repositoryState,
  stateCounts,
} from '../../frontend/src/repository-state'
import { inScope, organizationOf } from '../../frontend/src/scope'
import { trendSelection } from '../../frontend/src/views/overview-trend'
import { compareVersions } from '../../frontend/src/version-order'
import { periodDays } from '../../frontend/src/charts'
import {
  chartFixtures,
  dashboardOverviews,
  fixtureTargets,
  historyDays,
  historyRepository,
  pagedHistoryRepository,
  policyDays,
  policyOwners,
  propertyFixture,
  reportOwner,
  respond,
  reviewTargets,
  statusPillLabels,
} from './fixtures.mjs'
import { history as storedRuns } from './fixtures/attestations.mjs'

const isString = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0
const isPresent = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined
const placeholderCommit = '0'.repeat(40)

function body<T>(target: string): T {
  const response = respond(target)!
  expect(response.status, target).toBe(200)
  return response.body as T
}

function expectSummary(summary: Summary) {
  expect(summary.id).toMatch(/^[0-9a-f-]{36}$/u)
  expect(summary.linked_commit ?? placeholderCommit).toMatch(
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu,
  )
  expect(Number.isNaN(Date.parse(summary.received_at))).toBe(false)
  expect(
    [
      summary.sender,
      summary.repository,
      summary.commit ?? '',
      summary.agent ?? '',
    ].every(isString),
  ).toBe(true)
  expect(summary.execution_points.every(isString)).toBe(true)
  expect(['PASS', 'FAIL', 'ERROR']).toContain(summary.overall)
  expect([undefined, null, 'github_oidc', 'api_key']).toContain(
    summary.auth_method,
  )
  expect(
    [summary.warn_count, summary.not_run_count, summary.result_count].every(
      isCount,
    ),
  ).toBe(true)
}

function everything(target: string, query: Record<string, string> = {}) {
  return `${target}?${new URLSearchParams({ include_archived: 'true', ...query })}`
}

function expectRule(rule: RegisteredRule | RegisteredVersion) {
  expect([rule.source, rule.path, rule.id]).toSatisfy((values: string[]) =>
    values.every((value) => isString(value) && value),
  )
  expect(rule.version).toMatch(
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?$/u,
  )
  expect(['check', 'review']).toContain(rule.kind)
  for (const optional of [rule.name, rule.description, rule.owner]) {
    expect(optional === undefined || isString(optional)).toBe(true)
  }
}

const newestByPoint = () =>
  fixtureTargets.newestByPoint.flatMap((target) => body<PointSummary[]>(target))
const allHistory = () => body<Summary[]>(`${fixtureTargets.history}?limit=200`)

/** The query of the rule failures read for the newest version of a rule page fixture over the last 30 days. */
function failuresQuery(target: string, extra: Record<string, string> = {}) {
  const rule = body<RegisteredVersion[]>(target).at(-1)!
  const to = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.parse(to) - 29 * 86_400_000)
    .toISOString()
    .slice(0, 10)
  return {
    rule,
    from,
    to,
    query: new URLSearchParams({
      rule_source: rule.source,
      rule_path: rule.path,
      rule_id: rule.id,
      rule_version: rule.version,
      from,
      to,
      ...extra,
    }),
  }
}

// @verifies REQ-0076.
test('serves where a rule failed per repository, summing to its series, and rejects invalid queries', () => {
  const { rule, query } = failuresQuery(reviewTargets.ruleFailing)
  const failures = body<RuleFailures>(`/v1/rules/failures?${query}`)
  expect(failures.entries.length).toBeGreaterThan(1)
  expect(failures.total).toBe(failures.entries.length)
  expect(failures.repositories).toBeGreaterThanOrEqual(failures.total)
  for (const entry of failures.entries) {
    expect(entry.failures).toBeGreaterThan(0)
    expect(entry.errors).toBeLessThanOrEqual(entry.failures)
    expect(entry.runs).toBeGreaterThanOrEqual(entry.failures)
    expect(Number.isNaN(Date.parse(entry.last_failure_at))).toBe(false)
    expect(entry.failed_attestation === null).toBe(
      entry.failures === entry.errors,
    )
    expect(entry.errored_attestation === null).toBe(
      entry.failures > entry.errors,
    )
  }
  const ranks = failures.entries.map((entry) => [
    -entry.failures,
    entry.last_failure_at,
  ])
  expect(ranks).toEqual(
    [...ranks].sort(
      ([leftFailures, leftLast], [rightFailures, rightLast]) =>
        Number(leftFailures) - Number(rightFailures) ||
        String(rightLast).localeCompare(String(leftLast)),
    ),
  )
  const points = [
    ...new Set(rule.results.map((result) => result.execution_point)),
  ]
  const series = points.flatMap((point) => {
    const params = new URLSearchParams(query)
    params.append('all', 'true')
    params.set('execution_point', point)
    return (
      body<RuleEffectivenessReport>(`/v1/reports/rule-effectiveness?${params}`)
        .series?.days ?? []
    )
  })
  const sum = (values: number[]) =>
    values.reduce((total, value) => total + value, 0)
  expect(sum(failures.entries.map((entry) => entry.failures))).toBe(
    sum(series.map((day) => day.failures)),
  )
  expect(sum(failures.entries.map((entry) => entry.errors))).toBe(
    sum(series.map((day) => day.errors ?? 0)),
  )

  const clean = failuresQuery(reviewTargets.ruleNeverFailed).query
  expect(body<RuleFailures>(`/v1/rules/failures?${clean}`).entries).toEqual([])
  for (const invalid of [
    `${query}&rule_id=again`,
    `${query}&owner=acme`,
    new URLSearchParams([...query].filter(([key]) => key !== 'from')),
  ]) {
    expect(respond(`/v1/rules/failures?${invalid}`)?.status).toBe(400)
  }
})

// @verifies REQ-0026.
test('serves a failing rule and a rule that never failed with results per version', () => {
  const failing = body<RegisteredVersion[]>(reviewTargets.ruleFailing).at(-1)!
  expect(failing.results.length).toBeGreaterThan(2)
  expect(failing.results.some((result) => result.failures > 0)).toBe(true)
  expect(failing.results.some((result) => result.never_failed)).toBe(true)
  for (const result of failing.results) {
    expect(result.never_failed).toBe(result.failures === 0)
    expect('last_failure_at' in result).toBe(result.failures > 0)
    expect(result.failures).toBeLessThanOrEqual(result.runs)
  }
  const clean = body<RegisteredVersion[]>(reviewTargets.ruleNeverFailed).at(-1)!
  expect(clean.results.length).toBeGreaterThan(0)
  expect(clean.results.every((result) => result.never_failed)).toBe(true)
})

test('serves the newest run per execution point and context in the client shape', () => {
  const newest = newestByPoint()
  newest.forEach(expectSummary)
  expect(new Set(newest.map((summary) => summary.overall))).toEqual(
    new Set(['PASS', 'FAIL', 'ERROR']),
  )
  for (const summary of newest) {
    expect(summary.execution_points).toEqual(
      summary.execution_point === undefined
        ? []
        : expect.arrayContaining([summary.execution_point]),
    )
  }
  const combinations = newest.map((summary) =>
    JSON.stringify([
      summary.repository,
      summary.execution_point ?? null,
      summary.context ?? null,
    ]),
  )
  expect(new Set(combinations).size).toBe(combinations.length)
  for (const target of fixtureTargets.newestByPoint) {
    const entries = body<PointSummary[]>(target)
    const repository = new URL(
      target,
      'http://preview.invalid',
    ).searchParams.get('repository')
    const newestOfEach = new Map<string, string>()
    for (const summary of allHistory().filter(
      (entry) => entry.repository === repository,
    )) {
      const points =
        summary.execution_points.length > 0 ? summary.execution_points : [null]
      for (const point of points) {
        const key = JSON.stringify([point, summary.context ?? null])
        if (!newestOfEach.has(key)) {
          newestOfEach.set(key, summary.id)
        }
      }
    }
    expect(
      new Map(
        entries.map((summary) => [
          JSON.stringify([
            summary.execution_point ?? null,
            summary.context ?? null,
          ]),
          summary.id,
        ]),
      ),
    ).toEqual(newestOfEach)
  }
  for (const query of [
    '',
    '?repository=',
    '?repository=a&repository=b',
    '?repository=a&limit=1',
  ]) {
    expect(respond(`/v1/attestations/newest-by-point${query}`)).toMatchObject({
      status: 400,
      body: { code: 'invalid_query' },
    })
  }
})

test('serves a repository whose hook points report in several contexts and stopped weeks ago', () => {
  const repository = new URLSearchParams(reviewTargets.repositoryPoints).get(
    'repository',
  )!
  const entries = body<PointSummary[]>(
    `/v1/attestations/newest-by-point?${new URLSearchParams({ repository })}`,
  )
  const age = (summary: PointSummary) =>
    Date.parse(allHistory()[0]!.received_at) - Date.parse(summary.received_at)
  const week = 7 * 24 * 60 * 60_000
  const preCommit = entries.filter(
    (summary) => summary.execution_point === 'pre-commit',
  )
  expect(preCommit.length).toBeGreaterThan(0)
  expect(
    preCommit.every((summary) => !summary.commit && age(summary) > 3 * week),
  ).toBe(true)
  expect(
    entries.some(
      (summary) =>
        summary.execution_point !== 'pre-commit' && age(summary) < week,
    ),
  ).toBe(true)
  const contexts = Map.groupBy(entries, (summary) => summary.execution_point)
  expect(
    [...contexts.values()].some(
      (runs) =>
        new Set(runs.map((run) => run.context)).size > 1 &&
        new Set(runs.map((run) => run.overall)).size > 1,
    ),
  ).toBe(true)
  const byId = Map.groupBy(entries, (summary) => summary.id)
  expect([...byId.values()].some((runs) => runs.length > 1)).toBe(true)
  expect(entries.some((summary) => summary.execution_point === undefined)).toBe(
    true,
  )
})

test('serves hook-point attestations with and without a commit and an agent', () => {
  const history = body<Summary[]>(`${fixtureTargets.history}?limit=20`)
  const hooks = history.filter(
    (summary) => !summary.execution_points.includes('check'),
  )
  const hookPoints = ['pre-commit', 'commit-msg', 'pre-push']
  const reported = hooks.filter((summary) =>
    summary.execution_points.some((point) => hookPoints.includes(point)),
  )
  expect(reported.some((summary) => !summary.commit)).toBe(true)
  expect(reported.some((summary) => summary.commit)).toBe(true)
  const macBook = reported.filter((summary) => summary.sender === 'MacBook')
  expect(new Set(macBook.map((summary) => summary.agent))).toEqual(
    new Set(['Claude', undefined]),
  )
  expect(reported.some((summary) => summary.overall === 'FAIL')).toBe(true)
  expect(
    reported.every((summary) => !('commit' in summary) || summary.commit),
  ).toBe(true)
  const withoutReportedCommit = reported.filter((entry) => !entry.commit)
  expect(withoutReportedCommit.some((summary) => summary.linked_commit)).toBe(
    true,
  )
  expect(
    withoutReportedCommit.some((summary) => !('linked_commit' in summary)),
  ).toBe(true)
  for (const summary of withoutReportedCommit) {
    const detail = body<Attestation>(`/v1/attestations/${summary.id}`)
    expect(detail.commit).toBeUndefined()
    expect(detail.linked_commit).toBe(summary.linked_commit)
  }
})

test('filters the attestation history like the ledger read', () => {
  const page = (query: string) =>
    body<Summary[]>(`${fixtureTargets.history}?${query}`)
  const read = (query: string) => page(`limit=200&${query}`)
  const all = read('')
  const senders = read('sender=MacBook&sender=workstation-ben')
  expect(senders.length).toBeGreaterThan(0)
  expect(
    senders.every((summary) =>
      ['MacBook', 'workstation-ben'].includes(summary.sender),
    ),
  ).toBe(true)
  const failing = read('sender=MacBook&sender=workstation-ben&overall=FAIL')
  expect(failing.length).toBeLessThan(senders.length)
  expect(failing.every((summary) => summary.overall === 'FAIL')).toBe(true)
  const points = read('execution_point=release')
  expect(
    points.every((summary) => summary.execution_points.includes('release')),
  ).toBe(true)
  expect(points.length).toBeGreaterThan(0)
  const text = read('q=MACBOOK+widget')
  expect(text.length).toBeGreaterThan(0)
  expect(
    text.every(
      (summary) =>
        summary.sender === 'MacBook' && summary.repository.includes('widget'),
    ),
  ).toBe(true)
  expect(read('q=no-such-sender')).toEqual([])
  expect(all.length).toBeGreaterThan(senders.length)

  const paged: Summary[] = []
  let next = page('overall=PASS&limit=7')
  paged.push(...next)
  while (next.length === 7) {
    next = page(`overall=PASS&limit=7&before=${next.at(-1)!.id}`)
    paged.push(...next)
  }
  expect(paged.map((summary) => summary.id)).toEqual(
    read('overall=PASS').map((summary) => summary.id),
  )
})

test('rejects invalid attestation filters', () => {
  const status = (query: string) =>
    respond(`${fixtureTargets.history}?${query}`)!.status
  expect(status('overall=WARN')).toBe(400)
  expect(status('sender=')).toBe(400)
  expect(status('q=+')).toBe(400)
  expect(status('sender=%00')).toBe(400)
  const eleven = Array.from({ length: 11 }, (_, index) => `sender=s${index}`)
  expect(status(eleven.join('&'))).toBe(400)
  expect(status('limit=1&limit=2')).toBe(400)
  expect(status('unknown=1')).toBe(400)
  expect(status('sender=a&sender=b&sender=a')).toBe(200)
})

test('keeps the repository overview on check attestations', () => {
  const { repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  )
  const history = body<Summary[]>(`${fixtureTargets.history}?limit=200`)
  const failingHooks = history.filter(
    (summary) =>
      summary.overall === 'FAIL' &&
      !summary.execution_points.includes('check') &&
      summary.execution_points.some((point) => point.startsWith('pre-')),
  )
  expect(failingHooks.length).toBeGreaterThan(0)
  for (const hook of failingHooks) {
    const entry = repositories.find(
      ({ repository }) => repository === hook.repository,
    )
    expect(entry?.latest_check?.id).not.toBe(hook.id)
  }
})

// @verifies REQ-0021.
test('serves one release attestation per JDK for one commit and filters them by context', () => {
  const read = (query: string) =>
    body<Summary[]>(`${fixtureTargets.history}?limit=200&${query}`)
  const releases = read(
    'execution_point=release&context=JDK+17&context=JDK+21&context=JDK+25',
  ).slice(0, 3)
  expect(releases.map((summary) => summary.context)).toEqual([
    'JDK 17',
    'JDK 21',
    'JDK 25',
  ])
  expect(new Set(releases.map((summary) => summary.commit)).size).toBe(1)
  expect(new Set(releases.map((summary) => summary.repository)).size).toBe(1)
  expect(
    read('context=JDK+21').every((summary) => summary.context === 'JDK 21'),
  ).toBe(true)
  expect(read('context=JDK+21').length).toBeGreaterThan(0)
  expect(read('context=no-such-context')).toEqual([])
  expect(respond(`${fixtureTargets.history}?context=`)!.status).toBe(400)
  expect(respond(`${fixtureTargets.history}?context=%00`)!.status).toBe(400)
})

// @verifies REQ-0019.
test('keeps the dashboard and the overview unchanged by release attestations with a context', () => {
  const history = body<Summary[]>(`${fixtureTargets.history}?limit=200`)
  const contexts = history.filter((summary) => summary.context)
  expect(contexts.length).toBeGreaterThan(0)
  const { repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  )
  for (const summary of contexts) {
    expect(summary.execution_points).not.toContain('check')
    const entry = repositories.find(
      ({ repository }) => repository === summary.repository,
    )
    expect(entry?.latest_check?.id).not.toBe(summary.id)
  }
})

test('serves archived and monitored repositories only as the overview requests them', () => {
  const read = (query: string) =>
    body<RepositoryOverview>(`${fixtureTargets.repositoryOverview}${query}`)
      .repositories
  const all = read('?include_archived=true')
  expect(read('')).toEqual(all.filter((entry) => !entry.archived))
  expect(read('?include_archived=false')).toEqual(read(''))
  expect(all.filter((entry) => entry.archived)).toMatchObject([
    { repository: 'github.com/acme/archived', monitoring: 'ignored' },
  ])
  expect(new Set(all.map((entry) => entry.monitoring))).toEqual(
    new Set(['full', 'lenient', 'ignored']),
  )
  for (const entry of all) {
    expect(entry.monitoring_note === null).toBe(entry.monitoring === 'full')
  }
  expect(
    respond(`${fixtureTargets.repositoryOverview}?include_archived=maybe`),
  ).toMatchObject({ status: 400, body: { code: 'invalid_query' } })
  for (const target of [
    reviewTargets.repositoryFilters,
    reviewTargets.repositoriesNoMatch,
  ]) {
    expect(target).toMatch(/^\/repositories\?/u)
  }
})

test('serves deleted and unverified repositories only as the overview requests them', () => {
  const read = (query: string) =>
    body<RepositoryOverview>(
      `${fixtureTargets.repositoryOverview}?include_archived=true${query}`,
    ).repositories
  const plain = read('')
  const listed = new Set(plain.map((entry) => JSON.stringify(entry)))
  const added = (query: string) =>
    read(query).filter((entry) => !listed.has(JSON.stringify(entry)))
  const deleted = added('&include_deleted=true')
  expect(deleted.every((entry) => entry.deleted_at)).toBe(true)
  const reused = deleted.filter((entry) => entry.repository_id)
  expect(reused).toHaveLength(1)
  expect(
    plain.some(({ repository }) => repository === reused[0]!.repository),
  ).toBe(true)
  const unverified = added('&include_unverified=true')
  expect(unverified).toMatchObject([
    { unverified: true, managed: false, platform: null, state: 'unknown' },
  ])
  for (const parameter of ['include_deleted', 'include_unverified']) {
    expect(read(`&${parameter}=false`)).toEqual(plain)
    expect(
      respond(`${fixtureTargets.repositoryOverview}?${parameter}=maybe`),
    ).toMatchObject({ status: 400, body: { code: 'invalid_query' } })
  }
})

test.each([
  fixtureTargets.repositoryOverview,
  fixtureTargets.newestByPoint[0]!,
  fixtureTargets.history,
  fixtureTargets.releases,
  fixtureTargets.deployments,
  fixtureTargets.rules,
  fixtureTargets.ruleSets,
  fixtureTargets.ruleSetCompliance[0]!,
])('delays %s for refresh review', (target) => {
  const url = new URL(target, 'http://preview.invalid')
  url.searchParams.set('preview', 'slow-refresh')
  expect(respond(url.href)).toEqual({ ...respond(target), delay: 750 })
})

test('serves completed Rule Sets in the client shape, including short, long and untrusted names', () => {
  const repositories = body<RepositoryRuleSets[]>(
    fixtureTargets.completedRuleSets,
  )
  const overview = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  ).repositories
  expect(
    overview.some(
      (summary) =>
        !repositories.some((entry) => entry.repository === summary.repository),
    ),
  ).toBe(true)
  for (const { repository, sets } of repositories) {
    expect(overview.some((summary) => summary.repository === repository)).toBe(
      true,
    )
    expect(sets.length).toBeGreaterThan(0)
    for (const { source, path, id, version, name } of sets) {
      expect([source, path, id, name].every(isString)).toBe(true)
      expect(version).toMatch(/^\d+\.\d+$/u)
    }
  }
  const names = repositories.flatMap((entry) =>
    entry.sets.map((set) => set.name),
  )
  expect(names).toContain('Repository baseline')
  expect(names.some((name) => name.length > 80)).toBe(true)
  expect(names.some((name) => name.includes('<img'))).toBe(true)
})

test('pages the history newest first with limit and before', () => {
  const first = body<Summary[]>(fixtureTargets.history)
  first.forEach(expectSummary)
  expect(first).toHaveLength(100)
  expect(first[0]!.received_at).toMatch(/\.\d{6}Z$/u)
  const next = body<Summary[]>(
    `${fixtureTargets.history}?before=${first.at(-1)!.id}`,
  )
  expect(next.length).toBeGreaterThan(0)
  expect(next.length).toBeLessThan(100)
  expect(next[0]!.id < first.at(-1)!.id).toBe(true)
  const times = [...first, ...next].map((summary) =>
    Date.parse(summary.received_at),
  )
  expect(times).toEqual([...times].sort((left, right) => right - left))
  expect(body<Summary[]>(`${fixtureTargets.history}?limit=3`)).toHaveLength(3)
  expect(respond(`${fixtureTargets.history}?limit=0`)!.status).toBe(400)
})

test('serves every attestation in the client shape with matching counts', () => {
  const statuses = new Set<string>()
  const verifications = new Set<string>()
  for (const target of fixtureTargets.details) {
    const attestation = body<Attestation>(target)
    expectSummary(attestation)
    expect(attestation.results).toHaveLength(attestation.result_count)
    for (const binding of attestation.rule_sets ?? []) {
      expect([binding.source, binding.path, binding.id].every(isString)).toBe(
        true,
      )
      expect(binding.version).toMatch(/^\d+\.\d+$/u)
      expect(binding.execution_points.every(isString)).toBe(true)
      expect(binding.description ?? '').toSatisfy(isString)
    }
    expect(
      attestation.results.filter((item) => item.status === 'WARN'),
    ).toHaveLength(attestation.warn_count)
    expect(
      attestation.results.filter((item) => item.status === 'NOT_RUN'),
    ).toHaveLength(attestation.not_run_count)
    for (const item of attestation.results) {
      expect(['check', 'review', 'integrity']).toContain(item.kind)
      expect(['PASS', 'FAIL', 'ERROR', 'NOT_RUN', 'WARN']).toContain(
        item.status,
      )
      expect(item.name ?? '').toSatisfy(isString)
      expect(item.description ?? '').toSatisfy(isString)
      statuses.add(item.status)
      verifications.add(item.verification.status)
      const reason =
        item.verification.status === 'unverified'
          ? item.verification.reason
          : 'unregistered'
      expect(['unregistered', 'mismatch']).toContain(reason)
    }
  }
  expect(statuses.size).toBe(5)
  expect(statusPillLabels).toEqual(expect.arrayContaining([...statuses]))
  const errorDetail = fixtureTargets.details
    .map((target) => body<Attestation>(target))
    .find((attestation) => attestation.overall === 'ERROR')
  expect(new Set(errorDetail?.results.map((item) => item.status))).toEqual(
    statuses,
  )
  expect(verifications).toEqual(new Set(['verified', 'unverified']))
  const grouped = body<Attestation>(fixtureTargets.details[0]!)
  expect(grouped.rule_sets?.map((set) => set.id)).toEqual([
    'baseline',
    'security',
    'markup',
    'unregistered-set',
  ])
  expect(grouped.rule_sets?.map((set) => set.description)).toEqual([
    'Common repository checks and reviews.',
    undefined,
    'Registered description <img src=x onerror=alert(1)>',
    undefined,
  ])
  expect(body<Attestation>(fixtureTargets.details[1]!).rule_sets).toEqual([])
  expect(body<Attestation>(fixtureTargets.details[2]!)).not.toHaveProperty(
    'rule_sets',
  )
  const mixed = grouped.results
  expect(mixed.find((item) => item.id === 'run-5')?.name).toBe(
    'License file present (older)',
  )
  expect(mixed.find((item) => item.id === 'run-5')?.description).toBe(
    'The repository contains a license file.',
  )
  expect(mixed.find((item) => item.id === 'run-2')).not.toHaveProperty(
    'description',
  )
  expect(mixed.find((item) => item.id === 'run-6')).not.toHaveProperty(
    'description',
  )
  expect(mixed.find((item) => item.id === 'run-6')).not.toHaveProperty('name')
  expect(mixed.find((item) => item.id === 'run-9')?.name).toContain('<img')
  const scrollable = allHistory().find(
    (summary) =>
      summary.repository === 'github.com/acme/return-navigation' &&
      summary.execution_points.includes('check'),
  )!
  const { results } = body<Attestation>(`/v1/attestations/${scrollable.id}`)
  expect(new Set(results.map((item) => item.id)).size).toBe(36)
  expect(new Set(results.map((item) => item.status))).toEqual(
    new Set(['WARN', 'PASS']),
  )
  expect(results.at(-2)?.verification).toEqual({
    status: 'unverified',
    reason: 'mismatch',
  })
  expect(results.at(-1)?.rule).toMatchObject({
    id: 'design-review',
    version: '2.0',
  })
  const factStrip = allHistory().find((summary) =>
    summary.repository.endsWith('/fact-strip'),
  )!
  expect(factStrip.repository.length).toBeGreaterThan(70)
  expect(factStrip.commit).toMatch(/^[0-9a-f]{40}$/u)
  expect(respond('/v1/attestations/missing')!.status).toBe(404)
})

test('serves runs with and without their authentication and CI log address', () => {
  const runs = storedRuns.map((summary) =>
    body<Attestation>(`/v1/attestations/${summary.id}`),
  )
  expect(new Set(runs.map((run) => run.auth_method))).toEqual(
    new Set([undefined, null, 'github_oidc', 'api_key']),
  )
  const logged = runs.filter((run) => run.ci_run_url)
  expect(logged.length).toBeGreaterThan(0)
  for (const run of logged) {
    expect(run.ci_run_url).toMatch(/^https:\/\/[^/?#\s][^\s]*$/u)
    expect(run.auth_method).toBe('github_oidc')
  }
  expect(
    runs.some((run) => run.auth_method === 'github_oidc' && !run.ci_run_url),
  ).toBe(true)
  expect(runs.some((run) => !('ci_run_url' in run))).toBe(true)
})

test('serves registered rules and their versions in the client shape', () => {
  const rules = body<RegisteredRule[]>(
    everything(fixtureTargets.rules, { limit: '200' }),
  )
  for (const rule of rules) {
    expectRule(rule)
    expect(Number.isInteger(rule.scan.through)).toBe(true)
    expect(rule.scan.registrations).toBeGreaterThanOrEqual(rules.length)
  }
  expect(rules).toHaveLength(fixtureTargets.ruleDetails.length)
  const longIdentity = rules.find(
    (rule) => rule.name === 'Review with long texts',
  )!
  expect([
    longIdentity.source.split('/').at(-1),
    longIdentity.path,
    longIdentity.id,
  ]).toSatisfy((fields: string[]) => fields.every((field) => field.length > 70))
  expect(longIdentity.owner).toHaveLength(longIdentity.source.length)
  expect(rules.find((rule) => rule.id === 'markup')?.owner).toContain('<img')
  expect(rules.find((rule) => rule.id === 'no-secrets')).not.toHaveProperty(
    'owner',
  )

  const sets = fixtureTargets.ruleSetDetails.flatMap((target) =>
    body<RegisteredRuleSetVersion[]>(target),
  )
  let longest = 0
  for (const target of fixtureTargets.ruleDetails) {
    const versions = body<RegisteredVersion[]>(target)
    const latest = versions.at(-1)!
    const summary = rules.find(
      (rule) =>
        rule.source === latest.source &&
        rule.path === latest.path &&
        rule.id === latest.id,
    )
    expect(summary).toBeDefined()
    expect(summary?.owner).toBe(latest.owner)
    longest = Math.max(longest, versions.length)
    for (const version of versions) {
      expectRule(version)
      for (const membership of version.rule_sets ?? []) {
        const set = sets.find(
          (candidate) =>
            candidate.source === membership.source &&
            candidate.path === membership.path &&
            candidate.id === membership.id &&
            candidate.version === membership.version,
        )
        expect(set?.name || set?.id).toBe(membership.name)
        expect(
          set?.members.some(
            (member) =>
              member.source === version.source &&
              member.path === version.path &&
              member.id === version.id &&
              member.version === version.version,
          ),
        ).toBe(true)
      }
      expect(version.digest).toMatch(/^v[12]:sha256:[0-9a-f]{64}$/u)
      expect(version.commit).toMatch(/^[0-9a-f]{40}$/u)
      expect(Number.isNaN(Date.parse(version.registered_at))).toBe(false)
      const review = version.kind === 'review'
      expect(Object.hasOwn(version, 'blocking')).toBe(review)
      expect(Object.hasOwn(version, 'prompt')).toBe(review)
      expect(review ? typeof version.blocking : 'boolean').toBe('boolean')
      expect(review ? isString(version.prompt) : true).toBe(true)
    }
    expect(versions.map((version) => version.version)).toEqual(
      versions.map((version) => version.version).toSorted(compareVersions),
    )
  }
  expect(longest).toBeGreaterThan(2)
  expect(respond('/v1/rules/detail?source=a&path=b&id=c')!.status).toBe(404)
  expect(respond('/v1/rules/detail')!.status).toBe(400)
})

test('pages the registered rules in ledger order and rejects invalid cursors', () => {
  const first = body<RegisteredRule[]>(everything(fixtureTargets.rules))
  expect(first).toHaveLength(100)
  const { source, path, id, version, scan } = first.at(-1)!
  const cursor = { source, path, id, version, scan }
  const target = (before: unknown) =>
    everything(fixtureTargets.rules, { before: JSON.stringify(before) })
  const next = body<RegisteredRule[]>(target(cursor))
  const all = body<RegisteredRule[]>(
    everything(fixtureTargets.rules, { limit: '200' }),
  )
  expect(id).toBe(all[first.length - 1]!.id)
  expect(next).toEqual(all.slice(first.length))
  expect([...first, ...next]).toEqual(
    body<RegisteredRule[]>(everything(fixtureTargets.rules, { limit: '200' })),
  )
  const names = [...first, ...next].map((rule) =>
    (rule.name ?? rule.id).toLowerCase(),
  )
  expect(names).toEqual(names.toSorted())
  for (const invalid of [
    { source, path, id },
    { ...cursor, id: 'missing' },
    { ...cursor, version: version === '1.0' ? '2.0' : '1.0' },
    { ...cursor, scan: { ...scan, through: scan.through - 1 } },
    { ...cursor, scan: { ...scan, registrations: scan.registrations - 1 } },
  ]) {
    expect(respond(target(invalid))).toEqual({
      status: 400,
      body: { code: 'invalid_query' },
    })
  }
})

test('serves archived Rule Sets and rules and searches every registered rule version', () => {
  const rules = body<RegisteredRule[]>(
    everything(fixtureTargets.rules, { limit: '200' }),
  )
  expect(body<RegisteredRule[]>(`${fixtureTargets.rules}?limit=200`)).toEqual(
    rules.filter((rule) => !rule.archived),
  )
  expect(rules.filter((rule) => rule.archived).map((rule) => rule.id)).toEqual([
    'retired-check',
    'retired-local',
  ])
  const sets = body<RegisteredRuleSet[]>(everything(fixtureTargets.ruleSets))
  expect(body<RegisteredRuleSet[]>(fixtureTargets.ruleSets)).toEqual(
    sets.filter((set) => !set.archived),
  )
  expect(sets.filter((set) => set.archived).map((set) => set.id)).toEqual([
    'retired',
  ])

  const removed = rules.find((rule) => rule.id === 'indentation-style')!
  expect(removed).toMatchObject({
    version: '2.0',
    archived: false,
    rule_sets: [],
  })
  const search = (term: string) =>
    body<RegisteredRule[]>(everything(fixtureTargets.rules, { q: term }))
  expect(search('TABULATOR')).toMatchObject([
    { id: 'design-review', version: '1.0', latest_version: '2.0' },
  ])
  const newest = search('indentation')
  expect(newest).toMatchObject([{ id: 'indentation-style', version: '2.0' }])
  expect(newest[0]).not.toHaveProperty('latest_version')
  expect(search('no such term')).toEqual([])
  for (const invalid of ['?include_archived=maybe', '?q=']) {
    expect(respond(`${fixtureTargets.rules}${invalid}`)).toEqual({
      status: 400,
      body: { code: 'invalid_query' },
    })
  }
})

test('serves Rule Sets, latest rule memberships and current repository compliance', () => {
  const sets = body<RegisteredRuleSet[]>(everything(fixtureTargets.ruleSets))
  const rules = body<RegisteredRule[]>(
    everything(fixtureTargets.rules, { limit: '200' }),
  )
  expect(
    new Set(
      rules.filter((rule) => rule.id === 'zsh').map((rule) => rule.source),
    ).size,
  ).toBe(2)
  expect(
    rules
      .find((rule) => rule.id === 'license-file')
      ?.rule_sets?.map((set) => set.id),
  ).toEqual(['baseline', 'licensing', 'security'])
  expect(rules.find((rule) => rule.id === 'zsh')?.rule_sets).toEqual([])
  const expectedBindings = new Map<string, unknown>([
    [
      'baseline',
      [
        expect.objectContaining({
          complete: false,
          version: '0.9',
          non_passing_members: [expect.objectContaining({ status: 'WARN' })],
        }),
        expect.objectContaining({
          repository: 'github.com/acme/legacy-baseline',
          complete: false,
          registered: false,
          version: '0.8',
        }),
        expect.objectContaining({
          repository: 'github.com/acme/pending',
          complete: true,
          version: '0.9',
        }),
        expect.objectContaining({ complete: true, version: '1.0' }),
        expect.objectContaining({
          repository: 'github.com/acme/unverified-baseline',
          complete: false,
          non_passing_members: [
            expect.objectContaining({
              status: 'PASS',
              verification: 'unregistered',
            }),
            expect.objectContaining({
              status: 'PASS',
              verification: 'mismatch',
            }),
          ],
        }),
      ],
    ],
    ['unbound', []],
  ])
  for (const [index, set] of sets.entries()) {
    expect(set.scan.registrations).toBeGreaterThanOrEqual(sets.length)
    expect(set.member_count).toBe(
      rules.filter((rule) =>
        rule.rule_sets?.some((membership) => membership.id === set.id),
      ).length,
    )
    const bindings = body<RuleSetCompliance[]>(
      fixtureTargets.ruleSetCompliance[index]!,
    )
    expect(bindings).toEqual(expectedBindings.get(set.id) ?? bindings)
  }
  const { source, path, id, version, scan } = sets[0]!
  expect(
    body<RegisteredRuleSet[]>(
      everything(fixtureTargets.ruleSets, {
        limit: '1',
        before: JSON.stringify({ source, path, id, version, scan }),
      }),
    ),
  ).toEqual(sets.slice(1, 2))
})

test('answers unknown API routes and leaves other paths to the server', () => {
  expect(respond('/v1/nothing')).toEqual({
    status: 404,
    body: { code: 'route_not_found' },
  })
  expect(respond('/rules')).toBeUndefined()
})

test('serves Rule Set histories with valid member links, including a historical version with sparse knowledge', () => {
  const sets = body<RegisteredRuleSet[]>(everything(fixtureTargets.ruleSets))
  const rules = fixtureTargets.ruleDetails.flatMap((target) =>
    body<RegisteredVersion[]>(target),
  )
  for (const target of fixtureTargets.ruleSetDetails) {
    const versions = body<RegisteredRuleSetVersion[]>(target)
    const latest = versions.at(-1)!
    const summary = sets.find((set) => set.id === latest.id)!
    expect(latest.members).toEqual(
      latest.id === 'baseline'
        ? expect.arrayContaining([
            expect.objectContaining({
              id: expect.stringContaining('long-identifier'),
              enabled: false,
            }),
          ])
        : latest.members,
    )
    expect(latest.version).toBe(summary.version)
    expect(latest.members).toHaveLength(summary.member_count)
    for (const version of versions) {
      expect([version.source, version.path, version.id]).toEqual([
        summary.source,
        summary.path,
        summary.id,
      ])
      expect(version.version).toMatch(/^\d+\.\d+$/u)
      expect(version.digest).toMatch(/^v1:sha256:[0-9a-f]{64}$/u)
      expect(version.commit).toMatch(/^[0-9a-f]{40}$/u)
      expect(Date.parse(version.registered_at)).not.toBeNaN()
      for (const member of version.members) {
        expect(
          rules.some(
            (rule) =>
              rule.source === member.source &&
              rule.path === member.path &&
              rule.id === member.id &&
              rule.version === member.version &&
              rule.digest === member.digest,
          ),
        ).toBe(true)
        expect(typeof member.enabled).toBe('boolean')
      }
    }
  }
  const baseline = body<RegisteredRuleSetVersion[]>(
    fixtureTargets.ruleSetDetails.find((target) =>
      target.endsWith('id=baseline'),
    )!,
  )
  expect(baseline.map((version) => version.version)).toEqual(['0.9', '1.0'])
  expect(baseline[0]!.knowledge).toHaveProperty('future')
  expect(baseline[0]!.knowledge).not.toHaveProperty('audience')
  expect(baseline[1]!.knowledge?.admission).toHaveLength(2)
})

/** The ledger read of a Releases tab address: the tab sends reported-by as sender and the check as evidence. */
function ledgerReleaseQuery(target: string) {
  const ledgerKeys = new Map([
    ['reported-by', 'sender'],
    ['check', 'evidence'],
  ])
  const params = new URLSearchParams()
  for (const [key, value] of new URL(target, 'http://preview.invalid')
    .searchParams) {
    if (key !== 'tab') {
      params.append(ledgerKeys.get(key) ?? key, value)
    }
  }
  return params
}

test('filters latest releases before the page limit and keeps latest selection', () => {
  const params = ledgerReleaseQuery(reviewTargets.releaseFilters)
  params.set('limit', '1')
  const readPage = () =>
    body<ReleaseSummary[]>(`${fixtureTargets.releases}?${params}`)
  const first = readPage()
  expect(first).toHaveLength(1)
  expect(first[0]).toMatchObject({
    repository: 'github.com/acme/missing-evidence',
    evidence: null,
  })
  const { repository, version } = first[0]!
  params.set('before', JSON.stringify({ repository, version }))
  expect(readPage()).toMatchObject([
    {
      repository: 'github.com/acme/failing-evidence',
      evidence: { overall: 'FAIL' },
    },
  ])
  expect(
    body<ReleaseSummary[]>(
      `${fixtureTargets.releases}?${ledgerReleaseQuery(reviewTargets.releasesNoMatch)}`,
    ),
  ).toEqual([])

  const olderEvidence = new URLSearchParams({
    repository: 'github.com/acme/return-navigation',
    evidence: 'ERROR',
    q: 'NAVIGATION 1.11 ci@',
  })
  expect(
    body<ReleaseSummary[]>(`${fixtureTargets.releases}?${olderEvidence}`),
  ).toEqual([])
  expect(
    body<ReleaseSummary[]>(`/v1/releases?${olderEvidence}`).map(
      (entry) => entry.version,
    ),
  ).toEqual(['1.11'])
  expect(respond(`${fixtureTargets.releases}?evidence=WARN`)?.status).toBe(400)
  expect(respond('/v1/releases?repository=one&repository=two')?.status).toBe(
    400,
  )
})

test('serves paged release summaries and repository history in the client shape', () => {
  const first = body<ReleaseSummary[]>(fixtureTargets.releases)
  const { repository, version } = first.at(-1)!
  const before = new URLSearchParams({
    before: JSON.stringify({ repository, version }),
  })
  const next = body<ReleaseSummary[]>(`${fixtureTargets.releases}?${before}`)
  const all = [...first, ...next]
  expect(first).toHaveLength(100)
  expect(next.length).toBeGreaterThan(0)
  expect(new Set(all.map((entry) => entry.repository)).size).toBe(all.length)
  expect(new Set(all.map((entry) => entry.evidence?.overall))).toEqual(
    new Set([undefined, 'PASS', 'FAIL', 'ERROR']),
  )
  for (const entry of all) {
    expect(entry).toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        version: expect.any(String),
        commit: expect.stringMatching(/^[0-9a-f]{40}$/u),
        sender: expect.any(String),
        auth_method: expect.stringMatching(/^(?:github_oidc|api_key)$/u),
        received_at: expect.any(String),
      }),
    )
    expect(entry).toHaveProperty('evidence')
    expect(Number.isNaN(Date.parse(entry.received_at))).toBe(false)
    for (const set of entry.evidence?.completed_rule_sets ?? []) {
      expect(set).toEqual(
        expect.objectContaining({
          source: expect.any(String),
          path: expect.any(String),
          id: expect.any(String),
          version: expect.any(String),
          name: expect.any(String),
        }),
      )
    }
  }
  const history = body<ReleaseSummary[]>(fixtureTargets.releaseHistory)
  expect(history.map((entry) => entry.version)).toEqual([
    '2.0',
    '1.11',
    '1.9',
    '1.8',
    '1.7.0-release-candidate-2026.09.14-build.4711+retention-audit-hotfix',
  ])
  expect(history[0]!.evidence?.completed_rule_sets).toHaveLength(2)
  expect(history.at(-1)?.evidence).toBeNull()
  expect(history[0]).toEqual(
    all.find((entry) => entry.repository === history[0]!.repository),
  )
  expect(body<ReleaseSummary[]>('/v1/releases?repository=unknown')).toEqual([])
  expect(respond('/v1/releases/latest?before=invalid')?.status).toBe(400)
})

test('serves commit detail with direct and linked attestation results', () => {
  const entries = body<CommitAttestation[]>(reviewTargets.commit)
  const { searchParams } = new URL(
    reviewTargets.commit,
    'https://preview.example',
  )
  const commit = searchParams.get('commit')
  expect(entries.some((entry) => entry.commit === commit)).toBe(true)
  expect(
    entries.some((entry) => !entry.commit && entry.linked_commit === commit),
  ).toBe(true)
  for (const entry of entries) {
    expectSummary(entry)
    expect(entry.repository).toBe(searchParams.get('repository'))
    expect([entry.commit, entry.linked_commit]).toContain(commit)
    expect(entry.results).toHaveLength(entry.result_count)
    expect(entry.results).toEqual(
      body<Attestation>(`/v1/attestations/${entry.id}`).results,
    )
  }
  expect(body<CommitAttestation[]>(reviewTargets.commitUnknown)).toEqual([])
  expect(
    respond('/v1/commits/detail?repository=x&commit=malformed')?.status,
  ).toBe(400)
})

test('serves the push records of a commit in the client shape', () => {
  const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu
  const detail = new URL(reviewTargets.commitPushed, 'https://preview.example')
  const commit = detail.searchParams.get('commit')!
  const pushes = body<CommitPush[]>(`/v1/commits/pushes${detail.search}`)
  expect(pushes.length).toBeGreaterThan(1)
  expect(pushes.length).toBeLessThanOrEqual(3)
  expect(pushes.map(({ received_at }) => received_at)).toEqual(
    pushes
      .map(({ received_at }) => received_at)
      .toSorted()
      .reverse(),
  )
  for (const push of pushes) {
    expect(isString(push.received_at) && isString(push.sender)).toBe(true)
    expect([true, false, null]).toContain(push.truncated)
    expect(push.commits.some((entry) => entry.commit === commit)).toBe(true)
    for (const entry of push.commits) {
      expect(entry.commit).toMatch(objectId)
      for (const run of entry.runs) {
        expect(run.count).toBeGreaterThan(0)
        expect(isCount(run.not_passed)).toBe(true)
        expect(run.not_passed).toBeLessThanOrEqual(run.count)
      }
    }
    expect(push.ref_updates.length).toBeGreaterThan(0)
    for (const update of push.ref_updates) {
      expect(update.new).toMatch(objectId)
    }
    const checked = push.ref_updates.flatMap((update) =>
      update.check ? [{ commit: update.new, check: update.check }] : [],
    )
    for (const { commit: updated, check } of checked) {
      expect(body<Attestation>(`/v1/attestations/${check.id}`)).toMatchObject({
        commit: updated,
        overall: check.overall,
      })
    }
    for (const prePush of [push.pre_push].filter(isPresent)) {
      expect(body<Attestation>(`/v1/attestations/${prePush.id}`)).toMatchObject(
        {
          execution_points: prePush.execution_points,
          overall: prePush.overall,
        },
      )
    }
  }
  expect(pushes.some((push) => push.pre_push === null)).toBe(true)
  expect(pushes.some((push) => push.truncated === true)).toBe(true)
  expect(
    body<CommitPush[]>(
      `/v1/commits/pushes?${new URL(reviewTargets.commitUnknown, 'https://preview.example').search.slice(1)}`,
    ),
  ).toEqual([])
  expect(
    respond('/v1/commits/pushes?repository=x&commit=malformed')?.status,
  ).toBe(400)
})

// @verifies REQ-0032.
test('serves release details with the complete evidence and a verdict list that adds up to its counts', () => {
  const details = fixtureTargets.releaseDetails.map((target) =>
    body<ReleaseDetail>(target),
  )
  expect(details.map((detail) => detail.evidence?.overall)).toEqual(
    expect.arrayContaining([undefined, 'PASS', 'FAIL', 'ERROR']),
  )
  expect(details.map((detail) => detail.auth_method)).toEqual(
    expect.arrayContaining(['api_key', 'github_oidc']),
  )
  for (const detail of details) {
    expect(detail.commit).toMatch(/^[0-9a-f]{40}$/u)
    expectListMatchesCounts(detail.verdict)
    if (detail.evidence === null) {
      continue
    }
    expect(Object.keys(detail.evidence).sort()).toEqual([
      'auth_method',
      'id',
      'overall',
      'received_at',
      'rule_sets',
      'sender',
    ])
    for (const set of detail.evidence.rule_sets) {
      expect(set.complete).toBe(set.non_passing_members.length === 0)
    }
  }
  expect(
    details.some((detail) =>
      detail.evidence?.rule_sets.some((set) => !set.complete),
    ),
  ).toBe(true)
  expect(respond('/v1/releases/detail?repository=x')?.status).toBe(400)
  expect(respond('/v1/releases/detail?repository=x&version=y')?.status).toBe(
    404,
  )
})

const dateBefore = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)

function expectVerdictShape(verdict: ReleaseVerdict) {
  if (verdict.state === 'not_knowable') {
    expect([verdict.required, verdict.met, verdict.waived]).toEqual([
      null,
      null,
      null,
    ])
    return
  }
  expect(verdict.met + verdict.waived).toBeLessThanOrEqual(verdict.required)
  expect(verdict.state === 'full').toBe(
    verdict.met + verdict.waived === verdict.required,
  )
}

/** The required Rule Sets of a release detail add up to the counts of its verdict. */
function expectListMatchesCounts(verdict: ReleaseDetail['verdict']) {
  if (verdict.state === 'not_knowable') {
    expect(verdict.sets).toBeNull()
    return
  }
  expect(verdict.sets).toHaveLength(verdict.required)
  expect(verdict.sets.filter(({ met }) => met)).toHaveLength(verdict.met)
  expect(verdict.sets.filter(({ waiver }) => waiver)).toHaveLength(
    verdict.waived,
  )
}

test('states the verdict of a release alike on its detail, the latest releases and the releases report', () => {
  const latest = body<Required<ReleaseSummary>[]>(
    '/v1/releases/latest?limit=100&verdict=true',
  )
  expect(new Set(latest.map(({ verdict }) => verdict.state))).toEqual(
    new Set(['full', 'not_full', 'not_knowable']),
  )
  expect(
    body<ReleaseSummary[]>('/v1/releases/latest?limit=100').every(
      (entry) => entry.verdict === undefined,
    ),
  ).toBe(true)
  expect(respond('/v1/releases/latest?limit=100&verdict=false')?.status).toBe(
    400,
  )
  for (const entry of latest) {
    expectVerdictShape(entry.verdict)
    const detail = body<ReleaseDetail>(
      `/v1/releases/detail?${new URLSearchParams({ repository: entry.repository, version: entry.version })}`,
    )
    const { sets, ...counts } = detail.verdict
    expect(counts).toEqual(entry.verdict)
    expectListMatchesCounts(detail.verdict)
  }

  const report = body<ReleasesReport>(
    `/v1/reports/releases?${new URLSearchParams({ ...reportOwner, from: dateBefore(89), to: dateBefore(0) })}`,
  )
  expect(report.entries.length).toBeGreaterThan(0)
  expect(report.total).toBeGreaterThanOrEqual(report.entries.length)
  const received = report.entries.map(({ received_at }) => received_at)
  expect(received).toEqual([...received].sort().reverse())
  for (const entry of report.entries) {
    expect(entry).not.toHaveProperty('evidence')
    expectVerdictShape(entry.verdict)
    const listed = latest.find(
      (other) =>
        other.repository === entry.repository &&
        other.version === entry.version,
    )
    if (listed) {
      expect(entry.verdict).toEqual(listed.verdict)
    }
  }
  expect(respond('/v1/reports/releases?from=2026-01-01')?.status).toBe(400)
})

test('filters the attestation history by exact repository before paging', () => {
  const repository = 'github.com/acme/widget'
  const filter = `repository=${encodeURIComponent(repository)}`
  const first = body<Summary[]>(`${fixtureTargets.history}?limit=2&${filter}`)
  const second = body<Summary[]>(
    `${fixtureTargets.history}?limit=2&${filter}&before=${first[1]!.id}`,
  )
  expect(first).toHaveLength(2)
  expect(second).toHaveLength(2)
  for (const summary of [...first, ...second]) {
    expectSummary(summary)
    expect(summary.repository).toBe(repository)
  }
  expect(second[0]!.id < first[1]!.id).toBe(true)
  expect(
    body<Summary[]>(`${fixtureTargets.history}?repository=github.com%2Facme`),
  ).toEqual([])
  for (const query of [
    'repository=',
    'repository=%00',
    `${filter}&${filter}`,
  ]) {
    expect(respond(`${fixtureTargets.history}?${query}`)?.status).toBe(400)
  }
})

test('serves all current deployment states and continues from the last event ID', () => {
  const path = fixtureTargets.deployments
  const first = body<Deployment[]>(path)
  const next = body<Deployment[]>(`${path}?before=${first.at(-1)!.id}`)
  const entries = [...first, ...next]
  expect(first).toHaveLength(100)
  expect(next.length).toBeGreaterThan(0)
  expect(
    new Set(
      entries.map((entry) =>
        JSON.stringify([
          entry.target.owner,
          entry.target.name,
          entry.repository,
        ]),
      ),
    ).size,
  ).toBe(entries.length)
  expect(new Set(entries.map((entry) => entry.state))).toEqual(
    new Set(['evidence', 'no_evidence', 'release_not_recorded']),
  )
  expect(new Set(entries.map((entry) => entry.evidence?.overall))).toEqual(
    new Set([undefined, 'PASS', 'FAIL', 'ERROR']),
  )
  expect(
    entries.some(
      (entry) =>
        entry.target.name.length === 64 && entry.target.owner.length > 100,
    ),
  ).toBe(true)
  for (const [index, entry] of entries.entries()) {
    expect(entry.id).toMatch(/^[1-9][0-9]*$/u)
    expect(Number(entry.id)).toBeLessThan(
      Number(entries[index - 1]?.id ?? Number.POSITIVE_INFINITY),
    )
    expect(entry.sender).toBe(entry.target.owner)
    expect(Date.parse(entry.received_at)).not.toBeNaN()
    expect(entry.version === null).toBe(entry.reported_commit !== null)
    expect(entry.commit).toBe(entry.reported_commit ?? entry.commit)
    expect(entry.commit === null).toBe(entry.state === 'release_not_recorded')
    expect(entry.commit ?? placeholderCommit).toMatch(/^[0-9a-f]{40}$/u)
    expect(entry.evidence !== null).toBe(entry.state === 'evidence')
  }
  const { repository } = entries[0]!
  expect(
    body<Deployment[]>(
      `${path}?${new URLSearchParams({ repository, limit: '200' })}`,
    ),
  ).toEqual(entries.filter((entry) => entry.repository === repository))
  expect(respond(`${path}?before=0`)?.status).toBe(400)
})

test('serves a single organization for the overview preview', () => {
  const { repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview +
      '?preview=dashboard-single-organization',
  )
  expect(
    new Set(repositories.map((entry) => entry.repository.split('/').at(-2))),
  ).toEqual(new Set(['acme']))
})

test('serves populated overview fixtures for fresh, stale and missing syncs', () => {
  const path = fixtureTargets.repositoryOverview
  for (const [query, stale, synced] of [
    ['', true, true],
    ['?preview=dashboard-clear', false, true],
    ['?preview=dashboard-unsynced', true, false],
  ] as const) {
    const { heartbeat, repositories } = body<RepositoryOverview>(path + query)
    expect(repositories.length).toBeGreaterThan(0)
    expect(heartbeat.stale).toBe(stale)
    expect(heartbeat.completed_at).toBe(
      repositories
        .flatMap((entry) => entry.heartbeat_completed_at ?? [])
        .sort()[0] ?? null,
    )
    expect(heartbeat.completed_at !== null).toBe(synced)
  }
})

test('serves repository health, evidence and covering syncs in the client shape', () => {
  const { heartbeat, repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  )
  expect(heartbeat.completed_at).toBe(
    repositories
      .flatMap((entry) => entry.heartbeat_completed_at ?? [])
      .sort()[0],
  )
  expect(heartbeat.stale).toBe(true)
  expect(new Set(repositories.map((entry) => entry.state))).toEqual(
    new Set(['current', 'pending', 'overdue', 'never_integrated', 'unknown']),
  )
  expect(
    new Set(repositories.flatMap((entry) => entry.latest_check?.overall ?? [])),
  ).toEqual(new Set(['PASS', 'FAIL', 'ERROR']))
  expect(
    repositories.some(
      (entry) => entry.state === 'unknown' && !entry.heartbeat_completed_at,
    ),
  ).toBe(true)
  expect(
    repositories.some(
      (entry) => entry.state === 'unknown' && entry.heartbeat_completed_at,
    ),
  ).toBe(true)
  // The ledger's inventory gives every entry its platform.
  expect(repositories.every((entry) => entry.platform !== null)).toBe(true)
  expect(
    repositories.find((entry) => entry.state === 'never_integrated')
      ?.latest_check,
  ).toBeNull()
  expect(repositories.map((entry) => entry.repository)).not.toContain(
    'github.com/acme/archived',
  )
  const byName = (name: string) =>
    repositories.find((entry) => entry.repository.endsWith(`/${name}`))!
  const both = byName('return-navigation')
  const [release] = body<ReleaseSummary[]>(fixtureTargets.releaseHistory)
  const [deployment] = body<Deployment[]>(fixtureTargets.deployments)
  expect(both.latest_release).toEqual({
    version: release!.version,
    commit: release!.commit,
    received_at: release!.received_at,
  })
  expect(both.latest_deployment).toEqual({
    ...deployment!.target,
    received_at: deployment!.received_at,
  })
  expect(byName('pending')).toMatchObject({
    latest_release: null,
    latest_deployment: { name: 'staging' },
  })
  expect(byName('gadget')).toMatchObject({
    latest_release: { version: '1.0' },
    latest_deployment: null,
  })
  expect(byName('no-records')).toMatchObject({
    latest_release: null,
    latest_deployment: null,
  })
  const sets = body<RepositoryRuleSets[]>(fixtureTargets.completedRuleSets)
  expect(
    sets.find((entry) => entry.repository === both.repository)?.sets,
  ).toHaveLength(3)
  for (const entry of repositories) {
    expect(entry.observed_heads_since_evidence).toSatisfy(isCount)
  }
  const unconfirmed = repositories.filter(
    (entry) => entry.state === 'pending' || entry.state === 'overdue',
  )
  for (const entry of unconfirmed) {
    expect(entry.head?.direct_evidence).toBe(false)
    expect(entry.head?.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(entry.pending_age_seconds).toSatisfy(isCount)
    expect(Date.parse(entry.pending_since!)).not.toBeNaN()
  }
})

test('serves dashboard cases for large, all-clear, unsynced and empty overviews', () => {
  const overview = (suffix: string) =>
    body<RepositoryOverview>(
      `${fixtureTargets.repositoryOverview}?preview=dashboard-${suffix}`,
    )
  const large = overview('large')
  expect(large.repositories.length).toBeGreaterThan(100)
  expect(
    new Set(large.repositories.map((entry) => entry.repository)).size,
  ).toBe(large.repositories.length)
  expect(
    new Set(large.repositories.map((entry) => repositoryState(entry)?.state)),
  ).toEqual(new Set(['to-fix', 'not-checked', 'exempt', 'in-order']))

  const clear = overview('clear')
  expect(clear.heartbeat).toMatchObject({
    stale: false,
    completed_at: expect.any(String),
  })
  expect(clear.repositories.length).toBeGreaterThan(0)
  expect(
    clear.repositories.every(
      (entry) => repositoryState(entry)?.state === 'in-order',
    ),
  ).toBe(true)

  const unsynced = overview('unsynced')
  expect(unsynced.heartbeat.completed_at).toBeNull()
  expect(unsynced.repositories.length).toBeGreaterThan(0)
  expect(
    unsynced.repositories.every(
      (entry) => entry.heartbeat_completed_at === null,
    ),
  ).toBe(true)
  expect(overview('empty').repositories).toEqual([])
})

const volume = 'preview=volume&seed=7&repositories=300&attestations=450'
const volumeTargets = [
  '/v1/repositories/overview',
  '/v1/repositories/completed-rule-sets',
  '/v1/attestations',
  '/v1/releases/latest',
  '/v1/releases?repository=github.com/acme/service-0001',
  '/v1/deployments',
]

function walk<T>(
  path: string,
  limit: number,
  cursor: (item: T) => string,
): T[][] {
  const pages: T[][] = []
  let before = ''
  do {
    const query = `${path}${path.includes('?') ? '&' : '?'}${volume}&limit=${limit}${before}`
    const page = body<T[]>(query)
    pages.push(page)
    before =
      page.length === limit
        ? `&before=${encodeURIComponent(cursor(page.at(-1)!))}`
        : ''
  } while (before)
  return pages
}

test('generates identical volume data for the same seed and different data for another', () => {
  for (const target of volumeTargets) {
    const url = `${target}${target.includes('?') ? '&' : '?'}${volume}`
    expect(respond(url), target).toEqual(respond(url))
  }
  const other = respond(
    `/v1/attestations?${volume.replace('seed=7', 'seed=8')}`,
  )
  expect(other).not.toEqual(respond(`/v1/attestations?${volume}`))
})

test('serves the volume overview with a skewed mix of states in the client shape', () => {
  const { repositories } = body<RepositoryOverview>(
    `/v1/repositories/overview?${volume}`,
  )
  expect(repositories).toHaveLength(300)
  expect(repositories.map((entry) => entry.repository)).toEqual(
    repositories.map((entry) => entry.repository).sort(),
  )
  const counts = Map.groupBy(repositories, (entry) => entry.state)
  expect(new Set(counts.keys())).toEqual(
    new Set(['current', 'pending', 'overdue', 'never_integrated', 'unknown']),
  )
  expect(counts.get('current')!.length).toBeGreaterThan(repositories.length / 2)
  expect(repositories.some((entry) => !entry.managed)).toBe(true)
  const failing = repositories.filter(
    (entry) => entry.latest_check && entry.latest_check.overall !== 'PASS',
  )
  expect(failing.length).toBeGreaterThan(0)
  expect(failing.length).toBeLessThan(repositories.length / 4)
  for (const entry of repositories) {
    expect(
      entry.latest_check === null ||
        /^[0-9a-f-]{36}$/u.test(entry.latest_check.id),
    ).toBe(true)
  }
})

test('pages the generated attestations newest first down to a short last page', () => {
  const pages = walk<Summary>('/v1/attestations', 64, (summary) => summary.id)
  expect(pages.map((page) => page.length)).toEqual([
    64, 64, 64, 64, 64, 64, 64, 2,
  ])
  const all = pages.flat()
  all.forEach(expectSummary)
  expect(new Set(all.map((summary) => summary.id)).size).toBe(450)
  expect(all.map((summary) => summary.id)).toEqual(
    all
      .map((summary) => summary.id)
      .sort()
      .reverse(),
  )
  const { repository } = all[0]!
  const filtered = body<Summary[]>(
    `/v1/attestations?${volume}&repository=${encodeURIComponent(repository)}`,
  )
  expect(filtered.every((summary) => summary.repository === repository)).toBe(
    true,
  )
  expect(body<Summary[]>(`/v1/attestations?${volume}`)).toHaveLength(100)
  expect(respond(`/v1/attestations?${volume}&limit=201`)!.status).toBe(400)
})

test('filters the attestation list by one rule, its version and result as the ledger does', () => {
  const detail = body<Attestation>(fixtureTargets.details[0]!)
  const result = detail.results.find(({ rule }) => rule)!
  const identity = {
    rule_source: result.rule!.source,
    rule_path: result.rule!.path,
    rule_id: result.rule!.id,
  }
  const query = (extra: Record<string, string> = {}) =>
    `/v1/attestations?${new URLSearchParams({ ...identity, ...extra, limit: '200' })}`
  const runs = body<Summary[]>(query())
  expect(runs.map(({ id }) => id)).toContain(detail.id)
  const matching = body<Summary[]>(
    query({
      rule_version: result.rule!.version ?? '',
      rule_status: result.status,
    }),
  )
  expect(matching.map(({ id }) => id)).toContain(detail.id)
  expect(matching.length).toBeLessThanOrEqual(runs.length)
  for (const id of matching.map((summary) => summary.id)) {
    expect(
      body<Attestation>(`/v1/attestations/${id}`).results.some(
        ({ rule: reported, status }) =>
          reported?.id === identity.rule_id &&
          reported.version === result.rule!.version &&
          status === result.status,
      ),
    ).toBe(true)
  }
  expect(respond(`/v1/attestations?rule_id=${identity.rule_id}`)!.status).toBe(
    400,
  )
  expect(respond(query({ rule_status: 'LATE' }))!.status).toBe(400)
  expect(respond(`${query()}&rule_id=${identity.rule_id}`)!.status).toBe(400)
})

test('pages the generated releases and deployments exactly as the contracts define', () => {
  const latest = walk<ReleaseSummary>(
    '/v1/releases/latest',
    50,
    ({ repository, version }) => JSON.stringify({ repository, version }),
  ).flat()
  expect(new Set(latest.map((release) => release.repository)).size).toBe(
    latest.length,
  )
  expect(latest.length).toBeGreaterThan(100)
  expect(latest.map((release) => release.received_at)).toEqual(
    latest
      .map((release) => release.received_at)
      .sort()
      .reverse(),
  )
  for (const release of latest) {
    expect(release.version).toMatch(/^1\.\d+$/u)
    expect(['api_key', 'github_oidc']).toContain(release.auth_method)
    expect(
      release.evidence === null ||
        ['PASS', 'FAIL', 'ERROR'].includes(release.evidence.overall),
    ).toBe(true)
  }
  const history = body<ReleaseSummary[]>(
    `/v1/releases?${volume}&repository=${encodeURIComponent(latest[0]!.repository)}`,
  )
  expect(
    history.every((release) => release.repository === latest[0]!.repository),
  ).toBe(true)

  const pages = walk<Deployment>(
    '/v1/deployments',
    40,
    (deployment) => deployment.id,
  )
  const deployments = pages.flat()
  expect(deployments.length).toBeGreaterThan(100)
  expect(pages.slice(0, -1).every((page) => page.length === 40)).toBe(true)
  expect(pages.at(-1)!.length).toBeLessThan(40)
  expect(
    new Set(
      deployments.map(
        (deployment) => `${deployment.target.owner}/${deployment.target.name}`,
      ),
    ).size,
  ).toBeGreaterThan(3)
  expect(new Set(deployments.map((deployment) => deployment.state))).toEqual(
    new Set(['evidence', 'no_evidence', 'release_not_recorded']),
  )
  expect(deployments.map((deployment) => Number(deployment.id))).toEqual(
    deployments.map((_, index) => deployments.length - index),
  )
})

test('serves generated completed Rule Sets for repositories of the overview', () => {
  const overview = body<RepositoryOverview>(
    `/v1/repositories/overview?${volume}`,
  ).repositories.map((entry) => entry.repository)
  const entries = body<RepositoryRuleSets[]>(
    `/v1/repositories/completed-rule-sets?${volume}`,
  )
  expect(entries.length).toBeGreaterThan(100)
  for (const { repository, sets } of entries) {
    expect(overview).toContain(repository)
    expect(sets.length).toBeGreaterThan(0)
  }
})

test('delays volume responses on request and rejects invalid volume options', () => {
  expect(respond(`/v1/deployments?${volume}&delay=250`)).toEqual({
    ...respond(`/v1/deployments?${volume}`),
    delay: 250,
  })
  for (const option of [
    'delay=-1',
    'delay=1.5',
    'delay=9999',
    'seed=x',
    'repositories=0',
    'attestations=100001',
    'seed=',
  ]) {
    expect(
      respond(`/v1/deployments?preview=volume&${option}`)!.status,
      option,
    ).toBe(400)
  }
  expect(respond('/v1/rules?preview=volume')!.status).toBe(200)
})

test('generates the default volume without noticeable delay', () => {
  const started = performance.now()
  const { repositories } = body<RepositoryOverview>(
    '/v1/repositories/overview?preview=volume',
  )
  expect(repositories).toHaveLength(1000)
  expect(
    body<Summary[]>('/v1/attestations?preview=volume&limit=200'),
  ).toHaveLength(200)
  expect(performance.now() - started).toBeLessThan(2000)
})

// @verifies REQ-0048.
test('serves required sets for bound repositories and none for the others', () => {
  const [full, ignored] = fixtureTargets.repositoryPolicies.map(
    (target) => body<{ sets: { outcome: string | null }[] }>(target).sets,
  )
  expect(new Set(full!.map((set) => set.outcome))).toEqual(
    new Set(['met', 'outdated', 'failing', 'missing', 'no_evidence', null]),
  )
  expect(ignored).toHaveLength(1)
  expect(
    body<{ sets: unknown[] }>('/v1/repositories/policy?repository=x/y/z'),
  ).toEqual({ sets: [], latest_check: null })
  expect(respond('/v1/repositories/policy')!.status).toBe(400)
})

// @verifies REQ-0109.
test('reports on the repository page the Rule Sets that the overview summary lists', () => {
  const { repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  )
  const withPolicy = repositories.filter(
    ({ policy, policy_next }) => policy || policy_next,
  )
  expect(withPolicy.length).toBeGreaterThan(0)
  for (const { repository, policy } of withPolicy) {
    const { sets } = body<{
      sets: {
        set: { source: string; path: string; id: string }
        outcome: string | null
      }[]
    }>(`/v1/repositories/policy?${new URLSearchParams({ repository })}`)
    const unmet = sets
      .filter(({ outcome }) => outcome !== null && outcome !== 'met')
      .map(({ set, outcome }) => ({ set, outcome }))
    const listed = (policy?.reasons ?? []).map(({ set, outcome }) => ({
      set,
      outcome,
    }))
    expect(unmet, repository).toEqual(listed)
  }
})

// @verifies REQ-0049.
test('serves a policy summary in the ledger shape with filterable assignment counts', () => {
  const summary = (owner: string) =>
    body<{ policies: PolicyCompliance[] }>(
      `/v1/policy-bindings/summary?${new URLSearchParams({ platform: 'github', host: 'github.com', owner })}`,
    ).policies
  const [policy, ...rest] = summary(policyOwners.administrator)
  expect(rest).toEqual([])
  expect(summary(policyOwners.empty)).toEqual([])
  const [large] = summary(policyOwners.large)
  expect(large!.assignments).toHaveLength(10)
  for (const assignment of large!.assignments) {
    expect(assignment.next!.ready + assignment.next!.not_ready).toBeGreaterThan(
      0,
    )
  }
  expect(respond('/v1/policy-bindings/summary')!.status).toBe(400)
  for (const entry of policy!.classes) {
    expect(isCount(entry.members)).toBe(true)
    expect(entry.unknown === undefined).toBe(entry.type !== 'attribute')
  }
  for (const assignment of policy!.assignments) {
    expect(assignment.outcomes === null).toBe(assignment.stage === null)
    const query = new URLSearchParams({
      policy_source: policy!.source,
      policy_path: policy!.path,
      policy_ref: policy!.ref,
      assignment: String(assignment.position),
    })
    const scope = (outcome?: string) =>
      body<RepositoryOverview>(
        `/v1/repositories/overview?${query}${outcome ? `&outcome=${outcome}` : ''}`,
      ).repositories
    expect(scope()).toHaveLength(assignment.repositories)
    for (const [outcome, count] of Object.entries(assignment.outcomes ?? {})) {
      expect(scope(outcome)).toHaveLength(count)
    }
  }
  expect(
    respond(
      `/v1/repositories/overview?policy_source=${encodeURIComponent(policy!.source)}`,
    )!.status,
  ).toBe(400)
  expect(respond('/v1/repositories/overview?outcome=met')!.status).toBe(400)
})

test('chart fixtures hold one value per day and cover typical, empty and dense data', () => {
  const { timeSeries, dailyBars, rankedBars, intervalTimeline } = chartFixtures
  for (const chart of [
    ...Object.values(timeSeries),
    ...Object.values(dailyBars),
  ]) {
    const days = periodDays(chart.start, chart.end).length
    for (const series of chart.series) {
      expect(series.values).toHaveLength(days)
    }
  }
  expect(timeSeries.empty.series).toEqual([])
  expect(dailyBars.empty.series).toEqual([])
  expect(
    periodDays(dailyBars.dense.start, dailyBars.dense.end).length,
  ).toBeGreaterThan(60)
  expect(dailyBars.typical.series[0]!.values).toContain(0)
  expect(rankedBars.empty.items).toEqual([])
  expect(intervalTimeline.empty.rows).toEqual([])
  expect(
    periodDays(timeSeries.dense.start, timeSeries.dense.end).length,
  ).toBeGreaterThan(60)
  expect(rankedBars.dense.items.length).toBeGreaterThan(20)
  expect(intervalTimeline.dense.rows.length).toBeGreaterThan(20)
  expect(
    intervalTimeline.typical.rows
      .flatMap((row) => row.intervals)
      .some((interval) => interval.end === undefined),
  ).toBe(true)
})

// @verifies REQ-0042.
test('serves the monitoring history newest first in pages and rejects a bad query', () => {
  const name = pagedHistoryRepository
  const page = (extra: Record<string, string> = {}) =>
    body<{ id: string; event: string; occurred_at: string }[]>(
      `/v1/repositories/monitoring-history?${new URLSearchParams({ repository: name, ...extra })}`,
    )
  const all = page()
  expect(all).toHaveLength(14)
  expect(all.map(({ occurred_at }) => Date.parse(occurred_at))).toEqual(
    all.map(({ occurred_at }) => Date.parse(occurred_at)).sort((a, b) => b - a),
  )
  expect(page({ limit: '11', before: all[9]!.id })).toEqual(all.slice(10))
  const events = body<{ event: string; mode: string | null }[]>(
    `/v1/repositories/monitoring-history?${new URLSearchParams({ repository: 'github.com/acme/return-navigation' })}`,
  )
  expect(events.map(({ event }) => event)).toEqual(['clear', 'set', 'set'])
  expect(new Set(events.map(({ mode }) => mode))).toEqual(
    new Set([null, 'ignored', 'lenient']),
  )
  expect(body('/v1/repositories/monitoring-history?repository=x/y/z')).toEqual(
    [],
  )
  expect(respond('/v1/repositories/monitoring-history')!.status).toBe(400)
  expect(
    respond(
      `/v1/repositories/monitoring-history?${new URLSearchParams({ repository: name, before: '999999' })}`,
    )!.status,
  ).toBe(400)
})

// @verifies REQ-0019.
test('names state changes that add up to the difference of the state counts between the two days', () => {
  const states = ['to_fix', 'not_checked', 'exempt', 'in_order'] as const
  for (const scope of [{ all: 'true' }, reportOwner, { mine: 'true' }]) {
    const days = { from: dateBefore(7), to: dateBefore(0) }
    const compliance = body<ComplianceReport>(
      `/v1/reports/compliance?${new URLSearchParams({ ...scope, ...days })}`,
    )
    const changes = body<StateChangesReport>(
      `/v1/reports/state-changes?${new URLSearchParams({ ...scope, ...days })}`,
    )
    const first = compliance.days[0]!.states!
    const last = compliance.days.at(-1)!.states!
    expect(changes.total).toBe(changes.entries.length)
    for (const state of states) {
      const entered = changes.entries.filter(
        ({ from, to }) => to === state && from !== state,
      ).length
      const left = changes.entries.filter(
        ({ from, to }) => from === state && to !== state,
      ).length
      expect(entered - left).toBe(last[state] - first[state])
      const counted = (side: 'from' | 'to') =>
        changes.transitions
          .filter((pair) => pair[side] === state)
          .reduce((sum, { repositories }) => sum + repositories, 0)
      expect([counted('to'), counted('from')]).toEqual([entered, left])
    }
  }
  const all = body<StateChangesReport>(
    `/v1/reports/state-changes?${new URLSearchParams({ all: 'true', from: dateBefore(7), to: dateBefore(0) })}`,
  )
  expect(all.total).toBeGreaterThan(5)
  expect(
    respond(
      `/v1/reports/state-changes?${new URLSearchParams({ policy_source: 'x', policy_path: 'y', policy_ref: 'z', from: dateBefore(7), to: dateBefore(0) })}`,
    )?.status,
  ).toBe(400)
})

const unmetOutcomes = new Set(['failing', 'missing', 'outdated'])
const notMetOn = (day: ComplianceReport['days'][number]) =>
  day.outcomes.failing + day.outcomes.missing + day.outcomes.outdated
const countSum = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0)

/** What the overview entries in scope give for today: the states, the statuses and the requirements not met. */
function todayOf(covered: RepositoryOverview['repositories']) {
  const counts = stateCounts(covered)
  const statuses: Record<string, number> = {}
  for (const { state } of covered) {
    statuses[state] = (statuses[state] ?? 0) + 1
  }
  return {
    states: {
      in_order: counts['in-order'],
      to_fix: counts['to-fix'],
      not_checked: counts['not-checked'],
      exempt: counts.exempt,
    },
    statuses,
    notMet: covered
      .filter((entry) => entry.monitoring !== 'ignored')
      .flatMap((entry) => entry.policy?.reasons ?? [])
      .filter((reason) => unmetOutcomes.has(reason.outcome)).length,
  }
}

/** Each day agrees with itself: the statuses sum to the states, and without an unmet outcome no repository is to fix for a requirement. */
function expectDaysAgree(report: ComplianceReport) {
  for (const day of report.days) {
    expect(countSum(day.statuses)).toBe(countSum(day.states!))
    if (notMetOn(day) === 0) {
      expect(day.states!.to_fix).toBeLessThanOrEqual(
        day.verdicts.fail + day.verdicts.error,
      )
    }
  }
}

/** The scopes of the Overview over an overview variant that read the compliance report. */
function overviewScopes(entries: RepositoryOverview['repositories']) {
  return [undefined, ...new Set(entries.map(organizationOf))].flatMap((org) =>
    [false, true].flatMap((mine) => {
      const scope = { org, mine }
      const selection = trendSelection(entries, scope)
      return selection && 'query' in selection
        ? [{ scope, query: selection.query }]
        : []
    }),
  )
}

// @verifies REQ-0019.
test('counts on the last day of the compliance report what the overview beside it shows today, for every variant and scope of the overview', () => {
  let compared = 0
  for (const preview of [undefined, ...Object.keys(dashboardOverviews)]) {
    const variant = preview ? { preview } : {}
    const entries = body<RepositoryOverview>(
      `${fixtureTargets.repositoryOverview}?${new URLSearchParams(variant)}`,
    ).repositories
    for (const { scope, query } of overviewScopes(entries)) {
      const covered = entries.filter((entry) => inScope(entry, scope))
      const report = body<ComplianceReport>(
        `/v1/reports/compliance?${query}&${new URLSearchParams({ ...variant, from: dateBefore(29), to: dateBefore(0) })}`,
      )
      const last = report.days.at(-1)!
      expect(
        {
          repositories: report.repositories,
          states: last.states,
          statuses: Object.fromEntries(
            Object.entries(last.statuses).filter(([, n]) => n > 0),
          ),
          notMet: notMetOn(last),
        },
        `${preview} ${scope.org} ${scope.mine}`,
      ).toEqual({ repositories: covered.length, ...todayOf(covered) })
      expectDaysAgree(report)
      compared += 1
    }
  }
  expect(compared).toBeGreaterThan(20)
})

// @verifies REQ-0075, REQ-0079.
test('opens in the exemptions and violations reports exactly what the overview entries state today', () => {
  const { repositories } = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  )
  const entries = repositories.filter(({ repository }) =>
    repository.startsWith(`${reportOwner.host}/${reportOwner.owner}/`),
  )
  const days = { from: dateBefore(89), to: dateBefore(0) }
  const reasonsOf = (matches: (outcome: string) => boolean) =>
    entries.flatMap(({ repository, policy }) =>
      (policy?.reasons ?? [])
        .filter(({ outcome }) => matches(outcome))
        .map(({ set, outcome }) => `${repository} ${set.id} ${outcome}`),
    )
  const open = body<ExemptionReport>(
    `/v1/reports/exemptions?${new URLSearchParams({ ...reportOwner, ...days })}`,
  ).exemptions.filter(({ end }) => end === null)
  expect(
    open
      .map((entry) =>
        entry.kind === 'waived'
          ? `${entry.repository} ${entry.set.id} waived`
          : `${entry.repository} ${entry.kind}`,
      )
      .toSorted(),
  ).toEqual(
    [
      ...entries
        .filter(({ monitoring }) => monitoring !== 'full')
        .map(({ repository, monitoring }) => `${repository} ${monitoring}`),
      ...reasonsOf((outcome) => outcome === 'waived'),
    ].toSorted(),
  )
  const unmet = body<ViolationReport>(
    `/v1/reports/violations?${new URLSearchParams({ ...reportOwner, ...days, outcomes: 'unmet' })}`,
  ).violations.filter(({ end }) => end === null)
  expect(
    unmet
      .map(
        ({ repository, set, outcome }) => `${repository} ${set.id} ${outcome}`,
      )
      .toSorted(),
  ).toEqual(reasonsOf((outcome) => outcome !== 'waived').toSorted())
})

// @verifies REQ-0079.
test('leaves repositories archived today out of the reports unless include_archived is true', () => {
  const archived = body<RepositoryOverview>(
    `${fixtureTargets.repositoryOverview}?include_archived=true`,
  ).repositories.find((entry) => entry.archived)!
  const today = dateBefore(0)
  const compliance = (extra: Record<string, string>) =>
    respond(
      `/v1/reports/compliance?${new URLSearchParams({ ...reportOwner, from: dateBefore(7), to: today, ...extra })}`,
    )!
  const without = compliance({}).body as ComplianceReport
  const withArchived = compliance({ include_archived: 'true' })
    .body as ComplianceReport
  expect(compliance({ include_archived: 'false' }).body).toEqual(without)
  expect(compliance({ include_archived: 'yes' }).status).toBe(400)
  expect(withArchived.repositories).toBe(without.repositories + 1)
  const states = (report: ComplianceReport) =>
    Object.values(report.days.at(-1)!.states!).reduce((sum, n) => sum + n, 0)
  // The archived repository has a recorded state on every day of the period.
  expect(states(withArchived)).toBe(states(without) + 1)
  const stretches = (extra: Record<string, string>) =>
    body<ViolationReport>(
      `/v1/reports/violations?${new URLSearchParams({ ...reportOwner, from: dateBefore(89), to: today, outcomes: 'unmet', ...extra })}`,
    ).violations.map(({ repository }) => repository)
  expect(stretches({})).not.toContain(archived.repository)
  expect(stretches({ include_archived: 'true' })).toContain(archived.repository)
})

// @verifies REQ-0079.
test('returns every unmet outcome for one repository or an organization and refuses unmet for every other scope', () => {
  const days = { from: dateBefore(89), to: dateBefore(0), outcomes: 'unmet' }
  const read = (scope: Record<string, string>) =>
    respond(
      `/v1/reports/violations?${new URLSearchParams({ ...scope, ...days })}`,
    )!
  const property = {
    property: propertyFixture.name,
    value: propertyFixture.value,
  }
  for (const scope of [{ all: 'true' }, { mine: 'true' }, property]) {
    expect(read(scope).status, JSON.stringify(scope)).toBe(400)
  }
  const unmet = ['no_evidence', 'missing', 'outdated', 'failing']
  for (const scope of [
    reportOwner,
    { ...reportOwner, mine: 'true' },
    { ...reportOwner, ...property },
    { repository: historyRepository },
  ]) {
    const response = read(scope)
    expect(response.status, JSON.stringify(scope)).toBe(200)
    const { violations } = response.body as ViolationReport
    expect(violations.length, JSON.stringify(scope)).toBeGreaterThan(0)
    for (const entry of violations) {
      expect(unmet).toContain(entry.outcome)
      expect(entry.next_outcome === null).toBe(entry.end === null)
    }
  }
  const organization = read(reportOwner).body as ViolationReport
  expect(
    new Set(organization.violations.map(({ outcome }) => outcome)).size,
  ).toBeGreaterThanOrEqual(3)
})

// @verifies REQ-0071.
test('names for today the run the repository overview names as the latest check, and none before the first run', () => {
  const entries = body<RepositoryOverview>(
    fixtureTargets.repositoryOverview,
  ).repositories
  const today = new Date().toISOString().slice(0, 10)
  for (const entry of entries.filter(({ archived }) => !archived)) {
    const report = body<PointInTimeReport>(
      `/v1/reports/point-in-time?${new URLSearchParams({ repository: entry.repository, date: today })}`,
    )
    if (report.history) {
      expect(report.check).toEqual(entry.latest_check)
    }
  }
  const before = body<PointInTimeReport>(
    `/v1/reports/point-in-time?${new URLSearchParams({ repository: historyRepository, date: historyDays.recorded })}`,
  )
  expect([before.history, before.check]).toEqual([true, null])
})

const policiesAsOf = (date: string) =>
  respond(
    `/v1/policy-bindings/as-of?${new URLSearchParams({ ...reportOwner, date })}`,
  )!.body as PoliciesAsOf

// @verifies REQ-0046.
test('serves for today the policies and requirements of the summary, and for a past day a replaced version with a stage ahead', () => {
  const today = new Date().toISOString().slice(0, 10)
  const summary = respond(
    `/v1/policy-bindings/summary?${new URLSearchParams({ ...reportOwner })}`,
  )!.body as { policies: PolicyCompliance[] }
  const requirements = (
    policies: (PolicyCompliance | PoliciesAsOf['policies'][number])[],
  ) =>
    policies.map(({ source, path, ref, version, assignments }) => ({
      policy: [source, path, ref, version],
      assignments: assignments.map(({ position, set, classes, stage }) => ({
        position,
        set,
        classes,
        stage,
      })),
    }))
  expect(requirements(policiesAsOf(today).policies)).toEqual(
    requirements(summary.policies),
  )
  const [past] = policiesAsOf(policyDays.replaced).policies
  const [current] = summary.policies
  expect(past!.version).not.toBe(current!.version)
  expect(
    past!.assignments.some(({ stages }) =>
      stages.some(({ started }) => !started),
    ),
  ).toBe(true)
  const before = policiesAsOf(policyDays.beforeBindings)
  expect(before.policies).toEqual([])
  expect(before.bindings_recorded_since! > policyDays.beforeBindings).toBe(true)
})

// @verifies REQ-0029.
test('ends the versions in use on the number of repositories per version that the Rule Set lists for today', () => {
  const today = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.now() - 89 * 86_400_000).toISOString().slice(0, 10)
  const sets = new URLSearchParams(reviewTargets.ruleSet.split('?')[1])
  const identity = {
    source: sets.get('source')!,
    path: sets.get('path')!,
    id: sets.get('id')!,
  }
  const report = respond(
    `/v1/reports/rule-set-versions?${new URLSearchParams({
      rule_set_source: identity.source,
      rule_set_path: identity.path,
      rule_set_id: identity.id,
      from,
      to: today,
    })}`,
  )!.body as RuleSetVersionsReport
  const bindings = respond(
    `/v1/rule-sets/compliance?${new URLSearchParams(identity)}`,
  )!.body as RuleSetCompliance[]
  const lastDay = Object.fromEntries(
    report.versions.map(({ version, days }) => [
      version,
      days.at(-1)!.repositories,
    ]),
  )
  const listed: Record<string, number> = {}
  for (const version of new Set(bindings.map((entry) => entry.version))) {
    listed[version] = new Set(
      bindings
        .filter((entry) => entry.version === version)
        .map((entry) => entry.repository),
    ).size
  }
  expect(report.versions.length).toBeGreaterThan(1)
  expect(lastDay).toEqual(listed)
  expect(report.versions.every(({ days }) => days[0]!.date === from)).toBe(true)
})
