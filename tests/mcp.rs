// @verifies REQ-0095, REQ-0096, REQ-0097.

#[path = "mcp_findings/mod.rs"]
mod findings;

#[path = "support/logs.rs"]
mod logs;

#[path = "support/auth_settings.rs"]
mod support;

use std::collections::HashMap;

use axum::{
    Router,
    http::{StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use axum_extra::extract::cookie::Cookie;
use cockpit::{
    auth::{Auth, GitHubEndpoints},
    ledger::LedgerClient,
    web,
};
use oauth2::{PkceCodeChallenge, PkceCodeVerifier};
use reqwest::{Client, Method, RequestBuilder, Response, Url};
use serde_json::{Value, json};
use tokio::{net::TcpListener, task::JoinHandle};

const ORIGIN: &str = "https://cockpit.example.test";
const HOST: &str = "cockpit.example.test";
const SESSION: &str = "__Host-cockpit-session";
const VERIFIER: &str = "synthetic-verifier-synthetic-verifier-0000000";
const REDIRECT: &str = "http://127.0.0.1:53682/callback";
const STATE: &str = "synthetic-state";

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

struct Site {
    client: Client,
    cockpit: Server,
    _github: Server,
    _ledger: Server,
}

impl Site {
    async fn start() -> Self {
        Self::start_with(web::router_with_mcp).await
    }

    async fn start_with(router: fn(LedgerClient, &Auth) -> Router) -> Self {
        Self::start_reading(router, Router::new()).await
    }

    /// The cockpit in front of a ledger that answers `reads` besides the viewer's admission.
    async fn start_reading(router: fn(LedgerClient, &Auth) -> Router, reads: Router) -> Self {
        let github = Server::start(Router::new().route("/token", post(github_token)).route(
            "/user",
            get(|| async {
                json_body(&json!({"id": 42, "login": "viewer", "name": "Ada <Viewer>"}))
            }),
        ))
        .await;
        let ledger = Server::start(reads.route(
            "/v1/viewer/access",
            get(|| async { json_body(&json!({"eligible": true})) }),
        ))
        .await;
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
        let cockpit =
            Server::start(router(LedgerClient::new(&ledger.origin).unwrap(), &auth)).await;
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Self {
            client,
            cockpit,
            _github: github,
            _ledger: ledger,
        }
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        self.client
            .request(method, format!("{}{path}", self.cockpit.origin))
    }

    fn get(&self, path: &str) -> RequestBuilder {
        self.request(Method::GET, path)
    }

    /// Signs in and returns the session cookie with the page the viewer lands on.
    async fn sign_in(&self, remembered: Option<&Cookie<'_>>) -> (Cookie<'static>, String) {
        let begin = self.get("/sign-in/github").send().await.unwrap();
        let state_cookie = cookie(&begin, "__Host-cockpit-state").unwrap();
        let provider = Url::parse(location(&begin)).unwrap();
        let query: HashMap<_, _> = provider.query_pairs().collect();
        let mut cookies = cookie_header(&state_cookie);
        if let Some(remembered) = remembered {
            cookies = format!("{cookies}; {}", cookie_header(remembered));
        }
        let response = self
            .get(&format!(
                "/sign-in/callback?code=synthetic-github-code&state={}",
                query["state"]
            ))
            .header(header::COOKIE, cookies)
            .send()
            .await
            .unwrap();
        let target = location(&response).to_owned();
        (cookie(&response, SESSION).unwrap(), target)
    }

    async fn consent(&self, session: &Cookie<'_>, path: &str) -> Response {
        self.get(path)
            .header(header::COOKIE, cookie_header(session))
            .send()
            .await
            .unwrap()
    }

    fn submit(&self, session: &Cookie<'_>, path: &str, decision: &str) -> RequestBuilder {
        let request = self
            .request(Method::POST, path)
            .header(header::COOKIE, cookie_header(session))
            .header("sec-fetch-site", "same-origin");
        form(request, &[("viewer", "42"), ("decision", decision)])
    }

    /// The code that the viewer's consent to `authorization` sends to the client.
    async fn code(&self, session: &Cookie<'_>) -> String {
        let response = self
            .submit(session, &authorization(&[]), "allow")
            .send()
            .await
            .unwrap();
        answer(&response)["code"].clone()
    }

    async fn exchange(&self, code: &str, changed: &[(&str, &str)]) -> Response {
        let mut parameters = vec![
            ("grant_type", "authorization_code"),
            ("client_id", "please-behave-agent"),
            ("code", code),
            ("redirect_uri", REDIRECT),
            ("code_verifier", VERIFIER),
        ];
        change(&mut parameters, changed);
        form(self.request(Method::POST, "/oauth/token"), &parameters)
            .send()
            .await
            .unwrap()
    }

    async fn token(&self, session: &Cookie<'_>) -> String {
        let code = self.code(session).await;
        let response = self.exchange(&code, &[]).await;
        json_of(response).await["access_token"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn mcp(&self, token: &str) -> RequestBuilder {
        self.request(Method::POST, "/mcp")
            .header(header::HOST, HOST)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::ACCEPT, "application/json, text/event-stream")
            .header(header::CONTENT_TYPE, "application/json")
    }

    /// A `server/discover` request of revision 2026-07-28.
    fn discover(&self, token: &str) -> RequestBuilder {
        self.mcp(token)
            .header("mcp-protocol-version", "2026-07-28")
            .header("mcp-method", "server/discover")
            .body(
                json!({"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
                    "io.modelcontextprotocol/clientCapabilities": {},
                }}})
                .to_string(),
            )
    }
}

async fn github_token() -> impl IntoResponse {
    json_body(&json!({"access_token": "synthetic-github-token", "token_type": "bearer"}))
}

fn json_body(value: &Value) -> impl IntoResponse + use<> {
    (
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
}

async fn json_of(response: Response) -> Value {
    serde_json::from_str(&response.text().await.unwrap()).unwrap()
}

fn challenge() -> String {
    PkceCodeChallenge::from_code_verifier_sha256(&PkceCodeVerifier::new(VERIFIER.to_owned()))
        .as_str()
        .to_owned()
}

/// Replaces parameters; an empty value leaves the parameter out.
fn change<'a>(parameters: &mut Vec<(&'a str, &'a str)>, changed: &[(&'a str, &'a str)]) {
    for (name, value) in changed {
        parameters.retain(|(key, _)| key != name);
        if !value.is_empty() {
            parameters.push((name, value));
        }
    }
}

/// The path and query of a valid authorization request with the given changes.
fn authorization(changed: &[(&str, &str)]) -> String {
    let challenge = challenge();
    let resource = format!("{ORIGIN}/mcp");
    let mut parameters = vec![
        ("response_type", "code"),
        ("client_id", "please-behave-agent"),
        ("redirect_uri", REDIRECT),
        ("code_challenge", challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("state", STATE),
        ("resource", resource.as_str()),
    ];
    change(&mut parameters, changed);
    let mut url = Url::parse("http://localhost/oauth/authorize").unwrap();
    url.query_pairs_mut().extend_pairs(parameters);
    format!("{}?{}", url.path(), url.query().unwrap())
}

fn location(response: &Response) -> &str {
    response.headers()[header::LOCATION].to_str().unwrap()
}

/// The parameters of the redirect that answers the client.
fn answer(response: &Response) -> HashMap<String, String> {
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    let target = Url::parse(location(response)).unwrap();
    assert!(target.as_str().starts_with(REDIRECT), "{target}");
    let answer: HashMap<_, _> = target.query_pairs().into_owned().collect();
    assert_eq!(answer["iss"], ORIGIN);
    assert_eq!(answer["state"], STATE);
    answer
}

fn cookie(response: &Response, name: &str) -> Option<Cookie<'static>> {
    response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|value| Cookie::parse_encoded(value.to_str().unwrap().to_owned()).unwrap())
        .find(|cookie| cookie.name() == name)
}

