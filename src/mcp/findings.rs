//! The findings of the ledger's reads, selected and shaped for the tools (CON-0043, CON-0044).

use serde::{Deserialize, Serialize};

const MAX_LISTED: usize = 100;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum State {
    InOrder,
    ToFix,
    NotChecked,
    Exempt,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Reason {
    Ignored,
    Requirement,
    CiFailed,
    CiError,
    Never,
    NoCommit,
    NotSynced,
    Unchecked,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Outcome {
    NoEvidence,
    Missing,
    Outdated,
    Failing,
    Waived,
    Met,
}

impl Outcome {
    /// Whether a Rule Set with this outcome is not met; a waived one counts as excused.
    fn is_unmet(self) -> bool {
        !matches!(self, Self::Waived | Self::Met)
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum ReasonFilter {
    Requirement,
    Missing,
    Outdated,
    Failing,
    CiFailed,
    CiError,
    Never,
    NoCommit,
    NotSynced,
    Unchecked,
}

impl ReasonFilter {
    fn reason(self) -> Reason {
        match self {
            Self::Requirement | Self::Missing | Self::Outdated | Self::Failing => {
                Reason::Requirement
            }
            Self::CiFailed => Reason::CiFailed,
            Self::CiError => Reason::CiError,
            Self::Never => Reason::Never,
            Self::NoCommit => Reason::NoCommit,
            Self::NotSynced => Reason::NotSynced,
            Self::Unchecked => Reason::Unchecked,
        }
    }

    fn outcome(self) -> Option<Outcome> {
        match self {
            Self::Missing => Some(Outcome::Missing),
            Self::Outdated => Some(Outcome::Outdated),
            Self::Failing => Some(Outcome::Failing),
            _ => None,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Filter {
    organization: Option<String>,
    repository: Option<String>,
    rule_set: Option<RuleSetFilter>,
    reason: Option<ReasonFilter>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RuleSetFilter {
    source: Option<String>,
    path: Option<String>,
    id: String,
}

impl RuleSetFilter {
    fn selects(&self, set: &RuleSet) -> bool {
        self.id == set.id
            && self
                .source
                .as_ref()
                .is_none_or(|source| *source == set.source)
            && self.path.as_ref().is_none_or(|path| *path == set.path)
    }
}

#[derive(Clone, Deserialize, Serialize, Eq, Ord, PartialEq, PartialOrd)]
pub(super) struct RuleSet {
    // The order of the fields is the order of ties between Rule Sets.
    pub(super) id: String,
    pub(super) source: String,
    pub(super) path: String,
}

#[derive(Deserialize)]
pub(super) struct Overview {
    pub(super) repositories: Vec<Entry>,
}

#[derive(Deserialize)]
pub(super) struct Entry {
    pub(super) repository: String,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    unverified: bool,
    deleted_at: Option<String>,
    pub(super) monitoring: Monitoring,
    pub(super) monitoring_note: Option<String>,
    conditions: Option<Conditions>,
    policy: Option<Policy>,
    pub(super) latest_check: Option<Check>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Monitoring {
    Full,
    Lenient,
    Ignored,
}

#[derive(Deserialize)]
struct Conditions {
    full: Condition,
    lenient: Condition,
    ignored: Condition,
}

#[derive(Deserialize)]
pub(super) struct Condition {
    pub(super) state: State,
    pub(super) reason: Option<Reason>,
    pub(super) since: Option<String>,
}

#[derive(Deserialize)]
struct Policy {
    reasons: Vec<PolicyReason>,
}

#[derive(Deserialize)]
struct PolicyReason {
    set: RuleSet,
    outcome: Outcome,
}

#[derive(Deserialize)]
pub(super) struct Check {
    pub(super) id: String,
    pub(super) commit: String,
    pub(super) overall: String,
    pub(super) received_at: String,
    pub(super) failed_rules: Option<FailedRules>,
}

#[derive(Clone, Deserialize)]
pub(super) struct FailedRules {
    pub(super) total: u64,
    pub(super) entries: Vec<Rule>,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Rule {
    source: String,
    path: String,
    id: String,
    version: String,
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    verification: Option<String>,
}

impl Entry {
    /// The condition under the monitoring mode; archived, deleted and unverified ones have none.
    pub(super) fn condition(&self) -> Option<&Condition> {
        if self.archived || self.unverified || self.deleted_at.is_some() {
            return None;
        }
        let conditions = self.conditions.as_ref()?;
        Some(match self.monitoring {
            Monitoring::Full => &conditions.full,
            Monitoring::Lenient => &conditions.lenient,
            Monitoring::Ignored => &conditions.ignored,
        })
    }

    fn unmet(&self) -> impl Iterator<Item = &PolicyReason> {
        self.policy
            .iter()
            .flat_map(|policy| &policy.reasons)
            .filter(|reason| reason.outcome.is_unmet())
    }

    /// The owner and name, without the host.
    fn owner_and_name(&self) -> (&str, &str) {
        let mut parts = self.repository.rsplit('/');
        let name = parts.next().unwrap_or_default();
        (parts.next().unwrap_or_default(), name)
    }

    fn is_named(&self, name: &str) -> bool {
        if name.split('/').count() == 2 {
            let (owner, short) = self.owner_and_name();
            name.eq_ignore_ascii_case(&format!("{owner}/{short}"))
        } else {
            name.eq_ignore_ascii_case(&self.repository)
        }
    }
}

impl Filter {
    fn selects(&self, entry: &Entry, condition: &Condition) -> bool {
        let organization = self
            .organization
            .as_ref()
            .is_none_or(|organization| organization.eq_ignore_ascii_case(entry.owner_and_name().0));
        let repository = self
            .repository
            .as_ref()
            .is_none_or(|name| entry.is_named(name));
        let reason = self
            .reason
            .is_none_or(|filter| condition.reason == Some(filter.reason()));
        let outcome = self.reason.and_then(ReasonFilter::outcome);
        let rule_set = (self.rule_set.is_none() && outcome.is_none())
            || entry.unmet().any(|unmet| {
                self.rule_set
                    .as_ref()
                    .is_none_or(|set| set.selects(&unmet.set))
                    && outcome.is_none_or(|outcome| unmet.outcome == outcome)
            });
        organization && repository && reason && rule_set
    }
}

#[derive(Serialize)]
pub(super) struct Findings {
    total: usize,
    to_fix: usize,
    not_checked: usize,
    repositories: Vec<Finding>,
    rule_sets: Vec<RuleSetCount>,
}

#[derive(Serialize)]
struct Finding {
    repository: String,
    state: State,
    reason: Option<Reason>,
    since: Option<String>,
    unmet_rule_sets: Vec<UnmetOutcome>,
    url: String,
}

#[derive(Serialize)]
struct UnmetOutcome {
    #[serde(flatten)]
    set: RuleSet,
    outcome: Outcome,
}

#[derive(Serialize)]
struct RuleSetCount {
    #[serde(flatten)]
    set: RuleSet,
    repositories: usize,
    outcomes: OutcomeCounts,
}

#[derive(Default, Serialize)]
struct OutcomeCounts {
    no_evidence: usize,
    missing: usize,
    outdated: usize,
    failing: usize,
}

/// The order of a finding: the oldest first, one without a known time last, then by name.
fn age(finding: &Finding) -> (bool, &str, String) {
    // Ledger times are UTC and end in `Z`, without which they sort also with fractions of a second.
    let since = finding.since.as_deref().unwrap_or_default();
    (
        finding.since.is_none(),
        since.trim_end_matches('Z'),
        finding.repository.to_lowercase(),
    )
}

/// The repositories with findings and the unmet Rule Sets of the selection, as the Overview counts
/// both: Rule Sets also of a repository in order, none of one that is ignored.
pub(super) fn list(overview: &Overview, filter: &Filter, pages: &Pages<'_>) -> Findings {
    let selected = overview.repositories.iter().filter_map(|entry| {
        let condition = entry.condition()?;
        (condition.state != State::Exempt && filter.selects(entry, condition))
            .then_some((entry, condition))
    });
    let mut counts = std::collections::BTreeMap::<RuleSet, (usize, OutcomeCounts)>::new();
    let mut findings = Vec::new();
    for (entry, condition) in selected {
        for unmet in entry.unmet() {
            let (repositories, outcomes) = counts.entry(unmet.set.clone()).or_default();
            *repositories += 1;
            match unmet.outcome {
                Outcome::NoEvidence => outcomes.no_evidence += 1,
                Outcome::Missing => outcomes.missing += 1,
                Outcome::Outdated => outcomes.outdated += 1,
                Outcome::Failing => outcomes.failing += 1,
                Outcome::Waived | Outcome::Met => {}
            }
        }
        if matches!(condition.state, State::ToFix | State::NotChecked) {
            findings.push(Finding {
                repository: entry.repository.clone(),
                state: condition.state,
                reason: condition.reason,
                since: condition.since.clone(),
                unmet_rule_sets: entry
                    .unmet()
                    .map(|unmet| UnmetOutcome {
                        set: unmet.set.clone(),
                        outcome: unmet.outcome,
                    })
                    .collect(),
                url: pages.of(entry),
            });
        }
    }
    findings.sort_by(|left, right| age(left).cmp(&age(right)));
    let to_fix = findings
        .iter()
        .filter(|finding| finding.state == State::ToFix)
        .count();
    let total = findings.len();
    findings.truncate(MAX_LISTED);
    let mut rule_sets: Vec<_> = counts
        .into_iter()
        .map(|(set, (repositories, outcomes))| RuleSetCount {
            set,
            repositories,
            outcomes,
        })
        .collect();
    // The map already ordered them by name, which a stable sort keeps among equal counts.
    rule_sets.sort_by_key(|set| std::cmp::Reverse(set.repositories));
    Findings {
        total,
        to_fix,
        not_checked: total - to_fix,
        repositories: findings,
        rule_sets,
    }
}

/// The addresses of the repository pages, as the router of the browser builds them.
pub(super) struct Pages<'a> {
    pub(super) origin: &'a str,
    pub(super) overview: &'a Overview,
}

impl Pages<'_> {
    pub(super) fn of(&self, entry: &Entry) -> String {
        let (owner, name) = entry.owner_and_name();
        let mut url = format!(
            "{}/repositories/{}/{}",
            self.origin,
            encode(owner),
            encode(name)
        );
        // The page needs the host only where another one holds the same owner and name.
        let ambiguous = self.overview.repositories.iter().any(|other| {
            other.repository != entry.repository && {
                let (other_owner, other_name) = other.owner_and_name();
                other_owner.eq_ignore_ascii_case(owner) && other_name.eq_ignore_ascii_case(name)
            }
        });
        if ambiguous {
            let host = entry.repository.split('/').next().unwrap_or_default();
            url.push_str("?host=");
            url.push_str(&encode(host));
        }
        url
    }
}

/// `encodeURIComponent` of the browser.
fn encode(part: &str) -> String {
    use std::fmt::Write as _;

    let mut encoded = String::new();
    for byte in part.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

/// The repositories of the overview that `name` names; archived, deleted and unverified ones are none.
pub(super) fn named<'a>(overview: &'a Overview, name: &str) -> Vec<&'a Entry> {
    overview
        .repositories
        .iter()
        .filter(|entry| entry.condition().is_some() && entry.is_named(name))
        .collect()
}

#[derive(Deserialize)]
pub(super) struct RepositoryPolicy {
    sets: Vec<RequiredSet>,
}

#[derive(Deserialize)]
struct RequiredSet {
    set: RuleSet,
    minimum: Option<LedgerMinimum>,
    bound_version: Option<String>,
    outcome: Option<Outcome>,
    since: Option<String>,
    non_passing_members: Vec<Rule>,
    waiver: Option<LedgerWaiver>,
    announced: Vec<LedgerStage>,
}

#[derive(Deserialize)]
struct LedgerMinimum {
    version: String,
    date: String,
    policy: PolicyName,
}

#[derive(Deserialize, Serialize)]
struct PolicyName {
    source: String,
    path: String,
    r#ref: String,
}

#[derive(Deserialize)]
struct LedgerWaiver {
    reason: String,
    expires: String,
}

#[derive(Deserialize)]
struct LedgerStage {
    date: String,
    minimum_version: String,
    ready: bool,
}

#[derive(Serialize)]
pub(super) struct Explanation {
    repository: String,
    url: String,
    state: State,
    reason: Option<Reason>,
    since: Option<String>,
    monitoring: Monitoring,
    monitoring_note: Option<String>,
    unmet_rule_sets: Vec<UnmetRuleSet>,
    latest_ci_run: Option<CiRun>,
    waivers: Vec<Waiver>,
    announced_stages: Vec<Stage>,
}

#[derive(Serialize)]
struct UnmetRuleSet {
    #[serde(flatten)]
    set: RuleSet,
    outcome: Outcome,
    since: Option<String>,
    version_in_use: Option<String>,
    minimum: Option<Minimum>,
    failed_rules: Vec<Rule>,
}

#[derive(Serialize)]
struct Minimum {
    version: String,
    date: String,
    policy: PolicyName,
}

#[derive(Serialize)]
struct CiRun {
    commit: String,
    result: String,
    received_at: String,
    url: Option<String>,
    failed_rules: Option<CiFailedRules>,
}

#[derive(Serialize)]
struct CiFailedRules {
    total: u64,
    rules: Vec<Rule>,
}

#[derive(Serialize)]
struct Waiver {
    #[serde(flatten)]
    set: RuleSet,
    reason: String,
    expires: String,
}

#[derive(Serialize)]
struct Stage {
    #[serde(flatten)]
    set: RuleSet,
    date: String,
    minimum_version: String,
}

/// What is known about one repository; `ci_run_url` is that of its latest CI run.
pub(super) fn explain(
    entry: &Entry,
    condition: &Condition,
    policy: RepositoryPolicy,
    ci_run_url: Option<String>,
    pages: &Pages<'_>,
) -> Explanation {
    let mut unmet_rule_sets = Vec::new();
    let mut waivers = Vec::new();
    let mut announced_stages = Vec::new();
    for required in policy.sets {
        if let Some(waiver) = required.waiver {
            waivers.push(Waiver {
                set: required.set.clone(),
                reason: waiver.reason,
                expires: waiver.expires,
            });
        }
        announced_stages.extend(
            required
                .announced
                .into_iter()
                .filter(|stage| !stage.ready)
                .map(|stage| Stage {
                    set: required.set.clone(),
                    date: stage.date,
                    minimum_version: stage.minimum_version,
                }),
        );
        if let Some(outcome) = required.outcome.filter(|outcome| outcome.is_unmet()) {
            unmet_rule_sets.push(UnmetRuleSet {
                set: required.set,
                outcome,
                since: required.since,
                version_in_use: required.bound_version,
                minimum: required.minimum.map(|minimum| Minimum {
                    version: minimum.version,
                    date: minimum.date,
                    policy: minimum.policy,
                }),
                failed_rules: required.non_passing_members,
            });
        }
    }
    announced_stages.sort_by(|left, right| left.date.cmp(&right.date));
    let latest_ci_run = entry.latest_check.as_ref().map(|check| CiRun {
        commit: check.commit.clone(),
        result: check.overall.clone(),
        received_at: check.received_at.clone(),
        url: ci_run_url,
        failed_rules: check.failed_rules.clone().map(|failed| CiFailedRules {
            total: failed.total,
            rules: failed.entries,
        }),
    });
    Explanation {
        repository: entry.repository.clone(),
        url: pages.of(entry),
        state: condition.state,
        reason: condition.reason,
        since: condition.since.clone(),
        monitoring: entry.monitoring,
        monitoring_note: entry.monitoring_note.clone(),
        unmet_rule_sets,
        latest_ci_run,
        waivers,
        announced_stages,
    }
}
