use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, ensure};
use axum::{
    Extension, Router,
    extract::{FromRef, Query, Request, State, rejection::QueryRejection},
    http::{HeaderMap, Method, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Redirect, Response},
    routing::get,
};
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar, SameSite};
use oauth2::{
    AuthType, AuthUrl, AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointNotSet,
    EndpointSet, HttpRequest, HttpResponse, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl,
    TokenResponse, TokenUrl, basic::BasicClient,
};
use reqwest::Url;
use serde::Deserialize;

use crate::{ledger::LedgerClient, settings};

/// Runs with the ID of a viewer who signs out.
pub(crate) type SignOutHook = Arc<dyn Fn(&str) + Send + Sync>;

const SIGN_IN: &str = "/sign-in";
const CALLBACK: &str = "/sign-in/callback";
const STATE_COOKIE: &str = "__Host-cockpit-state";
const RETURN_COOKIE: &str = "__Host-cockpit-return";
const MAX_RETURN_LENGTH: usize = 2048;
const SESSION_COOKIE: &str = "__Host-cockpit-session";
const STATE_AGE: Duration = Duration::from_mins(10);
pub(crate) const SESSION_AGE: Duration = Duration::from_hours(8);

type OAuthClient =
    BasicClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointSet>;

#[derive(Clone, Copy)]
pub struct GitHubEndpoints<'a> {
    pub authorize: &'a str,
    pub token: &'a str,
    pub user: &'a str,
}

#[derive(Clone)]
pub struct Auth {
    oauth: OAuthClient,
    http: reqwest::Client,
    user_url: Url,
    key: Key,
}

impl Auth {
    pub fn from_env() -> Result<Self> {
        Self::new(
            &settings::GITHUB_CLIENT_ID.required()?,
            &settings::GITHUB_CLIENT_SECRET.required()?,
            &settings::GITHUB_CALLBACK_URL.required()?,
            &settings::COOKIE_KEY.required()?,
            GitHubEndpoints {
                authorize: "https://github.com/login/oauth/authorize",
                token: "https://github.com/login/oauth/access_token",
                user: "https://api.github.com/user",
            },
        )
    }

