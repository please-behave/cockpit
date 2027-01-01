//! The authorization code flow with PKCE for the one public client `please-behave-agent`, whose
//! answer goes only to a loopback address of the viewer's computer (DEC-0035).

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRef, RawQuery, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use axum_extra::extract::cookie::{Key, PrivateCookieJar};
use oauth2::{PkceCodeChallenge, PkceCodeVerifier, url::form_urlencoded};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    ENDPOINT,
    sealed::{self, Purpose},
};
use crate::auth::{Auth, SESSION_AGE, Viewer, unix_time};

const CLIENT_ID: &str = "please-behave-agent";
const AUTHORIZE: &str = "/oauth/authorize";
const TOKEN: &str = "/oauth/token";
const RESOURCE_METADATA: &str = "/.well-known/oauth-protected-resource/mcp";
const SERVER_METADATA: &str = "/.well-known/oauth-authorization-server";
const CODE_AGE: Duration = Duration::from_mins(1);
const MAX_FORM_BYTES: usize = 8 * 1024;
const MAX_REDIRECT_LENGTH: usize = 2048;

#[derive(Deserialize, Serialize)]
struct CodeClaims {
    id: String,
    viewer: String,
    redirect_uri: String,
    challenge: String,
    resource: String,
}

#[derive(Deserialize, Serialize)]
struct TokenClaims {
    viewer: String,
    resource: String,
}

#[derive(Clone)]
pub(super) struct Server {
    auth: Auth,
    origin: Arc<str>,
    resource: Arc<str>,
    page_policy: &'static str,
    // The codes this instance has exchanged, each until it expires.
    exchanged: Arc<Mutex<HashMap<String, u64>>>,
}

impl FromRef<Server> for Key {
    fn from_ref(server: &Server) -> Self {
        Key::from_ref(&server.auth)
    }
}

impl Server {
    pub(super) fn new(auth: &Auth, origin: String, page_policy: &'static str) -> Self {
        Self {
            auth: auth.clone(),
            resource: format!("{origin}{ENDPOINT}").into(),
            origin: origin.into(),
            page_policy,
            exchanged: Arc::default(),
        }
    }

    pub(super) fn origin(&self) -> &str {
        &self.origin
    }

    pub(super) fn consent_page(&self) -> Router {
        Router::new()
            .route(AUTHORIZE, get(ask))
            .with_state(self.clone())
    }

    pub(super) fn routes(&self) -> Router {
        Router::new()
            .route(AUTHORIZE, post(answer))
            .route(TOKEN, post(token))
            .route(RESOURCE_METADATA, get(resource_metadata))
            .route(SERVER_METADATA, get(server_metadata))
            .layer(DefaultBodyLimit::max(MAX_FORM_BYTES))
            .with_state(self.clone())
    }

    /// The viewer of the value, if it is an unexpired access token of this endpoint.
    pub(super) fn viewer_of(&self, token: &str) -> Option<String> {
        sealed::open::<TokenClaims>(&Key::from_ref(self), Purpose::AccessToken, token)
            .filter(|(claims, _)| claims.resource == *self.resource)
            .map(|(claims, _)| claims.viewer)
    }

