import { html, nothing } from 'lit'
import { live } from 'lit/directives/live.js'
import type {
  RegisteredRuleSetVersion,
  RegisteredVersion,
  RuleIdentity,
} from '../api/client'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-commit-link'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-widget'
import { counted, wrappingVersionedMarkup } from '../line-breaks'
import { compareText } from '../repository-health'
import { scoped } from '../scope'
import { compareVersions } from '../version-order'
import { fold } from './fold'
import { rulePath, ruleSetPath } from './router'
import { dayOf } from '../time-zone'

/** The fragment under which the block is linked. */
const changesFragment = 'changes-since'
const foldId = 'changes'

/** The comparison of the version needed with the version in use, only where both are registered. */
export function changesPath(
  identity: RuleIdentity,
  registered: readonly string[] | undefined,
  used: string | null | undefined,
  needed: string,
) {
  const find = (wanted: string) =>
    registered?.find((version) => compareVersions(version, wanted) === 0)
  const older = used ? find(used) : undefined
  const newer = find(needed)
  if (!(older && newer) || compareVersions(older, newer) >= 0) {
    return
  }
  return `${ruleSetPath(identity, newer)}&${new URLSearchParams({ compare: older })}#${changesFragment}`
}

type Member = RegisteredRuleSetVersion['members'][number]

const kinds = {
  added: 'Added',
  removed: 'Removed',
  renewed: 'New version',
  changed: 'Changed',
}

interface Difference {
  kind: keyof typeof kinds
  /** The member of the newer version, for a removed one that of the older. */
  member: Member
  details: string[]
}

const memberKey = ({ source, path, id }: RuleIdentity) =>
  JSON.stringify([source, path, id])

const pointName = (point: string) => (point === 'check' ? 'CI' : point)

/** A field the older or the newer registration lacks is unknown and no change. */
function pointDetails(older: Member, newer: Member) {
  const before = older.execution_points
  const after = newer.execution_points
  if (!(before && after)) {
    return []
  }
  return [
    ...after
      .filter((point) => !before.includes(point))
      .map((point) => `now also at ${pointName(point)}`),
    ...before
      .filter((point) => !after.includes(point))
      .map((point) => `no longer at ${pointName(point)}`),
  ]
}

const scheme = (digest: string) => digest.slice(0, digest.indexOf(':'))

function memberDifference(
  older: Member,
  newer: Member,
): Difference | undefined {
  const renewed = compareVersions(older.version, newer.version) !== 0
  const details = renewed ? [`${older.version} → ${newer.version}`] : []
  if (older.enabled !== newer.enabled) {
    details.push(newer.enabled ? 'now enabled' : 'now disabled')
  }
  details.push(...pointDetails(older, newer))
  if (
    !renewed &&
    older.digest !== newer.digest &&
    scheme(older.digest) === scheme(newer.digest)
  ) {
    details.push('content differs with the same version')
  }
  return details.length > 0
    ? { kind: renewed ? 'renewed' : 'changed', member: newer, details }
    : undefined
}

/** Every difference between the members of two versions, ordered by kind, then rule. */
function differences(
  older: RegisteredRuleSetVersion,
  newer: RegisteredRuleSetVersion,
): Difference[] {
  const before = new Map(older.members.map((m) => [memberKey(m), m]))
  const after = new Set(newer.members.map(memberKey))
  const found: Difference[] = [
    ...newer.members.flatMap((member): Difference[] => {
      const known = before.get(memberKey(member))
      if (!known) {
        return [{ kind: 'added', member, details: [] }]
      }
      const difference = memberDifference(known, member)
      return difference ? [difference] : []
    }),
    ...older.members
      .filter((member) => !after.has(memberKey(member)))
      .map((member): Difference => ({ kind: 'removed', member, details: [] })),
  ]
  const order = Object.keys(kinds)
  return found.sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      compareText(a.member.id, b.member.id),
  )
}

