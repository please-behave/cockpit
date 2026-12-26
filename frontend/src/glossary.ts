/** One word of the cockpit with the words it stands for elsewhere. */
export interface GlossaryEntry {
  /** The word the cockpit shows. */
  term: string
  /** The word of the command line, the ledger and the documentation, where it differs. */
  product?: string
  /** The word the cockpit showed before, where it differs from both. */
  previously?: string
  meaning: string
}

/** The address of an entry within the glossary, derived from its term. */
export function anchorOf(term: string) {
  return term
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '')
}

/** What the glossary says is not reported to the ledger, so no page of the cockpit shows it. */
export const notHeld = {
  heading: 'What the cockpit does not hold',
  sentence:
    'The cockpit shows what was reported to the ledger. It does not hold:',
  items: [
    "The output of rules. It holds the result of each rule; the output stays in the CI log or the developer's terminal.",
    'Test reports and coverage.',
    'Approvals and sign-offs, of a release or of a change.',
    'Teams and who is responsible. It knows the organization of the code host and links the CODEOWNERS file, which it does not read.',
    'Whether a release may ship. It records what was shown and blocks nothing.',
    'The version of a Rule Set a repository used between two CI runs. The CI run in force on a past day names the one it used.',
  ],
} as const

/** What the records of the ledger establish and what they leave open. */
export const recordWorth = {
  heading: 'What a record is worth',
  sentence:
    'What the records behind every page establish, and what they do not:',
  items: [
    'A record carries the time at which the ledger received it, never a time the sender names.',
    'Runs are only added. No request to the ledger changes or deletes one; a new report is a new run.',
    'No retention period applies: records do not expire. Whoever operates the database can still remove them.',
    'Established: who sent the record, by API key or GitHub OIDC, and, for a verified result, that the files that ran match the registered rule.',
    'Self-asserted: the outcome, the commit and the agent. With an API key also the repository.',
    'A run that was never sent is a gap in the record. The gap does not say why.',
  ],
} as const

