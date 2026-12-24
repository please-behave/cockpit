import { html, nothing } from 'lit'
import {
  type NonPassingMember,
  repositoryOverview,
  type RuleSetCompliance,
} from '../api/client'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import type { ReadState } from '../keyed-read'
import { wrappingVersionedMarkup } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { compareText } from '../repository-health'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { policyRepository } from './policy-source'
import type { SetRequirement } from './rule-set-requirement'
import { rulePath } from './router'

/** The fragment under which the block is linked. */
export const notReadyFragment = 'who-is-not-ready'

type Announced = SetRequirement & {
  next: NonNullable<SetRequirement['assignment']['next']>
}

/** One announced stage with the repositories of its assignment. */
export interface Stage {
  requirement: Announced
  repositories: string[]
}

const announcedOf = (requirements: readonly SetRequirement[]): Announced[] =>
  requirements
    .flatMap((requirement) =>
      requirement.assignment.next
        ? [{ ...requirement, next: requirement.assignment.next }]
        : [],
    )
    .sort(
      (a, b) =>
        a.next.date.localeCompare(b.next.date) ||
        compareVersions(a.next.minimum_version, b.next.minimum_version),
    )

/** Reads the repositories of the assignment of every announced stage, the earliest stage first. */
export function readStages(
  requirements: readonly SetRequirement[],
  signal: AbortSignal,
): Promise<Stage[]> {
  return Promise.all(
    announcedOf(requirements).map(async (requirement) => {
      const { policy, assignment } = requirement
      const { repositories } = await repositoryOverview(signal, {
        assignment: { policy, position: assignment.position },
      })
      return {
        requirement,
        repositories: repositories
          .filter(({ archived }) => !archived)
          .map(({ repository }) => repository),
      }
    }),
  )
}

interface Holder {
  repository: string
  /** The version its latest CI run uses; absent where it uses none. */
  uses: string | undefined
}

interface Group {
  key: string
  name: string
  rule?: NonPassingMember
  holders: Holder[]
}

/** Why a repository is not ready for a minimum version; no reason for a ready one. */
function reasonsOf(
  bindings: readonly RuleSetCompliance[],
  minimum: string,
): { key: string; name: string; rule?: NonPassingMember; uses?: string }[] {
  const enough = bindings.filter(
    ({ version }) => compareVersions(version, minimum) >= 0,
  )
  if (enough.some(({ registered, complete }) => registered && complete)) {
    return []
  }
  const newest = bindings
    .map(({ version }) => version)
    .sort(compareVersions)
    .at(-1)
  if (newest === undefined) {
    return [{ key: 'missing', name: 'Not adopted' }]
  }
  if (enough.length === 0) {
    return [{ key: 'outdated', name: 'Version too old', uses: newest }]
  }
  const known = enough
    .filter((binding) => binding.registered)
    .sort((a, b) => compareVersions(b.version, a.version))[0]
  if (!known || known.non_passing_members.length === 0) {
    return [
      {
        key: 'unregistered',
        name: 'Version not registered',
        uses: newest,
      },
    ]
  }
  return known.non_passing_members.map((rule) => ({
    key: JSON.stringify([rule.source, rule.path, rule.id, rule.version]),
    name: `Held by ${rule.id} · ${rule.version}`,
    rule,
    uses: known.version,
  }))
}

/** The repositories that are not ready, grouped by what holds them back, the largest group first. */
function groupsOf(
  repositories: readonly string[],
  bindings: readonly RuleSetCompliance[],
  minimum: string,
) {
  const groups = new Map<string, Group>()
  const held = new Set<string>()
  for (const repository of repositories) {
    const own = bindings.filter(
      (binding) =>
        binding.repository.toLowerCase() === repository.toLowerCase(),
    )
    for (const { uses, ...reason } of reasonsOf(own, minimum)) {
      held.add(repository)
      const group = groups.get(reason.key) ?? { ...reason, holders: [] }
      // A rule can block with several results; the repository is listed under it once.
      if (!group.holders.some((holder) => holder.repository === repository)) {
        group.holders.push({ repository, uses })
      }
      groups.set(reason.key, group)
    }
  }
  return {
    notReady: held.size,
    groups: [...groups.values()].sort(
      (a, b) =>
        b.holders.length - a.holders.length || compareText(a.name, b.name),
    ),
  }
}

/** A reason with its repositories in rows beside it; a version all of them use is stated once. */
function groupMarkup(
  { name, rule, holders }: Group,
  list: string,
  open: OpenLists,
) {
  const [first] = holders
  const shared =
    holders.length > 1 && holders.every(({ uses }) => uses === first?.uses)
  const heading = rule
    ? html`Held by <a data-route href=${scoped(rulePath(rule, rule.version))}>${wrappingVersionedMarkup(rule.id, rule.version)}</a>`
    : name
  return html`<div class="hold">
    <h4>${heading} <span class="muted">${holders.length}${shared && first?.uses ? ` · all use ${first.uses}` : nothing}</span></h4>
    <ul>${holders
      .toSorted((a, b) => compareText(a.repository, b.repository))
      .slice(0, open.rowsOf(list, holders.length))
      .map(
        ({ repository, uses }) =>
          html`<li>${repositoryReference(repository)}${uses && !shared ? html` <span class="muted">uses ${uses}</span>` : nothing}</li>`,
      )}</ul>
    ${open.button(list, holders.length, 'repositories')}
  </div>`
}

function stageMarkup(
  { requirement, repositories }: Stage,
  bindings: readonly RuleSetCompliance[],
  several: boolean,
  open: OpenLists,
) {
  const { next, policy } = requirement
  const { notReady, groups } = groupsOf(
    repositories,
    bindings,
    next.minimum_version,
  )
  const differs =
    notReady !== next.not_ready || repositories.length - notReady !== next.ready
  return html`<section class="stage">
    <h3>Version ${next.minimum_version} from ${dateMarkup(next.date)} · ${next.ready} ready · ${next.not_ready} not ready</h3>
    ${several ? html`<p class="muted">${policyRepository(policy)}</p>` : nothing}
    ${
      differs
        ? html`<p class="muted out-of-date">The list may be out of date: it does not add up to these numbers.</p>`
        : nothing
    }
    ${groups.length > 0 ? html`<div class="holds">${groups.map((group, index) => groupMarkup(group, `not-ready-${next.date}-${index}`, open))}</div>` : nothing}
  </section>`
}

/** Coming up: per announced stage the repositories that are not, absent without a stage. */
export function notReadyBlock(
  requirements: ReadState<SetRequirement[]>,
  stages: ReadState<Stage[]>,
  bindings: readonly RuleSetCompliance[],
  open: OpenLists,
) {
  if (
    requirements.kind !== 'loaded' ||
    announcedOf(requirements.value).length === 0
  ) {
    return nothing
  }
  const several =
    stages.kind === 'loaded' &&
    new Set(
      stages.value.map(({ requirement }) =>
        policyRepository(requirement.policy),
      ),
    ).size > 1
  return html`<pb-widget id=${notReadyFragment} heading="Coming up">
    ${
      stages.kind === 'loaded'
        ? stages.value.map((stage) =>
            stageMarkup(stage, bindings, several, open),
          )
        : html`<p class="muted">${
            stages.kind === 'failed'
              ? 'The repositories of the announced stages could not be read.'
              : 'Loading…'
          }</p>`
    }
  </pb-widget>`
}
