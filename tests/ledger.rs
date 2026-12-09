// @verifies REQ-0002, REQ-0024, REQ-0043.

use std::{
    future::pending,
    time::{Duration, Instant},
};

use axum::{
    Router,
    extract::{Path, RawQuery},
    http::{StatusCode, header},
    routing::get,
};
use cockpit::ledger::{LedgerClient, ReadError};
use serde_json::{Value, json};
use tokio::{net::TcpListener, task::JoinHandle};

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
    let latest = format!(
        "[ {}, {} ]",
        summary(ID, "org/<reported>"),
        summary(OTHER_ID, "org/second")
    );
    let detail = attestation(&json!({"status": "verified"})).to_string();
    let router = attestation_ledger(detail.clone()).route(
        "/v1/attestations/latest",
        get({
            let latest = latest.clone();
            move || async move { latest }
        }),
    );
    let (ledger, _mock) = mock_ledger(router).await;

    assert_eq!(
        ledger.latest_response("42").await.unwrap(),
        latest.as_bytes()
    );
    assert_eq!(
        ledger.attestation_response("42", ID).await.unwrap(),
        detail.as_bytes()
    );
    assert_eq!(
        ledger.attestation_response("42", OTHER_ID).await,
        Err(ReadError::NotFound)
    );
    for id in ["bad", "fake/../../latest", "?", "latest", ".."] {
        assert_eq!(
            ledger.attestation_response("42", id).await,
            Err(ReadError::InvalidId)
        );
    }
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
    let mut missing_field = summary(ID, "org/second");
    missing_field.as_object_mut().unwrap().remove("commit");
    let mut wrong_type = summary(ID, "org/second");
    wrong_type["warn_count"] = json!("1");
    for body in [
        json!([missing_field]).to_string(),
        json!([wrong_type]).to_string(),
        json!(summary(ID, "org/second")).to_string(),
        "[".to_owned(),
    ] {
        let router = Router::new().route(
            "/v1/attestations/latest",
            get(move || {
                let body = body.clone();
                async move { body }
            }),
        );
        let (ledger, _mock) = mock_ledger(router).await;
        assert_eq!(
            ledger.latest_response("42").await,
            Err(ReadError::Unavailable)
        );
    }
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
async fn accepts_an_empty_latest_list() {
    let (ledger, _mock) =
        mock_ledger(Router::new().route("/v1/attestations/latest", get(|| async { "[]" }))).await;
    assert_eq!(ledger.latest_response("42").await.unwrap(), "[]".as_bytes());
}

#[tokio::test]
async fn redirects_and_invalid_payloads_are_ledger_failures() {
    let router = Router::new()
        .route(
            "/v1/attestations/latest",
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
        ledger.latest_response("42").await,
        Err(ReadError::Unavailable)
    );
    assert_eq!(
        ledger.attestation_response("42", ID).await,
        Err(ReadError::Unavailable)
    );
}

#[tokio::test]
async fn ledger_read_has_a_request_deadline() {
    let router = Router::new().route("/v1/attestations/latest", get(pending::<&'static str>));
    let (ledger, _mock) = mock_ledger(router).await;
    let start = Instant::now();
    let result = tokio::time::timeout(Duration::from_secs(10), ledger.latest_response("42")).await;
    assert_eq!(result.unwrap(), Err(ReadError::Unavailable));
    assert!(start.elapsed() >= Duration::from_secs(4));
}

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
                Some("limit=1&before=x") => (StatusCode::OK, "[]".to_owned()),
                Some("sender=ci&sender=bot&overall=FAIL&execution_point=pre-push&q=a+b") => {
                    (StatusCode::OK, "[]".to_owned())
                }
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
        ledger.list_response("42", Some("limit=0")).await,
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
