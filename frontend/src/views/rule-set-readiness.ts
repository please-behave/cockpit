import { html, nothing } from 'lit'
import {
  type NonPassingMember,
  repositoryOverview,
  type RuleSetCompliance,
} from '../api/client'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-widget'
import { repositoryReference } from '../components/repository-reference'
import { showAll } from '../components/show-all'
import type { ReadState } from '../keyed-read'
import { wrappingVersionedMarkup } from '../line-breaks'
import { compareText } from '../repository-health'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { policyRepository } from './policy-source'
import type { SetRequirement } from './rule-set-requirement'
import { rulePath } from './router'

/** The fragment under which the block is linked. */
export const notReadyFragment = 'who-is-not-ready'

/** Each group shows at most this many repositories before "Show all N". */
const shownRepositories = 10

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
  sentence: string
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
): { key: string; name: string; rule?: NonPassingMember; sentence: string }[] {
  const enough = bindings.filter(
    ({ version }) => compareVersions(version, minimum) >= 0,
  )
  if (enough.some(({ registered, complete }) => registered && complete)) {
    return []
  }
  const needs = `needs ${minimum}\u00a0or newer`
  const newest = bindings
    .map(({ version }) => version)
    .sort(compareVersions)
    .at(-1)
  if (newest === undefined) {
    return [
      {
        key: 'missing',
        name: 'Not adopted',
        sentence: `Not adopted, ${needs}`,
      },
    ]
  }
  if (enough.length === 0) {
    return [
      {
        key: 'outdated',
        name: 'Version too old',
        sentence: `Uses ${newest}, ${needs}`,
      },
    ]
  }
  const known = enough
    .filter((binding) => binding.registered)
    .sort((a, b) => compareVersions(b.version, a.version))[0]
  if (!known || known.non_passing_members.length === 0) {
    return [
      {
        key: 'unregistered',
        name: 'Version not registered',
        sentence: `Uses ${newest}, which is not registered`,
      },
    ]
  }
  return known.non_passing_members.map((rule) => ({
    key: JSON.stringify([rule.source, rule.path, rule.id, rule.version]),
    name: `Held by ${rule.id} · ${rule.version}`,
    rule,
    sentence: `Uses ${known.version}, held by ${rule.id} · ${rule.version}`,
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
    for (const { sentence, ...reason } of reasonsOf(own, minimum)) {
      held.add(repository)
      const group = groups.get(reason.key) ?? { ...reason, holders: [] }
      // A rule can block with several results; the repository is listed under it once.
      if (!group.holders.some((holder) => holder.repository === repository)) {
        group.holders.push({ repository, sentence })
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

function groupMarkup({ name, rule, holders }: Group) {
  const heading = rule
    ? html`Held by <a data-route href=${scoped(rulePath(rule, rule.version))}>${wrappingVersionedMarkup(rule.id, rule.version)}</a>`
    : name
  return html`<div class="hold">
    <h4>${heading} <span class="muted">${holders.length}</span></h4>
    ${showAll(
      holders
        .toSorted((a, b) => compareText(a.repository, b.repository))
        .map(
          ({ repository, sentence }) =>
            html`${repositoryReference(repository)} <span class="muted">${sentence}</span>`,
        ),
      shownRepositories,
    )}
  </div>`
}

function stageMarkup(
  { requirement, repositories }: Stage,
  bindings: readonly RuleSetCompliance[],
  several: boolean,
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
    ${groups.length > 0 ? html`<div class="holds">${groups.map(groupMarkup)}</div>` : nothing}
  </section>`
}

/** Who is not ready: per announced stage the repositories that are not, absent without a stage. */
export function notReadyBlock(
  requirements: ReadState<SetRequirement[]>,
  stages: ReadState<Stage[]>,
  bindings: readonly RuleSetCompliance[],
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
  return html`<pb-widget id=${notReadyFragment} heading="Who is not ready">
    ${
      stages.kind === 'loaded'
        ? html`${stages.value.map((stage) => stageMarkup(stage, bindings, several))}
          <p class="muted">A repository held by several rules is listed under each of them.</p>`
        : html`<p class="muted">${
            stages.kind === 'failed'
              ? 'The repositories of the announced stages could not be read.'
              : 'Loading…'
          }</p>`
    }
  </pb-widget>`
}
