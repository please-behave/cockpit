mod api;
mod assets;

use std::{sync::Arc, time::Instant};

use axum::{
    Router,
    extract::{MatchedPath, Request},
    http::{HeaderValue, Method, header},
    middleware::{self, Next},
    response::{Html, Response},
    routing::{any, get},
};
use tower_http::set_header::SetResponseHeaderLayer;
use tracing::Instrument;
use uuid::Uuid;

use crate::{
    auth::Auth,
    cache::{CacheOutcome, ResponseCache},
    ledger::{self, LedgerClient, RequestId},
    mcp::Mcp,
};

const CONTENT_SECURITY_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub fn router(ledger: LedgerClient, auth: &Auth) -> Router {
    router_with_cache(ledger, auth, ResponseCache::default())
}

/// The cockpit with the given response cache in place of one of the default bound.
pub fn router_with_cache(ledger: LedgerClient, auth: &Auth, cache: ResponseCache) -> Router {
    build(ledger, auth, cache, None)
}

/// The cockpit that also offers its MCP endpoint and the authorization server for it.
pub fn router_with_mcp(ledger: LedgerClient, auth: &Auth) -> Router {
    let cache = ResponseCache::default();
    let mcp = Mcp::new(auth, CONTENT_SECURITY_POLICY, ledger.clone(), cache.clone());
    build(ledger, auth, cache, Some(mcp))
}

fn build(ledger: LedgerClient, auth: &Auth, cache: ResponseCache, mcp: Option<Mcp>) -> Router {
    let mut pages = Router::new().fallback(shell);
    if let Some(mcp) = &mcp {
        pages = pages.merge(mcp.consent_page());
    }
    let mut logged = auth
        .protect(pages, {
            let cache = cache.clone();
            Arc::new(move |viewer: &str| cache.forget(viewer))
        })
        .merge(api::router(ledger.clone(), auth, cache))
        .merge(auth.sign_in_routes(ledger))
        .route("/v1", any(api::not_found))
        .route("/v1/", any(api::not_found))
        .route("/v1/{*path}", any(api::not_found));
    if let Some(mcp) = mcp {
        logged = logged.merge(mcp.routes());
    }
    let logged = logged.layer(middleware::from_fn(log_request));
    let unlogged = Router::new()
        .route("/healthz", get(health))
        .route("/readyz", get(health))
        .route("/assets", any(assets::not_found))
        .route("/assets/", any(assets::not_found))
        .route("/assets/{*path}", get(assets::get));
    logged
        .merge(unlogged)
        .layer(SetResponseHeaderLayer::if_not_present(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(CONTENT_SECURITY_POLICY),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
}

// Gives the request an ID for the ledger calls and the log lines made while handling it.
async fn log_request(mut request: Request, next: Next) -> Response {
    let request_id = Uuid::now_v7();
    // The MCP library answers on a task of its own, which does not inherit the one set below.
    request.extensions_mut().insert(RequestId(request_id));
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|path| path.as_str().to_owned());
    let started = Instant::now();
    async move {
        let response = ledger::with_request_id(request_id, next.run(request)).await;
        let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let status = response.status();
        let route = route.as_deref();
        let cache = response
            .extensions()
            .get::<CacheOutcome>()
            .map(|outcome| outcome.as_str());
        match status.as_u16() {
            502..=504 => tracing::warn!(
                route,
                status = status.as_u16(),
                cache,
                duration_ms,
                "request completed"
            ),
            500.. => tracing::error!(
                route,
                status = status.as_u16(),
                cache,
                duration_ms,
                "request completed"
            ),
            _ => tracing::info!(
                route,
                status = status.as_u16(),
                cache,
                duration_ms,
                "request completed"
            ),
        }
        response
    }
    .instrument(tracing::info_span!("request", request_id = %request_id))
    .await
}

async fn health() -> &'static str {
    "ok\n"
}

async fn shell(method: Method) -> Html<&'static str> {
    Html(if method == Method::HEAD {
        ""
    } else {
        include_str!("../frontend/dist/index.html")
    })
}
