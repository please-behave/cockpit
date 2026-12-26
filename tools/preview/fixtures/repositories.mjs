import {
  compare,
  longName,
  longOwner,
  now,
  ruleSource,
  sha,
  uuid,
} from './base.mjs'
import { withDetails } from './overview-details.mjs'
import {
  currentDeployments,
  latestReleases,
  releaseRepository,
} from './releases.mjs'
import { latest, total } from './attestations.mjs'
import { completedRuleSets, unverifiedRepository } from './rule-sets.mjs'

const syncTime = new Date(now - 5 * 60_000).toISOString()

const oldestSync = new Date(now - 25 * 60_000).toISOString()

export const archivedRepository = 'github.com/acme/archived'

export const readOnlyRepository = 'github.com/acme/no-records'

export const unpolicedRepository = 'github.com/unpolicied/service'

export const unpolicedAdministeredRepository =
  'github.com/unpolicied-admin/service'

/** A repository whose waiver the exemptions report holds without the waiver itself. */
export const unrecordedWaiverRepository =
  'github.com/acme/policy-waiver-unrecorded'

const monitoringModes = {
  'github.com/acme/never-synced': 'ignored',
  'github.com/acme/stale-sync': 'lenient',
  'github.com/acme/policy-lenient': 'lenient',
  'github.com/acme/lenient-unchecked': 'lenient',
  'github.com/acme/lenient-failed': 'lenient',
  'github.com/acme/policy-ignored': 'ignored',
  'github.com/acme/policy-ignored-met': 'ignored',
  'github.com/policy-unbound/legacy': 'lenient',
  [archivedRepository]: 'ignored',
  ...Object.fromEntries(
    ['pending', 'overdue', 'fail', 'error', 'never'].map((name) => [
      `github.com/acme/lenient-${name}`,
      'lenient',
    ]),
  ),
}

/** Who set a monitoring mode, when and why, where it differs from the setting of the other repositories. */
const monitoringSettings = {
  'github.com/acme/policy-lenient': {
    // Before the 30 days of the default period, so its history holds a period without a monitoring change.
    daysAgo: 40,
    note: 'Migration to the shared pipeline is under way and its first runs fail for reasons that are understood',
  },
  'github.com/acme/policy-ignored': {
    daysAgo: 5,
    note: 'Retired in favour of another service',
    actor: '1002',
    actorName: 'Grace Hopper',
  },
}

// The level of the viewer on repositories that do not grant administration; every other
// entry is administered. The mapping covers every level and no stored access (null).
export const viewerPermissions = {
  [readOnlyRepository]: 'pull',
  'github.com/acme/policy-outdated': 'pull',
  'github.com/acme/policy-failing': 'triage',
  'github.com/acme/policy-met': 'push',
  'github.com/acme/policy-missing': 'maintain',
  'gitlab.com/acme/elsewhere': null,
  'github.com/acme/never-synced': null,
}

export const viewerPermission = (repository) =>
  repository in viewerPermissions ? viewerPermissions[repository] : 'admin'

export const daysAhead = (days) =>
  new Date(now + days * 86_400_000).toISOString().slice(0, 10)

export const daysAgo = (days) => daysAhead(-days)

const policyReason = (id, outcome, waiver) => ({
  set: { source: ruleSource, path: `sets/${id}`, id },
  outcome,
  ...waiver,
})

export const untrustedSetId = '<img src=x onerror=alert(1)>'

