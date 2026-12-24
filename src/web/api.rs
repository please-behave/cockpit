use std::time::Duration;

use axum::{
    Router,
    body::{Body, Bytes},
    extract::{
        Extension, FromRef, FromRequest, Path, RawQuery, Request, State, rejection::PathRejection,
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use axum_extra::extract::cookie::PrivateCookieJar;
use uuid::Uuid;

use serde::Deserialize;

use crate::{
    auth::{Auth, Viewer},
    cache::{CacheKey, CacheOutcome, ResponseCache},
    ledger::{
        self, BindingAction, LedgerClient, Monitoring, PolicyBinding, ReadError, Report, WriteError,
    },
};

const MAX_NOTE_CHARS: usize = 1000;
const OVERVIEW_LIFETIME: Duration = Duration::from_mins(1);
const REPORT_LIFETIME: Duration = Duration::from_mins(15);
const LIST_LIFETIME: Duration = Duration::from_mins(1);

#[derive(Clone)]
struct ApiState {
    ledger: LedgerClient,
    cache: ResponseCache,
}

impl FromRef<ApiState> for LedgerClient {
    fn from_ref(state: &ApiState) -> Self {
        state.ledger.clone()
    }
}

impl FromRef<ApiState> for ResponseCache {
    fn from_ref(state: &ApiState) -> Self {
        state.cache.clone()
    }
}

pub(super) fn router(ledger: LedgerClient, auth: &Auth, cache: ResponseCache) -> Router {
    let overview = Router::new()
        .route("/v1/repositories/overview", get(repository_overview))
        .route_layer(middleware::from_fn_with_state(
            (cache.clone(), OVERVIEW_LIFETIME),
            cached,
        ));
    let lists = Router::new()
        .route("/v1/policy-bindings/summary", get(policy_summary))
        .route("/v1/policy-bindings/as-of", get(policies_as_of))
        .route("/v1/rule-sets/compliance", get(rule_set_compliance))
        .route_layer(middleware::from_fn_with_state(
            (cache.clone(), LIST_LIFETIME),
            cached,
        ));
    let reports = Router::new()
        .route(
            "/v1/reports/compliance",
            get(|ledger, viewer, query| report(Report::Compliance, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/violations",
            get(|ledger, viewer, query| report(Report::Violations, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/exemptions",
            get(|ledger, viewer, query| report(Report::Exemptions, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/point-in-time",
            get(|ledger, viewer, query| report(Report::PointInTime, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/rule-effectiveness",
            get(|ledger, viewer, query| report(Report::RuleEffectiveness, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/hook-friction",
            get(|ledger, viewer, query| report(Report::HookFriction, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/hook-coverage",
            get(|ledger, viewer, query| report(Report::HookCoverage, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/releases",
            get(|ledger, viewer, query| report(Report::Releases, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/deployments",
            get(|ledger, viewer, query| report(Report::Deployments, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/state-changes",
            get(|ledger, viewer, query| report(Report::StateChanges, ledger, viewer, query)),
        )
        .route(
            "/v1/reports/rule-set-versions",
            get(|ledger, viewer, query| report(Report::RuleSetVersions, ledger, viewer, query)),
        )
        .route("/v1/rules/failures", get(rule_failures))
        .route_layer(middleware::from_fn_with_state(
            (cache.clone(), REPORT_LIFETIME),
            cached,
        ));
    Router::new()
        .route("/v1/viewer/access", get(viewer_access))
        .route("/v1/repositories/monitoring", post(set_monitoring))
        .route("/v1/repositories/monitoring/clear", post(clear_monitoring))
        .route(
            "/v1/policy-bindings",
            get(policy_bindings).post(bind_policy),
        )
        .route("/v1/policy-bindings/remove", post(unbind_policy))
        .route("/v1/policy-registrations", get(policy_registrations))
        .route("/v1/policy-registrations/detail", get(policy_registration))
        .route("/v1/attestations", get(list))
        .route("/v1/attestations/count", get(count))
        .route("/v1/attestations/newest-by-point", get(newest_by_point))
        .route(
            "/v1/repositories/completed-rule-sets",
            get(completed_rule_sets),
        )
        .route("/v1/repositories/policy", get(repository_policy))
        .route(
            "/v1/repositories/monitoring-history",
            get(monitoring_history),
        )
        .route("/v1/attestations/{id}", get(attestation))
        .route("/v1/rules", get(rules))
        .route("/v1/rules/detail", get(rule_versions))
        .route("/v1/rules/usage", get(rule_usage))
        .route("/v1/rule-sets", get(rule_sets))
        .route("/v1/rule-sets/detail", get(rule_set_versions))
        .route("/v1/releases/latest", get(latest_releases))
        .route("/v1/releases", get(release_history))
        .route("/v1/releases/detail", get(release_detail))
        .route("/v1/commits/detail", get(commit_detail))
        .route("/v1/commits/pushes", get(commit_pushes))
        .route("/v1/repositories/commit-verdict", get(commit_verdict))
        .route("/v1/deployments", get(deployments))
        .merge(overview)
        .merge(lists)
        .merge(reports)
        .method_not_allowed_fallback(|| async { ApiError::MethodNotAllowed })
        .with_state(ApiState { ledger, cache })
        .layer(middleware::from_fn_with_state(
            auth.clone(),
            require_session,
        ))
}

pub(super) async fn not_found(method: Method) -> Response {
    let body = if method == Method::HEAD {
        Bytes::new()
    } else {
        Bytes::from_static(br#"{"code":"route_not_found"}"#)
    };
    json_response(StatusCode::NOT_FOUND, body)
}

async fn require_session(
    _: State<Auth>,
    jar: PrivateCookieJar,
    request: Request,
    next: Next,
) -> Response {
    match Auth::viewer(&jar) {
        Some(viewer) => {
            let mut request = request;
            request.extensions_mut().insert(viewer);
            next.run(request).await
        }
        None => ApiError::Unauthorized.into_response(),
    }
}

// Serves a viewer's validated response from memory within `lifetime`; `Cache-Control: no-cache`
// reads the ledger and renews the entry.
async fn cached(
    State((cache, lifetime)): State<(ResponseCache, Duration)>,
    request: Request,
    next: Next,
) -> Response {
    let viewer = request.extensions().get::<Viewer>().cloned();
    let Some(viewer) = viewer.filter(|_| matches!(*request.method(), Method::GET | Method::HEAD))
    else {
        return next.run(request).await;
    };
    let key = CacheKey::new(
        &viewer.id,
        request.uri().path(),
        ledger::without_scope_parameters(request.uri().query()),
    );
    let bypass = requests_fresh_read(request.headers());
    if !bypass && let Some((body, age)) = cache.get(&key) {
        let mut response = json_response(StatusCode::OK, body);
        response
            .headers_mut()
            .insert(header::AGE, age.as_secs().into());
        response.extensions_mut().insert(CacheOutcome::Hit);
        return response;
    }

    let response = next.run(request).await;
    let outcome = if bypass {
        CacheOutcome::Bypass
    } else {
        CacheOutcome::Miss
    };
    let mut response = if response.status() == StatusCode::OK {
        let (mut parts, body) = response.into_parts();
        let Ok(body) = axum::body::to_bytes(body, usize::MAX).await else {
            return ApiError::Ledger(ReadError::Unavailable).into_response();
        };
        cache.put(key, body.clone(), lifetime);
        parts
            .headers
            .insert(header::AGE, HeaderValue::from_static("0"));
        Response::from_parts(parts, Body::from(body))
    } else {
        response
    };
    response.extensions_mut().insert(outcome);
    response
}

fn requests_fresh_read(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::CACHE_CONTROL)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|directive| directive.trim().eq_ignore_ascii_case("no-cache"))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetMonitoring {
    repository: String,
    mode: String,
    note: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClearMonitoring {
    repository: String,
}

// Only the cockpit's own pages may write. Browsers state the initiating site in
// Sec-Fetch-Site, which a page of another site cannot forge.
fn require_same_origin(headers: &HeaderMap) -> Result<(), ApiError> {
    match headers.get("sec-fetch-site") {
        Some(site) if site == "same-origin" => Ok(()),
        _ => Err(ApiError::Forbidden),
    }
}

fn valid_repository(repository: &str) -> bool {
    !repository.contains('\0')
        && repository.split('/').count() == 3
        && repository.split('/').all(|part| !part.is_empty())
}

async fn set_monitoring(
    State(ledger): State<LedgerClient>,
    State(cache): State<ResponseCache>,
    Extension(viewer): Extension<Viewer>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    require_same_origin(&headers)?;
    let request: SetMonitoring = serde_json::from_slice(&body).map_err(|_| WriteError::Invalid)?;
    let valid = valid_repository(&request.repository)
        && matches!(request.mode.as_str(), "lenient" | "ignored")
        && !request.note.trim().is_empty()
        && !request.note.contains('\0')
        && request.note.chars().count() <= MAX_NOTE_CHARS;
    if !valid {
        return Err(WriteError::Invalid.into());
    }
    ledger
        .write_monitoring(
            &request.repository,
            (&viewer.id, &viewer.name),
            Monitoring::Set {
                mode: &request.mode,
                note: &request.note,
            },
        )
        .await?;
    cache.forget(&viewer.id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn clear_monitoring(
    State(ledger): State<LedgerClient>,
    State(cache): State<ResponseCache>,
    Extension(viewer): Extension<Viewer>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    require_same_origin(&headers)?;
    let request: ClearMonitoring =
        serde_json::from_slice(&body).map_err(|_| WriteError::Invalid)?;
    if !valid_repository(&request.repository) {
        return Err(WriteError::Invalid.into());
    }
    ledger
        .write_monitoring(
            &request.repository,
            (&viewer.id, &viewer.name),
            Monitoring::Clear,
        )
        .await?;
    cache.forget(&viewer.id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn policy_bindings(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .policy_bindings_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn policy_summary(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .policy_summary_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn policies_as_of(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .policies_as_of_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn policy_registration(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .policy_registration_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn policy_registrations(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .policy_registrations_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn bind_policy(
    State(ledger): State<LedgerClient>,
    State(cache): State<ResponseCache>,
    Extension(viewer): Extension<Viewer>,
    request: Request,
) -> Result<Response, ApiError> {
    change_policy_binding(ledger, &cache, viewer, request, BindingAction::Bind).await
}

async fn unbind_policy(
    State(ledger): State<LedgerClient>,
    State(cache): State<ResponseCache>,
    Extension(viewer): Extension<Viewer>,
    request: Request,
) -> Result<Response, ApiError> {
    change_policy_binding(ledger, &cache, viewer, request, BindingAction::Unbind).await
}

async fn change_policy_binding(
    ledger: LedgerClient,
    cache: &ResponseCache,
    viewer: Viewer,
    request: Request,
    action: BindingAction,
) -> Result<Response, ApiError> {
    require_same_origin(request.headers())?;
    let body = Bytes::from_request(request, &ledger)
        .await
        .map_err(|_| WriteError::InvalidPolicyBinding)?;
    let binding: PolicyBinding =
        serde_json::from_slice(&body).map_err(|_| WriteError::InvalidPolicyBinding)?;
    ledger
        .write_policy_binding(&binding, (&viewer.id, &viewer.name), action)
        .await?;
    cache.forget(&viewer.id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn newest_by_point(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .newest_by_point_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn repository_overview(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .repository_overview_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn repository_policy(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .repository_policy_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn monitoring_history(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .monitoring_history_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn report(
    report: Report,
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .report_response(report, &viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_failures(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_failures_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_usage(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_usage_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn viewer_access(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
) -> Result<Response, ApiError> {
    let body = ledger.viewer_access_response(&viewer.id).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn completed_rule_sets(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
) -> Result<Response, ApiError> {
    let body = ledger.completed_rule_sets_response(&viewer.id).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn list(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger.list_response(&viewer.id, query.as_deref()).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn count(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger.count_response(&viewer.id, query.as_deref()).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn attestation(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    id: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    let Path(id) = id.map_err(|_| ReadError::InvalidId)?;
    Uuid::parse_str(&id).map_err(|_| ReadError::InvalidId)?;
    let body = ledger.attestation_response(&viewer.id, &id).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rules(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger.rules_response(&viewer.id, query.as_deref()).await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_versions(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_versions_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_sets(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_sets_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_set_versions(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_set_versions_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn rule_set_compliance(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .rule_set_compliance_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn latest_releases(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .releases_response(&viewer.id, true, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn release_history(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .releases_response(&viewer.id, false, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn release_detail(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .release_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn commit_detail(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .commit_detail_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn commit_verdict(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .commit_verdict_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn commit_pushes(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .commit_pushes_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

async fn deployments(
    State(ledger): State<LedgerClient>,
    Extension(viewer): Extension<Viewer>,
    RawQuery(query): RawQuery,
) -> Result<Response, ApiError> {
    let body = ledger
        .deployments_response(&viewer.id, query.as_deref())
        .await?;
    Ok(json_response(StatusCode::OK, body))
}

enum ApiError {
    Unauthorized,
    Forbidden,
    MethodNotAllowed,
    Ledger(ReadError),
    LedgerWrite(WriteError),
}

impl From<WriteError> for ApiError {
    fn from(error: WriteError) -> Self {
        Self::LedgerWrite(error)
    }
}

impl From<ReadError> for ApiError {
    fn from(error: ReadError) -> Self {
        Self::Ledger(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, body) = match self {
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, r#"{"code":"unauthorized"}"#),
            Self::Forbidden => (StatusCode::FORBIDDEN, r#"{"code":"forbidden"}"#),
            Self::LedgerWrite(WriteError::Invalid) => {
                (StatusCode::BAD_REQUEST, r#"{"code":"invalid_monitoring"}"#)
            }
            Self::LedgerWrite(WriteError::InvalidPolicyBinding) => (
                StatusCode::BAD_REQUEST,
                r#"{"code":"invalid_policy_binding"}"#,
            ),
            Self::LedgerWrite(WriteError::PolicyBindingLimit) => {
                (StatusCode::CONFLICT, r#"{"code":"policy_binding_limit"}"#)
            }
            Self::LedgerWrite(WriteError::NotAdministrator) => {
                (StatusCode::FORBIDDEN, r#"{"code":"not_administrator"}"#)
            }
            Self::LedgerWrite(WriteError::RepositoryNotFound) => {
                (StatusCode::NOT_FOUND, r#"{"code":"repository_not_found"}"#)
            }
            Self::MethodNotAllowed => (
                StatusCode::METHOD_NOT_ALLOWED,
                r#"{"code":"method_not_allowed"}"#,
            ),
            Self::Ledger(ReadError::InvalidId) => {
                (StatusCode::BAD_REQUEST, r#"{"code":"invalid_identifier"}"#)
            }
            Self::Ledger(ReadError::InvalidQuery) => {
                (StatusCode::BAD_REQUEST, r#"{"code":"invalid_query"}"#)
            }
            Self::Ledger(ReadError::NotFound) => {
                (StatusCode::NOT_FOUND, r#"{"code":"attestation_not_found"}"#)
            }
            Self::Ledger(ReadError::InvalidRuleIdentity) => (
                StatusCode::BAD_REQUEST,
                r#"{"code":"invalid_rule_identity"}"#,
            ),
            Self::Ledger(ReadError::RuleNotFound) => {
                (StatusCode::NOT_FOUND, r#"{"code":"rule_not_found"}"#)
            }
            Self::Ledger(ReadError::InvalidRuleSetIdentity) => (
                StatusCode::BAD_REQUEST,
                r#"{"code":"invalid_rule_set_identity"}"#,
            ),
            Self::Ledger(ReadError::PolicyStateNotFound) => (
                StatusCode::NOT_FOUND,
                r#"{"code":"policy_state_not_found"}"#,
            ),
            Self::Ledger(ReadError::RuleSetNotFound) => {
                (StatusCode::NOT_FOUND, r#"{"code":"rule_set_not_found"}"#)
            }
            Self::Ledger(ReadError::ReleaseNotFound) => {
                (StatusCode::NOT_FOUND, r#"{"code":"release_not_found"}"#)
            }
            Self::Ledger(ReadError::Unavailable) | Self::LedgerWrite(WriteError::Unavailable) => (
                StatusCode::SERVICE_UNAVAILABLE,
                r#"{"code":"ledger_unavailable"}"#,
            ),
        };
        json_response(status, Bytes::from_static(body.as_bytes()))
    }
}

fn json_response(status: StatusCode, body: Bytes) -> Response {
    (status, [(header::CONTENT_TYPE, "application/json")], body).into_response()
}
