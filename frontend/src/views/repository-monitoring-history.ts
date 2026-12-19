import { html } from 'lit'
import type { MonitoringEvent } from '../api/client'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import '../components/pb-relative-time'
import { monitoringLabels } from '../repository-health'

export const historyPageSize = 10

const columns: DataTableColumn[] = [
  { label: 'Time', share: 22 },
  { label: 'Change', share: 16 },
  { label: 'Reason', share: 36, overflow: 'wrap' },
  { label: 'Changed by', share: 26, overflow: 'wrap' },
]

function change(event: MonitoringEvent) {
  return event.mode === null
    ? `${monitoringLabels.full} (cleared)`
    : monitoringLabels[event.mode]
}

function row(event: MonitoringEvent) {
  return {
    key: event.id,
    cells: [
      html`<pb-relative-time .value=${event.occurred_at}></pb-relative-time>`,
      change(event),
      event.note ?? '',
      event.actor_name,
    ] as const,
  }
}

/** The table of monitoring changes, newest first. */
export function monitoringHistoryTable(events: MonitoringEvent[]) {
  return events.length > 0
    ? html`<pb-data-table label="Monitoring history" name="monitoring-history" hide-caption
        .columns=${columns} .rows=${events.map(row)}
        row-header-column="0"></pb-data-table>`
    : undefined
}
