import type { Exception } from './view-styles'

export const exceptions: Exception[] = [
  {
    file: 'cockpit-view.ts',
    selector: 'h1',
    reason:
      'The view base layer defines the heading scale that every view inherits.',
  },
  {
    file: 'cockpit-view.ts',
    selector: 'h2',
    reason:
      'The view base layer defines the heading scale that every view inherits.',
  },
  {
    file: 'cockpit-view.ts',
    selector: 'h3',
    reason:
      'The view base layer defines the heading scale that every view inherits.',
  },
  {
    file: 'dashboard.ts',
    selector: '.sync-stale',
    reason:
      'The dashboard-specific stale sync notice uses a leading warning border.',
  },
]

/** Views that may style `pb-data-table` through a part or a custom property. Every entry needs a reason (DEC-0019). */
export const tableExceptions: Exception[] = []
