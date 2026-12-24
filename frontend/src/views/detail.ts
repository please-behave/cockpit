import {
  type CSSResult,
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit'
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
import { outcomeLabel } from '../components/pb-status-pill'
import '../components/pb-tooltip'
import {
  repositoryReference,
  repositoryReferenceStyles,
} from '../components/repository-reference'
import { KeyedRead } from '../keyed-read'
import { versionedMarkup } from '../line-breaks'
import { reportedCheckpoints } from '../reported-attestation'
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
import {
  lastPassLine,
  type LastPasses,
  passLimit,
  readLastPasses,
  rulesNotPassed,
} from './last-passes'
import { localCommand } from './local-command'
import {
  countingMembers,
  notTriggered,
  notTriggeredList,
} from './not-triggered'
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

const heldBack: readonly Result['status'][] = ['FAIL', 'ERROR', 'WARN']

/**
 * A Rule Set passed in full when no result of it failed, could not run or warned, and every member that
 * counts has a verified pass in the run or was not triggered.
 */
function passedInFull(
  registration: RegisteredRuleSetVersion | undefined,
  rows: readonly ResultRow[],
  attestation: Attestation,
) {
  if (!registration) {
    return rows.length > 0 && rows.every(({ result }) => passedVerified(result))
  }
  if (rows.some(({ result }) => heldBack.includes(result.status))) {
    return false
  }
  const waiting = new Set(notTriggered(registration, attestation))
  return countingMembers(registration, attestation).every(
    (member) =>
      waiting.has(member) ||
      attestation.results.some(
        (result) =>
          result.rule !== undefined &&
          versionKey(result.rule) === versionKey(member) &&
          passedVerified(result),
      ),
  )
}

/** Groups the results by Rule Set; `note` adds a line under the name of a rule. */
function resultGroups(
  { attestation, sets }: Detail,
  note: (result: Result) => TemplateResult | typeof nothing,
) {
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
    const { cells, ...rest } = runResultRow(result, index)
    const [name = '', ...others] = cells
    const row = { ...rest, cells: [html`${name}${note(result)}`, ...others] }
    for (const rows of memberships ?? [fallback]) {
      rows.push(row)
    }
  })
  const setGroups: SetGroup[] = groups.map((group) => ({
    ...group,
    key: versionKey(group.binding),
    passedInFull: passedInFull(group.registration, group.rows, attestation),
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
      ? '1 result is unverified and does not count for a requirement.'
      : `${results.length} results are unverified and do not count for a requirement.`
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

/** The result of a run with its numbers: "Failed: 1 of 9 rules failed, 1 could not run." */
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
  const notRun = results.filter(({ status }) => status === 'NOT_RUN').length
  // A rule that did not run is no flaw, so it does not lead the sentence.
  if (parts.length === 1 && notRun > 0) {
    return `${label}: ${total - notRun} of ${total} rules passed, ${notRun} did not run.`
  }
  const [[first, firstVerb], ...rest] = parts as [
    (typeof parts)[number],
    ...(typeof parts)[number][],
  ]
  return `${label}: ${[
    `${first} of ${total} ${rules} ${firstVerb}`,
    ...rest.map(([count, verb]) => `${count} ${verb}`),
  ].join(', ')}.`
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
  if (!policy) {
    return html`Whether it decides a requirement is unknown: the requirements could not be read.`
  }
  const deciding = policy.latest_check
  if (deciding?.id !== attestation.id) {
    if (!deciding || !points.includes(ciCheckpoint)) {
      return html`It decides no requirement.`
    }
    return html`It decides no requirement; the requirements rest on
      <a data-route href=${scoped(runPath(deciding.id))}>the latest CI run</a>.`
  }
  const required = policy.sets.filter((entry) => entry.minimum !== null)
  if (required.length === 0) {
    return html`It is the latest CI run, and no policy requires a Rule Set.`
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
  return html`It decides ${listed}.`
}

/** The command that repeats a run that did not pass; none where one line cannot say it exactly. */
function repeatCommand({ execution_points, overall, results }: Attestation) {
  const [checkpoint, ...others] = execution_points
  if (overall === 'PASS' || checkpoint === undefined || others.length > 0) {
    return
  }
  const isReview = ({ kind }: Result) => kind === 'review'
  const notPassed = rulesNotPassed({ results })
  if (notPassed.length === 0) {
    return
  }
  const beside = results.some(isReview) ? 'beside' : 'none'
  return localCommand(checkpoint, notPassed.some(isReview) ? 'asked' : beside)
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
  private attestation: Attestation | undefined
  private readonly passes = new KeyedRead<LastPasses>(this)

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
    this.attestation = attestation
    return { attestation, sets, policy: policy ?? undefined }
  }

  /** Reads the last passes once the run is read, so that the page does not wait for them. */
  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    const { attestation } = this
    this.passes.follow(
      attestation && rulesNotPassed(attestation).length > 0
        ? attestation.id
        : undefined,
      (signal) =>
        attestation ? readLastPasses(attestation, signal) : Promise.reject(),
    )
  }

  protected override heading(detail?: Detail) {
    if (!detail) {
      return 'Run'
    }
    const { attestation } = detail
    const checkpoint = reportedCheckpoints(attestation)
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
      ${this.output(attestation)}
      ${this.results(detail)}
      ${this.record(attestation)}
    `
  }

  private results(detail: Detail) {
    const { attestation } = detail
    const passes = this.passes.state
    const { setGroups, local, unassigned } = resultGroups(detail, (result) =>
      lastPassLine(result, attestation, passes),
    )
    const notPassed = rulesNotPassed(attestation).length
    const open = setGroups.filter((group) => !group.passedInFull)
    const passed = setGroups.filter((group) => group.passedInFull)
    const outside = [
      { key: 'local', heading: 'Local rules', rows: local },
      { key: 'unassigned', heading: 'Unassigned', rows: unassigned },
    ].filter(({ rows }) => rows.length > 0)
    return html`${unverifiedNotice(setGroups)}<section aria-labelledby="results">
      <h2 id="results">Results by Rule Set</h2>
      ${passes.kind === 'failed' ? html`<p>When the failed rules last passed could not be read.</p>` : nothing}
      ${notPassed > passLimit ? html`<p>The last pass is shown for ${passLimit} of ${notPassed} rules that did not pass.</p>` : nothing}
      ${
        open.length > 0
          ? html`<pb-data-table label="Rule Sets not passed in full" name="run-results" hide-caption row-header-column="0"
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
      ${notTriggeredList(
        setGroups.map((group) => ({
          name: versionedMarkup(setName(group), group.binding.version),
          members: notTriggered(group.registration, attestation),
        })),
      )}
      ${
        outside.length > 0
          ? html`<p>These results do not count for a requirement.</p>
            <pb-data-table label="Results outside a Rule Set" name="run-results" row-header-column="0"
              .columns=${runResultColumns} .groups=${outside}></pb-data-table>`
          : nothing
      }
    </section>`
  }

  /** Where to read what the rules wrote, which the ledger does not receive. */
  private output(attestation: Attestation) {
    const { repository, commit, ci_run_url } = attestation
    const command = repeatCommand(attestation)
    const checks = commit && commitUrl(repository, commit)
    const external = (href: string, label: string) =>
      html`<a href=${href} target="_blank" rel="noopener noreferrer">${label}<span
        class="assistive"> (opens in a new tab)</span></a>`
    let where: TemplateResult | string =
      "in the CI job or the developer's terminal, not in the cockpit"
    if (ci_run_url) {
      where = external(ci_run_url, 'CI log')
    } else if (checks) {
      where = external(`${checks}/checks`, 'checks of the commit on GitHub')
    }
    return html`<p id="output">Output: ${where}</p>${
      command
        ? html`<p id="run-locally">Run it locally: <code>${command}</code></p>`
        : nothing
    }`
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
