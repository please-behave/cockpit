// @verifies REQ-0045, REQ-0066.

#[path = "support/logs.rs"]
mod logs;

#[path = "support/auth_settings.rs"]
mod support;

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use axum::{
    Router,
    extract::{RawQuery, Request, State},
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar};
use cockpit::{
    auth::{Auth, GitHubEndpoints},
    cache::ResponseCache,
    ledger::LedgerClient,
    web,
};
use reqwest::{Client, RequestBuilder};
use serde_json::{Value, json};
use tokio::{net::TcpListener, task::JoinHandle};

const SESSION: &str = "__Host-cockpit-session";
const OVERVIEW: &str = "/v1/repositories/overview";
const REPORT: &str = "/v1/reports/exemptions";
const RULES: &str = "/v1/rules";
const RULE_FAILURES: &str = "/v1/rules/failures";
const POLICY_SUMMARY: &str = "/v1/policy-bindings/summary";
const SET_COMPLIANCE: &str = "/v1/rule-sets/compliance";
const VIEWER: &str = "42";
const OTHER_VIEWER: &str = "77";

struct Server {
    origin: String,
    task: JoinHandle<()>,
}

impl Server {
    async fn start(router: Router) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async { axum::serve(listener, router).await.unwrap() });
        Self { origin, task }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// A read of the ledger: viewer, path and query.
type Read = (String, String, Option<String>);

/// The ledger's answers, counted per read; `served` tells the reads apart.
#[derive(Clone, Default)]
struct Ledger {
    reads: Arc<Mutex<HashMap<Read, u64>>>,
    failing: Arc<AtomicBool>,
    invalid: Arc<AtomicBool>,
    padding: Arc<AtomicU64>,
}

impl Ledger {
    fn reads(&self, viewer: &str, path: &str, query: Option<&str>) -> u64 {
        let reads = self.reads.lock().unwrap();
        reads
            .get(&(viewer.into(), path.into(), query.map(Into::into)))
            .copied()
            .unwrap_or_default()
    }
}

