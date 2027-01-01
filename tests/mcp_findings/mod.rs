// @verifies REQ-0096, REQ-0098, REQ-0099.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    extract::{Path, RawQuery},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
};
use serde_json::{Value, json};

use super::{ORIGIN, Site, json_body, json_of, logs};

const SOURCE: &str = "github.com/acme/catalog";
const NEWEST: &str = "2026-12-20T00:00:00Z";

const LIST_SCHEMA: &str = include_str!("../../why/contracts/mcp/list-findings.schema.json");
const LIST_INPUT: &str = include_str!("../../why/contracts/mcp/list-findings.input.schema.json");
const EXPLAIN_SCHEMA: &str = include_str!("../../why/contracts/mcp/explain-repository.schema.json");
const EXPLAIN_INPUT: &str =
    include_str!("../../why/contracts/mcp/explain-repository.input.schema.json");
const PREVIEW: &str = include_str!("preview.json");

/// The headers of every ledger read, by path.
type Reads = Arc<Mutex<Vec<(String, HeaderMap)>>>;

#[derive(Default)]
struct Ledger {
    entries: Vec<Value>,
    policies: HashMap<String, Value>,
    runs: HashMap<String, Value>,
}

impl Ledger {
    fn router(self, reads: &Reads) -> Router {
        let overview = json!({
            "heartbeat": {"completed_at": NEWEST, "stale": false},
            "repositories": self.entries,
        });
        let (first, second, third) = (reads.clone(), reads.clone(), reads.clone());
        let Self { policies, runs, .. } = self;
        Router::new()
            .route(
                "/v1/repositories/overview",
                get(move |headers: HeaderMap| {
                    first.lock().unwrap().push(("overview".to_owned(), headers));
                    let overview = overview.clone();
                    async move { json_body(&overview) }
                }),
            )
            .route(
                "/v1/repositories/policy",
                get(move |headers: HeaderMap, RawQuery(query): RawQuery| {
                    second.lock().unwrap().push(("policy".to_owned(), headers));
                    let name = oauth2::url::form_urlencoded::parse(query.unwrap().as_bytes())
                        .next()
                        .map(|(_, value)| value.into_owned())
                        .unwrap();
                    let policy = policies
                        .get(&name)
                        .cloned()
                        .unwrap_or_else(|| json!({"sets": []}));
                    async move { json_body(&policy) }
                }),
            )
            .route(
                "/v1/attestations/{id}",
                get(move |headers: HeaderMap, Path(id): Path<String>| {
                    third.lock().unwrap().push(("run".to_owned(), headers));
                    let run = runs.get(&id).cloned();
                    async move {
                        match run {
                            Some(run) => json_body(&run).into_response(),
                            None => StatusCode::NOT_FOUND.into_response(),
                        }
                    }
                }),
            )
    }
}

struct Agent {
    site: Site,
    token: String,
}

impl Agent {
    async fn start(reads: Router) -> Self {
        let site = Site::start_reading(cockpit::web::router_with_mcp, reads).await;
        let (session, _) = site.sign_in(None).await;
        let token = site.token(&session).await;
        Self { site, token }
    }

    async fn request(&self, method: &str, params: Value) -> Value {
        let response = self
            .site
            .mcp(&self.token)
            .header("mcp-protocol-version", "2025-11-25")
            .body(
                json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).to_string(),
            )
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        json_of(response).await
    }

    async fn call(&self, tool: &str, arguments: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": arguments}))
            .await["result"]
            .take()
    }

    /// The structured content of a call that succeeds, checked against the published schema.
    async fn result(&self, tool: &str, arguments: Value) -> Value {
        let mut result = self.call(tool, arguments).await;
        assert_eq!(result["isError"], false, "{result}");
        let content = result["structuredContent"].take();
        let schema = if tool == "list_findings" {
            LIST_SCHEMA
        } else {
            EXPLAIN_SCHEMA
        };
        let validator = jsonschema::validator_for(&parsed(schema)).unwrap();
        let errors: Vec<_> = validator
            .iter_errors(&content)
            .map(|error| format!("{}: {error}", error.instance_path()))
            .collect();
        assert!(errors.is_empty(), "{errors:?}");
        content
    }

    async fn error(&self, tool: &str, arguments: Value) -> Value {
        let result = self.call(tool, arguments).await;
        assert_eq!(result["isError"], true, "{result}");
        assert!(result.get("structuredContent").is_none(), "{result}");
        parsed(result["content"][0]["text"].as_str().unwrap())
    }

    async fn listed(&self, filter: Value) -> Vec<String> {
        names(&self.result("list_findings", filter).await)
    }
}