    /// The 401 that leads a client to the authorization server.
    pub(super) fn challenge(&self, token_refused: bool) -> Response {
        let error = if token_refused {
            r#"error="invalid_token", "#
        } else {
            ""
        };
        let value = format!(
            r#"Bearer {error}resource_metadata="{}{RESOURCE_METADATA}""#,
            self.origin
        );
        (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, value)],
        )
            .into_response()
    }

    fn names_resource(&self, value: &str) -> bool {
        Url::parse(value).is_ok_and(|url| url.as_str() == &*self.resource)
    }

    fn authorization_request(&self, query: &str) -> Result<Request, Refusal> {
        let parameters = Parameters::parse(query.as_bytes());
        if parameters.one("client_id") != Ok(Some(CLIENT_ID)) {
            return Err(Refusal::Page("Unknown client."));
        }
        let redirect_uri = parameters
            .one("redirect_uri")
            .ok()
            .flatten()
            .filter(|uri| is_loopback_redirect(uri))
            .ok_or(Refusal::Page(
                "The redirect address must be an http address of this computer.",
            ))?;
        let target = Url::parse(redirect_uri).map_err(|_| Refusal::Page("Invalid request."))?;
        let state = parameters.one("state");
        let mut request = Request {
            redirect_uri: redirect_uri.to_owned(),
            target,
            state: state.ok().flatten().map(str::to_owned),
            challenge: String::new(),
        };
        let refused =
            |request: &Request, error| Refusal::Redirect(self.redirect(request, "error", error));
        if state.is_err() {
            return Err(refused(&request, "invalid_request"));
        }
        match parameters.one("response_type") {
            Ok(Some("code")) => {}
            Ok(Some(_)) => return Err(refused(&request, "unsupported_response_type")),
            _ => return Err(refused(&request, "invalid_request")),
        }
        match (
            parameters.one("code_challenge_method"),
            parameters.one("code_challenge"),
        ) {
            (Ok(Some("S256")), Ok(Some(challenge))) if is_challenge(challenge) => {
                challenge.clone_into(&mut request.challenge);
            }
            _ => return Err(refused(&request, "invalid_request")),
        }
        if !parameters
            .all("resource")
            .all(|value| self.names_resource(value))
        {
            return Err(refused(&request, "invalid_target"));
        }
        Ok(request)
    }

    /// The redirect to the client, which names the issuer in every answer (RFC 9207).
    fn redirect(&self, request: &Request, name: &str, value: &str) -> Url {
        let mut target = request.target.clone();
        {
            let mut query = target.query_pairs_mut();
            query.append_pair(name, value);
            if let Some(state) = &request.state {
                query.append_pair("state", state);
            }
            query.append_pair("iss", &self.origin);
        }
        target
    }

    fn exchange(&self, parameters: &Parameters) -> Result<String, &'static str> {
        let required = |name| parameters.one(name).ok().flatten().ok_or("invalid_request");
        if required("grant_type")? != "authorization_code" {
            return Err("unsupported_grant_type");
        }
        if required("client_id")? != CLIENT_ID {
            return Err("invalid_client");
        }
        let (code, redirect_uri, verifier) = (
            required("code")?,
            required("redirect_uri")?,
            required("code_verifier")?,
        );
        let key = Key::from_ref(self);
        let (claims, expires) = sealed::open::<CodeClaims>(&key, Purpose::AuthorizationCode, code)
            .ok_or("invalid_grant")?;
        if claims.redirect_uri != redirect_uri || !proves(verifier, &claims.challenge) {
            return Err("invalid_grant");
        }
        if !parameters
            .all("resource")
            .all(|value| self.names_resource(value))
            || claims.resource != *self.resource
        {
            return Err("invalid_target");
        }
        {
            let mut exchanged = self
                .exchanged
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            exchanged.retain(|_, until| *until > unix_time());
            if exchanged.insert(claims.id, expires).is_some() {
                return Err("invalid_grant");
            }
        }
        let token = TokenClaims {
            viewer: claims.viewer,
            resource: claims.resource,
        };
        sealed::seal(&key, Purpose::AccessToken, SESSION_AGE, token).ok_or("server_error")
    }
}

/// A validated authorization request.
struct Request {
    redirect_uri: String,
    target: Url,
    state: Option<String>,
    challenge: String,
}

/// Why a request is not asked about: an unknown client or address is never redirected to.
enum Refusal {
    Page(&'static str),
    Redirect(Url),
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Self::Page(message) => (StatusCode::BAD_REQUEST, message).into_response(),
            Self::Redirect(target) => Redirect::to(target.as_str()).into_response(),
        }
    }
}

/// The parameters of a query or form body, in which OAuth allows most names only once.
struct Parameters(Vec<(String, String)>);

