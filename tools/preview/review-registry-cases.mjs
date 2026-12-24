import { reviewTargets } from './fixtures.mjs'

const tableRows = 'tbody > tr:has(td)'

/** @type {[string, string, string, string, string, boolean?][]} */
export const registryCases = [
  [
    'Rule detail',
    reviewTargets.rule.slice(3),
    'pb-rule',
    'article dl > div:has(> dt)',
    'Version facts',
  ],
  [
    'Rule detail (long values)',
    reviewTargets.ruleLong.slice(3),
    'pb-rule',
    'article dl > div:has(> dt)',
    'Version facts with long values',
  ],
  [
    'Rule detail (three-part versions)',
    reviewTargets.ruleVersions.slice(3),
    'pb-rule',
    'article dl > div:has(> dt)',
    'Version facts of a rule registered without file coverage',
  ],
  [
    'Rule detail (registered files)',
    reviewTargets.ruleFiles.slice(3),
    'pb-rule',
    'article dl > div:has(> dt)',
    'Version facts with definition and file manifest',
  ],
  [
    'Rule detail (failing results)',
    reviewTargets.ruleFailing.slice(3),
    'pb-rule',
    'pb-data-table[name="rule-checkpoints"]',
    'Verdict, effectiveness per checkpoint and where a rule fails that fails and could not run at several checkpoints',
  ],
  [
    'Rule detail (many repositories)',
    reviewTargets.ruleEncoded.slice(3),
    'pb-rule',
    '#who-runs pb-data-table',
    'Who runs it with more repositories than the ledger lists, cut to five rows',
  ],
  [
    'Rule detail (unverified)',
    `${reviewTargets.rule.slice(3)}&verified=no`,
    'pb-rule',
    '#who-runs pb-data-table',
    'Who runs it with the preset Unverified and its rows',
  ],
  [
    'Rule detail (never failed)',
    reviewTargets.ruleNeverFailed.slice(3),
    'pb-rule',
    '#verdict',
    'Verdict of a rule that ran in the period and never failed',
  ],
  [
    'Rule detail (older version)',
    reviewTargets.ruleOlder.slice(3),
    'pb-rule',
    '#verdict',
    'Verdict of an older version with a link to the newest',
  ],
  [
    'Rule detail (archived)',
    reviewTargets.ruleArchived.slice(3),
    'pb-rule',
    '#verdict',
    'Verdict of an archived rule',
  ],
  [
    'Rule detail (not registered)',
    reviewTargets.ruleMissing.slice(3),
    'pb-rule',
    '#verdict',
    'Verdict of an identifier that is not registered',
  ],
  [
    'Rule Set detail',
    reviewTargets.ruleSet.slice(3),
    'pb-rule-set',
    `#verdict, ${tableRows}`,
    'Verdict, adoption, requirements, members with their numbers, repositories and the history',
  ],
  [
    'Rule Set detail (lagging repositories)',
    reviewTargets.ruleSetLagging.slice(3),
    'pb-rule-set',
    `#verdict, ${tableRows}`,
    'The repositories behind a requirement in force, with a version too old or none',
  ],
  [
    'Rule Set detail (many repositories)',
    reviewTargets.ruleSetMany.slice(3),
    'pb-rule-set',
    '#repositories pb-data-table',
    'An archived Rule Set in many repositories that pass in full, cut to five rows after the two that did not',
  ],
  [
    'Rule Set detail (never required)',
    reviewTargets.ruleSetUnrequired.slice(3),
    'pb-rule-set',
    '#verdict, #met-over-time ~ p',
    'Verdict of a Rule Set that is not required and the sentence in place of its history',
  ],
]