export const policySummaries = {
  [releaseRepository]: {
    outcome: 'failing',
    reasons: [
      policyReason('security', 'outdated'),
      policyReason('release', 'failing'),
      policyReason(untrustedSetId, 'missing'),
      policyReason('documentation', 'no_evidence'),
    ],
    unmet_since: `${daysAgo(40)}T08:15:00Z`,
  },
  // To fix for the error of its latest CI run, so that a waiver stands on a repository that is not in order.
  'github.com/acme/gadget': {
    outcome: 'waived',
    reasons: [
      policyReason('privacy', 'waived', {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
      }),
    ],
  },
  'github.com/acme/policy-met': { outcome: 'met', reasons: [] },
  'github.com/acme/governance': { outcome: 'met', reasons: [] },
  'github.com/acme/policy-missing': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
  'github.com/acme/policy-outdated': {
    outcome: 'outdated',
    reasons: [
      policyReason('security', 'outdated'),
      policyReason('licensing', 'failing'),
    ],
    unmet_since: `${daysAgo(12)}T17:40:00Z`,
  },
  'github.com/acme/policy-failing': {
    outcome: 'failing',
    reasons: [policyReason('baseline', 'failing')],
    unmet_since: null,
  },
  'github.com/acme/policy-no-evidence': {
    outcome: 'no_evidence',
    reasons: [policyReason('security', 'no_evidence')],
  },
  'github.com/acme/policy-waived': {
    outcome: 'waived',
    reasons: [
      policyReason('licensing', 'waived', {
        reason: 'Vendored component is replaced in the next quarter',
        expires: daysAhead(46),
      }),
      policyReason('privacy', 'waived', {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
      }),
    ],
  },
  'github.com/acme/policy-waiver-expired': {
    outcome: 'missing',
    reasons: [policyReason('retention', 'missing')],
  },
  'github.com/acme/policy-waiver-soon': {
    outcome: 'waived',
    reasons: [
      policyReason('security', 'waived', {
        reason: 'The scanner is replaced next month',
        expires: daysAhead(20),
      }),
    ],
  },
  'github.com/acme/policy-waiver-ready': {
    outcome: 'waived',
    reasons: [
      policyReason('security', 'waived', {
        reason: 'The scanner is replaced next month',
        expires: daysAhead(15),
      }),
    ],
  },
  [unrecordedWaiverRepository]: {
    outcome: 'waived',
    reasons: [
      policyReason('licensing', 'waived', {
        reason: 'The license review is under way',
        expires: daysAhead(70),
      }),
    ],
  },
  'github.com/acme/policy-lenient': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
  'github.com/acme/policy-ignored': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
  'github.com/acme/policy-ignored-met': { outcome: 'met', reasons: [] },
}

export const policyNexts = {
  'github.com/acme/policy-stage-soon': {
    date: daysAhead(10),
    outcome: 'outdated',
    reasons: [
      policyReason('baseline', 'outdated'),
      policyReason('licensing', 'missing'),
    ],
  },
  // Past the window of Coming up; the release page names the next change however far ahead it is.
  'github.com/acme/gadget': {
    date: daysAhead(120),
    outcome: 'met',
    reasons: [],
  },
  [releaseRepository]: {
    date: daysAhead(150),
    outcome: 'missing',
    reasons: [
      policyReason('privacy', 'missing'),
      policyReason('licensing', 'failing'),
    ],
  },
  'github.com/acme/policy-waiver-soon': {
    date: daysAhead(20),
    outcome: 'failing',
    reasons: [policyReason('security', 'failing')],
  },
  'github.com/acme/policy-waiver-ready': {
    date: daysAhead(15),
    outcome: 'met',
    reasons: [],
  },
  // The first of its two waivers ends; the other one ends after this change.
  'github.com/acme/policy-waived': {
    date: daysAhead(46),
    outcome: 'outdated',
    reasons: [
      policyReason('licensing', 'outdated'),
      policyReason('privacy', 'waived', {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
      }),
    ],
  },
  [unrecordedWaiverRepository]: {
    date: daysAhead(70),
    outcome: 'met',
    reasons: [],
  },
  'github.com/acme/policy-stage-later': {
    date: daysAhead(45),
    outcome: 'missing',
    reasons: [policyReason('baseline', 'missing')],
  },
  'github.com/acme/policy-stage-ready': {
    date: daysAhead(10),
    outcome: 'met',
    reasons: [],
  },
}