async fn ledger_read(
    State(ledger): State<Ledger>,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
    request: Request,
) -> axum::response::Response {
    let viewer = headers["x-viewer-id"].to_str().unwrap().to_owned();
    let path = request.uri().path().to_owned();
    let served = {
        let mut reads = ledger.reads.lock().unwrap();
        let count = reads
            .entry((viewer.clone(), path.clone(), query))
            .or_default();
        *count += 1;
        *count
    };
    if ledger.failing.load(Ordering::SeqCst) {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let padding = "x".repeat(usize::try_from(ledger.padding.load(Ordering::SeqCst)).unwrap());
    let body = match (path.as_str(), ledger.invalid.load(Ordering::SeqCst)) {
        (_, true) => json!({"repositories": "invalid"}),
        (OVERVIEW, false) => json!({
            "heartbeat": {"completed_at": null, "stale": false},
            "repositories": [],
            "served": served, "viewer": viewer, "padding": padding
        }),
        (REPORT, false) => json!({
            "repositories": 0, "exemptions": [], "served": served, "viewer": viewer, "padding": padding
        }),
        (POLICY_SUMMARY, false) => json!({"policies": [], "served": served}),
        (RULE_FAILURES, false) => json!({
            "repositories": 0, "total": 0, "entries": [], "served": served
        }),
        _ => json!([]),
    };
    (
        [(header::CONTENT_TYPE, "application/json")],
        body.to_string(),
    )
        .into_response()
}

struct Site {
    client: Client,
    cockpit: Server,
    ledger: Ledger,
    _ledger_server: Server,
    offset: Arc<AtomicU64>,
    cache: ResponseCache,
}

impl Site {
    async fn start() -> Self {
        Self::with_capacity(cockpit::cache::CAPACITY).await
    }

    async fn with_capacity(capacity: usize) -> Self {
        let ledger = Ledger::default();
        let ledger_server = Server::start(
            Router::new()
                .route(OVERVIEW, get(ledger_read))
                .route(REPORT, get(ledger_read))
                .route(RULES, get(ledger_read))
                .route(RULE_FAILURES, get(ledger_read))
                .route(POLICY_SUMMARY, get(ledger_read))
                .route(SET_COMPLIANCE, get(ledger_read))
                .route(
                    "/v1/repositories/monitoring/clear",
                    post(|| async { StatusCode::NO_CONTENT }),
                )
                .with_state(ledger.clone()),
        )
        .await;
        let auth = Auth::new(
            support::AUTH_SETTINGS[0].1,
            support::AUTH_SETTINGS[1].1,
            support::AUTH_SETTINGS[2].1,
            support::AUTH_SETTINGS[3].1,
            GitHubEndpoints {
                authorize: "https://github.example.test/authorize",
                token: "https://github.example.test/token",
                user: "https://github.example.test/user",
            },
        )
        .unwrap();
        let offset = Arc::new(AtomicU64::new(0));
        let start = Instant::now();
        let clock_offset = offset.clone();
        let cache = ResponseCache::new(capacity, move || {
            start + Duration::from_secs(clock_offset.load(Ordering::SeqCst))
        });
        let cockpit = Server::start(web::router_with_cache(
            LedgerClient::new(&ledger_server.origin).unwrap(),
            &auth,
            cache.clone(),
        ))
        .await;
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Self {
            client,
            cockpit,
            ledger,
            _ledger_server: ledger_server,
            offset,
            cache,
        }
    }

    fn advance(&self, seconds: u64) {
        self.offset.fetch_add(seconds, Ordering::SeqCst);
    }

    fn get(&self, viewer: &str, path: &str) -> RequestBuilder {
        self.client
            .get(format!("{}{path}", self.cockpit.origin))
            .header(header::COOKIE, session(viewer))
    }

    async fn read(&self, viewer: &str, path: &str) -> (Option<String>, Value) {
        Self::body(self.get(viewer, path)).await
    }

    async fn fresh_read(&self, viewer: &str, path: &str) -> (Option<String>, Value) {
        Self::body(
            self.get(viewer, path)
                .header(header::CACHE_CONTROL, "no-cache"),
        )
        .await
    }

    async fn body(request: RequestBuilder) -> (Option<String>, Value) {
        let response = request.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let age = response
            .headers()
            .get(header::AGE)
            .map(|age| age.to_str().unwrap().to_owned());
        (age, response.json().await.unwrap())
    }

    async fn status(&self, viewer: &str, path: &str) -> StatusCode {
        self.get(viewer, path).send().await.unwrap().status()
    }
}

fn session(viewer: &str) -> String {
    let bytes: Vec<_> = (0..64).collect();
    let response = PrivateCookieJar::new(Key::from(&bytes))
        .add(Cookie::new(SESSION, format!("4102444800:{viewer}:Viewer")))
        .into_response();
    let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
    let cookie = Cookie::parse_encoded(cookie.to_owned()).unwrap();
    format!("{}", cookie.encoded().stripped())
}

#[tokio::test]
async fn overview_reads_within_a_minute_reach_the_ledger_once() {
    let site = Site::start().await;

    let (age, first) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    site.advance(59);
    let (age, second) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("59"));
    assert_eq!(second, first);
    assert_eq!(site.ledger.reads(VIEWER, OVERVIEW, None), 1);

    site.advance(1);
    let (age, third) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    assert_eq!(third["served"], 2);
    assert_eq!(site.ledger.reads(VIEWER, OVERVIEW, None), 2);
}

#[tokio::test]
async fn report_and_rule_failure_reads_are_kept_for_fifteen_minutes() {
    let site = Site::start().await;
    let paths = [
        format!("{REPORT}?owner=org"),
        format!(
            "{RULE_FAILURES}?rule_source=s&rule_path=p&rule_id=i&from=2026-12-01&to=2026-12-01"
        ),
    ];

    for path in &paths {
        site.read(VIEWER, path).await;
    }
    site.advance(15 * 60 - 1);
    for path in &paths {
        let (age, report) = site.read(VIEWER, path).await;
        assert_eq!(age.as_deref(), Some("899"), "{path}");
        assert_eq!(report["served"], 1, "{path}");
    }

    site.advance(1);
    for path in &paths {
        let (age, report) = site.read(VIEWER, path).await;
        assert_eq!(age.as_deref(), Some("0"), "{path}");
        assert_eq!(report["served"], 2, "{path}");
    }
}