export const glossary: readonly GlossaryEntry[] = [
  {
    term: 'State',
    meaning:
      'The one state of a repository, used in every count, list and history: In order, To fix, Not checked or Exempt. It follows from the requirements and the latest CI run. A day in a history shows the state at its end; repositories without history on that day and ignored repositories are not drawn.',
  },
  {
    term: 'In order',
    meaning:
      'Nothing that is required is open and the latest CI run neither failed nor ended with an error. Without a policy, the latest check passed. A latest commit left unchecked is no finding under Lenient monitoring.',
  },
  {
    term: 'To fix',
    meaning:
      'A requirement in force is not met, or the latest CI run failed or ended with an error. The reason is always named.',
  },
  {
    term: 'Not checked',
    meaning:
      'The cockpit cannot say: the repository was never set up, no commit of it was observed yet, the repository list is out of date, or its latest commit has gone unchecked for too long. It is never counted as in order.',
  },
  {
    term: 'Exempt',
    meaning: 'Left out on purpose: monitoring of the repository is Ignored.',
  },
  {
    term: 'Never set up',
    product: 'never integrated',
    meaning:
      'No CI run was ever reported for the repository, so the cockpit cannot check it. The repository is Not checked, never To fix.',
  },
  {
    term: 'Run',
    product: 'attestation',
    meaning:
      'One reported execution of the rules for one commit at one checkpoint. "Attestation" stays the name of the record and of its identifier.',
  },
  {
    term: 'Checkpoint',
    product: 'execution point',
    meaning:
      'Where a run happens: pre-commit, commit-msg, pre-push, CI, release or deploy. The ledger calls CI "check".',
  },
  {
    term: 'Variant',
    product: 'context',
    meaning:
      'One leg of a matrix build. Each variant reports its own run for the same commit and checkpoint.',
  },
  {
    term: 'Organization',
    product: 'owner',
    meaning:
      'The account on the code host that owns a repository, such as an organization or a user.',
  },
  {
    term: 'Reported by',
    product: 'sender',
    meaning:
      'The authenticated identity that sent a run, a release or a deployment.',
  },
  {
    term: 'Agent',
    meaning:
      'The tool that produced a run, as the run itself states it. It is marked "self-reported" because the ledger does not verify it.',
  },
  {
    term: 'Requirements',
    previously: 'Policy',
    meaning:
      'What a policy requires of a repository: versions of Rule Sets that it makes mandatory for classes of repositories, each from a date. A requirement is met or not for each repository on its own. "Policy" stays the name of the document; one that is not registered yet requires nothing.',
  },
  {
    term: 'Class',
    meaning:
      "The group of repositories a requirement of a policy applies to. It belongs to the organization that binds the policy and is listed on its Policies page. It follows from the policy and from the repository's properties on the code host, where an administrator of the organization changes them.",
  },
  {
    term: 'Policy state',
    product: 'registration',
    meaning:
      'The content of a policy as registered. The state registered last applies. It is named by the commit that first registered this content and by the time of its registration; a later commit that leaves the policy unchanged is not shown.',
  },
  {
    term: 'Required now',
    product: 'stage in force',
    meaning:
      'A version of a Rule Set that a repository must use from the date its stage came into force, shown as "required since" that date.',
  },
  {
    term: 'Upcoming requirement',
    product: 'announced stage',
    meaning:
      'A version of a Rule Set that becomes mandatory on a date, shown as "required from" that date. Coming up on the Overview counts a repository on every date on which its requirements change.',
  },
  {
    term: 'Ready',
    meaning:
      'The repository would meet the upcoming requirement today. The reason is always named.',
  },
  {
    term: 'Not ready',
    meaning:
      'The repository would not meet the upcoming requirement today. The reason is always named.',
  },
  {
    term: 'Uses',
    product: 'bound version',
    meaning: 'The version of the Rule Set the latest CI run used.',
  },
  {
    term: 'Needs',
    product: 'minimum version',
    meaning:
      'The lowest version of a Rule Set that meets a requirement, shown as that version "or newer".',
  },
  {
    term: 'Met',
    meaning:
      'The latest CI run uses a sufficient version of the Rule Set and every enabled rule of it that is registered for CI has a verified pass or was not triggered.',
  },
  {
    term: 'Version too old',
    product: 'outdated',
    meaning:
      'The latest CI run uses the Rule Set in a version below the one required.',
  },
  {
    term: 'Not passed in full',
    product: 'failing; incomplete for a Rule Set in a run',
    meaning:
      'A sufficient version of the Rule Set is used, but a rule of it that was due has no verified pass.',
  },
  {
    term: 'Passed in full',
    product: 'complete',
    previously: 'Completed',
    meaning:
      'Every enabled rule of the Rule Set that is registered for the checkpoint of the run has a verified pass or was not triggered.',
  },
  {
    term: 'Not adopted',
    product: 'missing',
    meaning: 'The latest CI run does not use the Rule Set.',
  },
  {
    term: 'No CI run',
    product: 'no evidence',
    meaning:
      'No CI run is recorded for the repository, so the requirement cannot be judged.',
  },
  {
    term: 'Waived until',
    product: 'waived',
    meaning:
      'A waiver excuses the repository from the requirement until the date it names.',
  },
  {
    term: 'Exemptions',
    meaning:
      'Every way a repository is excused. An ending exemption is a waiver, declared in the policy document with a reason and the date on which it ends. A standing exemption is the monitoring mode Lenient or Ignored, which an administrator of the repository sets on its page, with a reason, and which lasts until it is changed.',
  },
  {
    term: 'Full',
    meaning:
      'Monitoring in which every check and evidence rule applies to the repository.',
  },
  {
    term: 'Lenient',
    meaning:
      'A monitoring mode under which an unchecked latest commit is no finding. Unmet requirements and failed CI runs still count, and Lenient never makes a state of its own. An administrator of the repository sets it on the page of the repository, with a reason.',
  },
  {
    term: 'Ignored',
    meaning:
      'Monitoring in which the repository appears in no finding of the overview. An administrator of the repository sets it on the page of the repository, with a reason.',
  },
  {
    term: 'Check',
    meaning:
      'A rule that runs a command and determines its outcome from the exit status, not from a judgment.',
  },
  {
    term: 'AI review',
    product: 'review',
    meaning:
      'A rule in which an AI reviewer evaluates the supplied evidence against a prompt. Its verdict is probabilistic: the same files can give another result.',
  },
  {
    term: 'Same rule',
    product: 'rule identity',
    meaning:
      'Results and versions belong to one rule when source repository, path and rule ID are equal. A rule that is moved or gets another ID is a new rule without the earlier history.',
  },
  {
    term: 'New version',
    meaning:
      'Changed files of a rule need a version of their own. A registered version keeps its content for good: the ledger refuses other content under the same version, and results of files that differ are Unverified.',
  },
  {
    term: 'Verified',
    meaning:
      'The files that ran match the registered rule: identity, version and digest equal a registration of the ledger. It does not make the outcome reproducible.',
  },
  {
    term: 'Unverified',
    meaning:
      'The ledger could not match the rule that ran to a registration, so its result does not count for a requirement. To make it count, register the rule version, or run the registered files unchanged; changed files need a version of their own.',
  },
  {
    term: 'Unverified repository',
    meaning:
      'Reports name the repository, but no collector has found it on the code host: the name may be wrong, or the repository is not synchronized yet. It is in no count and no policy. It has nothing to do with the verification of rules.',
  },
  {
    term: 'Passed',
    product: 'PASS',
    meaning: 'A rule reached its verdict and the code satisfied it.',
  },
  {
    term: 'Failed',
    product: 'FAIL',
    meaning:
      'A rule reached its verdict and the code did not satisfy it; a run failed when one of its results did.',
  },
  {
    term: 'Error',
    meaning:
      'A problem prevented one rule from reaching a verdict. It is not a violation.',
  },
  {
    term: 'Could not run',
    product: 'error',
    meaning:
      'The word for errors in counts and filters: results where a problem prevented a verdict.',
  },
  {
    term: 'Not triggered',
    meaning:
      'No changed file matched the triggers of the rule, so it did not run: the run leaves it out or reports it as Not run. It counts as passed.',
  },
  {
    term: 'Finding',
    product: 'violation',
    meaning:
      'A requirement that is not met, or a failed check, shown with the date it has been open since.',
  },
  {
    term: 'Local checks before push',
    product: 'hook coverage',
    meaning:
      'The share of checked commits that have a local run linked to them. Local runs are reported by the hooks themselves and count for no requirement. A commit without one is a gap in the record, not evidence of a skipped hook. Known causes: a command line older than push records, hooks not installed in the clone, a push record or runs that did not reach the ledger, a commit the platform created (such as a squash or merge commit), or a truncated push record.',
  },
  {
    term: 'Local reruns',
    product: 'hook friction',
    meaning:
      'Further local runs for a commit after one that did not pass. For a rule it is the number of commits whose local runs did not pass because of it.',
  },
  {
    term: 'Push record',
    product: 'push evidence',
    meaning: 'What the pre-push hook reports about a push.',
  },
  {
    term: 'Local rules',
    meaning:
      'Rules defined in the repository itself, listed on its page as its rules of its own. They do not count for a requirement.',
  },
  {
    term: 'Unassigned',
    meaning:
      'Results that name no Rule Set. They do not count for a requirement.',
  },
  {
    term: 'Used by',
    meaning:
      'The repositories whose latest CI run uses a Rule Set, whatever its version.',
  },
  {
    term: 'Met by',
    meaning:
      'The repositories that use a Rule Set and passed every rule of it in full in their latest CI run.',
  },
  {
    term: 'Blocked most by',
    meaning:
      'The member rule that keeps the most repositories from passing a Rule Set in full.',
  },
  {
    term: 'Holds back now',
    meaning:
      'The repositories that do not pass a Rule Set in full because their latest CI run has no verified pass of this rule although it was due.',
  },
  {
    term: 'Lagging',
    meaning:
      'Repositories behind a requirement in force: their version of the Rule Set is too old, or they have not adopted it.',
  },
  {
    term: 'Rate',
    meaning:
      'How often a rule failed per run: its failed results of a period divided by its runs, over all its versions and checkpoints.',
  },
  {
    term: 'Last problem',
    meaning: 'The newest day on which a rule failed or could not run.',
  },
  {
    term: 'Not registered',
    meaning:
      'Identifiers that ran in the period, but that no registration names. They have no page, kind, owner or Rule Set.',
  },
  {
    term: 'As of',
    previously: 'Point in time',
    meaning: 'A page shown as it was at the end of one past day.',
  },
  {
    term: 'History starts',
    meaning:
      'The first day of a history, named for each history, from which the records start.',
  },
  {
    term: 'Evidenced in full',
    meaning:
      'The verdict of a release or a deployment when every Rule Set required on its day was met for exactly its commit. It states what was shown, never that a release may ship.',
  },
  {
    term: 'Not evidenced in full',
    meaning:
      'The verdict of a release or a deployment when a Rule Set required on its day was not met for its commit.',
  },
  {
    term: 'Not knowable',
    meaning:
      'The verdict of a release or a deployment when the records do not say whether its commit met what was required on its day.',
  },
  {
    term: 'Statement for a period',
    meaning:
      'One printable and exportable document for a scope and a period, built from the same blocks as the pages. Evidence, the Overview, a repository and the Policies page of an organization link it.',
  },
  {
    term: 'Archived',
    meaning:
      'A retired repository, rule or Rule Set, left out of every count and list unless asked for.',
  },
]
