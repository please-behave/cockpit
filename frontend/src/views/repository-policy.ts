import { html, nothing } from 'lit'
import type { RequiredSet } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import type { SectionLink } from '../components/pb-section'
import '../components/pb-data-table'
import { keepTogether } from '../line-breaks'
import { outcomeLabels, sourceLink } from './policy-source'
import { ruleSetPath } from './router'

const requiredColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 16, overflow: 'wrap' },
  { label: 'Minimum', share: 9 },
  { label: 'In force since', share: 13 },
  { label: 'Source', share: 26, overflow: 'wrap' },
  { label: 'Bound', share: 9 },
  { label: 'Outcome', share: 27, overflow: 'wrap' },
]

const stageColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 40, overflow: 'wrap' },
  { label: 'From', share: 20 },
  { label: 'Minimum', share: 20 },
  { label: 'Ready', share: 20 },
]

const setKey = ({ source, path, id }: RequiredSet['set']) =>
  JSON.stringify([source, path, id])

function setLink(set: RequiredSet['set']) {
  return html`<a data-route href=${ruleSetPath(set)}>${set.id}</a>`
}

function outcomeCell(entry: RequiredSet) {
  const { waiver } = entry
  if (waiver !== null) {
    return keepTogether(
      `${outcomeLabels.waived}: ${waiver.reason}. Expires ${waiver.expires}, ${waiver.ready ? 'ready' : 'not ready'} for the stage then in force`,
    )
  }
  if (entry.outcome === null) {
    return 'Not yet in force'
  }
  const members = entry.non_passing_members.map(
    ({ id, version, status }) => `${id} ${version} ${status}`,
  )
  return members.length > 0
    ? keepTogether(`${outcomeLabels[entry.outcome]}: ${members.join(', ')}`)
    : outcomeLabels[entry.outcome]
}

function requiredRow(entry: RequiredSet) {
  const { minimum } = entry
  return {
    key: setKey(entry.set),
    cells: [
      setLink(entry.set),
      minimum?.version ?? '',
      minimum?.date ?? '',
      minimum
        ? html`${sourceLink(minimum.policy)} · ${keepTogether(`version ${minimum.policy.version}`)}`
        : '',
      entry.bound_version ?? '',
      outcomeCell(entry),
    ] as const,
  }
}

function stageRows(sets: RequiredSet[]) {
  return sets.flatMap((entry) =>
    entry.announced.map((stage) => ({
      key: JSON.stringify([setKey(entry.set), stage.date]),
      cells: [
        setLink(entry.set),
        stage.date,
        stage.minimum_version,
        stage.ready ? 'Ready' : 'Not ready',
      ] as const,
    })),
  )
}

function policiesLink(link?: SectionLink) {
  return link
    ? html`<p class="see-all"><a data-route href=${link.href}>${link.label}</a></p>`
    : nothing
}

export function policySection(sets: RequiredSet[], link?: SectionLink) {
  if (sets.length === 0) {
    return html`<p class="muted">No policy applies to this repository.</p>${policiesLink(link)}`
  }
  const stages = stageRows(sets)
  const inForce = sets.filter((entry) => entry.minimum !== null)
  return html`${
    inForce.length > 0
      ? html`<pb-data-table label="Required Rule Sets" name="required-rule-sets"
        .columns=${requiredColumns} .rows=${inForce.map(requiredRow)}
        row-header-column="0"></pb-data-table>`
      : html`<p class="muted">No Rule Set is required yet.</p>`
  }
    ${
      stages.length > 0
        ? html`<h3>Announced stages</h3>
        <pb-data-table label="Announced stages" name="announced-stages"
        .columns=${stageColumns} .rows=${stages}
        row-header-column="0"></pb-data-table>`
        : nothing
    }${policiesLink(link)}`
}