#[tokio::test]
async fn policy_summary_and_rule_set_compliance_reads_are_kept_for_a_minute() {
    let site = Site::start().await;
    let summary = format!("{POLICY_SUMMARY}?platform=github&host=github.com&owner=org");
    let compliance = format!("{SET_COMPLIANCE}?source=github.com/org/rules&path=.&id=base");

    for path in [&summary, &compliance] {
        site.read(VIEWER, path).await;
    }
    site.advance(59);
    for path in [&summary, &compliance] {
        let (age, _) = site.read(VIEWER, path).await;
        assert_eq!(age.as_deref(), Some("59"));
    }
    site.advance(1);
    for path in [&summary, &compliance] {
        let (age, _) = site.read(VIEWER, path).await;
        assert_eq!(age.as_deref(), Some("0"));
    }
    let query = |path: &str| path.split_once('?').unwrap().1.to_owned();
    assert_eq!(
        site.ledger
            .reads(VIEWER, POLICY_SUMMARY, Some(&query(&summary))),
        2
    );
    assert_eq!(
        site.ledger
            .reads(VIEWER, SET_COMPLIANCE, Some(&query(&compliance))),
        2
    );
}

#[tokio::test]
async fn a_viewer_never_receives_an_entry_of_another_viewer() {
    let site = Site::start().await;

    let (_, own) = site.read(VIEWER, OVERVIEW).await;
    let (age, other) = site.read(OTHER_VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    assert_eq!(own["viewer"], VIEWER);
    assert_eq!(other["viewer"], OTHER_VIEWER);
    assert_eq!(site.ledger.reads(OTHER_VIEWER, OVERVIEW, None), 1);
}

#[tokio::test]
async fn differing_queries_are_kept_apart_and_scope_parameters_do_not_count() {
    let site = Site::start().await;

    site.read(VIEWER, &format!("{OVERVIEW}?include_archived=true"))
        .await;
    let (age, _) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    assert_eq!(
        site.ledger
            .reads(VIEWER, OVERVIEW, Some("include_archived=true")),
        1
    );
    assert_eq!(site.ledger.reads(VIEWER, OVERVIEW, None), 1);

    site.read(
        VIEWER,
        &format!("{OVERVIEW}?include_archived=true&viewer=other"),
    )
    .await;
    assert_eq!(
        site.ledger
            .reads(VIEWER, OVERVIEW, Some("include_archived=true")),
        1
    );

    for query in [
        "include_archived=true&include_deleted=true",
        "include_archived=true&include_unverified=true",
        "include_archived=true&include_deleted=true&include_unverified=true",
    ] {
        let (age, _) = site.read(VIEWER, &format!("{OVERVIEW}?{query}")).await;
        assert_eq!(age.as_deref(), Some("0"));
        assert_eq!(site.ledger.reads(VIEWER, OVERVIEW, Some(query)), 1);
    }
}

#[tokio::test]
async fn no_cache_reads_the_ledger_and_renews_the_entry() {
    let site = Site::start().await;

    site.read(VIEWER, OVERVIEW).await;
    site.advance(30);
    let (age, fresh) = site.fresh_read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    assert_eq!(fresh["served"], 2);

    site.advance(45);
    let (age, kept) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("45"));
    assert_eq!(kept["served"], 2);
}