function summary(found: readonly Difference[]) {
  const parts = (
    [
      ['added', 'added'],
      ['removed', 'removed'],
      ['renewed', 'in a new version'],
      ['changed', 'changed'],
    ] as const
  ).flatMap(([kind, words]) => {
    const count = found.filter((entry) => entry.kind === kind).length
    return count > 0 ? [{ count, words }] : []
  })
  return `${parts
    .map(({ count, words }, index) =>
      index === 0
        ? `${counted(count, count === 1 ? 'rule' : 'rules')} ${words}`
        : `${count} ${words}`,
    )
    .join(', ')}`
}

const columns: DataTableColumn[] = [
  { key: 'rule', label: 'Rule', share: 40, overflow: 'wrap' },
  { key: 'change', label: 'Change', share: 20, overflow: 'wrap' },
  { key: 'details', label: 'Details', share: 40, overflow: 'wrap' },
]

function rows(
  found: readonly Difference[],
  rules: ReadonlyMap<string, readonly RegisteredVersion[]>,
): DataTableRow[] {
  return found.map(({ kind, member, details }) => {
    const known = rules
      .get(memberKey(member))
      ?.find((rule) => rule.version === member.version)
    return {
      key: memberKey(member),
      cells: [
        html`<a data-route href=${scoped(rulePath(member, member.version))}>${wrappingVersionedMarkup(known?.name || member.id, member.version)}</a>`,
        kinds[kind],
        details.join(', '),
      ],
    }
  })
}

function registration(version: RegisteredRuleSetVersion) {
  return html`<li>Version ${version.version}: registered on
    ${dateMarkup(dayOf(version.registered_at))} from commit
    <pb-commit-link github-only .repository=${version.source}
      .commit=${version.commit}></pb-commit-link></li>`
}

/** Changes since an earlier version: what differs between the members of two registered versions. */
export function changesBlock(
  host: HTMLElement,
  versions: readonly RegisteredRuleSetVersion[],
  selected: RegisteredRuleSetVersion,
  compare: { requested: string | null; open: boolean },
  rules: ReadonlyMap<string, readonly RegisteredVersion[]>,
) {
  if (versions.length < 2) {
    return nothing
  }
  const earlier = versions
    .filter(({ version }) => compareVersions(version, selected.version) < 0)
    .sort((a, b) => compareVersions(b.version, a.version))
  const older =
    earlier.find(({ version }) => version === compare.requested) ?? earlier[0]
  if (!older) {
    return fold(
      foldId,
      'Changes since an earlier version',
      `none before ${selected.version}`,
      html`<pb-widget id=${changesFragment} heading="Changes since an earlier version">
        <p>Version ${selected.version} is the oldest registered version.</p>
      </pb-widget>`,
    )
  }
  const found = differences(older, selected)
  const choose = (event: Event) => {
    const { value } = event.currentTarget as HTMLSelectElement
    host.dispatchEvent(
      new CustomEvent('compare-change', {
        detail: value === earlier[0]?.version ? null : value,
      }),
    )
  }
  const block = html`<pb-widget id=${changesFragment} heading="Changes since an earlier version">
    <label slot="metadata">Compare with
      <select @change=${choose}>${earlier.map(
        (version) =>
          html`<option value=${version.version} .selected=${live(version === older)}>${version.version}</option>`,
      )}</select>
    </label>
    <p>${found.length > 0 ? `${summary(found)}.` : 'The members are the same.'}</p>
    ${
      found.length > 0
        ? html`<pb-data-table label="Changes since an earlier version" hide-caption name="rule-set-changes"
            .columns=${columns} .rows=${rows(found, rules)} row-header-column="0"></pb-data-table>`
        : nothing
    }
    <ul class="registrations muted">${registration(selected)}${registration(older)}</ul>
  </pb-widget>`
  return fold(
    foldId,
    `Changes since ${older.version}`,
    found.length > 0 ? summary(found) : 'none',
    block,
    compare.open,
  )
}
