import { html } from 'lit'
import type { RegisteredRule } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import { versionedName } from '../components/pb-rule-set-chip'
import { compareVersions } from '../version-order'
import { rulePath } from './router'
import { scoped } from '../scope'

type ShownRule = Pick<
  RegisteredRule,
  'id' | 'name' | 'version' | 'kind' | 'owner' | 'description'
>
type RuleRow = DataTableRow & { shown: ShownRule }

const ruleColumn: DataTableColumn<RuleRow> = {
  label: 'Rule',
  part: 'rule-name',
  share: 30,
  overflow: 'wrap',
  compare: (a, b) =>
    (a.shown.name || a.shown.id).localeCompare(b.shown.name || b.shown.id) ||
    compareVersions(a.shown.version, b.shown.version),
}
const ownerColumn: DataTableColumn<RuleRow> = {
  label: 'Owner',
  part: 'rule-owner',
  share: 20,
  overflow: 'wrap',
  compare: (a, b) => (a.shown.owner ?? '').localeCompare(b.shown.owner ?? ''),
}
const descriptionColumn: DataTableColumn<RuleRow> = {
  label: 'Description',
  part: 'rule-description',
  share: 50,
  overflow: 'wrap',
  compare: (a, b) =>
    (a.shown.description ?? '').localeCompare(b.shown.description ?? ''),
}
const kindColumn: DataTableColumn<RuleRow> = {
  label: 'Kind',
  share: 9,
  compare: (a, b) => a.shown.kind.localeCompare(b.shown.kind),
}
export type LocalRuleRow = RuleRow

/** The linked "Name · version" of a rule version. */
export function ruleLink(shown: ShownRule, href: string) {
  return html`<a data-route href=${scoped(href)}>${versionedName(shown.name || shown.id, shown.version)}</a>`
}

export const localRuleColumns: readonly DataTableColumn<LocalRuleRow>[] = [
  { ...ruleColumn, share: 32 },
  { ...kindColumn, share: 10 },
  { ...descriptionColumn, share: 58 },
]

export function localRuleRow(rule: RegisteredRule): LocalRuleRow {
  const href = rulePath(rule)
  return {
    key: href,
    shown: rule,
    cells: [
      ruleLink(rule, href),
      html`<pb-badge tone=${rule.kind}>${rule.kind}</pb-badge>`,
      rule.description ?? '',
    ],
  }
}

export type RegistryRuleRow = RuleRow & { setNames: string }
export type MemberRuleRow = RuleRow & { role: string }

export const registryRuleColumns: readonly DataTableColumn<RegistryRuleRow>[] =
  [
    { ...ruleColumn, share: 25 },
    kindColumn,
    { ...ownerColumn, share: 15 },
    { ...descriptionColumn, share: 26 },
    {
      label: 'Rule Sets',
      share: 25,
      overflow: 'wrap',
      filterKey: 'set',
      compare: (a, b) => a.setNames.localeCompare(b.setNames),
    },
  ]

/** The rule columns of the Rules view, with the role in place of the Rule Sets. */
export const memberRuleColumns: readonly DataTableColumn<MemberRuleRow>[] = [
  { ...ruleColumn, share: 25 },
  kindColumn,
  { ...ownerColumn, share: 15 },
  { ...descriptionColumn, share: 26 },
  {
    label: 'Role',
    part: 'member-role',
    share: 25,
    overflow: 'wrap',
    compare: (a, b) => a.role.localeCompare(b.role),
  },
]