export const repositoryFixtures = [
  ['github.com/acme/return-navigation', 'current', 'PASS'],
  ['github.com/acme/widget', 'overdue', 'PASS', 1],
  ['github.com/acme/overdue-final', 'overdue', 'PASS', 4],
  ['github.com/acme/pending', 'pending', 'PASS'],
  ['github.com/acme/no-records', 'never_integrated'],
  ['github.com/acme/never-synced', 'unknown'],
  ['github.com/acme/stale-sync', 'unknown', 'PASS'],
  ['github.com/acme/without-commit', 'unknown', 'PASS'],
  ['github.com/acme/gadget', 'current', 'ERROR'],
  [
    latest.find((summary) =>
      summary.repository.startsWith(`github.com/${longOwner}`),
    ).repository,
    'current',
    'FAIL',
  ],
  [completedRuleSets[0].repository, 'current', 'PASS'],
  [archivedRepository, 'current', 'PASS'],
  ['github.com/acme/policy-met', 'current', 'PASS'],
  ['github.com/acme/policy-missing', 'current', 'PASS'],
  ['github.com/acme/policy-outdated', 'pending', 'PASS'],
  ['github.com/acme/policy-failing', 'current', 'PASS'],
  ['github.com/acme/policy-no-evidence', 'never_integrated'],
  ['github.com/acme/policy-waived', 'current', 'PASS'],
  ['github.com/acme/policy-waiver-expired', 'current', 'PASS'],
  [unverifiedRepository, 'current', 'PASS'],
  ['github.com/acme/policy-stage-soon', 'current', 'PASS'],
  ['github.com/acme/policy-waiver-soon', 'current', 'PASS'],
  ['github.com/acme/policy-stage-later', 'current', 'PASS'],
  ['github.com/acme/policy-stage-ready', 'current', 'PASS'],
  ['github.com/acme/policy-waiver-ready', 'current', 'PASS'],
  [unrecordedWaiverRepository, 'current', 'PASS'],
  ['github.com/acme/policy-lenient', 'overdue', 'PASS', 4],
  ['github.com/acme/lenient-unchecked', 'overdue', 'PASS', 4],
  ['github.com/acme/lenient-failed', 'overdue', 'FAIL', 2],
  ['github.com/acme/policy-ignored', 'current', 'PASS'],
  ['github.com/acme/policy-ignored-met', 'current', 'PASS'],
  [unpolicedRepository, 'current', 'PASS'],
  [unpolicedAdministeredRepository, 'current', 'PASS'],
  ['github.com/acme/governance', 'current', 'PASS'],
]

function heartbeatSync(repository, managed, state) {
  if (repository.endsWith('/stale-sync')) {
    return new Date(now - 2 * 86_400_000).toISOString()
  }
  if (
    repository.endsWith('/never-synced') ||
    repository.endsWith('/without-commit') ||
    !managed
  ) {
    return null
  }
  return state === 'pending' ? oldestSync : syncTime
}

function headsSinceEvidence(state) {
  if (state === 'overdue') {
    return 2
  }
  return state === 'current' ? 0 : 1
}

function waitingMinutesFor(state, step) {
  if (state === 'pending') {
    return 10
  }
  return step === 4 ? 8 * 24 * 60 : 150
}

// The CODEOWNERS path of the overview entry: each reported path, null for none or not reported yet,
// and a path on a repository whose value cannot be verified. Other entries carry no field.
const ownershipFiles = {
  'github.com/acme/return-navigation': '.github/CODEOWNERS',
  'github.com/acme/widget': 'CODEOWNERS',
  'github.com/acme/gadget': 'docs/CODEOWNERS',
  'github.com/acme/never-synced': 'CODEOWNERS',
  'github.com/acme/no-records': null,
  [`github.com/${longOwner}/${longName}`]: 'docs/CODEOWNERS',
  'gitlab.com/acme/elsewhere': '.github/CODEOWNERS',
}

function monitoringFields(repository) {
  const monitoring = monitoringModes[repository] ?? 'full'
  if (monitoring === 'full') {
    return {
      monitoring,
      monitoring_note: null,
      monitoring_set_by: null,
      monitoring_set_by_name: null,
      monitoring_set_at: null,
    }
  }
  const setting = monitoringSettings[repository] ?? {}
  return {
    monitoring,
    monitoring_note: setting.note ?? 'Not part of the release process',
    monitoring_set_by: setting.actor ?? '1001',
    monitoring_set_by_name: setting.actorName ?? 'Ada Lovelace',
    monitoring_set_at: new Date(
      now - (setting.daysAgo ?? 3) * 86_400_000,
    ).toISOString(),
  }
}

function reportedCheck(report, overall, index, minutesWaiting) {
  return {
    id: report?.id ?? uuid(total + index + 1),
    commit: report?.commit ?? sha('f'),
    overall,
    received_at:
      report?.received_at ??
      new Date(now - (minutesWaiting + 15) * 60_000).toISOString(),
  }
}

