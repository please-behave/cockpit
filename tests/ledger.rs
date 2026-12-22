// @verifies REQ-0002, REQ-0024, REQ-0043, REQ-0045.

#[path = "support/logs.rs"]
mod logs;

use std::{
    future::pending,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Router,
    extract::{Path, RawQuery},
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use cockpit::ledger::{LedgerClient, Monitoring, ReadError, Report, WriteError, with_request_id};
use serde_json::{Value, json};
use tokio::{net::TcpListener, task::JoinHandle};
use uuid::Uuid;

const ID: &str = "00000000-0000-0000-0000-000000000001";
const OTHER_ID: &str = "00000000-0000-0000-0000-000000000002";

struct MockLedger(JoinHandle<()>);

impl Drop for MockLedger {
    fn drop(&mut self) {
        self.0.abort();
    }
}

async fn mock_ledger(router: Router) -> (LedgerClient, MockLedger) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    (LedgerClient::new(&base).unwrap(), MockLedger(task))
}

fn summary(id: &str, repository: &str) -> Value {
    json!({
        "id": id,
        "received_at": "2026-10-20T00:00:00Z",
        "sender": "github",
        "repository": repository,
        "commit": "e2c8d2a",
        "execution_points": ["check", "release"],
        "overall": "FAIL",
        "warn_count": 1,
        "not_run_count": 1,
        "result_count": 3
    })
}

fn attestation(verification: &Value) -> Value {
    let mut value = summary(ID, "org/<reported>");
    value["rule_sets"] = json!([{
        "source": "github.com/org/catalog",
        "path": "sets/baseline",
        "id": "baseline",
        "version": "1.0",
        "execution_points": ["check"]
    }]);
    value["results"] = json!([
        {"id": "first", "kind": "review", "status": "WARN", "verification": verification}
    ]);
    value
}

fn attestation_ledger(body: String) -> Router {
    Router::new().route(
        "/v1/attestations/{id}",
        get(move |Path(id): Path<String>| {
            let body = body.clone();
            async move {
                match id.as_str() {
                    ID => (StatusCode::OK, body),
                    OTHER_ID => (StatusCode::NOT_FOUND, String::new()),
                    _ => (StatusCode::BAD_REQUEST, String::new()),
                }
            }
        }),
    )
}

#[tokio::test]
async fn forwards_valid_responses_with_the_reported_bytes() {
    let newest = format!(
        "[ {}, {} ]",
        summary(ID, "org/<reported>"),
        summary(OTHER_ID, "org/second")
    );
    let detail = attestation(&json!({"status": "verified"})).to_string();
    let router = attestation_ledger(detail.clone()).route(
        "/v1/attestations/newest-by-point",
        get({
            let newest = newest.clone();
            move || async move { newest }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;

    assert_eq!(
        ledger.newest_by_point_response("42", None).await.unwrap(),
        newest.as_bytes()
    );
    assert_eq!(
        ledger.attestation_response("42", ID).await.unwrap(),
        detail.as_bytes()
    );
    assert_eq!(
        ledger.attestation_response("42", OTHER_ID).await,
        Err(ReadError::NotFound)
    );
    for id in [
        "bad",
        "fake/../../latest",
        "?",
        "latest",
        "newest-by-point",
        "..",
    ] {
        assert_eq!(
            ledger.attestation_response("42", id).await,
            Err(ReadError::InvalidId)
        );
    }
}

#[tokio::test]
async fn forwards_unknown_fields_from_later_ledger_releases() {
    let report = r#"{ "repositories": 0, "exemptions": [], "future_field": true }"#;
    let rules = r#"[{
        "source": "github.com/org/catalog", "path": "rules/check", "id": "check",
        "version": "1.0", "kind": "check", "owner": "org", "rule_sets": [],
        "archived": false, "scan": { "through": 1, "registrations": 1, "future_nested": 2 },
        "future_field": null
    }]"#;
    let rule_sets = r#"[{
        "source": "github.com/org/catalog", "path": "sets/base", "id": "base",
        "version": "1.0", "name": "Baseline", "member_count": 1, "archived": false,
        "scan": { "through": 1, "registrations": 1, "future_nested": 2 }
    }]"#;
    let router = Router::new()
        .route("/v1/reports/exemptions", get(move || async move { report }))
        .route("/v1/rules", get(move || async move { rules }))
        .route("/v1/rule-sets", get(move || async move { rule_sets }));
    let (ledger, _mock) = mock_ledger(router).await;

    assert_eq!(
        ledger
            .report_response(Report::Exemptions, "42", None)
            .await
            .unwrap(),
        report.as_bytes()
    );
    assert_eq!(
        ledger.rules_response("42", None).await.unwrap(),
        rules.as_bytes()
    );
    assert_eq!(
        ledger.rule_sets_response("42", None).await.unwrap(),
        rule_sets.as_bytes()
    );
}