#[tokio::test]
async fn a_write_and_sign_out_drop_the_entries_of_the_viewer() {
    let site = Site::start().await;
    site.read(VIEWER, OVERVIEW).await;
    site.read(OTHER_VIEWER, OVERVIEW).await;

    let written = site
        .client
        .post(format!(
            "{}/v1/repositories/monitoring/clear",
            site.cockpit.origin
        ))
        .header(header::COOKIE, session(VIEWER))
        .header("sec-fetch-site", "same-origin")
        .json(&json!({"repository": "github.com/org/repo"}))
        .send()
        .await
        .unwrap();
    assert_eq!(written.status(), StatusCode::NO_CONTENT);
    let (_, after_write) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(after_write["served"], 2);
    let (age, _) = site.read(OTHER_VIEWER, OVERVIEW).await;
    assert_eq!(age.as_deref(), Some("0"));
    assert_eq!(site.ledger.reads(OTHER_VIEWER, OVERVIEW, None), 1);

    let signed_out = site
        .get(VIEWER, "/sign-out")
        .header("sec-fetch-site", "same-origin")
        .send()
        .await
        .unwrap();
    assert_eq!(signed_out.status(), StatusCode::SEE_OTHER);
    let (_, after_sign_out) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(after_sign_out["served"], 3);
}

#[tokio::test]
async fn a_failed_or_invalid_response_is_not_kept() {
    let site = Site::start().await;

    site.ledger.failing.store(true, Ordering::SeqCst);
    assert_eq!(
        site.status(VIEWER, OVERVIEW).await,
        StatusCode::SERVICE_UNAVAILABLE
    );
    site.ledger.failing.store(false, Ordering::SeqCst);
    site.ledger.invalid.store(true, Ordering::SeqCst);
    assert_eq!(
        site.status(VIEWER, OVERVIEW).await,
        StatusCode::SERVICE_UNAVAILABLE
    );
    site.ledger.invalid.store(false, Ordering::SeqCst);
    assert_eq!(site.cache.size(), 0);

    let (_, overview) = site.read(VIEWER, OVERVIEW).await;
    assert_eq!(overview["served"], 3);
}

#[tokio::test]
async fn the_least_recently_used_entries_go_first_at_the_bound() {
    let site = Site::with_capacity(3000).await;
    site.ledger.padding.store(800, Ordering::SeqCst);
    let paths = ["?owner=a", "?owner=b", "?owner=c"].map(|query| format!("{REPORT}{query}"));

    for path in &paths {
        site.read(VIEWER, path).await;
        assert!(site.cache.size() <= 3000);
    }
    // The first entry is used again, so the second is now the least recently used.
    site.read(VIEWER, &paths[0]).await;
    site.read(VIEWER, &format!("{REPORT}?owner=d")).await;
    assert!(site.cache.size() <= 3000);

    site.read(VIEWER, &paths[0]).await;
    site.read(VIEWER, &paths[2]).await;
    assert_eq!(site.ledger.reads(VIEWER, REPORT, Some("owner=a")), 1);
    assert_eq!(site.ledger.reads(VIEWER, REPORT, Some("owner=c")), 1);
    site.read(VIEWER, &paths[1]).await;
    assert_eq!(site.ledger.reads(VIEWER, REPORT, Some("owner=b")), 2);
    assert!(site.cache.size() <= 3000);
}

#[tokio::test]
async fn an_uncached_read_always_reaches_the_ledger_and_logs_no_cache_field() {
    logs::capture();
    let site = Site::start().await;

    site.read(VIEWER, RULES).await;
    let (age, _) = site.read(VIEWER, RULES).await;
    assert_eq!(age, None);
    assert_eq!(site.ledger.reads(VIEWER, RULES, None), 2);

    site.read(VIEWER, OVERVIEW).await;
    site.read(VIEWER, OVERVIEW).await;
    site.fresh_read(VIEWER, OVERVIEW).await;
    let lines = logs::with_message("request completed");
    let cache: Vec<_> = lines
        .iter()
        .map(|line| (line["route"].as_str(), line.get("cache").cloned()))
        .collect();
    assert_eq!(
        cache,
        [
            (Some(RULES), None),
            (Some(RULES), None),
            (Some(OVERVIEW), Some(json!("miss"))),
            (Some(OVERVIEW), Some(json!("hit"))),
            (Some(OVERVIEW), Some(json!("bypass"))),
        ]
    );
    let text = logs::text();
    assert!(!text.contains("\"served\""));
    assert!(!text.contains(&format!("\"{VIEWER}\"")));
}