export function repositoryEntry([repository, state, overall, step], index) {
  const managed = !repository.startsWith('gitlab.com/')
  const heartbeatCompletedAt = heartbeatSync(repository, managed, state)
  const waiting = state === 'pending' || state === 'overdue'
  const minutesWaiting = waitingMinutesFor(state, step)
  const observedAt = new Date(now - minutesWaiting * 60_000).toISOString()
  const report = latest.find(
    (summary) =>
      summary.repository === repository &&
      summary.execution_points.includes('check'),
  )
  const check = overall
    ? reportedCheck(report, overall, index, minutesWaiting)
    : null
  const latestRelease = latestReleases.find(
    (fact) => fact.repository === repository,
  )
  const deployment = currentDeployments.find(
    (fact) => fact.repository === repository,
  )
  return {
    repository,
    managed,
    platform: managed ? 'github' : null,
    archived: repository === archivedRepository,
    viewer_administers: viewerPermission(repository) === 'admin',
    viewer_permission: viewerPermission(repository),
    viewer_administers_owner: repository === unpolicedAdministeredRepository,
    ...(repository in ownershipFiles
      ? { ownership_file: ownershipFiles[repository] }
      : {}),
    policy: policySummaries[repository] ?? null,
    policy_next: policyNexts[repository] ?? null,
    state,
    ...(repository in statusSince ? { since: statusSince[repository] } : {}),
    heartbeat_completed_at: heartbeatCompletedAt,
    status_token: {
      current: 'status-passed',
      pending: 'status-allowed',
      overdue: 'status-warning',
      never_integrated: 'status-failed',
      unknown: 'status-not-run',
    }[state],
    latest_check: check,
    head: heartbeatCompletedAt
      ? {
          branch: 'main',
          commit: waiting ? sha('a') : (check?.commit ?? sha('b')),
          observed_at: observedAt,
          committed_at: observedAt,
          direct_evidence: Boolean(check) && !waiting,
        }
      : null,
    pending_since: waiting ? observedAt : null,
    pending_age_seconds: waiting ? minutesWaiting * 60 : null,
    overdue_step: step ?? null,
    overdue_steps: step ? 4 : null,
    observed_heads_since_evidence: headsSinceEvidence(state),
    last_evidence_at: check?.received_at ?? null,
    latest_release: latestRelease
      ? {
          version: latestRelease.version,
          commit: latestRelease.commit,
          received_at: latestRelease.received_at,
        }
      : null,
    latest_deployment: deployment
      ? { ...deployment.target, received_at: deployment.received_at }
      : null,
    ...monitoringFields(repository),
  }
}

// Since when the status holds: a date for the failing repository of the main review case, none where
// the ledger's history starts later. Other entries carry no field.
const statusSince = {
  [releaseRepository]: new Date(now - 3 * 86_400_000).toISOString(),
  'github.com/acme/no-records': null,
}

export const withoutPolicyFinding = (entry) =>
  !entry.policy?.reasons.some(({ outcome }) => outcome !== 'waived')

export const repositoryOverview = {
  heartbeat: {
    completed_at: new Date(now - 2 * 86_400_000).toISOString(),
    stale: true,
  },
  repositories: repositoryFixtures
    .map(repositoryEntry)
    .sort((a, b) => (a.repository < b.repository ? -1 : 1)),
}

/** A repository that was deleted, and one whose name leads to the repository of the overview that took it. */
export const deletedRepository = 'github.com/acme/deleted'

export const reusedNameRepository = 'github.com/acme/widget'

/** Reports name it, but no collector has found it. */
export const unknownRepository = 'github.com/acme/widgte'

const gone = (fixture, index, days, identity) => ({
  ...repositoryEntry(fixture, repositoryFixtures.length + 400 + index),
  viewer_administers: false,
  viewer_permission: null,
  viewer_administers_owner: true,
  policy: null,
  policy_next: null,
  deleted_at: new Date(now - days * 86_400_000).toISOString(),
  ...(identity && { repository_id: identity }),
})

/** What the ledger lists only with `include_deleted`, one of them archived before, and with `include_unverified`. */
const asideRepositories = [
  gone([deletedRepository, 'current', 'PASS'], 0, 3),
  gone([reusedNameRepository, 'current', 'FAIL'], 1, 40, '17'),
  {
    ...gone(['github.com/acme/deleted-archived', 'current', 'PASS'], 2, 90),
    archived: true,
  },
  {
    ...repositoryEntry(
      [unknownRepository, 'unknown', 'PASS'],
      repositoryFixtures.length + 410,
    ),
    managed: false,
    platform: null,
    unverified: true,
    heartbeat_completed_at: null,
    head: null,
    viewer_administers: false,
    viewer_permission: null,
    viewer_administers_owner: true,
  },
]

/** The deleted and unverified repositories that a read of the overview asks for. */
export const requestedAside = (searchParams) =>
  asideRepositories.filter(
    ({ archived, unverified }) =>
      searchParams.get(
        unverified ? 'include_unverified' : 'include_deleted',
      ) === 'true' &&
      (!archived || searchParams.get('include_archived') === 'true'),
  )