#[tokio::test]
async fn rejects_missing_or_invalid_verification() {
    let valid = attestation(&json!({"status": "verified"}));
    let mut missing = valid.clone();
    missing["results"][0]
        .as_object_mut()
        .unwrap()
        .remove("verification");
    let mut bodies = vec![missing];
    for verification in [
        json!({"status": "unverified"}),
        json!({"status": "unverified", "reason": "unknown"}),
        json!({"status": "verified", "reason": "mismatch"}),
        json!({"status": "unknown"}),
    ] {
        bodies.push(attestation(&verification));
    }
    for body in bodies {
        let (ledger, _mock) = mock_ledger(attestation_ledger(body.to_string())).await;
        assert_eq!(
            ledger.attestation_response("42", ID).await,
            Err(ReadError::Unavailable)
        );
    }
}

#[tokio::test]
async fn rejects_responses_that_violate_the_schema_of_their_contract() {
    logs::capture();
    let mut missing_field = summary(ID, "org/second");
    missing_field.as_object_mut().unwrap().remove("sender");
    let mut wrong_type = summary(ID, "org/second");
    wrong_type["warn_count"] = json!("1");
    for body in [
        json!([missing_field]).to_string(),
        json!([wrong_type]).to_string(),
        json!(summary(ID, "org/second")).to_string(),
        "[".to_owned(),
    ] {
        let router = Router::new().route(
            "/v1/attestations/newest-by-point",
            get(move || {
                let body = body.clone();
                async move { body }
            }),
        );
        let (ledger, _mock) = mock_ledger(router).await;
        assert_eq!(
            ledger.newest_by_point_response("42", None).await,
            Err(ReadError::Unavailable)
        );
    }
    let lines = logs::with_message("ledger read failed");
    let reasons: Vec<_> = lines.iter().map(|line| line["reason"].clone()).collect();
    assert_eq!(
        reasons,
        [
            "schema_mismatch",
            "schema_mismatch",
            "schema_mismatch",
            "invalid_json"
        ]
    );
}