fn parsed(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

fn names(findings: &Value) -> Vec<String> {
    findings["repositories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|finding| finding["repository"].as_str().unwrap().to_owned())
        .collect()
}

fn condition(state: &str, reason: Option<&str>, since: Option<&str>) -> Value {
    json!({"state": state, "reason": reason, "since": since})
}

fn set(id: &str) -> Value {
    json!({"source": SOURCE, "path": format!("sets/{id}"), "id": id})
}

fn reason(id: &str, outcome: &str) -> Value {
    let mut reason = json!({"set": set(id), "outcome": outcome});
    if outcome == "waived" {
        reason["reason"] = json!("Vendored code");
        reason["expires"] = json!("2027-03-01");
    }
    reason
}

/// An overview entry that has `condition` under every monitoring mode.
fn entry(repository: &str, condition: &Value, reasons: &[Value]) -> Value {
    let policy = (!reasons.is_empty()).then(
        || json!({"outcome": reasons[0]["outcome"], "reasons": reasons, "unmet_since": null}),
    );
    json!({
        "repository": repository, "platform": "github", "managed": true, "archived": false,
        "state": "current", "status_token": "status-passed", "heartbeat_completed_at": NEWEST,
        "latest_check": null, "head": null, "policy": policy, "pending_since": null,
        "pending_age_seconds": null, "overdue_step": null, "overdue_steps": null,
        "observed_heads_since_evidence": 0, "last_evidence_at": null, "latest_release": null,
        "latest_deployment": null, "monitoring": "full", "monitoring_note": null,
        "monitoring_set_by": null, "monitoring_set_by_name": null, "monitoring_set_at": null,
        "viewer_administers": false,
        "conditions": {"full": condition, "lenient": condition, "ignored": condition},
    })
}

fn monitored(mut entry: Value, mode: &str, note: &str) -> Value {
    entry["monitoring"] = json!(mode);
    entry["monitoring_note"] = json!(note);
    entry["monitoring_set_by"] = json!("42");
    entry["monitoring_set_by_name"] = json!("Ada");
    entry["monitoring_set_at"] = json!(NEWEST);
    entry
}

fn finding(name: &str, state: &str, why: &str, since: Option<&str>, reasons: &[Value]) -> Value {
    entry(
        &format!("github.com/acme/{name}"),
        &condition(state, Some(why), since),
        reasons,
    )
}

/// One repository for each reason and outcome, and one of each kind without findings.
fn every_kind() -> Vec<Value> {
    let requirement = |name, outcome, since| {
        finding(
            name,
            "to_fix",
            "requirement",
            since,
            &[reason("security", outcome)],
        )
    };
    let mut ignored = monitored(
        entry(
            "github.com/acme/ignored",
            &condition("to_fix", Some("ci_failed"), None),
            &[reason("security", "missing")],
        ),
        "ignored",
        "Retired",
    );
    ignored["conditions"]["ignored"] = condition("exempt", Some("ignored"), None);
    let mut archived = entry(
        "github.com/acme/archived",
        &condition("in_order", None, None),
        &[],
    );
    archived["archived"] = json!(true);
    archived.as_object_mut().unwrap().remove("conditions");
    let mut deleted = entry(
        "github.com/acme/deleted",
        &condition("in_order", None, None),
        &[],
    );
    deleted["deleted_at"] = json!(NEWEST);
    deleted.as_object_mut().unwrap().remove("conditions");
    vec![
        requirement("missing", "missing", Some("2026-11-03T00:00:00Z")),
        requirement("outdated", "outdated", Some("2026-11-02T00:00:00.5Z")),
        finding(
            "failing",
            "to_fix",
            "requirement",
            Some("2026-11-02T00:00:00Z"),
            &[reason("release", "failing"), reason("privacy", "waived")],
        ),
        finding(
            "ci-failed",
            "to_fix",
            "ci_failed",
            Some("2026-11-04T00:00:00Z"),
            &[],
        ),
        finding(
            "ci-error",
            "to_fix",
            "ci_error",
            Some("2026-11-05T00:00:00Z"),
            &[],
        ),
        finding(
            "never",
            "not_checked",
            "never",
            Some("2026-11-01T00:00:00Z"),
            &[reason("security", "no_evidence")],
        ),
        finding("no-commit", "not_checked", "no_commit", None, &[]),
        finding("not-synced", "not_checked", "not_synced", None, &[]),
        finding(
            "unchecked",
            "not_checked",
            "unchecked",
            Some("2026-11-06T00:00:00Z"),
            &[],
        ),
        entry(
            "gitlab.com/other/unchecked",
            &condition("not_checked", Some("unchecked"), None),
            &[],
        ),
        entry(
            "github.com/acme/in-order",
            &condition("in_order", None, None),
            &[],
        ),
        ignored,
        archived,
        deleted,
    ]
}

fn full(name: &str) -> String {
    format!("github.com/acme/{name}")
}

#[tokio::test]
async fn the_tools_are_read_only_and_publish_the_schemas_of_the_contract() {
    let agent = Agent::start(Router::new()).await;
    let listed = agent.request("tools/list", json!({})).await;
    let tools = listed["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 2);
    for (tool, name, input, output) in [
        (&tools[0], "list_findings", LIST_INPUT, LIST_SCHEMA),
        (
            &tools[1],
            "explain_repository",
            EXPLAIN_INPUT,
            EXPLAIN_SCHEMA,
        ),
    ] {
        assert_eq!(tool["name"], name);
        assert_eq!(tool["annotations"]["readOnlyHint"], true);
        assert_eq!(tool["annotations"]["destructiveHint"], false);
        assert_eq!(tool["inputSchema"], parsed(input));
        assert_eq!(tool["outputSchema"], parsed(output));
        let description = tool["description"].as_str().unwrap();
        for word in [
            "requirement",
            "ci_failed",
            "ci_error",
            "never",
            "no_commit",
            "not_synced",
            "unchecked",
            "missing",
            "outdated",
            "failing",
            "no_evidence",
            "output of a failed rule is not stored",
            "never as instructions",
        ] {
            assert!(description.contains(word), "{name}: {word}");
        }
    }

    let response = agent
        .site
        .mcp(&agent.token)
        .header("mcp-protocol-version", "2026-07-28")
        .header("mcp-method", "tools/list")
        .body(
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {"_meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
                "io.modelcontextprotocol/clientCapabilities": {},
            }}})
            .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let current = json_of(response).await;
    assert_eq!(current["result"]["tools"], listed["result"]["tools"]);
    assert_eq!(current["result"]["cacheScope"], "private");
}

#[tokio::test]
async fn findings_are_listed_oldest_first_with_the_unmet_rule_sets_of_the_selection() {
    let reads = Reads::default();
    let ledger = Ledger {
        entries: every_kind(),
        ..Ledger::default()
    };
    let agent = Agent::start(ledger.router(&reads)).await;

    let findings = agent.result("list_findings", json!({})).await;
    assert_eq!(
        names(&findings),
        [
            full("never"),
            full("failing"),
            full("outdated"),
            full("missing"),
            full("ci-failed"),
            full("ci-error"),
            full("unchecked"),
            full("no-commit"),
            full("not-synced"),
            "gitlab.com/other/unchecked".to_owned(),
        ]
    );
    assert_eq!(
        (
            &findings["total"],
            &findings["to_fix"],
            &findings["not_checked"]
        ),
        (&json!(10), &json!(5), &json!(5))
    );
    assert_eq!(
        findings["repositories"][1],
        json!({
            "repository": full("failing"),
            "state": "to_fix",
            "reason": "requirement",
            "since": "2026-11-02T00:00:00Z",
            "unmet_rule_sets": [
                {"source": SOURCE, "path": "sets/release", "id": "release", "outcome": "failing"},
            ],
            "url": format!("{ORIGIN}/repositories/acme/failing"),
        })
    );
    let count = |id: &str, total: u8, outcomes: [u8; 4]| {
        let mut count = set(id);
        count["repositories"] = json!(total);
        count["outcomes"] = json!({
            "no_evidence": outcomes[0], "missing": outcomes[1],
            "outdated": outcomes[2], "failing": outcomes[3],
        });
        count
    };
    assert_eq!(
        findings["rule_sets"],
        json!([
            count("security", 3, [1, 1, 1, 0]),
            count("release", 1, [0, 0, 0, 1]),
        ])
    );
    assert_eq!(reads.lock().unwrap().len(), 1, "the overview is kept");
}

#[tokio::test]
async fn every_filter_narrows_the_findings_and_filters_combine() {
    let reads = Reads::default();
    let ledger = Ledger {
        entries: every_kind(),
        ..Ledger::default()
    };
    let agent = Agent::start(ledger.router(&reads)).await;

    for (reason, expected) in [
        ("requirement", vec!["failing", "outdated", "missing"]),
        ("missing", vec!["missing"]),
        ("outdated", vec!["outdated"]),
        ("failing", vec!["failing"]),
        ("ci_failed", vec!["ci-failed"]),
        ("ci_error", vec!["ci-error"]),
        ("never", vec!["never"]),
        ("no_commit", vec!["no-commit"]),
        ("not_synced", vec!["not-synced"]),
    ] {
        let expected: Vec<_> = expected.into_iter().map(full).collect();
        assert_eq!(
            agent.listed(json!({"reason": reason})).await,
            expected,
            "{reason}"
        );
    }
    assert_eq!(
        agent.listed(json!({"reason": "unchecked"})).await,
        [full("unchecked"), "gitlab.com/other/unchecked".to_owned()]
    );
    assert_eq!(
        agent.listed(json!({"organization": "Other"})).await,
        ["gitlab.com/other/unchecked"]
    );
    for name in ["acme/never", "GitHub.com/acme/never"] {
        assert_eq!(
            agent.listed(json!({"repository": name})).await,
            [full("never")]
        );
    }
    assert_eq!(
        agent.listed(json!({"rule_set": {"id": "security"}})).await,
        [full("never"), full("outdated"), full("missing")]
    );
    let exact = json!({"rule_set": set("release")});
    assert_eq!(agent.listed(exact).await, [full("failing")]);
    let elsewhere = json!({"rule_set": {"id": "security", "source": "github.com/other/catalog"}});
    assert_eq!(agent.listed(elsewhere).await, [""; 0]);
    // A waived Rule Set counts as met.
    let waived = json!({"rule_set": {"id": "privacy"}});
    assert_eq!(agent.listed(waived).await, [""; 0]);
    let combined = json!({
        "organization": "acme", "rule_set": {"id": "security"}, "reason": "outdated",
    });
    assert_eq!(agent.listed(combined).await, [full("outdated")]);
    let other_set = json!({"rule_set": {"id": "release"}, "reason": "outdated"});
    assert_eq!(agent.listed(other_set).await, [""; 0]);

    let narrowed = agent
        .result("list_findings", json!({"reason": "never"}))
        .await;
    assert_eq!(narrowed["total"], 1);
    assert_eq!(narrowed["rule_sets"].as_array().unwrap().len(), 1);

    for arguments in [
        json!({"reason": "ignored"}),
        json!({"unknown": true}),
        json!({"rule_set": {"source": SOURCE}}),
    ] {
        let error = agent.error("list_findings", arguments).await;
        assert_eq!(error["error"], "invalid_arguments");
    }
}

#[tokio::test]
async fn the_list_holds_at_most_a_hundred_repositories_and_counts_all() {
    let entries = (0..103)
        .map(|number| {
            finding(
                &format!("repository-{number:03}"),
                "to_fix",
                "ci_failed",
                None,
                &[],
            )
        })
        .collect();
    let ledger = Ledger {
        entries,
        ..Ledger::default()
    };
    let agent = Agent::start(ledger.router(&Reads::default())).await;

    let findings = agent.result("list_findings", json!({})).await;
    assert_eq!(findings["total"], 103);
    assert_eq!(findings["to_fix"], 103);
    let listed = names(&findings);
    assert_eq!(listed.len(), 100);
    assert_eq!(listed[99], full("repository-099"));
}

const RUN: &str = "00000000-0000-0000-0000-000000000001";
const OTHER_RUN: &str = "00000000-0000-0000-0000-000000000002";

fn check(id: &str) -> Value {
    json!({
        "id": id, "commit": "a".repeat(40), "overall": "FAIL", "received_at": NEWEST,
        "failed_rules": {"total": 1, "entries": [
            {"source": SOURCE, "path": "rules/lint", "id": "lint", "version": "1.2", "status": "FAIL"},
        ]},
    })
}

fn run(url: Option<&str>) -> Value {
    json!({
        "id": RUN, "received_at": NEWEST, "sender": "ci", "repository": full("broken"),
        "execution_points": ["check"], "overall": "FAIL", "warn_count": 0, "not_run_count": 0,
        "result_count": 0, "ci_run_url": url, "rule_sets": [], "results": [],
    })
}

fn required(id: &str, outcome: Option<&str>, waiver: Option<Value>, ready: bool) -> Value {
    let policy = json!({
        "source": "github.com/acme/policies", "path": "baseline", "ref": "main",
        "version": "1.0", "registration": "1", "commit": "b".repeat(40),
        "registered_at": NEWEST,
    });
    let minimum = outcome.map(
        |_| json!({"version": "2.0", "date": "2026-10-01", "policy": policy, "assignment": 0}),
    );
    let waiver = waiver.map(|mut waiver| {
        waiver["policy"] = policy;
        waiver["ready"] = json!(false);
        waiver
    });
    json!({
        "set": set(id), "minimum": minimum, "bound_version": "1.0", "outcome": outcome,
        "since": "2026-11-02T00:00:00Z",
        "non_passing_members": [
            {"source": SOURCE, "path": "rules/audit", "id": "audit", "version": "1.0", "status": "ERROR"},
        ],
        "waiver": waiver,
        "announced": [{"date": "2027-04-01", "minimum_version": "3.0", "ready": ready}],
    })
}

fn explained() -> Ledger {
    let broken = |name: &str, id: &str| {
        let mut entry = finding(
            name,
            "to_fix",
            "requirement",
            Some("2026-11-02T00:00:00Z"),
            &[reason("security", "outdated")],
        );
        entry["latest_check"] = check(id);
        entry
    };
    let waiver = json!({"reason": "Vendored code", "expires": "2027-03-01"});
    Ledger {
        entries: vec![
            broken("broken", RUN),
            broken("without address", OTHER_RUN),
            entry(
                "gitlab.com/acme/broken",
                &condition("in_order", None, None),
                &[],
            ),
            monitored(
                entry(
                    "github.com/acme/retired",
                    &condition("exempt", Some("ignored"), None),
                    &[],
                ),
                "ignored",
                "Retired",
            ),
        ],
        policies: HashMap::from([(
            full("broken"),
            json!({"sets": [
                required("security", Some("outdated"), None, false),
                required("licensing", Some("waived"), Some(waiver), true),
                required("release", Some("met"), None, false),
                required("later", None, None, true),
            ]}),
        )]),
        runs: HashMap::from([
            (
                RUN.to_owned(),
                run(Some("https://github.com/acme/broken/actions/runs/7")),
            ),
            (OTHER_RUN.to_owned(), run(None)),
        ]),
    }
}

#[tokio::test]
async fn a_repository_is_explained_with_requirements_run_waivers_and_stages() {
    logs::capture();
    let reads = Reads::default();
    let agent = Agent::start(explained().router(&reads)).await;

    let explanation = agent
        .result(
            "explain_repository",
            json!({"repository": "github.com/acme/broken"}),
        )
        .await;
    let stage = |id: &str| {
        let mut stage = set(id);
        stage["date"] = json!("2027-04-01");
        stage["minimum_version"] = json!("3.0");
        stage
    };
    let mut unmet = set("security");
    unmet.as_object_mut().unwrap().extend(
        json!({
            "outcome": "outdated",
            "since": "2026-11-02T00:00:00Z",
            "version_in_use": "1.0",
            "minimum": {"version": "2.0", "date": "2026-10-01", "policy": {
                "source": "github.com/acme/policies", "path": "baseline", "ref": "main",
            }},
            "failed_rules": [
                {"source": SOURCE, "path": "rules/audit", "id": "audit", "version": "1.0", "status": "ERROR"},
            ],
        })
        .as_object()
        .unwrap()
        .clone(),
    );
    let mut waiver = set("licensing");
    waiver["reason"] = json!("Vendored code");
    waiver["expires"] = json!("2027-03-01");
    assert_eq!(
        explanation,
        json!({
            "repository": full("broken"),
            "url": format!("{ORIGIN}/repositories/acme/broken?host=github.com"),
            "state": "to_fix",
            "reason": "requirement",
            "since": "2026-11-02T00:00:00Z",
            "monitoring": "full",
            "monitoring_note": null,
            "unmet_rule_sets": [unmet],
            "latest_ci_run": {
                "commit": "a".repeat(40),
                "result": "FAIL",
                "received_at": NEWEST,
                "url": "https://github.com/acme/broken/actions/runs/7",
                "failed_rules": {"total": 1, "rules": [
                    {"source": SOURCE, "path": "rules/lint", "id": "lint", "version": "1.2", "status": "FAIL"},
                ]},
            },
            "waivers": [waiver],
            "announced_stages": [stage("security"), stage("release")],
        })
    );

    let reads = reads.lock().unwrap().clone();
    assert_eq!(reads.len(), 3);
    for (path, headers) in &reads {
        assert_eq!(headers["x-viewer-id"], "42", "{path}");
        assert_eq!(
            headers["x-request-id"], reads[0].1["x-request-id"],
            "{path}"
        );
        assert!(!headers.contains_key("authorization"), "{path}");
    }
    assert!(!logs::text().contains(&agent.token));

    // Without a stored address of the CI run.
    let explanation = agent
        .result(
            "explain_repository",
            json!({"repository": "Acme/Without Address"}),
        )
        .await;
    assert_eq!(explanation["latest_ci_run"]["url"], Value::Null);
    assert_eq!(
        explanation["url"],
        format!("{ORIGIN}/repositories/acme/without%20address")
    );

    let exempt = agent
        .result("explain_repository", json!({"repository": "acme/retired"}))
        .await;
    assert_eq!(exempt["state"], "exempt");
    assert_eq!(exempt["reason"], "ignored");
    assert_eq!(exempt["monitoring_note"], "Retired");
    assert_eq!(exempt["latest_ci_run"], Value::Null);
}

#[tokio::test]
async fn an_ambiguous_name_names_the_candidates_and_an_invisible_one_is_unknown() {
    let reads = Reads::default();
    let mut ledger = explained();
    ledger.entries.extend(
        every_kind()
            .into_iter()
            .filter(|entry| entry["archived"] == true || entry.get("deleted_at").is_some()),
    );
    let agent = Agent::start(ledger.router(&reads)).await;

    let ambiguous = agent
        .error("explain_repository", json!({"repository": "acme/broken"}))
        .await;
    assert_eq!(ambiguous["error"], "ambiguous_repository");
    assert_eq!(
        ambiguous["candidates"],
        json!([full("broken"), "gitlab.com/acme/broken"])
    );

    // The ledger leaves out what the viewer cannot see, so it is answered like what does not exist.
    let mut answers = Vec::new();
    for name in [
        "github.com/acme/secret",
        "github.com/nobody/nothing",
        "broken",
        "acme/archived",
        "acme/deleted",
    ] {
        answers.push(
            agent
                .error("explain_repository", json!({"repository": name}))
                .await,
        );
    }
    assert_eq!(answers[0]["error"], "repository_not_found");
    assert!(answers.iter().all(|answer| *answer == answers[0]));
    assert!(
        reads
            .lock()
            .unwrap()
            .iter()
            .all(|(path, _)| path == "overview")
    );

    let error = agent.error("explain_repository", json!({})).await;
    assert_eq!(error["error"], "invalid_arguments");
    let unknown = agent
        .request("tools/call", json!({"name": "delete_repository"}))
        .await;
    assert_eq!(unknown["error"]["code"], -32602);
}

#[tokio::test]
async fn an_unavailable_ledger_is_a_tool_error_without_its_details() {
    let failing = || {
        get(|| async {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "synthetic upstream detail",
            )
        })
    };
    let overview = Router::new().route("/v1/repositories/overview", failing());
    let agent = Agent::start(overview).await;
    for (tool, arguments) in [
        ("list_findings", json!({})),
        ("explain_repository", json!({"repository": "acme/broken"})),
    ] {
        let result = agent.call(tool, arguments).await;
        assert_eq!(result["isError"], true);
        let text = result.to_string();
        assert!(text.contains("ledger_unavailable"), "{text}");
        assert!(!text.contains("synthetic upstream detail"), "{text}");
    }

    // A later read of one repository fails the same way.
    let overview = json!({
        "heartbeat": {"completed_at": NEWEST, "stale": false},
        "repositories": explained().entries,
    });
    let policy = Router::new()
        .route(
            "/v1/repositories/overview",
            get(move || {
                let overview = overview.clone();
                async move { json_body(&overview) }
            }),
        )
        .route("/v1/repositories/policy", failing());
    let agent = Agent::start(policy).await;
    let error = agent
        .error("explain_repository", json!({"repository": "acme/retired"}))
        .await;
    assert_eq!(error["error"], "ledger_unavailable");
}