const extraRepositories = Array.from({ length: 120 }, (_, index) => {
  const name =
    index === 0
      ? `${'long-repository-name-'.repeat(10)}dashboard`
      : `service-${index + 1}`
  const stateIndex = index % 12
  const [, state, overall, step] =
    repositoryFixtures[stateIndex < 5 ? stateIndex : 0]
  return repositoryEntry(
    [`github.com/acme/${name}`, state, overall, step],
    repositoryFixtures.length + index,
  )
})

/** Next changes on more dates than the overview lists: today with a waiver end, in 5 days the waivers of five repositories, in 30 and 60 days, and one after the window. */
const comingUpRepositories = [
  ['coming-today', 0, 'missing', ['security', 'licensing'], ['security']],
  ['coming-today-ready', 0, 'met', []],
  ['waiver-a', 5, 'met', [], ['licensing']],
  ['waiver-b', 5, 'missing', ['security'], ['licensing', 'security']],
  ['waiver-c', 5, 'met', [], ['security']],
  ['waiver-d', 5, 'met', [], ['security']],
  ['waiver-e', 5, 'met', [], ['baseline']],
  ['coming-month', 30, 'outdated', ['baseline']],
  ['coming-quarter', 60, 'missing', ['security']],
  ['coming-later', 91, 'missing', ['baseline']],
].map(([name, days, outcome, unmet, waived], index) => {
  const repository = `github.com/acme/${name}`
  const entry = repositoryEntry(
    [repository, 'current', 'PASS'],
    repositoryFixtures.length + 200 + index,
  )
  return {
    ...entry,
    policy: waived
      ? {
          outcome: 'waived',
          reasons: waived.map((id) =>
            policyReason(id, 'waived', {
              reason: 'Replaced by the new scanner',
              expires: daysAhead(days),
            }),
          ),
        }
      : { outcome: 'met', reasons: [] },
    policy_next: {
      date: daysAhead(days),
      outcome,
      reasons: unmet.map((id) => policyReason(id, outcome)),
    },
  }
})

const comingUpOverview = {
  ...repositoryOverview,
  repositories: [
    ...repositoryOverview.repositories,
    ...comingUpRepositories,
  ].sort((left, right) => compare(left.repository, right.repository)),
}

const cappedRepositories = [
  ...extraRepositories,
  ...Array.from({ length: 12 }, (_, index) =>
    repositoryEntry(
      [`github.com/team-${index + 1}/service`, 'current', 'PASS'],
      index,
    ),
  ),
  ...[
    ['github.com/acme/lenient-pending', 'pending', 'PASS'],
    ['github.com/acme/lenient-overdue', 'overdue', 'PASS', 4],
    ['github.com/acme/lenient-fail', 'overdue', 'FAIL', 2],
    ['github.com/acme/lenient-error', 'pending', 'ERROR'],
    ['github.com/acme/lenient-never', 'never_integrated'],
    ['github.com/acme/hooks-only', 'never_integrated'],
  ].map(repositoryEntry),
]

/** The overview variant whose reports record on every day what they record today. */
export const unchangedOverview = 'overview-unchanged'
/** The variant whose two rankings of Local checks are short enough to share a row. */
export const shortRankingsOverview = 'local-checks-short'
const shortRankingRepository =
  /\/(?:widget|pending|stale-sync|policy-outdated)$/u

const unchangedRepositories = new Set(
  [
    'policy-met',
    'policy-missing',
    'pending',
    'no-records',
    'overdue-final',
  ].map((name) => `github.com/acme/${name}`),
)

/** The only repository of its overview, with a history of nine days. */
export const firstWeekRepository = 'github.com/acme/first-week'

