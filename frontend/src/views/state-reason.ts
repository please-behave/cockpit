import { html, type TemplateResult } from 'lit'
import type {
  NamedRules,
  PolicyReason,
  RepositoryOverviewEntry,
} from '../api/client'
import { counted, versionedMarkup } from '../line-breaks'
import {
  findingOutcomes,
  findings,
  type StateVerdict,
} from '../repository-state'
import { scoped } from '../scope'
import { rulePath } from './router'

type Text = string | TemplateResult

const more = (count: number) =>
  count > 0 ? ` and ${counted(count, 'more')}` : ''

const identityOf = ({
  source,
  path,
  id,
  version,
}: NamedRules['entries'][number]) => JSON.stringify([source, path, id, version])

/** The first rules that did not pass, each linked to its version, then how many more there are. */
function firstRules({ total, entries }: NamedRules, shown: number) {
  // One rule can have several results, which are named once.
  const rules = [
    ...new Map(entries.map((rule) => [identityOf(rule), rule])).values(),
  ]
  const first = rules.slice(0, shown)
  const rest = total - (entries.length - rules.length) - first.length
  return html`${first.map(
    (rule, index) =>
      html`${index > 0 ? ', ' : ''}${
        rule.version
          ? html`<a data-route href=${scoped(rulePath(rule, rule.version))}>${versionedMarkup(rule.id, rule.version)}</a>`
          : rule.id
      }`,
  )}${more(rest)}`
}

/** What is wrong with a Rule Set, with the rules that did not pass where the ledger names them. */
function outcomeText({ outcome, members }: PolicyReason, shown: number): Text {
  const words = findingOutcomes[outcome as keyof typeof findingOutcomes]
  if (!members) {
    return words
  }
  return members.total === 0
    ? `${words}: version not registered`
    : html`${words}: ${firstRules(members, shown)}`
}

/** Every Rule Set that is not met; those with the same outcome and the same rules together. */
function everyFinding(entry: RepositoryOverviewEntry, shown: number) {
  const groups = Map.groupBy(findings(entry), ({ outcome, members }) =>
    JSON.stringify([outcome, members?.total, members?.entries.map(identityOf)]),
  )
  return html`${[...groups.values()].map(
    (reasons, index) =>
      html`${index > 0 ? '; ' : ''}${reasons.map(({ set }) => set.id).join(', ')}: ${outcomeText(reasons[0] as PolicyReason, shown)}`,
  )}`
}

/**
 * The reason of a state with the first rules that did not pass, linked, where the ledger names them;
 * without them the plain sentence. `every` names each Rule Set that is not met instead of the first.
 */
export function stateReason(
  entry: RepositoryOverviewEntry,
  { reason, sentence = '' }: StateVerdict,
  shown: number,
  every = false,
): Text {
  if (reason === 'requirement') {
    if (every) {
      return everyFinding(entry, shown)
    }
    const [first, ...rest] = findings(entry)
    // After the number of further rules, "and 2 more" would not say what is counted.
    return first?.members
      ? html`${first.set.id}: ${outcomeText(first, shown)}${rest.length > 0 ? `; ${counted(rest.length, 'more not met')}` : ''}`
      : sentence
  }
  const failed = entry.latest_check?.failed_rules
  return (reason === 'ci-failed' || reason === 'ci-error') && failed?.total
    ? html`${sentence}: ${firstRules(failed, shown)}`
    : sentence
}
