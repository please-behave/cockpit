const tableRows = 'tbody > tr:has(td)'

/** @type {[string, string, string, string, string, boolean?][]} */
export const runsCases = [
  [
    'Runs',
    '/evidence',
    'pb-history',
    tableRows,
    'Runs tab of the Evidence page with its verdict, presets and Reported by values with and without an agent',
  ],
  [
    'Runs (one organization)',
    '/evidence?org=acme',
    'pb-history',
    tableRows,
    'The scope and period controls with the runs of one organization and the number the ledger returned',
  ],
  [
    'Runs (several hosts)',
    '/evidence?org=acme&preview=overview-hosts',
    'pb-history',
    '.hosts',
    'An organization on several hosts: the sentence with a link per host and no list',
  ],
  [
    'Runs (empty)',
    '/evidence?preview=empty',
    'pb-history',
    'pb-empty-state',
    'Empty state',
  ],
  [
    'Runs (filtered)',
    '/evidence?result=FAIL&reported-by=MacBook&checkpoint=pre-commit',
    'pb-history',
    tableRows,
    'Runs matching three filter chips, with the Failed preset current',
  ],
  [
    'Runs of a rule',
    '/evidence?rule_source=github.com%2Fplease-behave%2Frules&rule_path=checks%2Flicense&rule_id=license-file&rule_status=FAIL',
    'pb-history',
    tableRows,
    'Runs in which one rule failed, with the rule as one removable chip',
  ],
  [
    'Runs (no match)',
    '/evidence?q=no-such-sender',
    'pb-history',
    'pb-empty-state',
    'Empty state for a search without matches',
  ],
  [
    'Runs (error)',
    '/evidence?preview=error',
    'pb-history',
    'pb-error-state',
    'Error state',
  ],
  [
    'Runs (volume)',
    '/evidence?preview=volume',
    'pb-history',
    tableRows,
    'Runs from 20,000 generated attestations',
    true,
  ],
]
