mod api;
mod assets;

use std::time::Instant;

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
    ledger::{self, LedgerClient},
};

const CONTENT_SECURITY_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub fn router(ledger: LedgerClient, auth: &Auth) -> Router {
    let logged = auth
        .protect(Router::new().fallback(shell))
        .merge(api::router(ledger.clone(), auth))
        .merge(auth.sign_in_routes(ledger))
        .route("/v1", any(api::not_found))
        .route("/v1/", any(api::not_found))
        .route("/v1/{*path}", any(api::not_found))
        .layer(middleware::from_fn(log_request));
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
        .layer(SetResponseHeaderLayer::overriding(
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
async fn log_request(request: Request, next: Next) -> Response {
    let request_id = Uuid::now_v7();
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
        match status.as_u16() {
            502..=504 => tracing::warn!(
                route,
                status = status.as_u16(),
                duration_ms,
                "request completed"
            ),
            500.. => tracing::error!(
                route,
                status = status.as_u16(),
                duration_ms,
                "request completed"
            ),
            _ => tracing::info!(
                route,
                status = status.as_u16(),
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