/// The request with the parameters as its form body.
fn form(request: RequestBuilder, parameters: &[(&str, &str)]) -> RequestBuilder {
    let body = oauth2::url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(parameters)
        .finish();
    request
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(body)
}

fn cookie_header(cookie: &Cookie<'_>) -> String {
    format!("{}", cookie.encoded().stripped())
}

#[tokio::test]
async fn an_agent_signs_in_and_is_accepted_by_the_endpoint() {
    logs::capture();
    let site = Site::start().await;

    let unauthorized = site
        .request(Method::POST, "/mcp")
        .header(header::HOST, HOST)
        .send()
        .await
        .unwrap();
    assert_eq!(unauthorized.status(), StatusCode::UNAUTHORIZED);
    let metadata_url = format!("{ORIGIN}/.well-known/oauth-protected-resource/mcp");
    assert_eq!(
        unauthorized.headers()[header::WWW_AUTHENTICATE],
        format!(r#"Bearer resource_metadata="{metadata_url}""#).as_str()
    );

    let resource = site
        .get("/.well-known/oauth-protected-resource/mcp")
        .send()
        .await
        .unwrap();
    assert_eq!(
        json_of(resource).await,
        json!({
            "resource": format!("{ORIGIN}/mcp"),
            "authorization_servers": [ORIGIN],
            "bearer_methods_supported": ["header"],
        })
    );
    let server = site
        .get("/.well-known/oauth-authorization-server")
        .send()
        .await
        .unwrap();
    assert_eq!(
        json_of(server).await,
        json!({
            "issuer": ORIGIN,
            "authorization_endpoint": format!("{ORIGIN}/oauth/authorize"),
            "token_endpoint": format!("{ORIGIN}/oauth/token"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
            "authorization_response_iss_parameter_supported": true,
        })
    );

    // Without a session the viewer signs in first and returns to the request.
    let request = authorization(&[]);
    let sent = site.get(&request).send().await.unwrap();
    assert_eq!(location(&sent), "/sign-in");
    let remembered = cookie(&sent, "__Host-cockpit-return").unwrap();
    let (session, target) = site.sign_in(Some(&remembered)).await;
    assert_eq!(target, request);

    let page = site.consent(&session, &target).await;
    assert_eq!(page.status(), StatusCode::OK);
    let policy = page.headers()[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap();
    assert!(policy.contains("form-action 'self' http://127.0.0.1:53682;"));
    let page = page.text().await.unwrap();
    assert!(page.contains("Signed in as Ada &lt;Viewer&gt;."));
    assert!(page.contains(
        "A program on this computer will be able to read your findings for eight hours."
    ));
    assert!(page.contains(REDIRECT));

    let code = answer(
        &site
            .submit(&session, &target, "allow")
            .send()
            .await
            .unwrap(),
    )["code"]
        .clone();
    let issued = site.exchange(&code, &[]).await;
    assert_eq!(issued.status(), StatusCode::OK);
    assert_eq!(issued.headers()[header::CACHE_CONTROL], "no-store");
    let issued = json_of(issued).await;
    assert_eq!(issued["token_type"], "Bearer");
    assert_eq!(issued["expires_in"], 8 * 60 * 60);
    assert!(issued.get("refresh_token").is_none());
    let token = issued["access_token"].as_str().unwrap();

    assert_current_revision(&site, token).await;
    assert_earlier_revision(&site, token).await;

    let lines = logs::text();
    for secret in [
        code.as_str(),
        token,
        VERIFIER,
        STATE,
        "code_challenge",
        "synthetic-github",
    ] {
        assert!(!lines.contains(secret), "{secret}");
    }
    let routes: Vec<_> = logs::with_message("request completed")
        .iter()
        .filter_map(|line| line["route"].as_str().map(str::to_owned))
        .collect();
    for route in ["/mcp", "/oauth/authorize", "/oauth/token"] {
        assert!(routes.iter().any(|logged| logged == route), "{route}");
    }
}

async fn assert_current_revision(site: &Site, token: &str) {
    let response = site.discover(token).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let discovered = json_of(response).await;
    let versions = discovered["result"]["supportedVersions"]
        .as_array()
        .unwrap();
    assert!(versions.contains(&json!("2026-07-28")), "{discovered}");
    assert_eq!(discovered["result"]["capabilities"], json!({"tools": {}}));
}

async fn assert_earlier_revision(site: &Site, token: &str) {
    let initialize = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-11-25",
        "capabilities": {},
        "clientInfo": {"name": "test", "version": "1"},
    }});
    let response = site
        .mcp(token)
        .body(initialize.to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert!(!response.headers().contains_key("mcp-session-id"));
    let initialized = json_of(response).await;
    assert_eq!(initialized["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(initialized["result"]["capabilities"], json!({"tools": {}}));

    let ping = site
        .mcp(token)
        .header("mcp-protocol-version", "2025-11-25")
        .body(json!({"jsonrpc": "2.0", "id": 2, "method": "ping"}).to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(ping.status(), StatusCode::OK);
    assert_eq!(json_of(ping).await["result"], json!({}));

    // No session is kept, so there is no stream to open.
    let listen = site
        .request(Method::GET, "/mcp")
        .header(header::HOST, HOST)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(listen, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn while_turned_off_every_address_behaves_as_any_other() {
    let site = Site::start_with(web::router).await;
    let (session, _) = site.sign_in(None).await;
    for method in [Method::GET, Method::POST] {
        for signed_in in [false, true] {
            let answer = async |path: &str| {
                let mut request = site.request(method.clone(), path);
                if signed_in {
                    request = request.header(header::COOKIE, cookie_header(&session));
                }
                let response = request.send().await.unwrap();
                (
                    response.status(),
                    response.headers().get(header::LOCATION).cloned(),
                    response.headers()[header::CONTENT_SECURITY_POLICY].clone(),
                    response.text().await.unwrap(),
                )
            };
            let unknown = answer("/unknown-page").await;
            for path in [
                "/mcp",
                "/oauth/authorize",
                "/oauth/token",
                "/.well-known/oauth-protected-resource/mcp",
                "/.well-known/oauth-authorization-server",
            ] {
                assert_eq!(answer(path).await, unknown, "{method} {path} {signed_in}");
            }
        }
    }
}

#[tokio::test]
async fn an_unknown_client_or_address_is_shown_an_error_and_never_redirected_to() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    let mut requests = vec![
        authorization(&[("client_id", "other-client")]),
        authorization(&[("client_id", "")]),
        authorization(&[("redirect_uri", "")]),
        format!("{}&client_id=please-behave-agent", authorization(&[])),
        format!(
            "{}&redirect_uri=http%3A%2F%2Flocalhost%2F",
            authorization(&[])
        ),
    ];
    for address in [
        "https://127.0.0.1/callback",
        "http://localhost.example.org/callback",
        "http://127.0.0.1.example.org/callback",
        "http://localhost@example.org/callback",
        "http://localhost:80@example.org/callback",
        "http://example.org/http://localhost",
        "http://127.1/callback",
        "http://[::2]/callback",
        "http://[::1].example.org/",
        "http://localhost./callback",
        "http://LOCALHOST/callback",
        "http://localhost/callback#fragment",
        "http://localhost\\@example.org/",
        "http://localhost:99999/callback",
        "javascript:alert(1)",
    ] {
        requests.push(authorization(&[("redirect_uri", address)]));
    }
    for request in requests {
        let shown = site.consent(&session, &request).await;
        assert_eq!(shown.status(), StatusCode::BAD_REQUEST, "{request}");
        assert!(!shown.headers().contains_key(header::LOCATION));
        let submitted = site
            .submit(&session, &request, "allow")
            .send()
            .await
            .unwrap();
        assert_eq!(submitted.status(), StatusCode::BAD_REQUEST, "{request}");
        assert!(!submitted.headers().contains_key(header::LOCATION));
    }
}

#[tokio::test]
async fn every_loopback_address_is_asked_about_with_a_policy_that_allows_its_redirect() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    for (address, targets) in [
        ("http://127.0.0.1/", "'self' http://127.0.0.1"),
        (
            "http://localhost:3000/a/b?c=d",
            "'self' http://localhost:3000",
        ),
        ("http://localhost", "'self' http://localhost"),
        ("http://[::1]:3000/callback", "'self' http:"),
    ] {
        let page = site
            .consent(&session, &authorization(&[("redirect_uri", address)]))
            .await;
        assert_eq!(page.status(), StatusCode::OK, "{address}");
        let policy = page.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(
            policy.contains(&format!("form-action {targets};")),
            "{address}: {policy}"
        );
    }
}

#[tokio::test]
async fn a_request_without_s256_or_for_another_resource_is_refused() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    for (changed, error) in [
        (("code_challenge", ""), "invalid_request"),
        (("code_challenge", "too-short"), "invalid_request"),
        (("code_challenge_method", "plain"), "invalid_request"),
        (("code_challenge_method", ""), "invalid_request"),
        (("response_type", "token"), "unsupported_response_type"),
        (
            ("resource", "https://cockpit.example.test/other"),
            "invalid_target",
        ),
        (
            ("resource", "https://other.example.test/mcp"),
            "invalid_target",
        ),
        (
            ("resource", "https://cockpit.example.test/mcp/"),
            "invalid_target",
        ),
    ] {
        let request = authorization(&[changed]);
        let response = site.consent(&session, &request).await;
        assert_eq!(answer(&response)["error"], error, "{changed:?}");
    }
}

#[tokio::test]
async fn refusing_and_submissions_from_elsewhere_give_no_code() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    let request = authorization(&[]);

    let refused = site
        .submit(&session, &request, "deny")
        .send()
        .await
        .unwrap();
    let refused = answer(&refused);
    assert_eq!(refused["error"], "access_denied");
    assert!(!refused.contains_key("code"));

    for site_mark in [Some("cross-site"), Some("same-site"), Some("none"), None] {
        let submission = site
            .request(Method::POST, &request)
            .header(header::COOKIE, cookie_header(&session));
        let mut submission = form(submission, &[("viewer", "42"), ("decision", "allow")]);
        if let Some(mark) = site_mark {
            submission = submission.header("sec-fetch-site", mark);
        }
        let response = submission.send().await.unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{site_mark:?}");
        assert!(!response.headers().contains_key(header::LOCATION));
    }

    // Without a session, or for another account than the page named, the viewer is asked again.
    for (cookies, viewer) in [(String::new(), "42"), (cookie_header(&session), "43")] {
        let submission = site
            .request(Method::POST, &request)
            .header(header::COOKIE, cookies)
            .header("sec-fetch-site", "same-origin");
        let response = form(submission, &[("viewer", viewer), ("decision", "allow")])
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SEE_OTHER);
        assert_eq!(location(&response), request);
    }
}

#[tokio::test]
async fn a_code_is_exchanged_once_and_only_with_what_it_is_bound_to() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    let code = site.code(&session).await;
    let wrong_verifier = "another-verifier-another-verifier-000000000";
    for (changed, error) in [
        (("code_verifier", ""), "invalid_request"),
        (("code_verifier", wrong_verifier), "invalid_grant"),
        (("code_verifier", "short"), "invalid_grant"),
        (
            ("redirect_uri", "http://127.0.0.1:1/callback"),
            "invalid_grant",
        ),
        (("redirect_uri", ""), "invalid_request"),
        (("client_id", "other-client"), "invalid_client"),
        (("grant_type", "refresh_token"), "unsupported_grant_type"),
        (
            ("resource", "https://cockpit.example.test/other"),
            "invalid_target",
        ),
        (("code", "not-a-code"), "invalid_grant"),
    ] {
        let response = site.exchange(&code, &[changed]).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{changed:?}");
        assert_eq!(json_of(response).await["error"], error, "{changed:?}");
    }
    let resource = format!("{ORIGIN}/mcp");
    let first = site.exchange(&code, &[("resource", &resource)]).await;
    assert_eq!(first.status(), StatusCode::OK);
    let repeated = site.exchange(&code, &[]).await;
    assert_eq!(repeated.status(), StatusCode::BAD_REQUEST);
    assert_eq!(json_of(repeated).await["error"], "invalid_grant");
}