    pub fn new(
        client_id: &str,
        client_secret: &str,
        callback_url: &str,
        cookie_key: &str,
        endpoints: GitHubEndpoints<'_>,
    ) -> Result<Self> {
        ensure!(
            valid_credential(client_id),
            "Invalid COCKPIT_GITHUB_CLIENT_ID"
        );
        ensure!(
            valid_credential(client_secret),
            "Invalid COCKPIT_GITHUB_CLIENT_SECRET"
        );

        let callback_error =
            "COCKPIT_GITHUB_CALLBACK_URL must be an HTTPS URL ending in /sign-in/callback";
        let callback = RedirectUrl::new(callback_url.to_owned())
            .map_err(|_| anyhow::anyhow!(callback_error))?;
        let url = callback.url();
        ensure!(
            url.scheme() == "https"
                && url.host().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && url.path() == CALLBACK
                && url.query().is_none()
                && url.fragment().is_none(),
            "{callback_error}"
        );

        let key =
            parse_key(cookie_key).context("COCKPIT_COOKIE_KEY must contain 128 hex digits")?;

        let oauth = BasicClient::new(ClientId::new(client_id.to_owned()))
            .set_client_secret(ClientSecret::new(client_secret.to_owned()))
            .set_auth_type(AuthType::RequestBody)
            .set_auth_uri(AuthUrl::new(endpoints.authorize.to_owned())?)
            .set_token_uri(TokenUrl::new(endpoints.token.to_owned())?)
            .set_redirect_uri(callback);
        let http = reqwest::Client::builder()
            .user_agent(concat!("please-behave-cockpit/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .context("Cannot initialize the GitHub HTTP client")?;

        Ok(Self {
            oauth,
            http,
            user_url: Url::parse(endpoints.user)?,
            key,
        })
    }

    pub(crate) fn sign_in_routes(&self, ledger: LedgerClient) -> Router {
        Router::new()
            .route(SIGN_IN, get(sign_in))
            .route("/sign-in/github", get(begin))
            .route(CALLBACK, get(callback))
            .layer(Extension(ledger))
            .with_state(self.clone())
    }

    pub(crate) fn protect(&self, router: Router, on_sign_out: SignOutHook) -> Router {
        router
            .merge(
                Router::new()
                    .route("/sign-out", get(sign_out))
                    .layer(Extension(on_sign_out))
                    .with_state(self.clone()),
            )
            .layer(middleware::from_fn_with_state(
                self.clone(),
                require_session,
            ))
    }

    /// The origin under which viewers reach the cockpit, as the callback URL names it.
    pub(crate) fn public_url(&self) -> Option<&Url> {
        self.oauth.redirect_uri().map(RedirectUrl::url)
    }

    pub(crate) fn has_live_session(jar: &PrivateCookieJar) -> bool {
        Self::viewer(jar).is_some()
    }

    pub(crate) fn viewer(jar: &PrivateCookieJar) -> Option<Viewer> {
        let cookie = jar.get(SESSION_COOKIE)?;
        let (id, name) = live_value(&cookie)?.split_once(':')?;
        let id = id.parse::<u64>().ok()?;
        Some(Viewer {
            id: id.to_string(),
            name: name.to_owned(),
        })
    }

    async fn github_viewer(
        &self,
        code: String,
        verifier: PkceCodeVerifier,
    ) -> Result<(u64, String), ()> {
        let oauth_http = |request| exchange(self.http.clone(), request);
        let token = self
            .oauth
            .exchange_code(AuthorizationCode::new(code))
            .set_pkce_verifier(verifier)
            .request_async(&oauth_http)
            .await
            .map_err(|_| ())?;
        let user = self
            .http
            .get(self.user_url.clone())
            .header("accept", "application/vnd.github+json")
            .bearer_auth(token.access_token().secret())
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|_| ())?
            .json::<GitHubUser>()
            .await
            .map_err(|_| ())?;
        let name = user
            .name
            .filter(|name| !name.trim().is_empty())
            .unwrap_or(user.login);
        Ok((user.id, name))
    }
}

async fn exchange(
    http: reqwest::Client,
    request: HttpRequest,
) -> Result<HttpResponse, reqwest::Error> {
    let upstream = http.execute(request.try_into()?).await?;
    let status = upstream.status();
    let headers = upstream.headers().clone();
    let mut response = HttpResponse::new(upstream.bytes().await?.to_vec());
    *response.status_mut() = status;
    *response.headers_mut() = headers;
    Ok(response)
}

impl FromRef<Auth> for Key {
    fn from_ref(auth: &Auth) -> Self {
        auth.key.clone()
    }
}

fn valid_credential(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn parse_key(value: &str) -> Option<Key> {
    if value.len() != 128 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let mut bytes = [0; 64];
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[index * 2..index * 2 + 2], 16).ok()?;
    }
    Key::try_from(bytes.as_slice()).ok()
}

/// The signed-in viewer: the provider's immutable user ID and a display name.
#[derive(Clone)]
pub(crate) struct Viewer {
    pub(crate) id: String,
    pub(crate) name: String,
}

#[derive(Deserialize)]
struct GitHubUser {
    id: u64,
    login: String,
    name: Option<String>,
}

#[derive(Deserialize)]
struct Callback {
    code: String,
    state: String,
}

async fn begin(State(auth): State<Auth>, jar: PrivateCookieJar) -> impl IntoResponse {
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    let (url, state) = auth
        .oauth
        .authorize_url(CsrfToken::new_random)
        .set_pkce_challenge(challenge)
        .url();
    let value = format!("{}.{}", state.secret(), verifier.secret());
    let jar = jar.add(expiring_cookie(STATE_COOKIE, &value, STATE_AGE));
    (jar, Redirect::to(url.as_str()))
}

async fn callback(
    State(auth): State<Auth>,
    Extension(ledger): Extension<LedgerClient>,
    jar: PrivateCookieJar,
    query: Result<Query<Callback>, QueryRejection>,
) -> impl IntoResponse {
    let verifier = query
        .as_ref()
        .ok()
        .and_then(|Query(query)| verify_state(&jar, &query.state));
    let jar = jar.remove(cookie(STATE_COOKIE, ""));
    let (Ok(Query(query)), Some(verifier)) = (query, verifier) else {
        return (
            jar,
            (StatusCode::BAD_REQUEST, "Invalid sign-in request.").into_response(),
        );
    };
    let Ok((id, name)) = auth.github_viewer(query.code, verifier).await else {
        tracing::warn!("github sign-in failed");
        return (
            jar,
            (StatusCode::BAD_GATEWAY, "GitHub sign-in failed.").into_response(),
        );
    };
    let Ok(admitted) = ledger.viewer_may_sign_in(id).await else {
        return (
            jar,
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Html(include_str!("../frontend/dist/sign-in-unavailable.html")),
            )
                .into_response(),
        );
    };
    if !admitted {
        return (
            jar.remove(cookie(SESSION_COOKIE, "")),
            (
                StatusCode::FORBIDDEN,
                "This GitHub account has no access. Ask the operator.",
            )
                .into_response(),
        );
    }
    let target = return_target(&jar).unwrap_or_else(|| "/".to_owned());
    let jar = jar.remove(cookie(RETURN_COOKIE, "")).add(expiring_cookie(
        SESSION_COOKIE,
        &format!("{id}:{name}"),
        SESSION_AGE,
    ));
    (jar, Redirect::to(&target).into_response())
}

