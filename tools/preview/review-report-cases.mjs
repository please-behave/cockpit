import { reportTargets } from './fixtures.mjs'

const reportEntries =
  'tbody > tr:has(td), pb-time-series, pb-ranked-bars, pb-interval-timeline, .summary dd'

/** @type {[string, string, string, string, string][]} */
export const reportCases = [
  [
    'Reports',
    '/reports',
    'pb-reports',
    'li',
    'The report catalog, each report with the question it answers',
  ],
  [
    'Report form',
    '/reports/compliance',
    'pb-report',
    'form label, form button',
    'Scope and period fields of a report before a scope is chosen',
  ],
  [
    'Compliance over time',
    reportTargets.compliance,
    'pb-report',
    reportEntries,
    'Scope, period and visible count, the days without history, outcome and status time series and the owner ranking with their tables',
  ],
  [
    'Compliance over time (two owners)',
    reportTargets.complianceOwners,
    'pb-report',
    reportEntries,
    'A policy scope over two owners with 68 visible repositories',
  ],
  [
    'Compliance over time (before history)',
    reportTargets.complianceBeforeHistory,
    'pb-report',
    reportEntries,
    'A period that ends before the history begins: every day is without history',
  ],
  [
    'Compliance over time (invisible scope)',
    reportTargets.complianceInvisible,
    'pb-report',
    reportEntries,
    'An owner the viewer cannot see: no visible repository and empty results',
  ],
  [
    'Violation duration',
    reportTargets.violations,
    'pb-report',
    reportEntries,
    'Failing intervals on a timeline per repository and a table by duration, with open violations and one from the history start',
  ],
  [
    'Violation duration (capped)',
    reportTargets.violationsCapped,
    'pb-report',
    reportEntries,
    'More violations than the timeline and the table show, with the note that the export holds all',
  ],
  [
    'Exemptions',
    reportTargets.exemptions,
    'pb-report',
    reportEntries,
    'Lenient, ignored and waived intervals with note or reason, who set them and when',
  ],
  [
    'Point in time',
    reportTargets.pointInTime,
    'pb-report',
    reportEntries,
    'The statement of the state of a repository at the end of a day, the policies in force and the required Rule Sets with their outcome',
  ],
  [
    'Point in time (before history)',
    reportTargets.pointInTimeBeforeHistory,
    'pb-report',
    '.statement',
    'A day before the history of the repository began',
  ],
]
