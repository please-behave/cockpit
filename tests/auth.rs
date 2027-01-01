// @verifies REQ-0040, REQ-0043, REQ-0041, REQ-0004, REQ-0006, REQ-0007, REQ-0011, REQ-0012, REQ-0013,
// @verifies REQ-0014, REQ-0015, REQ-0024, REQ-0025, REQ-0031, REQ-0032, REQ-0045, REQ-0063.

#[path = "support/logs.rs"]
mod logs;

#[path = "support/auth_settings.rs"]
mod support;

use std::{
    collections::HashMap,
    future::pending,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Router,
    body::Bytes,
    extract::{Path, RawQuery, State},
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar, SameSite};
use cockpit::{
    auth::{Auth, GitHubEndpoints},
    ledger::LedgerClient,
    web,
};
use oauth2::{PkceCodeChallenge, PkceCodeVerifier};
use reqwest::{Client, Response, Url};
use serde_json::{Value, json};
use tokio::{net::TcpListener, task::JoinHandle};
use uuid::Uuid;

const STATE: &str = "__Host-cockpit-state";
const SESSION: &str = "__Host-cockpit-session";
const RETURN: &str = "__Host-cockpit-return";
const ATTESTATION: &str = "00000000-0000-0000-0000-000000000001";
const API_NEWEST: &str = "/v1/attestations/newest-by-point";
const API_LIST: &str = "/v1/attestations";
const API_DETAIL: &str = "/v1/attestations/00000000-0000-0000-0000-000000000001";
const API_COMPLETED_SETS: &str = "/v1/repositories/completed-rule-sets";
const DETAIL_PATH: &str = "/attestations/00000000-0000-0000-0000-000000000001";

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

struct TestSite {
    client: Client,
    cockpit: Server,
    github: Server,
    ledger: Server,
}

impl TestSite {
    async fn start() -> Self {
        Self::start_with_ledger(Router::new().route(API_NEWEST, get(|| async { "[]" }))).await
    }

    async fn start_with_ledger(ledger_router: Router) -> Self {
        Self::start_with_raw_ledger(ledger_router.route(
            "/v1/viewer/access",
            get(|headers: HeaderMap| async move { viewer_access(&headers) }),
        ))
        .await
    }

    async fn start_with_raw_ledger(ledger_router: Router) -> Self {
        let ledger = Server::start(ledger_router).await;
        let github = Server::start(
            Router::new()
                .route("/authorize", get(authorize))
                .route("/token", post(exchange))
                .route("/user", get(user)),
        )
        .await;
        let cockpit = Self::start_cockpit(&github, &ledger.origin).await;
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        Self {
            client,
            cockpit,
            github,
            ledger,
        }
    }

    async fn start_cockpit(github: &Server, ledger_origin: &str) -> Server {
        let auth = Auth::new(
            support::AUTH_SETTINGS[0].1,
            support::AUTH_SETTINGS[1].1,
            support::AUTH_SETTINGS[2].1,
            support::AUTH_SETTINGS[3].1,
            GitHubEndpoints {
                authorize: &format!("{}/authorize", github.origin),
                token: &format!("{}/token", github.origin),
                user: &format!("{}/user", github.origin),
            },
        )
        .unwrap();
        let ledger = LedgerClient::new(ledger_origin).unwrap();
        Server::start(web::router(ledger, &auth)).await
    }

    fn get(&self, path: &str) -> reqwest::RequestBuilder {
        self.client.get(format!("{}{path}", self.cockpit.origin))
    }

    async fn begin(&self, account: &str) -> (Url, Cookie<'static>) {
        let response = self.get("/sign-in/github").send().await.unwrap();
        assert_eq!(response.status(), StatusCode::SEE_OTHER);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let state_cookie = cookie(&response, STATE).unwrap();
        check_attributes(&state_cookie, 600);
        let mut redirect = Url::parse(location(&response)).unwrap();
        let query: HashMap<_, _> = redirect.query_pairs().collect();
        assert_eq!(query["client_id"], support::AUTH_SETTINGS[0].1);
        assert_eq!(query["redirect_uri"], support::AUTH_SETTINGS[2].1);
        assert_eq!(query["code_challenge_method"], "S256");
        assert!(!query["state"].is_empty());
        assert!(!query.contains_key("scope"));
        assert!(!state_cookie.value().contains(query["state"].as_ref()));

        redirect.query_pairs_mut().append_pair("account", account);
        let provider = self.client.get(redirect).send().await.unwrap();
        assert_eq!(provider.status(), StatusCode::SEE_OTHER);
        let mut callback = Url::parse(&self.cockpit.origin).unwrap();
        let provider_callback = Url::parse(location(&provider)).unwrap();
        callback.set_path(provider_callback.path());
        callback.set_query(provider_callback.query());
        (callback, state_cookie)
    }

    async fn sign_in(&self, account: &str) -> Response {
        self.sign_in_remembering(account, None).await
    }

    async fn sign_in_remembering(
        &self,
        account: &str,
        remembered: Option<&Cookie<'_>>,
    ) -> Response {
        let (callback, state) = self.begin(account).await;
        let mut cookies = cookie_header(&state);
        if let Some(remembered) = remembered {
            cookies = format!("{cookies}; {}", cookie_header(remembered));
        }
        self.client
            .get(callback)
            .header(header::COOKIE, cookies)
            .send()
            .await
            .unwrap()
    }
}

async fn authorize(
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let mut callback = Url::parse(&params["redirect_uri"]).unwrap();
    callback
        .query_pairs_mut()
        .append_pair("state", &params["state"])
        .append_pair(
            "code",
            &format!("{}.{}", params["account"], params["code_challenge"]),
        );
    axum::response::Redirect::to(callback.as_str())
}

async fn exchange(headers: HeaderMap, body: String) -> impl IntoResponse {
    assert_eq!(headers[header::ACCEPT], "application/json");
    let mut form = Url::parse("http://example.test").unwrap();
    form.set_query(Some(&body));
    let params: HashMap<_, _> = form.query_pairs().collect();
    assert_eq!(params["client_id"], support::AUTH_SETTINGS[0].1);
    assert_eq!(params["client_secret"], support::AUTH_SETTINGS[1].1);
    assert_eq!(params["redirect_uri"], support::AUTH_SETTINGS[2].1);
    assert_eq!(params["grant_type"], "authorization_code");
    let (account, challenge) = params["code"].split_once('.').unwrap();
    let verifier = PkceCodeVerifier::new(params["code_verifier"].to_string());
    assert_eq!(
        PkceCodeChallenge::from_code_verifier_sha256(&verifier).as_str(),
        challenge
    );
    (
        [(header::CONTENT_TYPE, "application/json")],
        serde_json::json!({"access_token": format!("synthetic-token-{account}"), "token_type": "bearer"}).to_string(),
    )
}

async fn user(headers: HeaderMap) -> impl IntoResponse {
    let id = match headers[header::AUTHORIZATION].to_str().unwrap() {
        "Bearer synthetic-token-allowed" => 42,
        "Bearer synthetic-token-denied" => 99,
        "Bearer synthetic-token-derived" => 77,
        "Bearer synthetic-token-unavailable" => 55,
        _ => panic!("unexpected synthetic token"),
    };
    (
        [(header::CONTENT_TYPE, "application/json")],
        serde_json::json!({"id": id, "login": "same-login", "name": "Allowed Viewer"}).to_string(),
    )
}

fn eligible(value: bool) -> axum::response::Response {
    (
        [(header::CONTENT_TYPE, "application/json")],
        json!({"eligible": value}).to_string(),
    )
        .into_response()
}

fn viewer_access(headers: &HeaderMap) -> axum::response::Response {
    match headers["x-viewer-id"].to_str().unwrap() {
        "55" => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        "42" | "77" => eligible(true),
        _ => eligible(false),
    }
}

fn location(response: &Response) -> &str {
    response.headers()[header::LOCATION].to_str().unwrap()
}

fn cookie(response: &Response, name: &str) -> Option<Cookie<'static>> {
    response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|value| Cookie::parse_encoded(value.to_str().unwrap().to_owned()).unwrap())
        .find(|cookie| cookie.name() == name)
}

fn cookie_header(cookie: &Cookie<'_>) -> String {
    format!("{}", cookie.encoded().stripped())
}

fn check_attributes(cookie: &Cookie<'_>, age: i64) {
    assert_eq!(cookie.http_only(), Some(true));
    assert_eq!(cookie.secure(), Some(true));
    assert_eq!(cookie.same_site(), Some(SameSite::Lax));
    assert_eq!(cookie.path(), Some("/"));
    assert_eq!(cookie.domain(), None);
    assert_eq!(cookie.max_age().unwrap().whole_seconds(), age);
}

fn sealed(name: &'static str, value: &str) -> Cookie<'static> {
    let response = PrivateCookieJar::new(test_key())
        .add(Cookie::new(name, value.to_owned()))
        .into_response();
    let value = response.headers()[header::SET_COOKIE].to_str().unwrap();
    Cookie::parse_encoded(value.to_owned()).unwrap()
}

fn test_key() -> Key {
    let bytes: Vec<_> = (0..64).collect();
    Key::from(&bytes)
}

#[tokio::test]
async fn missing_or_unbound_state_cannot_create_a_session() {
    let site = TestSite::start().await;
    let (callback, _) = site.begin("allowed").await;
    let response = site.client.get(callback.clone()).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(cookie(&response, SESSION).is_none());

    let (_, other_browser) = site.begin("allowed").await;
    let response = site
        .client
        .get(callback.clone())
        .header(header::COOKIE, cookie_header(&other_browser))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(cookie(&response, SESSION).is_none());
    check_attributes(&cookie(&response, STATE).unwrap(), 0);

    let (mut callback, state) = site.begin("allowed").await;
    let code = callback
        .query_pairs()
        .find(|(name, _)| name == "code")
        .unwrap()
        .1
        .into_owned();
    callback
        .query_pairs_mut()
        .clear()
        .append_pair("code", &code);
    let response = site
        .client
        .get(callback)
        .header(header::COOKIE, cookie_header(&state))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(cookie(&response, SESSION).is_none());
}

#[tokio::test]
async fn unauthorized_id_is_refused_with_no_session() {
    let site = TestSite::start().await;
    let response = site.sign_in("denied").await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(cookie(&response, SESSION).is_none());
    assert!(
        response.headers()[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("text/plain")
    );
    assert_eq!(
        response.text().await.unwrap(),
        "This GitHub account has no access. Ask the operator."
    );
}

fn assert_signed_in(response: &Response) {
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(location(response), "/");
    assert!(cookie(response, SESSION).is_some());
}

#[tokio::test]
async fn a_viewer_with_derived_access_is_admitted_without_being_listed() {
    let site = TestSite::start().await;
    let response = site.sign_in("derived").await;
    let session = cookie(&response, SESSION).unwrap();
    assert_signed_in(&response);
    let page = site
        .get("/")
        .header(header::COOKIE, cookie_header(&session))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), StatusCode::OK);
}

#[tokio::test]
async fn an_eligible_viewer_is_admitted_and_an_ineligible_one_is_refused() {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let recorder = asked.clone();
    let site = TestSite::start_with_raw_ledger(Router::new().route(
        "/v1/viewer/access",
        get(move |headers: HeaderMap| async move {
            recorder
                .lock()
                .unwrap()
                .push(headers["x-viewer-id"].clone());
            viewer_access(&headers)
        }),
    ))
    .await;
    assert_signed_in(&site.sign_in("allowed").await);
    assert_eq!(asked.lock().unwrap().as_slice(), ["42"]);

    let response = site.sign_in("denied").await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(cookie(&response, SESSION).is_none());
    assert_eq!(asked.lock().unwrap().as_slice(), ["42", "99"]);
}

