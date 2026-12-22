import { type CSSResult, css, html, nothing } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import {
  ApiError,
  type Attestation,
  type BoundRuleSet,
  getAttestation,
  type RegisteredRuleSetVersion,
  type RepositoryPolicy,
  type RuleIdentity,
  registeredRuleSetVersions,
  repositoryPolicy,
} from '../api/client'
import { commitUrl } from '../commit-link'
import '../components/pb-breadcrumb'
import '../components/pb-commit-link'
import '../components/pb-data-table'
import '../components/pb-fact-strip'
import '../components/pb-relative-time'
import { shortName } from '../components/pb-short-name'
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-tooltip'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import { versionedMarkup } from '../line-breaks'
import { scoped } from '../scope'
import { disclosureStyles } from '../styles/controls'
import { type Result, type ResultRow, teaser } from './attestation-results'
import { CockpitView } from './cockpit-view'
import {
  ciCheckpoint,
  localCheckpoints,
  repositoryCrumbs,
} from './evidence-page'
import { runPath } from './evidence-address'
import { commitPath, ruleSetPath } from './router'
import { runResultColumns, runResultRow } from './run-results'
import { trustLine, trustLineStyles } from './trust-line'
import { unverifiedAdvice } from './unverified-advice'

interface Detail {
  attestation: Attestation
  sets: {
    binding: BoundRuleSet
    registration: RegisteredRuleSetVersion | undefined
  }[]
  /** The requirements of the repository; undefined when they could not be read. */
  policy: RepositoryPolicy | undefined
}

interface SetGroup {
  key: string
  binding: BoundRuleSet
  registration: RegisteredRuleSetVersion | undefined
  rows: ResultRow[]
  passedInFull: boolean
}

const runTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/** The time a run arrived, which a line break never splits from its day period. */
function runMoment(date: Date) {
  return runTime
    .formatToParts(date)
    .map(({ value }, index, parts) =>
      parts[index + 1]?.type === 'dayPeriod'
        ? value.replace(/\s/u, '\u00a0')
        : value,
    )
    .join('')
}

function versionKey({
  source,
  path,
  id,
  version,
}: RuleIdentity & { version?: string | undefined }) {
  return JSON.stringify([source, path, id, version])
}

const passedVerified = (result: Result) =>
  result.status === 'PASS' && result.verification.status === 'verified'

/** A Rule Set passed in full when every member has a verified pass in the run. */
function passedInFull(
  registration: RegisteredRuleSetVersion | undefined,
  rows: readonly ResultRow[],
  results: readonly Result[],
) {
  if (!registration) {
    return rows.length > 0 && rows.every(({ result }) => passedVerified(result))
  }
  return registration.members.every((member) =>
    results.some(
      (result) =>
        result.rule !== undefined &&
        versionKey(result.rule) === versionKey(member) &&
        passedVerified(result),
    ),
  )
}

function resultGroups({ attestation, sets }: Detail) {
  const byMember = new Map<string, Set<ResultRow[]>>()
  const groups = sets.map(({ binding, registration }) => {
    const rows: ResultRow[] = []
    for (const member of registration?.members ?? []) {
      const key = versionKey(member)
      byMember.set(key, (byMember.get(key) ?? new Set()).add(rows))
    }
    return { binding, registration, rows }
  })
  const local: ResultRow[] = []
  const unassigned: ResultRow[] = []
  attestation.results.forEach((result, index) => {
    const memberships = result.rule && byMember.get(versionKey(result.rule))
    const fallback =
      sets.length > 0 && result.rule?.source === attestation.repository
        ? local
        : unassigned
    const row = runResultRow(result, index)
    for (const rows of memberships ?? [fallback]) {
      rows.push(row)
    }
  })
  const setGroups: SetGroup[] = groups.map((group) => ({
    ...group,
    key: versionKey(group.binding),
    passedInFull: passedInFull(
      group.registration,
      group.rows,
      attestation.results,
    ),
  }))
  return { setGroups, local, unassigned }
}

/** The unverified results of bound Rule Sets, each once; other results count for no requirement anyway. */
function unverifiedNotice(setGroups: readonly SetGroup[]) {
  const results = [
    ...new Set(
      setGroups.flatMap(({ rows }) => rows.map(({ result }) => result)),
    ),
  ].filter(({ verification }) => verification.status === 'unverified')
  if (results.length === 0) {
    return nothing
  }
  const sentence =
    results.length === 1
      ? '1 unverified result does not count for a requirement.'
      : `${results.length} unverified results do not count for a requirement.`
  return html`<p class="unverified">${sentence}</p>${unverifiedAdvice(results)}`
}

function setName({
  binding,
  registration,
}: Pick<SetGroup, 'binding' | 'registration'>) {
  return registration?.name || binding.id
}

function setLink(group: SetGroup) {
  const description = teaser(group.binding.description)
  const link = html`<a data-route href=${scoped(ruleSetPath(group.binding, group.binding.version))}
    aria-description=${ifDefined(description)}>${versionedMarkup(setName(group), group.binding.version)}</a>`
  return description
    ? html`<pb-tooltip external-trigger .description=${description}>${link}</pb-tooltip>`
    : link
}