export const dashboardOverviews = {
  'overview-ignored': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.filter(
      (entry) => entry.monitoring === 'ignored' && !entry.archived,
    ),
  },
  [unchangedOverview]: {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.filter((entry) =>
      unchangedRepositories.has(entry.repository),
    ),
  },
  [shortRankingsOverview]: {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.filter(({ repository }) =>
      shortRankingRepository.test(repository),
    ),
  },
  'overview-first-week': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories
      .filter(({ repository }) => repository.endsWith('/policy-outdated'))
      .map((entry) => ({ ...entry, repository: firstWeekRepository })),
  },
  'dashboard-large': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      ...extraRepositories,
    ].sort((left, right) => compare(left.repository, right.repository)),
  },
  'dashboard-capped': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      ...cappedRepositories,
    ].sort((left, right) => compare(left.repository, right.repository)),
  },
  'dashboard-clear': {
    heartbeat: { completed_at: oldestSync, stale: false },
    repositories: repositoryOverview.repositories.filter(
      (entry) =>
        entry.monitoring !== 'ignored' &&
        withoutPolicyFinding(entry) &&
        entry.latest_check?.overall === 'PASS' &&
        (entry.state === 'current' || entry.state === 'pending'),
    ),
  },
  'dashboard-single-organization': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.filter((entry) =>
      entry.repository.startsWith('github.com/acme/'),
    ),
  },
  'dashboard-unsynced': {
    heartbeat: { completed_at: null, stale: true },
    repositories: repositoryOverview.repositories.filter(
      (entry) => entry.heartbeat_completed_at === null,
    ),
  },
  // The default scope by role: the overview fixture names one owner the viewer administers.
  'scope-administrator': repositoryOverview,
  'scope-developer': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.map((entry) => ({
      ...entry,
      viewer_administers_owner: false,
    })),
  },
  'scope-not-mine': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.map((entry) => ({
      ...entry,
      viewer_permission: 'pull',
      viewer_administers_owner: false,
    })),
  },
  // One organization on two hosts beside one whose history is young, for the Organizations table.
  'overview-hosts': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      repositoryEntry(
        ['github.example.com/acme/service', 'current', 'PASS'],
        repositoryFixtures.length,
      ),
    ],
  },
  'coming-up': comingUpOverview,
  // The same as a ledger returns it that also names failed rules, later changes and head verdicts.
  'overview-details': withDetails(comingUpOverview),
  // Beside the fresh acme, one organization whose synchronization is stale and one never synchronized.
  'overview-stale': {
    heartbeat: {
      completed_at: new Date(now - 9 * 86_400_000).toISOString(),
      stale: true,
    },
    repositories: [
      ...repositoryOverview.repositories,
      ...['behind', 'silent'].map((owner, index) => ({
        ...repositoryEntry(
          [`github.com/${owner}/service`, 'unknown', 'PASS'],
          repositoryFixtures.length + 320 + index,
        ),
        heartbeat_completed_at:
          owner === 'behind'
            ? new Date(now - 9 * 86_400_000).toISOString()
            : null,
      })),
    ],
  },
  // No repository of this scope was ever set up: two without any record and one with a local run.
  'overview-never': {
    heartbeat: { completed_at: oldestSync, stale: false },
    repositories: ['hooks-only', 'lenient-never', 'no-records'].map(
      (name, index) =>
        repositoryEntry(
          [`github.com/acme/${name}`, 'never_integrated'],
          repositoryFixtures.length + 300 + index,
        ),
    ),
  },
  'dashboard-empty': {
    heartbeat: { completed_at: null, stale: true },
    repositories: [],
  },
}

// The organizations list of /policies: several with one name on two hosts, exactly one, and none,
// each beside an entry without a platform, which names no organization.
/**
 * An entry without a platform: the ledger's inventory gives every entry one, but its schema allows
 * null, so the organization views keep their guard and these variants test it.
 */
const platformlessEntry = repositoryEntry(
  ['gitlab.com/acme/elsewhere', 'unknown', 'PASS'],
  repositoryFixtures.length + 1,
)
/** A repository of an owner beside acme, whose owner the viewer may administer. */
const ownedRepository = (name, index, administered = false) => ({
  ...repositoryEntry(
    [`github.com/${name}`, 'current', 'PASS'],
    repositoryFixtures.length + 10 + index,
  ),
  viewer_administers_owner: administered,
})

export const organizationOverviews = {
  // Policies with open requirements (acme), policies with none open, no policy, and no policy with a
  // repository under Lenient monitoring whose owner the viewer administers.
  'organizations-policies': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      ownedRepository('policy-met/service', 0),
      ownedRepository('policy-empty/site', 1),
      ownedRepository('policy-unbound/legacy', 2, true),
      ownedRepository('policy-unbound/tool', 3, true),
    ],
  },
  'organizations-several': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      repositoryEntry(
        ['github.example.com/acme/service', 'current', 'PASS'],
        repositoryFixtures.length,
      ),
      platformlessEntry,
    ],
  },
  'organizations-one': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories.filter((entry) =>
        entry.repository.startsWith('github.com/acme/'),
      ),
      platformlessEntry,
    ],
  },
  'organizations-none': {
    ...repositoryOverview,
    repositories: [platformlessEntry],
  },
}
