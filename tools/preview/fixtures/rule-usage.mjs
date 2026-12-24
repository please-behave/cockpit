import { code, json, now } from './base.mjs'
import { identity } from './rules.mjs'

const names = [
  'widget',
  'gadget',
  'gizmo',
  'doohickey',
  'sprocket',
  'return-navigation',
  'unrequired',
]

const entry = (repository, version, index, status, reason) => ({
  repository,
  version,
  status,
  verification: reason
    ? { status: 'unverified', reason }
    : { status: 'verified' },
  attestation: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  received_at: `2026-10-0${1 + (index % 6)}T10:${String(index % 60).padStart(2, '0')}:00Z`,
})

const firstRun = (index) =>
  new Date(now - (20 + index * 9) * 86_400_000).toISOString()

/** Fourteen repositories of the design review in three versions, two of them unverified. */
const designReview = [
  ...names.slice(0, 2).map((name, i) => [name, '1.0', i ? 'FAIL' : 'PASS']),
  ...names.slice(2, 5).map((name) => [name, '1.2', 'PASS']),
  ...[...names, 'contraption', 'thingamajig']
    .slice(0, 9)
    .map((name) => [`${name}-service`, '2.0', 'PASS']),
].map(([name, version, status], index) => {
  const reason = { 1: 'mismatch', 7: 'unregistered' }[index]
  return {
    ...entry(`github.com/acme/${name}`, version, index, status, reason),
    first_run_at: firstRun(index),
    // The ledger keeps no run of the version for one repository.
    version_first_run_at: index === 3 ? null : firstRun(index),
  }
})

/** More entries than the ledger lists. */
const many = Array.from({ length: 512 }, (_, index) =>
  entry(
    `github.com/acme/service-${String(index).padStart(3, '0')}`,
    index < 12 ? '1.0' : '1.1',
    index,
    'PASS',
  ),
)

const usages = [
  [identity('reviews/design', 'design-review'), designReview],
  [identity('checks/c++&tools', 'encoded-path'), many],
]

function versionsOf(entries) {
  const counts = new Map()
  for (const { version } of entries) {
    counts.set(version, (counts.get(version) ?? 0) + 1)
  }
  return [...counts].map(([version, repositories]) => ({
    version,
    repositories,
  }))
}

export function ruleUsage(params) {
  const keys = ['rule_source', 'rule_path', 'rule_id']
  if (params.size !== keys.length || !params.get('rule_id')) {
    return code(400, 'invalid_query')
  }
  const found = usages.find(
    ([rule]) =>
      rule.source === params.get('rule_source') &&
      rule.path === params.get('rule_path') &&
      rule.id === params.get('rule_id'),
  )
  const entries = found?.[1] ?? []
  return json(200, {
    total: entries.length,
    versions: versionsOf(entries),
    entries: [...entries]
      .sort(
        (a, b) =>
          a.version.localeCompare(b.version) ||
          a.repository.localeCompare(b.repository),
      )
      .slice(0, 500),
  })
}