impl Parameters {
    fn parse(encoded: &[u8]) -> Self {
        Self(form_urlencoded::parse(encoded).into_owned().collect())
    }

    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a str> {
        self.0
            .iter()
            .filter(move |(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    fn one(&self, name: &str) -> Result<Option<&str>, ()> {
        let mut values = self
            .0
            .iter()
            .filter(|(key, _)| key == name)
            .map(|(_, value)| value.as_str());
        let value = values.next();
        if values.next().is_some() {
            return Err(());
        }
        Ok(value)
    }
}

/// An `http` address of `127.0.0.1`, `[::1]` or `localhost`, written as such, with any port and
/// path. The written form counts, so that no other spelling of a host is accepted.
fn is_loopback_redirect(uri: &str) -> bool {
    let plain = uri.len() <= MAX_REDIRECT_LENGTH
        && !uri.contains(|c: char| c.is_control() || c.is_whitespace() || c == '\\' || c == '#');
    plain
        && ["http://127.0.0.1", "http://[::1]", "http://localhost"]
            .iter()
            .filter_map(|origin| uri.strip_prefix(origin))
            .any(|rest| {
                let rest = rest.strip_prefix(':').map_or(rest, |port| {
                    port.trim_start_matches(|c: char| c.is_ascii_digit())
                });
                rest.is_empty() || rest.starts_with(['/', '?'])
            })
        && Url::parse(uri).is_ok()
}

fn is_challenge(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

fn proves(verifier: &str, challenge: &str) -> bool {
    // RFC 7636 section 4.1; the library panics on a verifier of another length.
    let valid = (43..=128).contains(&verifier.len())
        && verifier
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte));
    valid
        && PkceCodeChallenge::from_code_verifier_sha256(&PkceCodeVerifier::new(verifier.to_owned()))
            .as_str()
            == challenge
}

async fn ask(
    State(server): State<Server>,
    jar: PrivateCookieJar,
    RawQuery(query): RawQuery,
) -> Response {
    let query = query.unwrap_or_default();
    let request = match server.authorization_request(&query) {
        Ok(request) => request,
        Err(refusal) => return refusal.into_response(),
    };
    let Some(viewer) = Auth::viewer(&jar) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    // Browsers apply `form-action` to the redirect that follows the submission too. The policy
    // syntax has no IPv6 addresses, so for `[::1]` only the scheme can be named.
    let target = if request.target.host_str() == Some("[::1]") {
        "'self' http:".to_owned()
    } else {
        format!("'self' {}", request.target.origin().ascii_serialization())
    };
    let with_form = server
        .page_policy
        .replace("form-action 'none'", &format!("form-action {target}"));
    let Ok(policy) = HeaderValue::from_str(&with_form) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    (
        [(header::CONTENT_SECURITY_POLICY, policy)],
        Html(consent_html(&viewer, &request, &query)),
    )
        .into_response()
}

async fn answer(
    State(server): State<Server>,
    jar: PrivateCookieJar,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
    body: Bytes,
) -> Response {
    // The browser sets the mark where another page cannot forge it (REQ-0041).
    if headers
        .get("sec-fetch-site")
        .is_none_or(|value| value != "same-origin")
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let query = query.unwrap_or_default();
    let request = match server.authorization_request(&query) {
        Ok(request) => request,
        Err(refusal) => return refusal.into_response(),
    };
    let form = Parameters::parse(&body);
    // A session that ended or changed since the page was shown is asked again.
    let Some(viewer) =
        Auth::viewer(&jar).filter(|viewer| form.one("viewer") == Ok(Some(viewer.id.as_str())))
    else {
        return Redirect::to(&format!("{AUTHORIZE}?{query}")).into_response();
    };
    let target = match form.one("decision") {
        Ok(Some("deny")) => server.redirect(&request, "error", "access_denied"),
        Ok(Some("allow")) => {
            let claims = CodeClaims {
                id: Uuid::now_v7().to_string(),
                viewer: viewer.id,
                redirect_uri: request.redirect_uri.clone(),
                challenge: request.challenge.clone(),
                resource: server.resource.to_string(),
            };
            let key = Key::from_ref(&server);
            let Some(code) = sealed::seal(&key, Purpose::AuthorizationCode, CODE_AGE, claims)
            else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            server.redirect(&request, "code", &code)
        }
        _ => return StatusCode::BAD_REQUEST.into_response(),
    };
    Redirect::to(target.as_str()).into_response()
}

async fn token(State(server): State<Server>, headers: HeaderMap, body: Bytes) -> Response {
    let form = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_some_and(|value| {
            value
                .trim()
                .eq_ignore_ascii_case("application/x-www-form-urlencoded")
        });
    let issued = if form {
        server.exchange(&Parameters::parse(&body))
    } else {
        Err("invalid_request")
    };
    match issued {
        Ok(token) => json_response(
            StatusCode::OK,
            &json!({
                "access_token": token,
                "token_type": "Bearer",
                "expires_in": SESSION_AGE.as_secs(),
            }),
        ),
        Err(error) => json_response(StatusCode::BAD_REQUEST, &json!({ "error": error })),
    }
}

fn json_response(status: StatusCode, body: &Value) -> Response {
    let content_type = (header::CONTENT_TYPE, "application/json");
    (status, [content_type], body.to_string()).into_response()
}

async fn resource_metadata(State(server): State<Server>) -> Response {
    json_response(
        StatusCode::OK,
        &json!({
            "resource": &*server.resource,
            "authorization_servers": [&*server.origin],
            "bearer_methods_supported": ["header"],
        }),
    )
}

// No registration endpoint and no refresh grant: the metadata names neither.
async fn server_metadata(State(server): State<Server>) -> Response {
    let origin = &server.origin;
    let metadata = json!({
        "issuer": &**origin,
        "authorization_endpoint": format!("{origin}{AUTHORIZE}"),
        "token_endpoint": format!("{origin}{TOKEN}"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "authorization_response_iss_parameter_supported": true,
    });
    json_response(StatusCode::OK, &metadata)
}

fn consent_html(viewer: &Viewer, request: &Request, query: &str) -> String {
    let action = format!("{AUTHORIZE}?{query}");
    fill(
        include_str!("../../frontend/dist/consent.html"),
        &[
            ("account", &viewer.name),
            ("address", &request.redirect_uri),
            ("action", &action),
            ("viewer", &viewer.id),
        ],
    )
}

// One pass over the template, so that no value is read as a place for another.
fn fill(template: &str, values: &[(&str, &str)]) -> String {
    let mut parts = template.split("{{");
    let mut page = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let (name, rest) = part.split_once("}}").unwrap_or((part, ""));
        if let Some((_, value)) = values.iter().find(|(key, _)| *key == name) {
            page.push_str(&escape(value));
        }
        page.push_str(rest);
    }
    page
}

fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
#[path = "../../tests/authorization/mod.rs"]
mod tests;
