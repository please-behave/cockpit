//! The MCP endpoint for agents and the OAuth authorization server that issues its tokens (DEC-0035).

mod authorization;
mod sealed;

use std::sync::Arc;

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::any,
};
use reqwest::Url;
use rmcp::{
    ServerHandler,
    model::{Implementation, ServerCapabilities, ServerConfig},
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::never::NeverSessionManager,
    },
};

use crate::auth::Auth;

const ENDPOINT: &str = "/mcp";
const MAX_REQUEST_BYTES: usize = 64 * 1024;

type Endpoint = StreamableHttpService<AgentServer, NeverSessionManager>;

/// The endpoint and its authorization server, both under the cockpit's public origin.
#[derive(Clone)]
pub(crate) struct Mcp {
    authorization: authorization::Server,
    endpoint: Endpoint,
}

impl Mcp {
    /// `page_policy` is the Content-Security-Policy of every page, which forbids forms.
    pub(crate) fn new(auth: &Auth, page_policy: &'static str) -> Self {
        // `Auth` accepts only an HTTPS callback URL with a host.
        let public = auth.public_url().cloned();
        let origin = public
            .as_ref()
            .map_or_default(|url| url.origin().ascii_serialization());
        Self {
            authorization: authorization::Server::new(auth, origin, page_policy),
            endpoint: endpoint(public.as_ref()),
        }
    }

    /// The page that asks for consent, which needs the viewer session of page requests.
    pub(crate) fn consent_page(&self) -> Router {
        self.authorization.consent_page()
    }

    pub(crate) fn routes(self) -> Router {
        let endpoint = Router::new()
            .route(ENDPOINT, any(serve))
            .with_state(self.endpoint)
            .layer(middleware::from_fn_with_state(
                self.authorization.clone(),
                authenticate,
            ));
        self.authorization.routes().merge(endpoint)
    }
}

/// Stateless for every protocol revision: no session is kept, and each request answers with JSON.
fn endpoint(public: Option<&Url>) -> Endpoint {
    // An empty list would disable the check of `Origin`, so each list names the public address.
    let host = public.and_then(|url| {
        let host = url.host_str()?;
        Some(
            url.port()
                .map_or_else(|| host.to_owned(), |port| format!("{host}:{port}")),
        )
    });
    let origin = public.and_then(|url| {
        Some(format!(
            "{}://{}:{}",
            url.scheme(),
            url.host_str()?,
            url.port_or_known_default()?
        ))
    });
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_max_request_body_bytes(MAX_REQUEST_BYTES)
        .with_allowed_hosts(host)
        .with_allowed_origins(origin);
    StreamableHttpService::new(
        || Ok(AgentServer),
        Arc::new(NeverSessionManager::default()),
        config,
    )
}

#[derive(Clone)]
struct AgentServer;

impl ServerHandler for AgentServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::default()).with_server_info(Implementation::new(
            "please-behave-cockpit",
            env!("CARGO_PKG_VERSION"),
        ))
    }
}

async fn serve(State(endpoint): State<Endpoint>, request: Request) -> Response {
    endpoint.handle(request).await.map(Body::new)
}

/// Refuses a foreign `Origin` and every request without a live access token, and keeps the token
/// from the library, which may log what it is given.
async fn authenticate(
    State(authorization): State<authorization::Server>,
    mut request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    if headers
        .get_all(header::ORIGIN)
        .iter()
        .any(|origin| origin.as_bytes() != authorization.origin().as_bytes())
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let token = bearer_token(headers.get(header::AUTHORIZATION));
    if !token.is_some_and(|token| authorization.accepts(token)) {
        return authorization.challenge(token.is_some());
    }
    request.headers_mut().remove(header::AUTHORIZATION);
    next.run(request).await
}

fn bearer_token(value: Option<&HeaderValue>) -> Option<&str> {
    let (scheme, token) = value?.to_str().ok()?.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then(|| token.trim_start())
        .filter(|token| !token.is_empty())
}