#[tokio::test]
async fn no_credential_is_accepted_in_place_of_another() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    let session_value = session.value().to_owned();
    let code = site.code(&session).await;
    let token = site.token(&session).await;

    for credential in [&session_value, &code] {
        let response = site.discover(credential).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert!(
            response.headers()[header::WWW_AUTHENTICATE]
                .to_str()
                .unwrap()
                .starts_with(r#"Bearer error="invalid_token", resource_metadata="#)
        );
    }
    // A session cookie alone is no token.
    let with_cookie = site
        .request(Method::POST, "/mcp")
        .header(header::COOKIE, cookie_header(&session))
        .send()
        .await
        .unwrap();
    assert_eq!(with_cookie.status(), StatusCode::UNAUTHORIZED);

    for credential in [&session_value, &token] {
        let response = site.exchange(credential, &[]).await;
        assert_eq!(json_of(response).await["error"], "invalid_grant");
    }

    for credential in [&code, &token] {
        let forged = Cookie::new(SESSION, credential.clone());
        let page = site.consent(&forged, &authorization(&[])).await;
        assert_eq!(location(&page), "/sign-in");
        let api = site
            .get("/v1/viewer/access")
            .header(header::COOKIE, cookie_header(&forged))
            .send()
            .await
            .unwrap();
        assert_eq!(api.status(), StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn the_endpoint_refuses_foreign_origins_and_hosts_and_large_bodies() {
    let site = Site::start().await;
    let (session, _) = site.sign_in(None).await;
    let token = site.token(&session).await;

    let own = site
        .discover(&token)
        .header(header::ORIGIN, ORIGIN)
        .send()
        .await
        .unwrap();
    assert_eq!(own.status(), StatusCode::OK);
    for origin in [
        "https://example.org",
        "http://cockpit.example.test",
        "https://cockpit.example.test:8443",
        "null",
    ] {
        for credential in [token.as_str(), "not-a-token"] {
            let response = site
                .discover(credential)
                .header(header::ORIGIN, origin)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{origin}");
        }
    }

    for host in ["example.org", "localhost"] {
        let response = site
            .request(Method::POST, "/mcp")
            .header(header::HOST, host)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{host}");
    }

    let large = site
        .mcp(&token)
        .body(" ".repeat(64 * 1024 + 1))
        .send()
        .await
        .unwrap();
    assert_eq!(large.status(), StatusCode::PAYLOAD_TOO_LARGE);
}
