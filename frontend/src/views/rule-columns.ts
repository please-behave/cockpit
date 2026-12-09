import type { RegisteredRule } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'

export type RuleRow = DataTableRow & { shown: RegisteredRule }

const ruleColumn: DataTableColumn<RuleRow> = {
  label: 'Rule',
  part: 'rule-name',
  share: 30,
  overflow: 'wrap',
  compare: (a, b) =>
    (a.shown.name || a.shown.id).localeCompare(b.shown.name || b.shown.id) ||
    a.shown.version.localeCompare(b.shown.version, undefined, {
      numeric: true,
    }),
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
export const localColumns: readonly DataTableColumn<RuleRow>[] = [
  ruleColumn,
  ownerColumn,
  descriptionColumn,
]
export const setColumns: readonly DataTableColumn<RuleRow>[] = [
  { ...ruleColumn, share: 40 },
  { ...descriptionColumn, share: 60 },
]