#[tokio::test]
async fn forwards_hook_run_links_in_history_and_detail() {
    let mut hook_point = summary(ID, "org/second");
    hook_point.as_object_mut().unwrap().remove("commit");
    hook_point["execution_points"] = json!(["pre-commit"]);
    hook_point["agent"] = json!("claude");
    hook_point["linked_commit"] = json!("e".repeat(40));
    hook_point["warn_count"] = json!(0);
    hook_point["not_run_count"] = json!(0);
    hook_point["result_count"] = json!(0);
    let body = json!([&hook_point]).to_string();
    hook_point["rule_sets"] = json!([]);
    hook_point["results"] = json!([]);
    let detail = hook_point.to_string();
    let served = body.clone();
    let router = attestation_ledger(detail.clone()).route(
        "/v1/attestations",
        get(move || {
            let served = served.clone();
            async move { served }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.list_response("42", None).await.unwrap(),
        body.as_bytes()
    );
    assert_eq!(
        ledger.attestation_response("42", ID).await.unwrap(),
        detail.as_bytes()
    );
}

#[tokio::test]
async fn accepts_an_empty_newest_by_point_list() {
    let (ledger, _mock) = mock_ledger(
        Router::new().route("/v1/attestations/newest-by-point", get(|| async { "[]" })),
    )
    .await;
    assert_eq!(
        ledger.newest_by_point_response("42", None).await.unwrap(),
        "[]".as_bytes()
    );
}

#[tokio::test]
async fn redirects_and_invalid_payloads_are_ledger_failures() {
    let router = Router::new()
        .route(
            "/v1/attestations/newest-by-point",
            get(|| async {
                (
                    StatusCode::TEMPORARY_REDIRECT,
                    [(header::LOCATION, "/elsewhere")],
                )
            }),
        )
        .route("/elsewhere", get(|| async { "[]" }))
        .route(
            "/v1/attestations/{id}",
            get(|| async { "synthetic upstream detail" }),
        );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.newest_by_point_response("42", None).await,
        Err(ReadError::Unavailable)
    );
    assert_eq!(
        ledger.attestation_response("42", ID).await,
        Err(ReadError::Unavailable)
    );
}

#[tokio::test]
async fn ledger_read_has_a_request_deadline() {
    let router = Router::new().route(
        "/v1/attestations/newest-by-point",
        get(pending::<&'static str>),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    let start = Instant::now();
    let result = tokio::time::timeout(
        Duration::from_secs(10),
        ledger.newest_by_point_response("42", None),
    )
    .await;
    assert_eq!(result.unwrap(), Err(ReadError::Unavailable));
    assert!(start.elapsed() >= Duration::from_secs(4));
}

#[tokio::test]
async fn history_reports_outlast_the_request_deadline_of_other_reads() {
    let router = Router::new().route(
        "/v1/reports/compliance",
        get(|| async {
            tokio::time::sleep(Duration::from_secs(6)).await;
            StatusCode::BAD_REQUEST
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.report_response(Report::Compliance, "42", None).await,
        Err(ReadError::InvalidQuery)
    );
}

#[tokio::test]
async fn reads_the_newest_run_per_execution_point_with_the_repository_query() {
    const QUERY: &str = "repository=github.com%2Forg%2Fsecond";
    let mut pre_commit = summary(ID, "github.com/org/second");
    pre_commit.as_object_mut().unwrap().remove("commit");
    pre_commit["execution_points"] = json!(["pre-commit"]);
    pre_commit["execution_point"] = json!("pre-commit");
    let mut unnamed = summary(OTHER_ID, "github.com/org/second");
    unnamed["execution_points"] = json!([]);
    let body = json!([unnamed, pre_commit]).to_string();
    let served = body.clone();
    let router = Router::new().route(
        "/v1/attestations/newest-by-point",
        get(move |RawQuery(query): RawQuery| {
            let served = served.clone();
            async move {
                if query.as_deref() == Some(QUERY) {
                    (StatusCode::OK, served)
                } else {
                    (StatusCode::BAD_REQUEST, String::new())
                }
            }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger
            .newest_by_point_response("42", Some(QUERY))
            .await
            .unwrap(),
        body.as_bytes()
    );
    assert_eq!(
        ledger.newest_by_point_response("42", None).await,
        Err(ReadError::InvalidQuery)
    );
}

const RULE_RUNS: &str = "rule_source=github.com%2Forg%2Frules&rule_path=checks%2Flicense&rule_id=license-file&rule_version=2.0&rule_status=FAIL&repository=org%2Fapp";

#[tokio::test]
async fn reads_a_page_of_the_list_with_the_given_query() {
    let router = Router::new().route(
        "/v1/attestations",
        get(|RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                None => (
                    StatusCode::OK,
                    json!([summary(OTHER_ID, "org/second")]).to_string(),
                ),
                Some(
                    "limit=1&before=x"
                    | "sender=ci&sender=bot&overall=FAIL&execution_point=pre-push&q=a+b"
                    | RULE_RUNS,
                ) => (StatusCode::OK, "[]".to_owned()),
                Some(_) => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.list_response("42", None).await.unwrap(),
        json!([summary(OTHER_ID, "org/second")])
            .to_string()
            .as_bytes()
    );
    assert_eq!(
        ledger
            .list_response("42", Some("limit=1&before=x"))
            .await
            .unwrap(),
        "[]".as_bytes()
    );
    assert_eq!(
        ledger
            .list_response(
                "42",
                Some("sender=ci&sender=bot&overall=FAIL&execution_point=pre-push&q=a+b")
            )
            .await
            .unwrap(),
        "[]".as_bytes()
    );
    assert_eq!(
        ledger.list_response("42", Some(RULE_RUNS)).await.unwrap(),
        "[]".as_bytes()
    );
    assert_eq!(
        ledger.list_response("42", Some("limit=0")).await,
        Err(ReadError::InvalidQuery)
    );
}

// @verifies REQ-0011, REQ-0021.
#[tokio::test]
async fn reads_the_count_of_the_list_and_validates_it() {
    const SCOPED: &str = "platform=github&host=github.com&owner=acme&from=2026-01-01&to=2026-01-30";
    let router = Router::new().route(
        "/v1/attestations/count",
        get(|RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(SCOPED) => (StatusCode::OK, r#"{"total":3213}"#),
                Some("mine=true") => (StatusCode::OK, r#"{"total":-1}"#),
                _ => (StatusCode::BAD_REQUEST, ""),
            }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.count_response("42", Some(SCOPED)).await.unwrap(),
        r#"{"total":3213}"#.as_bytes()
    );
    assert_eq!(
        ledger.count_response("42", Some("mine=true")).await,
        Err(ReadError::Unavailable)
    );
    assert_eq!(
        ledger.count_response("42", None).await,
        Err(ReadError::InvalidQuery)
    );
}

#[tokio::test]
async fn a_failed_list_read_is_a_ledger_failure() {
    let router = Router::new().route(
        "/v1/attestations",
        get(|| async { (StatusCode::BAD_GATEWAY, "synthetic upstream detail") }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    assert_eq!(
        ledger.list_response("42", None).await,
        Err(ReadError::Unavailable)
    );
}

#[tokio::test]
async fn viewer_sign_in_eligibility_names_the_viewer_and_validates_the_answer() {
    let (client, _server) = mock_ledger(Router::new().route(
        "/v1/viewer/access",
        get(|headers: axum::http::HeaderMap| async move {
            let body = match headers["x-viewer-id"].to_str().unwrap() {
                "7" => json!({"eligible": true}),
                "8" => json!({"eligible": false}),
                _ => json!({"eligible": "yes"}),
            };
            (
                [(header::CONTENT_TYPE, "application/json")],
                body.to_string(),
            )
        }),
    ))
    .await;
    assert_eq!(client.viewer_may_sign_in(7).await, Ok(true));
    assert_eq!(client.viewer_may_sign_in(8).await, Ok(false));
    assert_eq!(
        client.viewer_may_sign_in(9).await,
        Err(ReadError::Unavailable)
    );
}

#[tokio::test]
async fn every_ledger_request_of_a_scope_carries_its_request_id() {
    type Seen = Arc<Mutex<Vec<(&'static str, Option<String>)>>>;
    fn record(seen: &Seen, route: &'static str, headers: &HeaderMap) {
        let id = headers
            .get("x-request-id")
            .map(|value| value.to_str().unwrap().to_owned());
        seen.lock().unwrap().push((route, id));
    }
    let seen = Seen::default();
    let (reads, writes, access) = (seen.clone(), seen.clone(), seen.clone());
    let router = Router::new()
        .route(
            "/v1/attestations/newest-by-point",
            get(move |headers: HeaderMap| async move {
                record(&reads, "read", &headers);
                "[]"
            }),
        )
        .route(
            "/v1/repositories/monitoring/clear",
            post(move |headers: HeaderMap| async move {
                record(&writes, "write", &headers);
                StatusCode::NO_CONTENT
            }),
        )
        .route(
            "/v1/viewer/access",
            get(move |headers: HeaderMap| async move {
                record(&access, "access", &headers);
                json!({"eligible": true}).to_string()
            }),
        );
    let (ledger, _mock) = mock_ledger(router).await;
    let id = Uuid::now_v7();

    with_request_id(id, async {
        ledger.newest_by_point_response("42", None).await.unwrap();
        ledger
            .write_monitoring("a/b/c", ("42", "Viewer"), Monitoring::Clear)
            .await
            .unwrap();
        assert!(ledger.viewer_may_sign_in(42).await.unwrap());
    })
    .await;
    ledger.newest_by_point_response("42", None).await.unwrap();

    let id = Some(id.to_string());
    assert_eq!(
        *seen.lock().unwrap(),
        [
            ("read", id.clone()),
            ("write", id.clone()),
            ("access", id),
            ("read", None),
        ]
    );
}

#[tokio::test]
async fn failed_reads_log_a_short_message_and_a_reason_code() {
    logs::capture();
    let router = Router::new()
        .route(
            "/v1/attestations/newest-by-point",
            get(|| async { "not json" }),
        )
        .route("/v1/rules", get(|| async { "{}" }))
        .route(
            "/v1/rule-sets",
            get(|| async { (StatusCode::BAD_GATEWAY, "synthetic upstream error") }),
        );
    let (ledger, _mock) = mock_ledger(router).await;
    let unreachable = LedgerClient::new("http://127.0.0.1:1").unwrap();

    for result in [
        ledger.newest_by_point_response("42", None).await,
        ledger.rules_response("42", None).await,
        ledger.rule_sets_response("42", None).await,
        unreachable.newest_by_point_response("42", None).await,
    ] {
        assert_eq!(result, Err(ReadError::Unavailable));
    }

    let lines = logs::with_message("ledger read failed");
    let reasons: Vec<_> = lines.iter().map(|line| line["reason"].clone()).collect();
    assert_eq!(
        reasons,
        ["invalid_json", "schema_mismatch", "request_failed"]
    );
    let unexpected = logs::with_message("unexpected ledger status");
    assert_eq!(unexpected.len(), 1);
    assert_eq!(unexpected[0]["ledger_status"], 502);
    assert!(unexpected[0].get("status").is_none());
    assert!(
        lines
            .iter()
            .chain(&unexpected)
            .all(|line| line["level"] == "WARN")
    );
    assert!(!logs::text().contains("synthetic upstream error"));
    assert!(!logs::text().contains("127.0.0.1"));
}

#[tokio::test]
async fn failed_writes_log_a_short_message_and_a_reason_code() {
    logs::capture();
    let router = Router::new().route(
        "/v1/repositories/monitoring/clear",
        post(|| async { StatusCode::BAD_GATEWAY }),
    );
    let (ledger, _mock) = mock_ledger(router).await;
    let unreachable = LedgerClient::new("http://127.0.0.1:1").unwrap();

    for client in [&ledger, &unreachable] {
        assert_eq!(
            client
                .write_monitoring("a/b/c", ("42", "Viewer"), Monitoring::Clear)
                .await,
            Err(WriteError::Unavailable)
        );
    }

    let failed = logs::with_message("ledger write failed");
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["reason"], "request_failed");
    let unexpected = logs::with_message("unexpected ledger status");
    assert_eq!(unexpected.len(), 1);
    assert_eq!(unexpected[0]["ledger_status"], 502);
}