#[tokio::test]
async fn an_unavailable_ledger_refuses_every_viewer() {
    let site = TestSite::start_with_raw_ledger(Router::new()).await;
    for account in ["allowed", "derived"] {
        let response = site.sign_in(account).await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert_browser_headers(&response);
        assert!(cookie(&response, SESSION).is_none());
        let page = response.text().await.unwrap();
        assert_eq!(
            page,
            include_str!("../frontend/dist/sign-in-unavailable.html")
        );
        assert!(page.contains(r#"href="/sign-in">Back to sign-in</a>"#));
        assert!(!page.contains(&site.ledger.origin));
    }

    let site = TestSite::start().await;
    let response = site.sign_in("unavailable").await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(cookie(&response, SESSION).is_none());
}

// @verifies REQ-0003, REQ-0007, REQ-0043.
#[tokio::test]
async fn an_existing_session_outlasts_an_outage_of_the_ledger() {
    let mut site = TestSite::start().await;
    let session = cookie(&site.sign_in("allowed").await, SESSION).unwrap();
    let ledger = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = ledger.local_addr().unwrap().to_string();
    drop(ledger);
    site.cockpit = TestSite::start_cockpit(&site.github, &format!("http://{address}")).await;

    let page = site
        .get("/overview")
        .header(header::COOKIE, cookie_header(&session))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    let read = site
        .get(API_NEWEST)
        .header(header::COOKIE, cookie_header(&session))
        .send()
        .await
        .unwrap();
    assert_api_error(read, StatusCode::SERVICE_UNAVAILABLE, "ledger_unavailable").await;

    // Another sign-in during the outage neither grants a session nor ends the one the browser holds.
    let response = site.sign_in("allowed").await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(
        response
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .all(|value| !value.to_str().unwrap().starts_with(SESSION))
    );
    assert!(!response.text().await.unwrap().contains(&address));
}

#[tokio::test]
async fn sign_in_serves_static_html_and_public_assets_without_a_session() {
    let site = TestSite::start().await;
    let response = site.get("/sign-in").send().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/html; charset=utf-8"
    );
    assert_browser_headers(&response);

    let page = response.text().await.unwrap();
    assert_eq!(page, include_str!("../frontend/dist/sign-in.html"));
    assert!(page.contains(r#"href="/sign-in/github">Sign in with GitHub</a>"#));
    assert_eq!(
        page.matches("<script").count(),
        page.matches(r#"<script type="module" crossorigin src="/assets/"#)
            .count()
    );
    for inline in ["<style", " style="] {
        assert!(!page.contains(inline), "{inline}");
    }

    for (attribute, prefix, kind) in [
        ("href", "main-", "text/css"),
        ("src", "logo-", "image/svg+xml"),
        ("src", "logo-dark-", "image/svg+xml"),
        ("href", "favicon-", "image/svg+xml"),
    ] {
        let reference = format!(r#"{attribute}="/assets/{prefix}"#);
        let (_, tail) = page.split_once(&reference).expect("built asset reference");
        let (name, _) = tail.split_once('"').unwrap();
        let asset = site
            .get(&format!("/assets/{prefix}{name}"))
            .send()
            .await
            .unwrap();
        assert_eq!(asset.status(), StatusCode::OK);
        assert_eq!(asset.headers()[header::CONTENT_TYPE], kind);
        assert_eq!(
            asset.headers()[header::CACHE_CONTROL],
            "public, max-age=31536000, immutable"
        );
        assert!(!asset.bytes().await.unwrap().is_empty());
    }
}

#[tokio::test]
async fn only_live_untampered_sessions_grant_access() {
    let site = TestSite::start().await;
    for path in ["/", DETAIL_PATH, "/missing/view", "/sign-out"] {
        let response = site.get(path).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::SEE_OTHER);
        assert_eq!(location(&response), "/sign-in");
    }
    for path in [API_NEWEST, API_LIST, API_DETAIL] {
        let response = site.get(path).send().await.unwrap();
        assert_api_error(response, StatusCode::UNAUTHORIZED, "unauthorized").await;
    }

    let response = site
        .client
        .post(format!("{}/missing/view", site.cockpit.origin))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(location(&response), "/sign-in");

    let response = site.sign_in("allowed").await;
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(location(&response), "/");
    let session = cookie(&response, SESSION).unwrap();
    check_attributes(&session, 28_800);
    check_attributes(&cookie(&response, STATE).unwrap(), 0);
    let original = cookie_header(&session);
    let mut headers = HeaderMap::new();
    headers.insert(header::COOKIE, original.parse().unwrap());
    let jar: PrivateCookieJar = PrivateCookieJar::from_headers(&headers, test_key());
    let cookie = jar.get(SESSION).expect("session decrypts");
    let (expiry, id) = cookie.value().split_once(':').unwrap();
    assert!(expiry.parse::<u64>().is_ok());
    assert_eq!(id, "42:Allowed Viewer");

    let second_instance = TestSite::start_cockpit(&site.github, &site.ledger.origin).await;
    let response = site
        .client
        .get(&second_instance.origin)
        .header(header::COOKIE, &original)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let mut tampered = session.clone();
    let mut value = session.value().to_owned();
    value.replace_range(..1, if value.starts_with('A') { "B" } else { "A" });
    tampered.set_value(value);
    let expired = jar.add(Cookie::new(SESSION, "1:42")).into_response();
    let expired = expired.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    for invalid in [cookie_header(&tampered).as_str(), expired] {
        let response = site
            .get("/")
            .header(header::COOKIE, invalid)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SEE_OTHER);
        assert_eq!(location(&response), "/sign-in");
        let response = site
            .get(API_DETAIL)
            .header(header::COOKIE, invalid)
            .send()
            .await
            .unwrap();
        assert_api_error(response, StatusCode::UNAUTHORIZED, "unauthorized").await;
    }
}

#[tokio::test]
async fn same_origin_sign_out_clears_the_browser_session() {
    let site = TestSite::start().await;
    let session = cookie(&site.sign_in("allowed").await, SESSION).unwrap();
    for source in ["cross-site", "same-site"] {
        let response = site
            .get("/sign-out")
            .header(header::COOKIE, cookie_header(&session))
            .header("sec-fetch-site", source)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert!(cookie(&response, SESSION).is_none());
    }
    let response = site
        .get("/sign-out")
        .header(header::COOKIE, cookie_header(&session))
        .header("sec-fetch-site", "same-origin")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(location(&response), "/sign-in");
    let removed = cookie(&response, SESSION).unwrap();
    check_attributes(&removed, 0);
    assert_eq!(removed.value(), "");
    let response = site
        .get("/")
        .header(header::COOKIE, cookie_header(&removed))
        .send()
        .await
        .unwrap();
    assert_eq!(location(&response), "/sign-in");
}

fn reported_summary(id: &str, repository: &str, point: &str, overall: &str) -> Value {
    json!({
        "id": id,
        "repository": repository,
        "execution_points": [point, "release"],
        "sender": "github<&>",
        "received_at": "2026-10-20T00:00:00Z",
        "commit": "e2c8d2abcde01234",
        "overall": overall,
        "warn_count": 3,
        "not_run_count": 5,
        "result_count": 9
    })
}

#[tokio::test]
async fn authenticated_page_requests_return_the_embedded_shell() {
    let (record_ledger_contact, ledger_contacted) = tokio::sync::watch::channel(false);
    let site = TestSite::start_with_ledger(Router::new().fallback(move || {
        record_ledger_contact.send_replace(true);
        async { StatusCode::INTERNAL_SERVER_ERROR }
    }))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for path in [
        "/",
        DETAIL_PATH,
        "/attestations/invalid",
        "/rules",
        "/releases",
        "/repositories",
        "/releases/repository?repository=github.com%2Fteam%2Fapp",
        "/repositories/detail?repository=github.com%2Fteam%2Fapp",
        "/releases/detail?repository=github.com%2Fteam%2Fapp&version=v1",
        "/commits/detail?repository=github.com%2Fteam%2Fapp&commit=abc",
        "/rules/detail?source=github.com%2Forg%2Frules&path=checks%2Fexample&id=example",
        "/future/view?query=1",
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_browser_headers(&response);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert_eq!(
            response.text().await.unwrap(),
            include_str!("../frontend/dist/index.html")
        );
    }

    let response = site
        .client
        .head(format!("{}{DETAIL_PATH}", site.cockpit.origin))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert!(response.bytes().await.unwrap().is_empty());
    assert!(
        !*ledger_contacted.borrow(),
        "a shell request reached the ledger"
    );
}

#[tokio::test]
async fn unknown_api_routes_return_json_with_or_without_a_session() {
    let site = TestSite::start().await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for path in [
        "/v1",
        "/v1/",
        "/v1/unknown",
        "/v1/attestations/unknown/nested",
    ] {
        let response = site.get(path).send().await.unwrap();
        assert_api_error(response, StatusCode::NOT_FOUND, "route_not_found").await;
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, StatusCode::NOT_FOUND, "route_not_found").await;
    }
}

fn assert_api_headers(response: &Response) {
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    assert_browser_headers(response);
}

fn assert_browser_headers(response: &Response) {
    let headers = response.headers();
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[header::REFERRER_POLICY], "no-referrer");
    assert_eq!(
        headers[header::CONTENT_SECURITY_POLICY],
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    assert!(!headers.contains_key(header::LOCATION));
}

async fn assert_api_error(response: Response, status: StatusCode, code: &str) {
    assert_eq!(response.status(), status);
    assert_api_headers(&response);
    assert_eq!(
        serde_json::from_str::<Value>(&response.text().await.unwrap()).unwrap(),
        json!({ "code": code })
    );
}

#[tokio::test]
async fn browser_completed_rule_sets_require_a_session_and_preserve_ledger_values() {
    let body = json!([{
        "repository": "github.com/acme/widget",
        "sets": [{
            "source": "github.com/acme/rules",
            "path": "sets/baseline",
            "id": "baseline",
            "version": "2.0",
            "name": "<img src=x onerror=alert(1)>"
        }]
    }])
    .to_string();
    let ledger_body = body.clone();
    let site = TestSite::start_with_ledger(
        Router::new().route(API_COMPLETED_SETS, get(move || async { ledger_body })),
    )
    .await;

    let response = site.get(API_COMPLETED_SETS).send().await.unwrap();
    assert_api_error(response, StatusCode::UNAUTHORIZED, "unauthorized").await;

    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(API_COMPLETED_SETS)
        .header(header::COOKIE, session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);
}

#[tokio::test]
async fn browser_completed_rule_sets_reject_invalid_ledger_data() {
    let site = TestSite::start_with_ledger(Router::new().route(
        API_COMPLETED_SETS,
        get(|| async { r#"[{"repository":"github.com/acme/widget","sets":[]}]"# }),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(API_COMPLETED_SETS)
        .header(header::COOKIE, session)
        .send()
        .await
        .unwrap();
    assert_api_error(
        response,
        StatusCode::SERVICE_UNAVAILABLE,
        "ledger_unavailable",
    )
    .await;
}

// @verifies REQ-0048.
#[tokio::test]
async fn browser_repository_policy_preserves_the_ledger_response_and_maps_errors() {
    const QUERY: &str = "repository=github.com%2Facme%2Fwidget";
    let body = json!({"sets": [{
        "set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
        "minimum": {
            "version": "2.0", "date": "2026-12-01", "assignment": 0,
            "policy": {
                "source": "github.com/acme/governance", "path": ".",
                "ref": "refs/heads/main", "registration": "3", "version": null, "commit": "a".repeat(40),
                "registered_at": "2026-10-05T10:00:00Z"
            }
        },
        "bound_version": "1.0", "outcome": "outdated", "non_passing_members": [],
        "waiver": null, "announced": [{"date": "2027-01-01", "minimum_version": "3.0", "ready": false}]
    }]})
    .to_string();
    let malformed = r#"{"sets":[{"outcome":"met"}]}"#;
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/repositories/policy",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("repository=broken") => (StatusCode::OK, malformed.to_owned()),
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let path = format!("/v1/repositories/policy?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            "/v1/repositories/policy",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/repositories/policy?repository=broken",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0012, REQ-0013, REQ-0042.
#[tokio::test]
async fn browser_monitoring_history_preserves_the_ledger_response_and_maps_errors() {
    const QUERY: &str = "repository=github.com%2Facme%2Fwidget&limit=11";
    let body = json!([
        {
            "id": "7", "event": "clear", "mode": null, "note": null,
            "actor": "42", "actor_name": "Ada <b>L</b>", "occurred_at": "2026-12-02T10:00:00Z"
        },
        {
            "id": "6", "event": "set", "mode": "lenient", "note": "<i>Migrating</i>",
            "actor": "42", "actor_name": "Ada", "occurred_at": "2026-12-01T10:00:00Z"
        }
    ])
    .to_string();
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/repositories/monitoring-history",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("repository=broken") => (StatusCode::OK, r#"[{"id":"x"}]"#.to_owned()),
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let path = format!("/v1/repositories/monitoring-history?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            "/v1/repositories/monitoring-history",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/repositories/monitoring-history?repository=broken",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

fn deployments_report_example() -> Value {
    json!({
        "total": 1,
        "entries": [{
            "id": "42", "target": {"owner": "ops <b>", "name": "production"},
            "repository": "github.com/acme/widget", "version": null,
            "reported_commit": "a".repeat(40), "commit": "a".repeat(40),
            "sender": "ci", "auth_method": "github_oidc",
            "received_at": "2026-12-01T10:00:00Z", "current": false,
            "verdict": {"state": "not_full", "required": 2, "met": 1, "waived": 0}
        }]
    })
}

/// One example response of each report read and of where a rule failed, with its route and query.
fn report_examples() -> Vec<(&'static str, &'static str, Value)> {
    const QUERY: &str = "repository=github.com%2Facme%2Fwidget&from=2026-12-01&to=2026-12-01";
    const POINT_QUERY: &str = "repository=github.com%2Facme%2Fwidget&date=2026-12-01";
    const RULE_QUERY: &str = "rule_source=github.com%2Facme%2Frules&rule_path=rules&rule_id=lint&from=2026-12-01&to=2026-12-01";
    let day = json!({
        "date": "2026-12-01", "without_history": 0,
        "statuses": {"never_integrated": 0, "unknown": 0, "current": 1, "pending": 0, "overdue": 0},
        "verdicts": {"pass": 1, "fail": 0, "error": 0},
        "outcomes": {"met": 1, "failing": 1, "outdated": 0, "missing": 0, "no_evidence": 0, "waived": 0},
        "monitoring": {"lenient": 0, "ignored": 0}
    });
    let set = json!({"source": "github.com/acme/rules", "path": "sets", "id": "baseline"});
    vec![
        (
            "/v1/reports/compliance",
            QUERY,
            json!({
                "repositories": 1,
                "days": [day],
                "owners": [{
                    "platform": "github", "host": "github.com", "owner": "acme",
                    "repositories": 1, "days": [day]
                }]
            }),
        ),
        (
            "/v1/reports/violations",
            QUERY,
            json!({
                "repositories": 1,
                "violations": [{
                    "repository": "github.com/acme/widget", "set": set,
                    "start": "2026-12-01T10:00:00Z", "end": null, "history_start": false
                }]
            }),
        ),
        (
            "/v1/reports/exemptions",
            QUERY,
            json!({
                "repositories": 1,
                "exemptions": [{
                    "kind": "lenient", "repository": "github.com/acme/widget",
                    "start": "2026-12-01T10:00:00Z", "end": null,
                    "note": "<i>Migrating</i>", "actor": "42", "actor_name": "Ada <b>L</b>"
                }]
            }),
        ),
        (
            "/v1/reports/point-in-time",
            POINT_QUERY,
            json!({
                "repositories": 0, "history": false, "status": null,
                "monitoring": null, "policies": [], "sets": []
            }),
        ),
        (
            "/v1/reports/rule-effectiveness",
            QUERY,
            json!({
                "repositories": 1,
                "failed": {"total": 1, "entries": [{
                    "rule": {"source": "github.com/acme/rules", "path": "rules", "id": "lint", "version": "1.0"},
                    "execution_point": "pre-commit", "runs": 4, "failures": 1,
                    "failure_rate": 0.25, "last_failure": "2026-12-01"
                }]},
                "never_failed": {"total": 0, "entries": []},
                "series": null
            }),
        ),
        (
            "/v1/rules/failures",
            RULE_QUERY,
            json!({
                "repositories": 2, "total": 1,
                "entries": [{
                    "repository": "github.com/acme/widget", "runs": 4, "failures": 1, "errors": 0,
                    "last_failure_at": "2026-12-01T10:00:00Z",
                    "failed_attestation": "0b9b3c1e-5f0a-4c55-9d2a-6f3e8f1a2b3c",
                    "errored_attestation": null
                }]
            }),
        ),
        (
            "/v1/reports/hook-friction",
            QUERY,
            json!({
                "repositories": 1, "commits": 0, "points": [],
                "days": [{"date": "2026-12-01", "commits": 0, "points": []}],
                "rules": {"total": 0, "entries": []}
            }),
        ),
        (
            "/v1/reports/releases",
            QUERY,
            json!({
                "total": 1,
                "entries": [{
                    "repository": "github.com/acme/widget", "version": "1.0 <b>",
                    "commit": "a".repeat(40), "sender": "ci", "auth_method": "github_oidc",
                    "received_at": "2026-12-01T10:00:00Z",
                    "verdict": {"state": "not_knowable", "required": null, "met": null, "waived": null}
                }]
            }),
        ),
        (
            "/v1/reports/deployments",
            QUERY,
            deployments_report_example(),
        ),
        (
            "/v1/reports/state-changes",
            QUERY,
            json!({
                "repositories": 2, "total": 1,
                "transitions": [{"from": "in_order", "to": "to_fix", "repositories": 1}],
                "entries": [{"repository": "github.com/acme/<b>widget", "from": "in_order", "to": "to_fix"}]
            }),
        ),
        (
            "/v1/reports/rule-set-versions",
            "rule_set_source=github.com%2Facme%2Frules&rule_set_path=sets%2Fbaseline&rule_set_id=baseline&from=2026-12-01&to=2026-12-02",
            json!({
                "set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "<b>baseline"},
                "versions": [{
                    "version": "1.0", "first_seen": "2026-11-01", "last_seen": "2026-12-02",
                    "days": [
                        {"date": "2026-12-01", "repositories": 2},
                        {"date": "2026-12-02", "repositories": 3}
                    ]
                }]
            }),
        ),
        (
            "/v1/reports/hook-coverage",
            QUERY,
            json!({
                "repositories": 1, "commits": 0, "covered": 0, "share": null,
                "days": [{"date": "2026-12-01", "commits": 0, "covered": 0, "share": null}],
                "by_repository": {"total": 0, "entries": []},
                "by_sender": {"total": 0, "entries": []}
            }),
        ),
    ]
}

// @verifies REQ-0012, REQ-0013, REQ-0044, REQ-0076, REQ-0079.
#[tokio::test]
async fn browser_reports_preserve_the_ledger_responses_and_map_errors() {
    let reports = report_examples();
    let mut ledger = Router::new();
    for (route, query, body) in &reports {
        let (query, upstream) = (*query, body.to_string());
        ledger = ledger.route(
            route,
            get(move |RawQuery(received): RawQuery| async move {
                match received.as_deref() {
                    Some(expected) if expected == query => (StatusCode::OK, upstream),
                    Some("repository=broken") => {
                        (StatusCode::OK, r#"{"repositories":1}"#.to_owned())
                    }
                    _ => (StatusCode::BAD_REQUEST, String::new()),
                }
            }),
        );
    }
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for (route, query, body) in &reports {
        let path = format!("{route}?{query}");
        assert_api_error(
            site.get(&path).send().await.unwrap(),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        )
        .await;
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{route}");
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body.to_string());

        for (path, status, code) in [
            (
                (*route).to_owned(),
                StatusCode::BAD_REQUEST,
                "invalid_query",
            ),
            (
                format!("{route}?repository=broken"),
                StatusCode::SERVICE_UNAVAILABLE,
                "ledger_unavailable",
            ),
        ] {
            let response = site
                .get(&path)
                .header(header::COOKIE, &session)
                .send()
                .await
                .unwrap();
            assert_api_error(response, status, code).await;
        }
    }
}

// @verifies REQ-0049.
#[tokio::test]
async fn browser_policy_summary_preserves_the_ledger_response_and_maps_errors() {
    const QUERY: &str = "platform=github&host=github.com&owner=acme";
    let body = json!({"policies": [{
        "source": "github.com/acme/governance", "path": ".",
        "ref": "refs/heads/main", "registration": "3", "version": null, "commit": "a".repeat(40),
                "registered_at": "2026-10-05T10:00:00Z",
        "classes": [
            {"id": "all", "type": "all", "members": 4},
            {"id": "services", "type": "attribute", "members": 0, "unknown": 2}
        ],
        "assignments": [{
            "position": 0,
            "set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
            "classes": ["all", "services"],
            "stage": {"date": "2026-12-01", "minimum_version": "2.0"},
            "repositories": 4,
            "outcomes": {"no_evidence": 1, "missing": 0, "outdated": 1, "failing": 0, "waived": 0, "met": 2},
            "next": {"date": "2027-01-01", "minimum_version": "3.0", "ready": 1, "not_ready": 3}
        }]
    }]})
    .to_string();
    let malformed =
        r#"{"policies":[{"classes":[{"id":"services","type":"attribute","members":0}]}]}"#;
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/policy-bindings/summary",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("platform=github&host=github.com&owner=broken") => {
                    (StatusCode::OK, malformed.to_owned())
                }
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let path = format!("/v1/policy-bindings/summary?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            "/v1/policy-bindings/summary",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/policy-bindings/summary?platform=github&host=github.com&owner=broken",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0049.
#[tokio::test]
async fn browser_policies_as_of_preserve_the_ledger_response_and_map_errors() {
    const QUERY: &str = "platform=github&host=github.com&owner=acme&date=2026-10-04";
    let body = json!({
        "bindings_recorded_since": "2026-10-01",
        "policies": [{
            "source": "github.com/acme/governance", "path": ".",
            "ref": "refs/heads/main", "registration": "3", "version": null, "commit": "a".repeat(40),
                "registered_at": "2026-10-05T10:00:00Z",
            "classes": [
                {"id": "all", "type": "all"},
                {"id": "critical", "type": "repositories", "repositories": ["github.com/acme/widget"]},
                {"id": "services", "type": "attribute", "name": "tier", "values": ["service"]}
            ],
            "assignments": [{
                "position": 0,
                "set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
                "classes": ["all"],
                "required_since": "2026-10-01",
                "stage": {"date": "2026-10-01", "minimum_version": "1.0"},
                "stages": [
                    {"date": "2026-10-01", "minimum_version": "1.0", "started": true},
                    {"date": "2026-12-05", "minimum_version": "2.0", "started": false}
                ]
            }],
            "waivers": [{
                "repository": "github.com/acme/widget",
                "set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
                "reason": "Vendor fix pending", "expires": "2026-11-01", "in_force": true
            }]
        }]
    })
    .to_string();
    let malformed = r#"{"bindings_recorded_since":null,"policies":[{"version":"1"}]}"#;
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/policy-bindings/as-of",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("platform=github&host=github.com&owner=broken&date=2026-10-04") => {
                    (StatusCode::OK, malformed.to_owned())
                }
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let path = format!("/v1/policy-bindings/as-of?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            "/v1/policy-bindings/as-of?platform=github&host=github.com&owner=acme",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/policy-bindings/as-of?platform=github&host=github.com&owner=broken&date=2026-10-04",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0075.
#[tokio::test]
async fn browser_policy_registration_preserves_the_ledger_response_and_maps_errors() {
    const QUERY: &str =
        "source=github.com%2Facme%2Fgovernance&path=.&ref=refs%2Fheads%2Fmain&registration=7";
    let body = json!({
        "source": "github.com/acme/governance", "path": ".", "ref": "refs/heads/main",
        "registration": "7", "version": null, "commit": "a".repeat(40), "digest": format!("v2:sha256:{}", "b".repeat(64)),
        "registered_at": "2026-10-05T10:00:00Z",
        "document": {
            "kind": "please-behave/policy", "format": 2,
            "classes": {"all": {"type": "all"}},
            "assignments": [{
                "rule_set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
                "classes": ["all"],
                "stages": [{"date": "2026-12-01", "minimum_version": "2.0"}]
            }],
            "waivers": [{
                "repository": "github.com/acme/widget",
                "rule_set": {"source": "github.com/acme/rules", "path": "sets/baseline", "id": "baseline"},
                "reason": "<b>Vendor fix</b>", "expires": "2027-01-31"
            }]
        }
    })
    .to_string();
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/policy-registrations/detail",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some(query) if query.ends_with("registration=9") => {
                    (StatusCode::NOT_FOUND, String::new())
                }
                Some(query) if query.ends_with("registration=8") => {
                    (StatusCode::OK, r#"{"source":"x"}"#.to_owned())
                }
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let path = format!("/v1/policy-registrations/detail?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    let unknown = QUERY.replace("registration=7", "registration=9");
    let broken = QUERY.replace("registration=7", "registration=8");
    for (query, status, code) in [
        ("source=x", StatusCode::BAD_REQUEST, "invalid_query"),
        (
            unknown.as_str(),
            StatusCode::NOT_FOUND,
            "policy_state_not_found",
        ),
        (
            broken.as_str(),
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(&format!("/v1/policy-registrations/detail?{query}"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0046.
#[tokio::test]
async fn browser_policy_registrations_preserve_the_ledger_response_and_map_errors() {
    const QUERY: &str = "source=github.com%2Facme%2Fgovernance&path=.&ref=refs%2Fheads%2Fmain";
    let body = json!({
        "current": "7",
        "registrations": [{
            "registration": "7", "version": null, "commit": "a".repeat(40),
            "digest": format!("v2:sha256:{}", "b".repeat(64)),
            "registered_at": "2026-10-05T10:00:00Z"
        }]
    })
    .to_string();
    let upstream = body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/policy-registrations",
        get(
            move |headers: HeaderMap, RawQuery(query): RawQuery| async move {
                assert!(headers.contains_key("x-viewer-id"));
                match query.as_deref() {
                    Some(QUERY) => (StatusCode::OK, upstream),
                    Some("broken") => (StatusCode::OK, r#"{"current":null}"#.to_owned()),
                    _ => (StatusCode::BAD_REQUEST, String::new()),
                }
            },
        ),
    ))
    .await;
    let path = format!("/v1/policy-registrations?{QUERY}");
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let read = async |query: &str| {
        site.get(&format!("/v1/policy-registrations?{query}"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap()
    };
    // A claimed viewer never reaches the ledger.
    let response = read(&format!("{QUERY}&viewer=9")).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);
    assert_api_error(
        read("source=x").await,
        StatusCode::BAD_REQUEST,
        "invalid_query",
    )
    .await;
    assert_api_error(
        read("broken").await,
        StatusCode::SERVICE_UNAVAILABLE,
        "ledger_unavailable",
    )
    .await;
}

fn stored_knowledge() -> Value {
    json!({
        "purpose": "<b>Stored text</b>", "audience": "Maintainers", "commonality": "Shell",
        "rules": [{"rule": "syntax", "role": "Parses scripts"}], "admission": ["Shell"],
        "execution_points": "check"
    })
}

#[tokio::test]
async fn browser_rule_set_reads_require_sessions_and_preserve_ledger_responses() {
    const IDENTITY: &str =
        "source=github.com%2Fteam%2Frules%2Bmore&path=sets%2Fshell%26tools&id=shell";
    let sets = json!([{
        "source": "github.com/team/rules+more", "path": "sets/shell&tools", "id": "shell",
        "version": "1.10", "name": "<b>Shell rules</b>", "member_count": 2,
        "archived": false,
        "scan": {"through": 1_795_334_400_123_456_i64, "registrations": 2}
    }])
    .to_string();
    let compliance = json!([{
        "repository": "github.com/team/failed", "version": "1.2", "registered": true,
        "complete": false, "non_passing_members": [{
            "source": "github.com/team/rules+more", "path": "checks/shell&tools", "id": "syntax",
            "version": "1.3", "status": "WARN"
        }]
    }])
    .to_string();
    let versions = json!([
        {
            "source": "github.com/team/rules+more", "path": "sets/shell&tools", "id": "shell",
            "version": "1.2", "members": [], "digest": format!("v1:sha256:{}", "a".repeat(64)),
            "commit": "a".repeat(40),
            "registered_at": "2026-11-20T09:00:00Z"
        },
        {
            "source": "github.com/team/rules+more", "path": "sets/shell&tools", "id": "shell",
            "version": "1.10", "name": "<b>Shell rules</b>", "digest": format!("v1:sha256:{}", "b".repeat(64)),
            "commit": "b".repeat(40),
            "registered_at": "2026-11-23T09:00:00Z",
            "knowledge": stored_knowledge(),
            "members": [{
                "source": "github.com/team/rules+more", "path": "checks/shell", "id": "syntax",
                "version": "1.3", "digest": format!("v2:sha256:{}", "c".repeat(64)), "enabled": true
            }]
        }
    ])
    .to_string();
    let upstream_versions = versions.clone();
    let upstream_sets = sets.clone();
    let upstream_compliance = compliance.clone();
    let site = TestSite::start_with_ledger(
        Router::new()
            .route(
                "/v1/rule-sets",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some("limit=100") => (StatusCode::OK, upstream_sets),
                        Some("limit=1") => {
                            (StatusCode::OK, r#"[{"name":"missing fields"}]"#.into())
                        }
                        _ => (StatusCode::BAD_REQUEST, "upstream query error".into()),
                    }
                }),
            )
            .route(
                "/v1/rule-sets/detail",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(IDENTITY) => (StatusCode::OK, upstream_versions),
                        Some("id=unknown") => (StatusCode::NOT_FOUND, "unknown".into()),
                        Some("id=empty") => (StatusCode::OK, "[]".into()),
                        Some("id=malformed") => (StatusCode::OK, r#"[{"version":"1.0"}]"#.into()),
                        _ => (StatusCode::BAD_REQUEST, "upstream identity error".into()),
                    }
                }),
            )
            .route(
                "/v1/rule-sets/compliance",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(IDENTITY) => (StatusCode::OK, upstream_compliance),
                        Some("id=malformed") => (StatusCode::OK, r#"[{"complete":false}]"#.into()),
                        _ => (StatusCode::BAD_REQUEST, "upstream identity error".into()),
                    }
                }),
            ),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for (path, body) in [
        ("/v1/rule-sets?limit=100".to_owned(), sets),
        (format!("/v1/rule-sets/compliance?{IDENTITY}"), compliance),
        (format!("/v1/rule-sets/detail?{IDENTITY}"), versions),
    ] {
        assert_api_error(
            site.get(&path).send().await.unwrap(),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        )
        .await;
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body);
    }
    for (path, status, code) in [
        (
            "/v1/rule-sets?before=invalid",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/rule-sets?limit=1",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rule-sets/detail",
            StatusCode::BAD_REQUEST,
            "invalid_rule_set_identity",
        ),
        (
            "/v1/rule-sets/detail?id=unknown",
            StatusCode::NOT_FOUND,
            "rule_set_not_found",
        ),
        (
            "/v1/rule-sets/detail?id=empty",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rule-sets/detail?id=malformed",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rule-sets/compliance",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/rule-sets/compliance?id=malformed",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

#[tokio::test]
async fn browser_registry_reads_preserve_ledger_texts_order_and_encoded_queries() {
    const IDENTITY: &str =
        "source=github.com%2Fteam%2Frules%2Bmore&path=checks%2Fshell%26tools&id=shell";
    const CURSOR: &str = "limit=100&before=%7B%22source%22%3A%22github.com%2Fteam%2Frules%2Bmore%22%2C%22path%22%3A%22checks%2Fshell%26tools%22%2C%22id%22%3A%22shell%22%2C%22version%22%3A%221.10%22%2C%22scan%22%3A%7B%22through%22%3A1795334400123456%2C%22registrations%22%3A254%7D%7D";
    const MARKUP: &str = "<img src=x onerror=alert(1)>";
    let summary = json!({
        "source": "github.com/team/rules+more", "path": "checks/shell&tools", "id": "shell",
        "kind": "review", "version": "1.10", "name": MARKUP, "description": MARKUP, "owner": MARKUP,
        "rule_sets": []
    });
    let mut latest = summary.clone();
    latest["registered_at"] = json!("2026-11-22T09:00:00Z");
    latest["digest"] = json!(format!("v1:sha256:{}", "a".repeat(64)));
    latest["commit"] = json!("a".repeat(40));
    latest["results"] = json!([]);
    latest["prompt"] = json!(MARKUP);
    latest["blocking"] = json!(false);
    latest["knowledge"] = json!({"purpose": MARKUP, "unfamiliar_field": ["retained", false]});
    let mut first = latest.clone();
    first["version"] = json!("1.2");
    first.as_object_mut().unwrap().remove("knowledge");
    let mut listed = summary;
    listed["rule_sets"] = json!([{
        "source": "github.com/team/rules+more", "path": "sets/shell", "id": "shell",
        "version": "1.0", "name": MARKUP
    }]);
    listed["archived"] = json!(false);
    listed["scan"] = json!({"through": 1_795_334_400_123_456_i64, "registrations": 254});
    let mut second = listed.clone();
    second["id"] = json!("second");
    second["name"] = json!("Zebra");
    let list = serde_json::to_string_pretty(&json!([listed, second])).unwrap();
    listed.as_object_mut().unwrap().remove("scan");
    let missing_scan = json!([listed]).to_string();
    listed["scan"] = second["scan"].clone();
    listed["owner"] = json!({"label": MARKUP});
    let invalid_owner = json!([listed]).to_string();
    let versions = serde_json::to_string_pretty(&json!([first, latest])).unwrap();
    first.as_object_mut().unwrap().remove("prompt");
    let malformed = json!([first]).to_string();
    let upstream_list = list.clone();
    let upstream_versions = versions.clone();
    let site = TestSite::start_with_ledger(
        Router::new()
            .route(
                "/v1/rules",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(CURSOR) => (StatusCode::OK, upstream_list),
                        Some("before=invalid") => {
                            (StatusCode::BAD_REQUEST, "upstream query error".into())
                        }
                        Some("limit=1") => (StatusCode::OK, missing_scan),
                        Some("limit=2") => (StatusCode::OK, invalid_owner),
                        _ => panic!("unexpected registry query"),
                    }
                }),
            )
            .route(
                "/v1/rules/detail",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(IDENTITY) => (StatusCode::OK, upstream_versions),
                        Some("id=missing") => (StatusCode::NOT_FOUND, "upstream missing".into()),
                        Some("id=invalid") => {
                            (StatusCode::BAD_REQUEST, "upstream identity error".into())
                        }
                        Some("id=malformed-response") => (StatusCode::OK, malformed),
                        Some("id=empty-response") => (StatusCode::OK, "[]".into()),
                        _ => panic!("unexpected rule identity query"),
                    }
                }),
            ),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for (path, body) in [
        (format!("/v1/rules?{CURSOR}"), list),
        (format!("/v1/rules/detail?{IDENTITY}"), versions),
    ] {
        let unauthorized = site.get(&path).send().await.unwrap();
        assert_api_error(unauthorized, StatusCode::UNAUTHORIZED, "unauthorized").await;
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body);
    }
    for (path, status, code) in [
        (
            "/v1/rules?before=invalid",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/rules?limit=1",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rules?limit=2",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rules/detail?id=invalid",
            StatusCode::BAD_REQUEST,
            "invalid_rule_identity",
        ),
        (
            "/v1/rules/detail?id=missing",
            StatusCode::NOT_FOUND,
            "rule_not_found",
        ),
        (
            "/v1/rules/detail?id=malformed-response",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/rules/detail?id=empty-response",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

#[tokio::test]
async fn browser_api_preserves_ledger_json_and_distinguishes_identifier_errors() {
    let pass = reported_summary(ATTESTATION, "a/pass", "release", "PASS");
    let fail = reported_summary(
        "00000000-0000-0000-0000-000000000002",
        "z/<reported>",
        "check",
        "FAIL",
    );
    let latest = json!([pass, fail]).to_string();
    let mut attestation = pass;
    attestation["result_count"] = json!(3);
    attestation["results"] = json!([
        {
            "id": "z/review", "kind": "review", "status": "WARN",
            "name": "<b>Registered review</b>",
            "description": "<img src=x> Rule description",
            "verification": {"status": "verified"},
            "rule": {"source": "github.com/org/rules", "path": ".please/reviews/example", "id": "example", "version": "1.2"}
        },
        {
            "id": "old", "kind": "integrity", "status": "NOT_RUN",
            "verification": {"status": "unverified", "reason": "unregistered"}
        },
        {
            "id": "a/check", "kind": "check", "status": "PASS",
            "verification": {"status": "unverified", "reason": "mismatch"},
            "rule": {"source": "github.com/org/rules", "path": ".please/checks/example", "id": "example", "version": "2.0"}
        }
    ]);
    attestation["rule_sets"] = json!([{
        "source": "github.com/org/rules", "path": "sets/baseline", "id": "baseline",
        "version": "2.0", "execution_points": ["release"], "description": "<b>Rule Set description</b>"
    }]);
    attestation["additional_reported_field"] = json!(["second", "first"]);
    let detail = serde_json::to_string_pretty(&attestation).unwrap();
    let ledger_latest = latest.clone();
    let ledger_detail = detail.clone();
    let site = TestSite::start_with_ledger(
        Router::new()
            .route(API_NEWEST, get(move || async { ledger_latest }))
            .route(
                "/v1/attestations/{id}",
                get(move |Path(id): Path<String>| async move {
                    match id.as_str() {
                        ATTESTATION => (StatusCode::OK, ledger_detail),
                        "00000000-0000-0000-0000-000000000099" => {
                            (StatusCode::NOT_FOUND, "synthetic upstream message".into())
                        }
                        _ => panic!("malformed identifier reached the ledger"),
                    }
                }),
            ),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for (path, body) in [(API_NEWEST, latest), (API_DETAIL, detail)] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body);
    }
    for (id, status, code) in [
        ("malformed", StatusCode::BAD_REQUEST, "invalid_identifier"),
        ("%FF", StatusCode::BAD_REQUEST, "invalid_identifier"),
        (
            "00000000-0000-0000-0000-000000000099",
            StatusCode::NOT_FOUND,
            "attestation_not_found",
        ),
    ] {
        let response = site
            .get(&format!("/v1/attestations/{id}"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }

    let response = site
        .client
        .post(format!("{}{API_NEWEST}", site.cockpit.origin))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_api_error(
        response,
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
    )
    .await;
}

#[tokio::test]
async fn browser_api_hides_ledger_failures() {
    let site = TestSite::start_with_ledger(
        Router::new()
            .route(API_NEWEST, get(pending::<&'static str>))
            .route(
                API_DETAIL,
                get(|| async { r#"{"upstream":"unexpected shape"}"# }),
            )
            .route(
                "/v1/attestations/00000000-0000-0000-0000-000000000002",
                get(|| async { (StatusCode::BAD_GATEWAY, "synthetic upstream error") }),
            ),
    )
    .await;
    let unreachable = TestSite::start_cockpit(&site.github, "http://127.0.0.1:0").await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let urls = [
        format!("{}{API_NEWEST}", unreachable.origin),
        format!("{}{API_DETAIL}", site.cockpit.origin),
        format!(
            "{}/v1/attestations/00000000-0000-0000-0000-000000000002",
            site.cockpit.origin
        ),
        format!("{}{API_NEWEST}", site.cockpit.origin),
    ];
    for url in urls {
        let response = site
            .client
            .get(url)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(
            response,
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        )
        .await;
    }
}

#[tokio::test]
async fn browser_api_forwards_the_list_and_its_query() {
    const FILTER: &str = "limit=2&repository=a%2Ffirst%2Bextra";
    let page = json!([
        reported_summary(
            "00000000-0000-0000-0000-000000000003",
            "b/second",
            "check",
            "PASS"
        ),
        reported_summary(ATTESTATION, "a/first", "release", "FAIL")
    ])
    .to_string();
    let filtered_page = json!([reported_summary(
        ATTESTATION,
        "a/first+extra",
        "release",
        "FAIL"
    )])
    .to_string();
    let ledger_filtered_page = filtered_page.clone();
    let ledger_page = page.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        API_LIST,
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                None | Some("limit=2&before=00000000-0000-0000-0000-000000000009") => {
                    (StatusCode::OK, ledger_page)
                }
                Some(FILTER) => (StatusCode::OK, ledger_filtered_page),
                Some("limit=0" | "repository=" | "repository=a&repository=b") => {
                    (StatusCode::BAD_REQUEST, "synthetic upstream message".into())
                }
                Some(_) => (StatusCode::BAD_GATEWAY, String::new()),
            }
        }),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for path in [
        API_LIST,
        "/v1/attestations?limit=2&before=00000000-0000-0000-0000-000000000009",
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), page);
    }
    let response = site
        .get(&format!("{API_LIST}?{FILTER}"))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), filtered_page);
    for query in ["limit=0", "repository=", "repository=a&repository=b"] {
        let response = site
            .get(&format!("{API_LIST}?{query}"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, StatusCode::BAD_REQUEST, "invalid_query").await;
    }
    let response = site
        .get("/v1/attestations?limit=3")
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_api_error(
        response,
        StatusCode::SERVICE_UNAVAILABLE,
        "ledger_unavailable",
    )
    .await;
}

// @verifies REQ-0011, REQ-0021.
#[tokio::test]
async fn browser_api_forwards_the_scope_and_period_of_the_list_and_its_count() {
    const COUNTED: &str = "mine=true&from=2026-01-01&to=2026-01-30";
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/attestations/count",
        get(|RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(COUNTED) => (StatusCode::OK, r#"{"total":3213}"#),
                _ => (StatusCode::BAD_REQUEST, ""),
            }
        }),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&format!("{API_LIST}/count?{COUNTED}"))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), r#"{"total":3213}"#);
    let response = site
        .get(&format!("{API_LIST}/count?limit=1"))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_api_error(response, StatusCode::BAD_REQUEST, "invalid_query").await;
    let response = site
        .get(&format!("{API_LIST}/count?{COUNTED}"))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn browser_api_list_hides_an_unreachable_ledger() {
    let site = TestSite::start().await;
    let unreachable = TestSite::start_cockpit(&site.github, "http://127.0.0.1:0").await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .client
        .get(format!("{}{API_LIST}", unreachable.origin))
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_api_error(
        response,
        StatusCode::SERVICE_UNAVAILABLE,
        "ledger_unavailable",
    )
    .await;
}

#[tokio::test]
async fn browser_release_reads_preserve_paged_ledger_responses_and_require_sessions() {
    const LATEST: &str = "limit=100&repository=github.com%2Fteam%2Fapp%2Bmore&repository=other&sender=ci&sender=release+bot&evidence=PASS&q=app+v2";
    const HISTORY: &str = "repository=github.com%2Fteam%2Fapp%2Bmore&limit=1&before=%7B%22repository%22%3A%22github.com%2Fteam%2Fapp%2Bmore%22%2C%22version%22%3A%22v2%22%7D&sender=ci&evidence=none&q=app+v1";
    let release = json!({
        "repository": "github.com/team/app+more", "version": "v1 <b>text</b>",
        "commit": "a".repeat(40), "sender": "ci", "auth_method": "github_oidc",
        "received_at": "2026-11-23T09:00:00Z", "evidence": null
    });
    let mut with_evidence = release.clone();
    with_evidence["version"] = json!("v2");
    with_evidence["evidence"] = json!({
        "overall": "PASS", "completed_rule_sets": [{
            "source": "github.com/team/rules", "path": "sets/base", "id": "base",
            "version": "1.0", "name": "<b>Baseline</b>"
        }]
    });
    let latest = json!([with_evidence]).to_string();
    let older = json!([release]).to_string();
    let mut missing = release;
    missing.as_object_mut().unwrap().remove("evidence");
    let malformed = json!([missing]).to_string();
    let upstream_latest = latest.clone();
    let upstream_older = older.clone();
    let site = TestSite::start_with_ledger(
        Router::new()
            .route(
                "/v1/releases/latest",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(LATEST) => (StatusCode::OK, upstream_latest),
                        Some("evidence=none") => (StatusCode::OK, malformed),
                        _ => (StatusCode::BAD_REQUEST, String::new()),
                    }
                }),
            )
            .route(
                "/v1/releases",
                get(move |RawQuery(query): RawQuery| async move {
                    match query.as_deref() {
                        Some(HISTORY) => (StatusCode::OK, upstream_older),
                        Some("repository=missing") => (StatusCode::OK, "[]".to_owned()),
                        _ => (StatusCode::BAD_REQUEST, String::new()),
                    }
                }),
            ),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for (path, body) in [
        (format!("/v1/releases/latest?{LATEST}"), latest),
        (format!("/v1/releases?{HISTORY}"), older),
        (
            "/v1/releases?repository=missing".to_owned(),
            "[]".to_owned(),
        ),
    ] {
        assert_api_error(
            site.get(&path).send().await.unwrap(),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        )
        .await;
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body);
    }

    for (path, status, code) in [
        ("/v1/releases", StatusCode::BAD_REQUEST, "invalid_query"),
        (
            "/v1/releases/latest?evidence=invalid",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/releases/latest?evidence=none",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

#[tokio::test]
async fn browser_release_detail_preserves_the_ledger_response_and_maps_errors() {
    const QUERY: &str = "repository=github.com%2Fteam%2Fapp&version=v1+%3Cb%3E";
    let release = json!({
        "repository": "github.com/team/app", "version": "v1 <b>", "commit": "a".repeat(40),
        "sender": "ci", "auth_method": "api_key", "received_at": "2026-11-23T09:00:00Z",
        "evidence": {
            "id": "5f7ff5b5-1c85-4c80-bd0d-f9b0a38fdc6a", "overall": "FAIL",
            "received_at": "2026-11-23T08:00:00Z", "sender": "ci", "auth_method": null,
            "rule_sets": [{
                "source": "github.com/team/rules", "path": "sets/base", "id": "base",
                "version": "1.0", "name": "<b>Baseline</b>", "registered": true,
                "complete": false, "non_passing_members": [{
                    "source": "github.com/team/rules", "path": "checks/a", "id": "a",
                    "version": "1.0", "status": "FAIL"
                }]
            }]
        },
        "verdict": {
            "state": "not_full", "required": 1, "met": 0, "waived": 0,
            "sets": [{
                "set": {"source": "github.com/team/rules", "path": "sets/base", "id": "base"},
                "minimum_version": "1.0",
                "policy": {
                    "source": "github.com/team/policies", "path": "policies/main",
                    "ref": "refs/heads/main", "registration": "3", "version": null, "commit": "a".repeat(40),
                "registered_at": "2026-10-05T10:00:00Z"
                },
                "waiver": null, "met": false,
                "bound": {"version": "1.0", "complete": false}
            }]
        }
    });
    let mut missing = release.clone();
    missing.as_object_mut().unwrap().remove("evidence");
    let body = release.to_string();
    let upstream = body.clone();
    let malformed = missing.to_string();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/releases/detail",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("repository=gone&version=v1") => (StatusCode::NOT_FOUND, String::new()),
                Some("repository=broken&version=v1") => (StatusCode::OK, malformed),
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let path = format!("/v1/releases/detail?{QUERY}");

    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            "/v1/releases/detail?repository=gone&version=v1",
            StatusCode::NOT_FOUND,
            "release_not_found",
        ),
        (
            "/v1/releases/detail?repository=x",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/releases/detail?repository=broken&version=v1",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0012, REQ-0013, REQ-0038.
#[tokio::test]
async fn browser_commit_detail_requires_session_and_validates_released_schema() {
    let commit = "a".repeat(40);
    let query = format!("repository=github.com%2Fteam%2Fapp&commit={commit}");
    let mut direct = reported_summary(
        "5f7ff5b5-1c85-4c80-bd0d-f9b0a38fdc6a",
        "github.com/team/app",
        "check",
        "PASS",
    );
    direct["commit"] = json!(commit);
    direct["results"] = json!([{
        "id": "run-1", "kind": "review", "status": "PASS",
        "verification": {"status": "unverified", "reason": "unregistered"}
    }]);
    let mut linked = direct.clone();
    linked["id"] = json!("2f7ff5b5-1c85-4c80-bd0d-f9b0a38fdc6a");
    linked["execution_points"] = json!(["pre-commit"]);
    linked.as_object_mut().unwrap().remove("commit");
    linked["linked_commit"] = json!(commit);
    let body = format!("[ {direct}, {linked} ]");
    let upstream = body.clone();
    let malformed = json!([reported_summary(
        "5f7ff5b5-1c85-4c80-bd0d-f9b0a38fdc6a",
        "github.com/team/app",
        "check",
        "PASS",
    )])
    .to_string();
    let path = format!("/v1/commits/detail?{query}");
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/commits/detail",
        get(move |RawQuery(actual): RawQuery| async move {
            match actual.as_deref() {
                Some(actual) if actual == query => (StatusCode::OK, upstream),
                Some(actual) if actual.starts_with("repository=unknown&commit=") => {
                    (StatusCode::OK, "[]".into())
                }
                Some(actual) if actual.starts_with("repository=broken&commit=") => {
                    (StatusCode::OK, malformed)
                }
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for (path, expected) in [
        (path, body.as_str()),
        (
            format!("/v1/commits/detail?repository=unknown&commit={commit}"),
            "[]",
        ),
    ] {
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    for (path, status, code) in [
        (
            format!("/v1/commits/detail?repository=broken&commit={commit}"),
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/commits/detail?repository=unknown".into(),
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            format!("/v1/commits/detail?repository=x&commit={commit}&commit={commit}"),
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
    ] {
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0012, REQ-0013, REQ-0050.
#[tokio::test]
async fn browser_commit_pushes_require_session_and_validate_released_schema() {
    let commit = "a".repeat(40);
    let query = format!("repository=github.com%2Fteam%2Fapp&commit={commit}");
    let body = json!([{
        "received_at": "2026-12-01T10:00:00Z",
        "sender": "workstation <b>ada</b>",
        "truncated": null,
        "pre_push": {
            "id": "5f7ff5b5-1c85-4c80-bd0d-f9b0a38fdc6a",
            "execution_points": ["pre-push"],
            "overall": "PASS"
        },
        "ref_updates": [{
            "ref": "refs/heads/main", "old": null, "new": commit,
            "check": null
        }],
        "commits": [{
            "commit": commit,
            "runs": [{ "execution_point": "pre-commit", "count": 2, "not_passed": 1 }]
        }]
    }])
    .to_string();
    let upstream = body.clone();
    let path = format!("/v1/commits/pushes?{query}");
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/commits/pushes",
        get(move |RawQuery(actual): RawQuery| async move {
            match actual.as_deref() {
                Some(actual) if actual == query => (StatusCode::OK, upstream),
                Some(actual) if actual.starts_with("repository=unknown&commit=") => {
                    (StatusCode::OK, "[]".into())
                }
                Some(actual) if actual.starts_with("repository=broken&commit=") => {
                    (StatusCode::OK, r#"[{"received_at":"x"}]"#.into())
                }
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for (path, expected) in [
        (path, body.as_str()),
        (
            format!("/v1/commits/pushes?repository=unknown&commit={commit}"),
            "[]",
        ),
    ] {
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    for (path, status, code) in [
        (
            format!("/v1/commits/pushes?repository=broken&commit={commit}"),
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/commits/pushes?repository=unknown".into(),
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
    ] {
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0012, REQ-0013, REQ-0034.
#[tokio::test]
async fn browser_deployment_reads_require_session_and_preserve_ledger_pages() {
    const QUERY: &str = "repository=github.com%2Facme%2Fapp&limit=5&before=50";
    let mut with_evidence = json!({
        "id": "49", "repository": "github.com/acme/app",
        "target": { "owner": "github.com/acme/infra", "name": "production" },
        "version": "1.0 <b>text</b>", "reported_commit": null, "commit": "a".repeat(40),
        "sender": "github.com/acme/infra", "auth_method": "github_oidc",
        "received_at": "2026-11-23T09:00:00Z", "state": "evidence",
        "evidence": { "overall": "PASS", "completed_rule_sets": [] }
    });
    let mut commit_only = with_evidence.clone();
    commit_only["id"] = json!("48");
    commit_only["target"]["name"] = json!("staging");
    commit_only["state"] = json!("no_evidence");
    commit_only["version"] = Value::Null;
    commit_only["reported_commit"] = commit_only["commit"].clone();
    commit_only["evidence"] = Value::Null;
    let mut unresolved = with_evidence.clone();
    unresolved["id"] = json!("47");
    unresolved["target"]["name"] = json!("canary");
    unresolved["state"] = json!("release_not_recorded");
    unresolved["commit"] = Value::Null;
    unresolved["evidence"] = Value::Null;
    unresolved["verdict"] =
        json!({"state": "not_knowable", "required": null, "met": null, "waived": null});
    let body = json!([with_evidence, commit_only, unresolved]).to_string();
    let upstream = body.clone();

    with_evidence["reported_commit"] = json!("b".repeat(40));
    let malformed = json!([with_evidence]).to_string();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/deployments",
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                Some(QUERY) => (StatusCode::OK, upstream),
                Some("before=47") => (StatusCode::OK, "[]".to_owned()),
                Some("before=100") => (StatusCode::OK, malformed),
                _ => (StatusCode::BAD_REQUEST, String::new()),
            }
        }),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let path = format!("/v1/deployments?{QUERY}");
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;

    for (path, expected) in [
        (path.as_str(), body.as_str()),
        ("/v1/deployments?before=47", "[]"),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    for (path, status, code) in [
        (
            "/v1/deployments?before=invalid",
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
        (
            "/v1/deployments?before=100",
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let response = site
            .get(path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// The ledger release pinned in mise.toml decides which fields an overview entry must carry.
fn add_fields_required_by_pinned_overview_schema(entry: &mut Value) {
    let schema: Value = serde_json::from_slice(
        &std::fs::read("vendor/ledger-schemas/read/repository-overview.schema.json").unwrap(),
    )
    .unwrap();
    let required = &schema["$defs"]["repository"]["required"];
    for (field, value) in [
        ("archived", json!(false)),
        ("viewer_administers", json!(false)),
        ("monitoring", json!("full")),
        ("monitoring_note", Value::Null),
        ("monitoring_set_by", Value::Null),
        ("monitoring_set_by_name", Value::Null),
        ("monitoring_set_at", Value::Null),
    ] {
        if required.as_array().unwrap().contains(&json!(field)) {
            entry[field] = value;
        }
    }
}

// @verifies REQ-0012, REQ-0013 and CON-0014.
#[tokio::test]
async fn browser_repository_overview_requires_session_and_preserves_the_ledger_response() {
    const PATH: &str = "/v1/repositories/overview";
    let mut body = json!({
        "heartbeat": { "completed_at": "2026-11-23T09:00:00Z", "stale": false },
        "repositories": [{
            "repository": "github.com/acme/widget",
            "platform": "github", "managed": true, "state": "never_integrated",
            "status_token": "status-failed", "heartbeat_completed_at": "2026-11-23T09:00:00Z",
            "latest_check": null, "head": null, "pending_since": null,
            "pending_age_seconds": null, "overdue_step": null, "overdue_steps": null,
            "observed_heads_since_evidence": 0, "last_evidence_at": null,
            "latest_release": null, "latest_deployment": null
        }]
    });
    add_fields_required_by_pinned_overview_schema(&mut body["repositories"][0]);
    let mut deleted = body["repositories"][0].clone();
    body["repositories"][0]["conditions"] = conditions_of_a_repository_never_set_up();
    deleted["repository_id"] = json!("17");
    deleted["deleted_at"] = json!("2026-11-20T09:00:00Z");
    let mut unverified = body["repositories"][0].clone();
    unverified["repository"] = json!("github.com/acme/widgte");
    unverified["managed"] = json!(false);
    unverified["platform"] = Value::Null;
    unverified["unverified"] = json!(true);
    body["repositories"]
        .as_array_mut()
        .unwrap()
        .extend([deleted, unverified]);
    let response_body = serde_json::to_string_pretty(&body).unwrap();
    let upstream = response_body.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        PATH,
        get(move |RawQuery(query): RawQuery| async move {
            match query.as_deref() {
                None
                | Some(
                    "include_archived=true" | "include_deleted=true" | "include_unverified=true",
                ) => (StatusCode::OK, upstream),
                Some(_) => (StatusCode::BAD_REQUEST, "synthetic upstream message".into()),
            }
        }),
    ))
    .await;
    assert_api_error(
        site.get(PATH).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    for query in [
        "",
        "?include_archived=true",
        "?include_deleted=true",
        "?include_unverified=true",
    ] {
        let response = site
            .get(&format!("{PATH}{query}"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), response_body);
    }
    assert_api_error(
        site.get(&format!("{PATH}?include_archived=maybe"))
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap(),
        StatusCode::BAD_REQUEST,
        "invalid_query",
    )
    .await;

    for field in ["latest_check", "conditions"] {
        let mut unusable = body.clone();
        unusable["repositories"][0]
            .as_object_mut()
            .unwrap()
            .remove(field)
            .unwrap();
        let upstream = unusable.to_string();
        let site =
            TestSite::start_with_ledger(Router::new().route(PATH, get(move || async { upstream })))
                .await;
        let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
        assert_api_error(
            site.get(PATH)
                .header(header::COOKIE, session)
                .send()
                .await
                .unwrap(),
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        )
        .await;
    }
}

fn conditions_of_a_repository_never_set_up() -> Value {
    let never = json!({ "state": "not_checked", "reason": "never", "since": null });
    json!({
        "full": never,
        "lenient": never,
        "ignored": { "state": "exempt", "reason": "ignored", "since": null }
    })
}

const API_MONITORING: &str = "/v1/repositories/monitoring";
const API_MONITORING_CLEAR: &str = "/v1/repositories/monitoring/clear";
const REPOSITORY: &str = "github.com/please-behave/cockpit";

type Writes = Arc<Mutex<Vec<(&'static str, Value)>>>;

fn recording_ledger(status: StatusCode) -> (Router, Writes) {
    async fn record(
        State((writes, status, path)): State<(Writes, StatusCode, &'static str)>,
        body: Bytes,
    ) -> StatusCode {
        let body = serde_json::from_slice(&body).unwrap();
        writes.lock().unwrap().push((path, body));
        status
    }
    let writes = Writes::default();
    let router = Router::new()
        .route(
            API_MONITORING,
            post(record).with_state((writes.clone(), status, API_MONITORING)),
        )
        .route(
            API_MONITORING_CLEAR,
            post(record).with_state((writes.clone(), status, API_MONITORING_CLEAR)),
        );
    (router, writes)
}

async fn write(
    site: &TestSite,
    path: &str,
    session: Option<&str>,
    fetch_site: Option<&str>,
    body: &Value,
) -> Response {
    let mut request = site
        .client
        .post(format!("{}{path}", site.cockpit.origin))
        .json(body);
    if let Some(session) = session {
        request = request.header(header::COOKIE, session);
    }
    if let Some(fetch_site) = fetch_site {
        request = request.header("sec-fetch-site", fetch_site);
    }
    request.send().await.unwrap()
}

fn set_body() -> Value {
    json!({"repository": REPOSITORY, "mode": "lenient", "note": "Built by another pipeline."})
}

#[tokio::test]
async fn monitoring_writes_require_a_session_and_the_same_origin() {
    let (ledger, writes) = recording_ledger(StatusCode::NO_CONTENT);
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let clear = json!({"repository": REPOSITORY});

    for (path, body) in [
        (API_MONITORING, set_body()),
        (API_MONITORING_CLEAR, clear.clone()),
    ] {
        for fetch_site in [None, Some("same-origin")] {
            assert_api_error(
                write(&site, path, None, fetch_site, &body).await,
                StatusCode::UNAUTHORIZED,
                "unauthorized",
            )
            .await;
        }
        for fetch_site in [None, Some("cross-site"), Some("same-site"), Some("none")] {
            assert_api_error(
                write(&site, path, Some(&session), fetch_site, &body).await,
                StatusCode::FORBIDDEN,
                "forbidden",
            )
            .await;
        }
    }
    assert!(writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn monitoring_writes_take_the_actor_from_the_session() {
    let (ledger, writes) = recording_ledger(StatusCode::NO_CONTENT);
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    let response = write(
        &site,
        API_MONITORING,
        Some(&session),
        Some("same-origin"),
        &set_body(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_browser_headers(&response);
    let response = write(
        &site,
        API_MONITORING_CLEAR,
        Some(&session),
        Some("same-origin"),
        &json!({"repository": REPOSITORY}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);

    let mut forged = set_body();
    forged["actor"] = json!("1");
    forged["actor_name"] = json!("Someone Else");
    assert_api_error(
        write(
            &site,
            API_MONITORING,
            Some(&session),
            Some("same-origin"),
            &forged,
        )
        .await,
        StatusCode::BAD_REQUEST,
        "invalid_monitoring",
    )
    .await;

    assert_eq!(
        *writes.lock().unwrap(),
        [
            (
                API_MONITORING,
                json!({"sender": "cockpit", "repository": REPOSITORY, "actor": "42",
                    "actor_name": "Allowed Viewer", "mode": "lenient",
                    "note": "Built by another pipeline."})
            ),
            (
                API_MONITORING_CLEAR,
                json!({"sender": "cockpit", "repository": REPOSITORY, "actor": "42",
                    "actor_name": "Allowed Viewer"})
            ),
        ]
    );
}

// @verifies REQ-0044.
#[tokio::test]
async fn reads_name_the_viewer_of_the_session_and_drop_forged_scope_parameters() {
    type Seen = Arc<Mutex<Vec<(String, Option<String>)>>>;
    let seen = Seen::default();
    let recorder = seen.clone();
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/attestations",
        get(
            move |headers: HeaderMap, RawQuery(query): RawQuery| async move {
                recorder
                    .lock()
                    .unwrap()
                    .push((headers["x-viewer-id"].to_str().unwrap().to_owned(), query));
                StatusCode::SERVICE_UNAVAILABLE
            },
        ),
    ))
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for path in [
        API_LIST,
        "/v1/attestations?viewer=1&limit=5",
        "/v1/attestations?Viewer_Id=1&actor=1&limit=5&x-viewer-id=1",
    ] {
        site.get(path)
            .header(header::COOKIE, &session)
            .header("x-viewer-id", "1")
            .send()
            .await
            .unwrap();
    }

    assert_eq!(
        *seen.lock().unwrap(),
        [
            ("42".to_owned(), None),
            ("42".to_owned(), Some("limit=5".to_owned())),
            ("42".to_owned(), Some("limit=5".to_owned())),
        ]
    );
}

// @verifies REQ-0044.
#[tokio::test]
async fn a_rejected_monitoring_write_is_reported_as_not_administrator() {
    let (ledger, _) = recording_ledger(StatusCode::FORBIDDEN);
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    assert_api_error(
        write(
            &site,
            API_MONITORING,
            Some(&session),
            Some("same-origin"),
            &set_body(),
        )
        .await,
        StatusCode::FORBIDDEN,
        "not_administrator",
    )
    .await;
}

#[tokio::test]
async fn monitoring_writes_reject_invalid_input_before_the_ledger() {
    let (ledger, writes) = recording_ledger(StatusCode::NO_CONTENT);
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let long_note = "x".repeat(1001);

    let sets = [
        json!({"repository": REPOSITORY, "mode": "full", "note": "n"}),
        json!({"repository": REPOSITORY, "mode": "other", "note": "n"}),
        json!({"repository": REPOSITORY, "mode": "ignored", "note": "  \n"}),
        json!({"repository": REPOSITORY, "mode": "ignored", "note": long_note}),
        json!({"repository": REPOSITORY, "mode": "ignored", "note": "a\u{0}b"}),
        json!({"repository": REPOSITORY, "mode": "ignored"}),
        json!({"repository": REPOSITORY, "note": "n"}),
        json!({"repository": "cockpit", "mode": "ignored", "note": "n"}),
        json!({"repository": "github.com//cockpit", "mode": "ignored", "note": "n"}),
        json!({"repository": "a/b/c/d", "mode": "ignored", "note": "n"}),
        json!({"repository": 7, "mode": "ignored", "note": "n"}),
        json!([]),
    ];
    for body in sets {
        assert_api_error(
            write(
                &site,
                API_MONITORING,
                Some(&session),
                Some("same-origin"),
                &body,
            )
            .await,
            StatusCode::BAD_REQUEST,
            "invalid_monitoring",
        )
        .await;
    }
    for body in [
        json!({}),
        json!({"repository": "cockpit"}),
        json!({"repository": REPOSITORY, "mode": "lenient"}),
    ] {
        assert_api_error(
            write(
                &site,
                API_MONITORING_CLEAR,
                Some(&session),
                Some("same-origin"),
                &body,
            )
            .await,
            StatusCode::BAD_REQUEST,
            "invalid_monitoring",
        )
        .await;
    }
    let not_json = site
        .client
        .post(format!("{}{API_MONITORING}", site.cockpit.origin))
        .header(header::COOKIE, &session)
        .header("sec-fetch-site", "same-origin")
        .body("not json")
        .send()
        .await
        .unwrap();
    assert_api_error(not_json, StatusCode::BAD_REQUEST, "invalid_monitoring").await;

    let accepted = json!({"repository": REPOSITORY, "mode": "ignored", "note": "x".repeat(1000)});
    assert_eq!(
        write(
            &site,
            API_MONITORING,
            Some(&session),
            Some("same-origin"),
            &accepted
        )
        .await
        .status(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(writes.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn monitoring_writes_map_ledger_outcomes_to_browser_errors() {
    for (status, expected, code) in [
        (
            StatusCode::BAD_REQUEST,
            StatusCode::BAD_REQUEST,
            "invalid_monitoring",
        ),
        (
            StatusCode::NOT_FOUND,
            StatusCode::NOT_FOUND,
            "repository_not_found",
        ),
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            StatusCode::OK,
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
    ] {
        let (ledger, _) = recording_ledger(status);
        let site = TestSite::start_with_ledger(ledger).await;
        let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
        for (path, body) in [
            (API_MONITORING, set_body()),
            (API_MONITORING_CLEAR, json!({"repository": REPOSITORY})),
        ] {
            assert_api_error(
                write(&site, path, Some(&session), Some("same-origin"), &body).await,
                expected,
                code,
            )
            .await;
        }
    }

    let site = TestSite::start().await;
    let unreachable = TestSite::start_cockpit(&site.github, "http://127.0.0.1:0").await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .client
        .post(format!("{}{API_MONITORING}", unreachable.origin))
        .header(header::COOKIE, &session)
        .header("sec-fetch-site", "same-origin")
        .json(&set_body())
        .send()
        .await
        .unwrap();
    assert_api_error(
        response,
        StatusCode::SERVICE_UNAVAILABLE,
        "ledger_unavailable",
    )
    .await;
    assert_api_error(
        site.get(API_MONITORING)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap(),
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
    )
    .await;
}

fn request_lines() -> Vec<Value> {
    logs::with_message("request completed")
}

fn request_id_of(line: &Value) -> Uuid {
    let id = Uuid::parse_str(line["span"]["request_id"].as_str().unwrap()).unwrap();
    assert_eq!(id.get_version_num(), 7);
    id
}

#[tokio::test]
async fn the_request_id_reaches_the_ledger_and_the_log_lines_of_its_request() {
    type Seen = Arc<Mutex<Vec<(&'static str, String)>>>;
    fn record(seen: &Seen, route: &'static str, headers: &HeaderMap) {
        let id = headers["x-request-id"].to_str().unwrap().to_owned();
        seen.lock().unwrap().push((route, id));
    }
    let seen = Seen::default();
    let (access, reads, writes) = (seen.clone(), seen.clone(), seen.clone());
    logs::capture();
    let site = TestSite::start_with_raw_ledger(
        Router::new()
            .route(
                "/v1/viewer/access",
                get(move |headers: HeaderMap| async move {
                    record(&access, "/sign-in/callback", &headers);
                    eligible(true)
                }),
            )
            .route(
                API_LIST,
                get(move |headers: HeaderMap| async move {
                    record(&reads, API_LIST, &headers);
                    "[]"
                }),
            )
            .route(
                API_MONITORING_CLEAR,
                post(move |headers: HeaderMap| async move {
                    record(&writes, API_MONITORING_CLEAR, &headers);
                    StatusCode::NO_CONTENT
                }),
            ),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    site.get(API_LIST)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    site.get(API_LIST)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    let response = write(
        &site,
        API_MONITORING_CLEAR,
        Some(&session),
        Some("same-origin"),
        &json!({"repository": REPOSITORY}),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);

    let seen = seen.lock().unwrap().clone();
    let routes: Vec<_> = seen.iter().map(|(route, _)| *route).collect();
    assert_eq!(
        routes,
        [
            "/sign-in/callback",
            API_LIST,
            API_LIST,
            API_MONITORING_CLEAR
        ]
    );
    let sent: Vec<_> = seen.iter().map(|(_, id)| id.clone()).collect();
    for (index, id) in sent.iter().enumerate() {
        assert!(!sent[..index].contains(id), "request IDs repeat");
    }
    for (route, id) in &seen {
        let lines: Vec<_> = request_lines()
            .into_iter()
            .filter(|line| line["span"]["request_id"] == id.as_str())
            .collect();
        assert_eq!(lines.len(), 1, "one request line for {route}");
        assert_eq!(lines[0]["route"], *route);
        assert_eq!(request_id_of(&lines[0]).to_string(), *id);
    }
}

#[tokio::test]
async fn the_request_line_names_route_status_and_duration_and_nothing_else() {
    logs::capture();
    let site = TestSite::start_with_ledger(
        Router::new().route(API_LIST, get(|| async { StatusCode::BAD_GATEWAY })),
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let before = request_lines().len();

    let failed = site
        .get("/v1/attestations?limit=5&synthetic-query=secret")
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(failed.status(), StatusCode::SERVICE_UNAVAILABLE);
    site.get(API_DETAIL)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    site.get("/synthetic-page/segment?synthetic-query=secret")
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();

    let lines = &request_lines()[before..];
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0]["route"], API_LIST);
    assert_eq!(lines[0]["status"], 503);
    assert_eq!(lines[0]["level"], "WARN");
    assert_eq!(lines[1]["route"], "/v1/attestations/{id}");
    assert_eq!(lines[2]["status"], 200);
    assert_eq!(lines[2]["level"], "INFO");
    assert!(lines[2].get("route").is_none());
    for line in lines {
        assert!(line["duration_ms"].is_u64());
        request_id_of(line);
    }
    let text = logs::text();
    for forbidden in [
        "synthetic-query",
        "synthetic-page",
        "00000000-0000-0000-0000-000000000001",
        "same-login",
        "Allowed Viewer",
        "synthetic-token",
        &session,
    ] {
        assert!(!text.contains(forbidden), "{forbidden} was logged");
    }
    let session_value = session.split_once('=').unwrap().1;
    assert!(!text.contains(session_value));
}

#[tokio::test]
async fn probes_and_assets_log_nothing() {
    logs::capture();
    let site = TestSite::start().await;
    for path in [
        "/healthz",
        "/readyz",
        "/assets/unknown.js",
        "/assets/",
        "/assets",
    ] {
        site.get(path).send().await.unwrap();
    }
    assert_eq!(logs::text(), "");
}

#[tokio::test]
async fn a_failed_sign_in_is_logged_without_the_identity() {
    logs::capture();
    let site = TestSite::start().await;
    let response = site.sign_in("unknown").await;
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);

    let failed = logs::with_message("github sign-in failed");
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["level"], "WARN");
    let line = request_lines().pop().unwrap();
    assert_eq!(line["route"], "/sign-in/callback");
    assert_eq!(line["status"], 502);
    assert_eq!(line["level"], "WARN");
    assert_eq!(request_id_of(&line), request_id_of(&failed[0]),);
    assert!(!logs::text().contains("synthetic-token"));
}

const API_POLICIES: &str = "/v1/policy-bindings";
const API_UNBIND: &str = "/v1/policy-bindings/remove";
const POLICY_QUERY: &str = "platform=github&host=github.com&owner=acme&before=19";

fn policy_binding() -> Value {
    json!({
        "owner": {"platform": "github", "host": "github.com", "owner": "acme"},
        "policy": {"source": "github.com/acme/governance", "path": ".", "ref": "refs/heads/main"}
    })
}

// @verifies REQ-0044, REQ-0046.
#[tokio::test]
async fn policy_bindings_forward_paging_under_the_session_viewer() {
    let ledger = Router::new().route(
        API_POLICIES,
        get(|headers: HeaderMap, RawQuery(query): RawQuery| async move {
            assert_eq!(headers["x-viewer-id"], "42");
            assert_eq!(query.as_deref(), Some(POLICY_QUERY));
            let body = json!({
                "bindings": [],
                "history": [{
                    "id": "17",
                    "policy": policy_binding()["policy"],
                    "event": "unbound",
                    "actor": "42",
                    "actor_name": "Allowed Viewer",
                    "occurred_at": "2026-10-04T10:00:00Z"
                }],
                "next_before": "17",
                "viewer_administers_owner": false
            });
            (
                [(header::CONTENT_TYPE, "application/json")],
                body.to_string(),
            )
        }),
    );
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
    let response = site
        .get(&format!("{API_POLICIES}?{POLICY_QUERY}&viewer=1"))
        .header(header::COOKIE, session)
        .header("x-viewer-id", "1")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let response: Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(response["history"][0]["event"], "unbound");
    assert_eq!(response["next_before"], "17");
    assert_eq!(response["viewer_administers_owner"], false);
}

// @verifies REQ-0041, REQ-0047.
#[tokio::test]
async fn binding_writes_take_the_actor_from_the_same_origin_session() {
    async fn record(headers: HeaderMap, body: Bytes) -> StatusCode {
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(headers["x-viewer-id"], "42");
        let mut expected = policy_binding();
        expected["sender"] = json!("cockpit");
        expected["actor"] = json!("42");
        expected["actor_name"] = json!("Allowed Viewer");
        assert_eq!(body, expected);
        StatusCode::NO_CONTENT
    }
    let ledger = Router::new()
        .route(API_POLICIES, post(record))
        .route(API_UNBIND, post(record));
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    for path in [API_POLICIES, API_UNBIND] {
        let body = policy_binding();
        assert_api_error(
            write(&site, path, None, Some("same-origin"), &body).await,
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        )
        .await;
        assert_api_error(
            write(&site, path, Some(&session), Some("cross-site"), &body).await,
            StatusCode::FORBIDDEN,
            "forbidden",
        )
        .await;
        let mut forged = body.clone();
        forged["actor"] = json!("1");
        assert_api_error(
            write(&site, path, Some(&session), Some("same-origin"), &forged).await,
            StatusCode::BAD_REQUEST,
            "invalid_policy_binding",
        )
        .await;
        assert_eq!(
            write(&site, path, Some(&session), Some("same-origin"), &body)
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
    }
}

// @verifies REQ-0047.
#[tokio::test]
async fn policy_binding_writes_map_ledger_validation_and_authorization_outcomes() {
    let ledger = Router::new()
        .route(
            API_POLICIES,
            post(|body: Bytes| async move {
                let body: Value = serde_json::from_slice(&body).unwrap();
                match body["policy"]["path"].as_str() {
                    Some("../bad") => StatusCode::BAD_REQUEST,
                    _ => StatusCode::CONFLICT,
                }
            }),
        )
        .route(API_UNBIND, post(|| async { StatusCode::FORBIDDEN }));
    let site = TestSite::start_with_ledger(ledger).await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    let body = policy_binding();
    let mut invalid = body.clone();
    invalid["policy"]["path"] = json!("../bad");
    for (path, body, status, code) in [
        (
            API_POLICIES,
            &invalid,
            StatusCode::BAD_REQUEST,
            "invalid_policy_binding",
        ),
        (
            API_POLICIES,
            &body,
            StatusCode::CONFLICT,
            "policy_binding_limit",
        ),
        (
            API_UNBIND,
            &body,
            StatusCode::FORBIDDEN,
            "not_administrator",
        ),
    ] {
        assert_api_error(
            write(&site, path, Some(&session), Some("same-origin"), body).await,
            status,
            code,
        )
        .await;
    }
}

#[tokio::test]
async fn a_signed_out_viewer_returns_to_the_requested_page_after_sign_in() {
    let site = TestSite::start().await;
    let requested = "/commits/detail?repository=github.com%2Fa%2Fb&commit=0123abc";
    let response = site.get(requested).send().await.unwrap();
    assert_eq!(location(&response), "/sign-in");
    let remembered = cookie(&response, RETURN).unwrap();
    check_attributes(&remembered, 600);
    assert!(!remembered.value().contains("commits"));

    let response = site.sign_in_remembering("allowed", Some(&remembered)).await;
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(location(&response), requested);
    assert!(cookie(&response, SESSION).is_some());
    assert_eq!(cookie(&response, RETURN).unwrap().value(), "");

    let rule = "/rules/detail?source=github.com%2Fa%2Fb&path=p.toml&id=r&version=1.0.0";
    let remembered = cookie(&site.get(rule).send().await.unwrap(), RETURN).unwrap();
    let response = site.sign_in_remembering("allowed", Some(&remembered)).await;
    assert_eq!(location(&response), rule);
}

#[tokio::test]
async fn only_pages_of_this_cockpit_are_remembered_for_the_return() {
    let site = TestSite::start().await;
    for requested in [
        "//evil.example/x",
        "/sign-in",
        "/sign-in/github",
        "/sign-out",
        "/v1/attestations",
        "/assets/app.js",
        "/healthz?x=%5C",
    ] {
        let response = site.get(requested).send().await.unwrap();
        assert!(
            cookie(&response, RETURN).is_none_or(|removed| removed.value().is_empty()),
            "{requested}"
        );
    }
    let response = site
        .client
        .post(format!("{}/commits/detail", site.cockpit.origin))
        .send()
        .await
        .unwrap();
    assert!(cookie(&response, RETURN).is_none_or(|removed| removed.value().is_empty()));

    let live = "9999999999:";
    for target in [
        "https://evil.example/",
        "//evil.example/",
        "/\\evil.example",
        "evil.example",
        "/a\nb",
        "/sign-in/callback",
        "/sign-out",
        "/v1",
        "/v1/viewer",
        "/assets/x",
        "/assets",
        "/x#fragment",
        "",
    ] {
        let forged = sealed(RETURN, &format!("{live}{target}"));
        let response = site.sign_in_remembering("allowed", Some(&forged)).await;
        assert_eq!(location(&response), "/", "{target:?}");
    }
}

#[tokio::test]
async fn an_expired_or_missing_return_state_falls_back_to_the_dashboard() {
    let site = TestSite::start().await;
    let expired = sealed(RETURN, "1:/commits/detail?repository=a&commit=b");
    let response = site.sign_in_remembering("allowed", Some(&expired)).await;
    assert_eq!(location(&response), "/");
    let response = site.sign_in("allowed").await;
    assert_eq!(location(&response), "/");
}

#[tokio::test]
async fn a_failed_sign_in_does_not_return_anywhere() {
    let site = TestSite::start().await;
    let remembered = cookie(
        &site.get("/rules/detail?id=r").send().await.unwrap(),
        RETURN,
    )
    .unwrap();
    let response = site.sign_in_remembering("denied", Some(&remembered)).await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(cookie(&response, SESSION).is_none());
}

// @verifies REQ-0012, REQ-0013, REQ-0037.
#[tokio::test]
async fn browser_commit_verdict_passes_the_viewer_on_and_validates_released_schema() {
    let commit = "a".repeat(40);
    let query = format!("repository=github.com%2Fteam%2Fapp&commit={commit}");
    let body = json!({
        "day": "2026-10-07", "state": "not_knowable",
        "required": null, "met": null, "waived": null, "sets": null
    })
    .to_string();
    let upstream = body.clone();
    let path = format!("/v1/repositories/commit-verdict?{query}");
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/repositories/commit-verdict",
        get(
            move |headers: HeaderMap, RawQuery(actual): RawQuery| async move {
                assert!(headers.contains_key("x-viewer-id"));
                match actual.as_deref() {
                    Some(actual) if actual == query => (StatusCode::OK, upstream),
                    Some(actual) if actual.starts_with("repository=broken&") => {
                        (StatusCode::OK, "{}".into())
                    }
                    _ => (StatusCode::BAD_REQUEST, String::new()),
                }
            },
        ),
    ))
    .await;
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    for (path, status, code) in [
        (
            format!("/v1/repositories/commit-verdict?repository=broken&commit={commit}"),
            StatusCode::SERVICE_UNAVAILABLE,
            "ledger_unavailable",
        ),
        (
            "/v1/repositories/commit-verdict".to_string(),
            StatusCode::BAD_REQUEST,
            "invalid_query",
        ),
    ] {
        let response = site
            .get(&path)
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_api_error(response, status, code).await;
    }
}

// @verifies REQ-0012, REQ-0013, REQ-0025, REQ-0076.
#[tokio::test]
async fn browser_rule_usage_passes_the_viewer_on_and_validates_released_schema() {
    let query = "rule_source=&rule_path=&rule_id=example";
    let body = json!({"total": 0, "versions": [], "entries": []}).to_string();
    let upstream = body.clone();
    let path = format!("/v1/rules/usage?{query}");
    let site = TestSite::start_with_ledger(Router::new().route(
        "/v1/rules/usage",
        get(
            move |headers: HeaderMap, RawQuery(actual): RawQuery| async move {
                assert!(headers.contains_key("x-viewer-id"));
                match actual.as_deref() {
                    Some(actual) if actual == query => (StatusCode::OK, upstream),
                    _ => (StatusCode::BAD_REQUEST, String::new()),
                }
            },
        ),
    ))
    .await;
    assert_api_error(
        site.get(&path).send().await.unwrap(),
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    )
    .await;
    let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());

    let response = site
        .get(&path)
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_api_headers(&response);
    assert_eq!(response.text().await.unwrap(), body);

    let response = site
        .get("/v1/rules/usage")
        .header(header::COOKIE, &session)
        .send()
        .await
        .unwrap();
    assert_api_error(response, StatusCode::BAD_REQUEST, "invalid_query").await;
}

// @verifies REQ-0012, REQ-0013, REQ-0084.
#[tokio::test]
async fn browser_viewer_access_passes_the_time_zone_on() {
    for body in [
        json!({"eligible": true, "time_zone": "Europe/Berlin"}),
        json!({"eligible": true}),
    ] {
        let body = body.to_string();
        let upstream = body.clone();
        let site = TestSite::start_with_raw_ledger(Router::new().route(
            "/v1/viewer/access",
            get(move |headers: HeaderMap| async move {
                assert!(headers.contains_key("x-viewer-id"));
                upstream
            }),
        ))
        .await;
        assert_api_error(
            site.get("/v1/viewer/access").send().await.unwrap(),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        )
        .await;
        let session = cookie_header(&cookie(&site.sign_in("allowed").await, SESSION).unwrap());
        let response = site
            .get("/v1/viewer/access")
            .header(header::COOKIE, &session)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_api_headers(&response);
        assert_eq!(response.text().await.unwrap(), body);
    }
}
