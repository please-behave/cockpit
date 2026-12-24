import { html, nothing } from 'lit'
import type { ExemptionReport, PolicyCompliance } from '../api/client'
import type { DataTableColumn, DataTableRow } from '../components/pb-data-table'
import '../components/pb-data-table'
import { dateMarkup } from '../components/pb-date'
import '../components/pb-widget'
import { wrappingVersionedMarkup } from '../line-breaks'
import type { OpenLists } from '../open-lists'
import { compareText } from '../repository-health'
import { scoped } from '../scope'
import { acrossColumns, acrossRows } from './policy-exemptions'
import { ruleSetPath } from './router'

/** An organization as the blocks name it, with its registered policies once they are read. */
export interface PolicyOrganization {
  name: string
  /** The address of its policies page. */
  href: string
  policies: readonly PolicyCompliance[]
}

const columns: DataTableColumn[] = [
  { label: 'Date', share: 18, holds: 'date', sorted: 'ascending' },
  { label: 'Rule Set', share: 34, overflow: 'wrap' },
  { label: 'Organization', share: 22, overflow: 'wrap' },
  { label: 'Not ready', share: 14, holds: 'number' },
  { label: 'Ready', share: 12, holds: 'number' },
]

const count = (value: number) =>
  value === 0 ? html`<span class="zero">0</span>` : String(value)

/** The next stage of every requirement of every organization, the earliest date first. */
function startingRows(
  organizations: readonly PolicyOrganization[],
): DataTableRow[] {
  return organizations
    .flatMap(({ name, href, policies }) =>
      policies.flatMap(({ source, path, ref, assignments }) =>
        assignments.flatMap(({ position, set, next }) =>
          next
            ? [
                {
                  name,
                  href,
                  set,
                  next,
                  key: JSON.stringify([href, source, path, ref, position]),
                },
              ]
            : [],
        ),
      ),
    )
    .sort(
      (left, right) =>
        compareText(left.next.date, right.next.date) ||
        compareText(left.set.id, right.set.id) ||
        compareText(left.name, right.name),
    )
    .map(({ name, href, set, next, key }) => ({
      key,
      cells: [
        dateMarkup(next.date),
        html`<a data-route href=${scoped(ruleSetPath(set))}>${wrappingVersionedMarkup(set.id, next.minimum_version)}</a>`,
        html`<a data-route href=${scoped(href)}>${name}</a>`,
        count(next.not_ready),
        count(next.ready),
      ],
    }))
}

/** The requirements that start next in any organization; `unread` names those whose policies could not be read. */
export function comingUpAcross(
  organizations: readonly PolicyOrganization[],
  unread: readonly string[],
  complete: boolean,
  open: OpenLists,
) {
  const list = 'starting'
  const rows = startingRows(organizations)
  const none = complete
    ? html`<p>No requirement is upcoming.</p>`
    : html`<p>Reading the policies of each organization…</p>`
  return html`<pb-widget id="coming-up" heading="Coming up">
    ${
      rows.length > 0
        ? html`<pb-data-table label="Coming up" hide-caption name="organizations-upcoming" row-header-column="1"
            .columns=${columns} .rows=${rows.slice(0, open.rowsOf(list, rows.length))}></pb-data-table>
          ${open.button(list, rows.length, 'requirements')}`
        : none
    }
    ${unread.length > 0 ? html`<p>Could not be read: ${unread.join(', ')}.</p>` : nothing}
  </pb-widget>`
}

/** The exemptions in effect in any organization. */
export function exemptionsAcross(report: ExemptionReport, open: OpenLists) {
  const list = 'exemptions'
  const rows = acrossRows(report)
  return rows.length === 0
    ? html`<p>No exemption is in effect.</p>`
    : html`<pb-data-table label="Exemptions" hide-caption name="organizations-exemptions" row-header-column="0"
          .columns=${acrossColumns} .rows=${rows.slice(0, open.rowsOf(list, rows.length))}></pb-data-table>
        ${open.button(list, rows.length, 'exemptions')}`
}