fn return_target(jar: &PrivateCookieJar) -> Option<String> {
    let cookie = jar.get(RETURN_COOKIE)?;
    let target = live_value(&cookie)?;
    is_return_target(target).then(|| target.to_owned())
}

/// Whether a path may be the page a viewer returns to after sign-in: a path of this
/// cockpit that is neither a sign-in, sign-out, API nor asset path.
fn is_return_target(target: &str) -> bool {
    let path = target.split_once('?').map_or(target, |(path, _)| path);
    let own_path = target.len() <= MAX_RETURN_LENGTH
        && target.starts_with('/')
        && !target.starts_with("//")
        && !target.contains(['\\', '#'])
        && !target.chars().any(char::is_control);
    own_path
        && ![SIGN_IN, "/sign-out", "/v1", "/assets"]
            .iter()
            .any(|reserved| path == *reserved || path.starts_with(&format!("{reserved}/")))
}

fn verify_state(jar: &PrivateCookieJar, returned_state: &str) -> Option<PkceCodeVerifier> {
    let state = jar.get(STATE_COOKIE)?;
    let (state, verifier) = live_value(&state)?.split_once('.')?;
    (CsrfToken::new(state.to_owned()) == CsrfToken::new(returned_state.to_owned()))
        .then(|| PkceCodeVerifier::new(verifier.to_owned()))
}

async fn require_session(
    _: State<Auth>,
    jar: PrivateCookieJar,
    request: Request,
    next: Next,
) -> Response {
    if Auth::has_live_session(&jar) {
        return next.run(request).await;
    }
    let target = (request.method() == Method::GET)
        .then(|| request.uri().path_and_query())
        .flatten()
        .map(axum::http::uri::PathAndQuery::as_str)
        .filter(|target| is_return_target(target));
    let jar = match target {
        Some(target) => jar.add(expiring_cookie(RETURN_COOKIE, target, STATE_AGE)),
        None => jar.remove(cookie(RETURN_COOKIE, "")),
    };
    (jar, Redirect::to(SIGN_IN)).into_response()
}

async fn sign_out(
    method: Method,
    headers: HeaderMap,
    Extension(on_sign_out): Extension<SignOutHook>,
    jar: PrivateCookieJar,
) -> Response {
    // The site's CSP blocks forms. Accept the sign-out link only from this origin.
    if method != Method::GET
        || headers
            .get("sec-fetch-site")
            .is_none_or(|value| value != "same-origin")
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if let Some(viewer) = Auth::viewer(&jar) {
        on_sign_out(&viewer.id);
    }
    let jar = jar
        .remove(cookie(SESSION_COOKIE, ""))
        .remove(cookie(STATE_COOKIE, ""))
        .remove(cookie(RETURN_COOKIE, ""));
    (jar, Redirect::to(SIGN_IN)).into_response()
}

fn cookie(name: &'static str, value: impl Into<String>) -> Cookie<'static> {
    Cookie::build((name, value.into()))
        .path("/")
        .http_only(true)
        .secure(true)
        .same_site(SameSite::Lax)
        .build()
}

fn expiring_cookie(name: &'static str, value: &str, age: Duration) -> Cookie<'static> {
    let expiry = unix_time().saturating_add(age.as_secs());
    Cookie::build(cookie(name, format!("{expiry}:{value}")))
        .max_age(age.try_into().unwrap_or_default())
        .build()
}

fn live_value<'a>(cookie: &'a Cookie<'_>) -> Option<&'a str> {
    let (expiry, value) = cookie.value().split_once(':')?;
    let expiry = expiry.parse::<u64>().ok()?;
    (expiry > unix_time()).then_some(value)
}

pub(crate) fn unix_time() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(u64::MAX, |elapsed| elapsed.as_secs())
}

async fn sign_in() -> Html<&'static str> {
    Html(include_str!("../frontend/dist/sign-in.html"))
}
