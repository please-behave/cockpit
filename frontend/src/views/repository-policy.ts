import { html, nothing } from 'lit'
import type { RequiredSet } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import type { SectionLink } from '../components/pb-section'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import { memberVerificationText } from '../components/value-explanations'
import { keepTogether, versioned } from '../line-breaks'
import { outcomeLabels, policyRepositoryLink } from './policy-source'
import { ruleSetPath } from './router'
import { sinceDayMarkup } from './since'
import { scoped } from '../scope'

const requiredColumns: DataTableColumn[] = [
  { label: 'Rule Set', share: 15, overflow: 'wrap' },
  { label: 'Outcome', share: 26, overflow: 'wrap' },
  { label: 'Outcome since', share: 14 },
  { label: 'Bound', share: 6 },
  { label: 'Minimum', share: 8 },
  { label: 'In force since', share: 9 },
  { label: 'Source', share: 22, overflow: 'wrap' },
]

const stageColumns: DataTableColumn[] = [
  { label: 'Stage', share: 82, overflow: 'wrap' },
  { label: 'From', share: 10 },
  { label: 'Ready', share: 8 },
]

const setKey = ({ source, path, id }: RequiredSet['set']) =>
  JSON.stringify([source, path, id])

function setLink(set: RequiredSet['set'], version?: string) {
  return html`<a data-route href=${scoped(ruleSetPath(set))}>${versioned(set.id, version)}</a>`
}

function outcomeCell(entry: RequiredSet) {
  const { waiver } = entry
  if (waiver !== null) {
    return html`${keepTogether(`${outcomeLabels.waived}: ${waiver.reason}. Expires`)} ${dateMarkup(waiver.expires)}${keepTogether(`, ${waiver.ready ? 'ready' : 'not ready'} for the stage then in force`)}`
  }
  if (entry.outcome === null) {
    return 'Not yet in force'
  }
  const members = entry.non_passing_members.map(
    (member) =>
      `${member.id} ${member.version} ${member.status}${memberVerificationText(member)}`,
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
      outcomeCell(entry),
      sinceDayMarkup(entry.since),
      entry.bound_version ?? '',
      minimum?.version ?? '',
      minimum ? dateMarkup(minimum.date) : '',
      minimum
        ? html`${policyRepositoryLink(minimum.policy)} · ${keepTogether(`version ${minimum.policy.version}`)}`
        : '',
    ] as const,
  }
}

function stageRows(sets: RequiredSet[]) {
  return sets.flatMap((entry) =>
    entry.announced.map((stage) => ({
      key: JSON.stringify([setKey(entry.set), stage.date]),
      cells: [
        setLink(entry.set, stage.minimum_version),
        dateMarkup(stage.date),
        stage.ready ? html`<span class="muted">Ready</span>` : 'Not ready',
      ] as const,
    })),
  )
}

function policiesLink(link?: SectionLink) {
  return link
    ? html`<p class="see-all"><a data-route href=${scoped(link.href)}>${link.label}</a></p>`
    : nothing
}

export function policySection(sets: RequiredSet[], link?: SectionLink) {
  const inForce = sets.filter((entry) => entry.minimum !== null)
  return html`${
    inForce.length > 0
      ? html`<pb-data-table label="Required Rule Sets" name="required-rule-sets" hide-caption
        .columns=${requiredColumns} .rows=${inForce.map(requiredRow)}
        row-header-column="0"></pb-data-table>`
      : html`<p class="muted">${
          sets.length > 0
            ? 'No Rule Set is required yet.'
            : 'No policy applies to this repository.'
        }</p>`
  }${policiesLink(link)}`
}

export function announcedStages(sets: RequiredSet[]) {
  const stages = stageRows(sets)
  return stages.length > 0
    ? html`<pb-data-table label="Announced stages" name="announced-stages" hide-caption
        .columns=${stageColumns} .rows=${stages}
        row-header-column="0"></pb-data-table>`
    : undefined
}