const resultCounts = [
  ['FAIL', 'failed'],
  ['ERROR', 'could not run'],
  ['WARN', 'passed with a warning'],
  ['NOT_RUN', 'did not run'],
] as const

/** The result of a run with its numbers: "Failed: 1 of 9 rules failed and 1 could not run." */
function resultSentence({ overall, results }: Attestation) {
  const label = outcomeLabel(overall)
  const total = results.length
  if (total === 0) {
    return `${label}: the run reported no rule results.`
  }
  const parts = resultCounts
    .map(
      ([status, verb]) =>
        [
          results.filter((result) => result.status === status).length,
          verb,
        ] as const,
    )
    .filter(([count]) => count > 0)
  const rules = total === 1 ? 'rule' : 'rules'
  if (parts.length === 0) {
    return total === 1
      ? `${label}: the 1 rule passed.`
      : `${label}: all ${total} rules passed.`
  }
  const [[first, firstVerb], ...rest] = parts as [
    (typeof parts)[number],
    ...(typeof parts)[number][],
  ]
  const others = rest.map(([count, verb]) => `${count} ${verb}`)
  const tail =
    others.length > 0
      ? ` and ${others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others.at(-1)}` : others[0]}`
      : ''
  return `${label}: ${first} of ${total} ${rules} ${firstVerb}${tail}.`
}

/** Whether the run decides a requirement of its repository, by the policy read (CON-0020). */
function decisionSentence({ attestation, sets, policy }: Detail) {
  const points = attestation.execution_points
  if (
    points.length > 0 &&
    points.every((point) => localCheckpoints.has(point))
  ) {
    return html`A local run; it decides no requirement.`
  }
  const repository = shortName(attestation.repository)
  if (!policy) {
    return html`Whether this run decides a requirement of ${repository} is unknown: its requirements could not be read.`
  }
  const deciding = policy.latest_check
  if (deciding?.id !== attestation.id) {
    if (!deciding || !points.includes(ciCheckpoint)) {
      return html`This run decides no requirement of ${repository}.`
    }
    return html`This run decides no requirement of ${repository}; the requirements rest on
      <a data-route href=${scoped(runPath(deciding.id))}>the latest CI run</a>.`
  }
  const required = policy.sets.filter((entry) => entry.minimum !== null)
  if (required.length === 0) {
    return html`This run is the latest CI run of ${repository}, and no policy requires a Rule Set of it.`
  }
  const names = required.map(({ set }) => {
    const bound = sets.find(
      ({ binding }) =>
        binding.source === set.source &&
        binding.path === set.path &&
        binding.id === set.id,
    )
    return bound ? setName(bound) : set.id
  })
  const listed =
    names.length > 1
      ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      : names[0]
  return html`This run decides ${listed} for ${repository}.`
}

export class DetailView extends CockpitView<Detail> {
  static override properties = {
    attestationId: { attribute: false },
  }
  static override styles = [
    repositoryReferenceStyles,
    CockpitView.styles as CSSResult,
    disclosureStyles,
    trustLineStyles,
    css`
    @layer components {
      .verdict { margin-block: var(--space-3) 0; }

      section { margin-block-start: var(--space-6); }

      h2 { margin-block: 0 var(--space-2); }

      pb-data-table {
        container-type: inline-size;
        margin-block: var(--space-2) var(--space-4);
      }

      .passed {
        display: grid;
        gap: var(--space-1);
        margin: 0;
        padding: 0;
        list-style: none;
      }
    }
  `,
  ]

  declare attestationId: string

  protected override async read(signal: AbortSignal): Promise<Detail> {
    const attestation = await getAttestation(this.attestationId, signal)
    const bindings = new Map(
      (attestation.rule_sets ?? []).map((binding) => [
        versionKey(binding),
        binding,
      ]),
    )
    const histories = new Map<string, Promise<RegisteredRuleSetVersion[]>>()
    const [sets, policy] = await Promise.all([
      Promise.all(
        [...bindings.values()].map(async (binding) => {
          const { source, path, id } = binding
          const identity = new URLSearchParams({ source, path, id })
          const key = identity.toString()
          let history = histories.get(key)
          if (!history) {
            history = registeredRuleSetVersions(identity, signal).catch(
              (error) => {
                if (
                  error instanceof ApiError &&
                  error.code === 'rule_set_not_found'
                ) {
                  return []
                }
                throw error
              },
            )
            histories.set(key, history)
          }
          const registration = (await history).find(
            (set) => set.version === binding.version,
          )
          return { binding, registration }
        }),
      ),
      // The run stands without its requirements; the verdict then says they are unknown.
      repositoryPolicy(attestation.repository, signal).catch(
        (error: unknown) => {
          if (!(error instanceof ApiError) || error.code === 'unauthorized') {
            throw error
          }
        },
      ),
    ])
    return { attestation, sets, policy: policy ?? undefined }
  }

  protected override heading(detail?: Detail) {
    if (!detail) {
      return 'Run'
    }
    const { attestation } = detail
    const checkpoint =
      attestation.execution_points.join(', ') || 'no checkpoint'
    const variant = attestation.context ? ` · ${attestation.context}` : ''
    return `Run of ${runMoment(new Date(attestation.received_at))} · ${checkpoint}${variant}`
  }

  protected override breadcrumb(detail?: Detail) {
    if (!detail) {
      return nothing
    }
    const { repository, commit } = detail.attestation
    return html`<pb-breadcrumb .crumbs=${[
      ...repositoryCrumbs(repository),
      ...(commit
        ? [{ label: commit.slice(0, 7), href: commitPath(repository, commit) }]
        : []),
      { label: 'Run' },
    ]}></pb-breadcrumb>`
  }

  protected override content(detail?: Detail) {
    if (!detail) {
      return html``
    }
    const { attestation } = detail
    return html`
      <p id="verdict" class="verdict">${resultSentence(attestation)} ${decisionSentence(detail)}</p>
      ${trustLine({
        sender: attestation.sender,
        authMethod: attestation.auth_method,
        agent: attestation.agent,
        verified: attestation.results.filter(
          ({ verification }) => verification.status === 'verified',
        ).length,
        results: attestation.results.length,
      })}
      ${this.results(detail)}
      ${this.output(attestation)}
      ${this.record(attestation)}
    `
  }

  private results(detail: Detail) {
    const { setGroups, local, unassigned } = resultGroups(detail)
    const open = setGroups.filter((group) => !group.passedInFull)
    const passed = setGroups.filter((group) => group.passedInFull)
    const outside = [
      { key: 'local', heading: 'Local rules', rows: local },
      { key: 'unassigned', heading: 'Unassigned', rows: unassigned },
    ].filter(({ rows }) => rows.length > 0)
    return html`${unverifiedNotice(setGroups)}<section aria-labelledby="results">
      <h2 id="results">Results by Rule Set</h2>
      ${
        open.length > 0
          ? html`<pb-data-table label="Rule Sets not passed in full" name="run-results" row-header-column="0"
              .columns=${runResultColumns} .groups=${open.map((group) => ({
                key: group.key,
                heading: html`${setLink(group)} · Not passed in full`,
                rows: group.rows,
              }))}></pb-data-table>`
          : nothing
      }
      ${
        passed.length > 0
          ? html`<ul class="passed">${passed.map(
              (group) => html`<li><details>
                <summary>${versionedMarkup(setName(group), group.binding.version)} · Passed in full ·
                  ${group.rows.length} ${group.rows.length === 1 ? 'rule' : 'rules'}</summary>
                <p>${setLink(group)}</p>
                <pb-data-table label=${`${setName(group)} ${group.binding.version}`} name="run-results" row-header-column="0"
                  .columns=${runResultColumns} .rows=${group.rows}></pb-data-table>
              </details></li>`,
            )}</ul>`
          : nothing
      }
      ${
        outside.length > 0
          ? html`<p>Local rules are defined in the repository itself and unassigned results name
              no Rule Set; neither counts for a requirement.</p>
            <pb-data-table label="Results outside a Rule Set" name="run-results" row-header-column="0"
              .columns=${runResultColumns} .groups=${outside}></pb-data-table>`
          : nothing
      }
    </section>`
  }

  private output({ repository, commit, ci_run_url }: Attestation) {
    const checks = commit && commitUrl(repository, commit)
    let where = html`Read the output where the run took place: its CI job or the developer's terminal.`
    if (ci_run_url) {
      where = html`Read the output in its <a href=${ci_run_url} target="_blank" rel="noopener noreferrer">CI
        log<span class="assistive"> (opens in a new tab)</span></a>.`
    } else if (checks) {
      where = html`Read the output in <a href=${`${checks}/checks`} target="_blank" rel="noopener noreferrer">the checks
        of the commit on GitHub<span class="assistive"> (opens in a new tab)</span></a>.`
    }
    return html`<section aria-labelledby="output">
      <h2 id="output">Output</h2>
      <p>The cockpit holds the result of each rule, not its output. ${where}</p>
    </section>`
  }

  private record(attestation: Attestation) {
    const items = [
      {
        term: 'Attestation ID',
        description: html`<code>${attestation.id}</code>`,
      },
      {
        term: 'Received',
        description: html`<pb-relative-time .value=${attestation.received_at}></pb-relative-time>`,
      },
      ...(attestation.commit
        ? [
            {
              term: 'Commit',
              description: html`<pb-commit-link full .repository=${attestation.repository}
                .commit=${attestation.commit}></pb-commit-link>`,
            },
          ]
        : []),
      ...(attestation.linked_commit
        ? [
            {
              term: "Commit linked by the sender's local hook",
              description: html`<pb-commit-link full .repository=${attestation.repository}
                .commit=${attestation.linked_commit}></pb-commit-link>`,
            },
          ]
        : []),
      {
        term: 'Repository',
        description: repositoryReference(attestation.repository),
      },
    ]
    return html`<section aria-labelledby="record">
      <h2 id="record">Record</h2>
      <pb-fact-strip .items=${items}></pb-fact-strip>
    </section>`
  }
}

customElements.define('pb-attestation', DetailView)