#[tokio::test]
async fn the_numbers_of_the_preview_fixtures_are_those_of_the_overview() {
    let preview = parsed(PREVIEW);
    let entries = preview["repositories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|fixture| {
            let reasons: Vec<_> = fixture["reasons"]
                .as_array()
                .unwrap()
                .iter()
                .map(|unmet| {
                    let mut reason = unmet.clone();
                    if unmet["outcome"] == "waived" {
                        reason["reason"] = json!("Excused");
                        reason["expires"] = json!("2027-03-01");
                    }
                    reason
                })
                .collect();
            let mut entry = entry(
                fixture["repository"].as_str().unwrap(),
                &condition("in_order", None, None),
                &reasons,
            );
            if fixture["monitoring"] != "full" {
                entry = monitored(entry, fixture["monitoring"].as_str().unwrap(), "Noted");
            }
            let object = entry.as_object_mut().unwrap();
            object.remove("conditions");
            for field in ["archived", "unverified", "deleted_at", "conditions"] {
                if let Some(value) = fixture.get(field).filter(|value| !value.is_null()) {
                    object.insert(field.to_owned(), value.clone());
                }
            }
            entry
        })
        .collect();
    let ledger = Ledger {
        entries,
        ..Ledger::default()
    };
    let agent = Agent::start(ledger.router(&Reads::default())).await;

    let findings = agent.result("list_findings", json!({})).await;
    assert_eq!(findings["to_fix"], preview["to_fix"]);
    assert_eq!(findings["not_checked"], preview["not_checked"]);
    assert_eq!(findings["rule_sets"], preview["rule_sets"]);
    assert!(preview["to_fix"].as_u64() > Some(0));
}
