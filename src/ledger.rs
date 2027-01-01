use std::{collections::HashMap, sync::Arc, time::Duration};

use anyhow::{Context, Result, anyhow, ensure};
use axum::body::Bytes;
use jsonschema::{Retrieve, Uri, Validator};
use reqwest::{Client, RequestBuilder, Response, StatusCode, Url, redirect::Policy};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::{Map, Value};
use uuid::Uuid;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
// The ledger grants the history reports an interim budget of 15 s over the whole fleet.
const HISTORY_REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

tokio::task_local! {
    static REQUEST_ID: Uuid;
}

/// The ID of an inbound request, for work on it that runs outside its task.
#[derive(Clone, Copy)]
pub(crate) struct RequestId(pub(crate) Uuid);

/// Runs `future` so that every ledger request it makes carries `request_id` in `X-Request-Id`.
pub async fn with_request_id<F: Future>(request_id: Uuid, future: F) -> F::Output {
    REQUEST_ID.scope(request_id, future).await
}

fn correlated(request: RequestBuilder) -> RequestBuilder {
    match REQUEST_ID.try_get() {
        Ok(request_id) => request.header("x-request-id", request_id.to_string()),
        Err(_) => request,
    }
}

#[derive(Clone)]
pub struct LedgerClient {
    client: Client,
    base_url: Url,
    schemas: Arc<HashMap<String, Validator>>,
}

// The read schemas of the ledger release pinned in mise.toml, fetched by `mise run setup`.
#[derive(RustEmbed)]
#[folder = "vendor/ledger-schemas"]
struct SchemaArchive;

const SCHEMA_BASE: &str = "https://ledger.invalid/";

struct ArchiveRetriever;

fn open_schema(original: &Value) -> Value {
    let mut schema = original.clone();
    open_objects(&mut schema, original);
    schema
}

fn open_objects(schema: &mut Value, original: &Value) {
    let Some(keywords) = schema.as_object_mut() else {
        return;
    };
    for keyword in ["additionalProperties", "unevaluatedProperties"] {
        if keywords.get(keyword) == Some(&Value::Bool(false)) {
            keywords.remove(keyword);
        }
    }

    for (keyword, value) in keywords {
        match keyword.as_str() {
            "$defs" | "properties" | "patternProperties" | "dependentSchemas" => {
                if let Some(schemas) = value.as_object_mut() {
                    for schema in schemas.values_mut() {
                        open_objects(schema, original);
                    }
                }
            }
            "allOf" | "anyOf" | "oneOf" | "prefixItems" => {
                if let Some(schemas) = value.as_array_mut() {
                    if matches!(keyword.as_str(), "anyOf" | "oneOf") {
                        preserve_alternative_fields(schemas, original);
                    }
                    for schema in schemas {
                        open_objects(schema, original);
                    }
                }
            }
            "items"
            | "contains"
            | "not"
            | "if"
            | "then"
            | "else"
            | "additionalProperties"
            | "unevaluatedProperties"
            | "unevaluatedItems"
            | "propertyNames"
            | "contentSchema" => {
                open_objects(value, original);
            }
            _ => {}
        }
    }
}

fn preserve_alternative_fields(alternatives: &mut [Value], original: &Value) {
    let branches: Vec<_> = alternatives
        .iter()
        .map(|schema| {
            let shape = schema["$ref"]
                .as_str()
                .and_then(|reference| reference.strip_prefix('#'))
                .and_then(|pointer| original.pointer(pointer))
                .unwrap_or(schema);
            let closed = shape["additionalProperties"] == Value::Bool(false);
            let fields: Vec<_> = shape["properties"]
                .as_object()
                .into_iter()
                .flat_map(Map::keys)
                .cloned()
                .collect();
            (closed, fields)
        })
        .collect();
    // A field declared by another variant is known even when it is forbidden in this one.
    for (alternative, (closed, fields)) in alternatives.iter_mut().zip(&branches) {
        if !closed {
            continue;
        }
        for field in branches.iter().flat_map(|(_, fields)| fields) {
            if !fields.contains(field) {
                alternative["properties"][field] = Value::Bool(false);
            }
        }
    }
}

impl Retrieve for ArchiveRetriever {
    fn retrieve(
        &self,
        uri: &Uri<String>,
    ) -> Result<Value, Box<dyn std::error::Error + Send + Sync>> {
        let file = SchemaArchive::get(uri.path().as_str().trim_start_matches('/'))
            .ok_or_else(|| format!("{uri} is not part of the schema archive"))?;
        Ok(open_schema(&serde_json::from_slice(&file.data)?))
    }
}

#[derive(Deserialize)]
struct Manifest {
    contracts: HashMap<String, String>,
}

fn load_schemas() -> Result<HashMap<String, Validator>> {
    let manifest = SchemaArchive::get("manifest.json")
        .ok_or_else(|| anyhow!("The schema archive has no manifest"))?;
    let manifest: Manifest =
        serde_json::from_slice(&manifest.data).context("Cannot read the schema manifest")?;
    manifest
        .contracts
        .into_iter()
        .map(|(contract, path)| {
            let file = SchemaArchive::get(&path)
                .ok_or_else(|| anyhow!("The schema archive has no {path}"))?;
            let schema: Value = serde_json::from_slice(&file.data)
                .with_context(|| format!("Cannot read {path}"))?;
            let validator = jsonschema::options()
                .with_base_uri(format!("{SCHEMA_BASE}{path}"))
                .with_retriever(ArchiveRetriever)
                .build(&open_schema(&schema))
                .with_context(|| format!("Cannot compile the schema of {contract}"))?;
            Ok((contract, validator))
        })
        .collect()
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReadError {
    InvalidId,
    InvalidQuery,
    NotFound,
    InvalidRuleIdentity,
    RuleNotFound,
    InvalidRuleSetIdentity,
    RuleSetNotFound,
    ReleaseNotFound,
    PolicyStateNotFound,
    Unavailable,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WriteError {
    Invalid,
    RepositoryNotFound,
    InvalidPolicyBinding,
    PolicyBindingLimit,
    NotAdministrator,
    Unavailable,
}

#[derive(Clone, Copy, Eq, PartialEq)]
pub enum Monitoring<'a> {
    Set { mode: &'a str, note: &'a str },
    Clear,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct PolicyBinding {
    owner: PolicyOwner,
    policy: PolicySource,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct PolicyOwner {
    platform: String,
    host: String,
    owner: String,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct PolicySource {
    source: String,
    path: String,
    r#ref: String,
}

#[derive(Clone, Copy)]
pub enum BindingAction {
    Bind,
    Unbind,
}

/// A report read of the ledger (why:DEC-0067).
#[derive(Clone, Copy)]
pub enum Report {
    Compliance,
    Violations,
    Exemptions,
    PointInTime,
    RuleEffectiveness,
    HookFriction,
    HookCoverage,
    Releases,
    Deployments,
    StateChanges,
    RuleSetVersions,
}

#[derive(Clone, Copy)]
enum Endpoint<'a> {
    NewestByPoint,
    RepositoryOverview,
    CompletedRuleSets,
    List,
    Count,
    Attestation(&'a str),
    Rules,
    RuleVersions,
    RuleSets,
    RuleSetVersions,
    RuleSetCompliance,
    LatestReleases,
    ReleaseHistory,
    ReleaseDetail,
    CommitDetail,
    CommitPushes,
    CommitVerdict,
    Deployments,
    ViewerAccess,
    PolicyBindings,
    PolicySummary,
    PoliciesAsOf,
    PolicyRegistration,
    PolicyRegistrations,
    RepositoryPolicy,
    MonitoringHistory,
    ComplianceReport,
    ViolationReport,
    ExemptionReport,
    PointInTimeReport,
    RuleEffectivenessReport,
    HookFrictionReport,
    HookCoverageReport,
    ReleasesReport,
    DeploymentsReport,
    StateChangesReport,
    RuleSetVersionsReport,
    RuleFailures,
    RuleUsage,
}

impl Endpoint<'_> {
    // The ledger contract whose schema the response must satisfy.
    fn contract(self) -> &'static str {
        match self {
            Self::NewestByPoint => "CON-0030",
            Self::Attestation(_) => "CON-0003",
            Self::List => "CON-0004",
            Self::Count => "CON-0055",
            Self::Rules => "CON-0007",
            Self::RuleVersions => "CON-0008",
            Self::RuleSets => "CON-0011",
            Self::RuleSetVersions => "CON-0012",
            Self::RuleSetCompliance => "CON-0013",
            Self::CompletedRuleSets => "CON-0014",
            Self::LatestReleases => "CON-0017",
            Self::ReleaseHistory => "CON-0018",
            Self::ReleaseDetail => "CON-0019",
            Self::Deployments => "CON-0022",
            Self::RepositoryOverview => "CON-0024",
            Self::CommitDetail => "CON-0026",
            Self::CommitPushes => "CON-0040",
            Self::CommitVerdict => "CON-0057",
            Self::ViewerAccess => "CON-0028",
            Self::PolicyBindings => "CON-0036",
            Self::PolicySummary => "CON-0038",
            Self::PoliciesAsOf => "CON-0053",
            Self::PolicyRegistration => "CON-0049",
            Self::PolicyRegistrations => "CON-0034",
            Self::RepositoryPolicy => "CON-0037",
            Self::MonitoringHistory => "CON-0041",
            Self::ComplianceReport => "CON-0042",
            Self::ViolationReport => "CON-0043",
            Self::ExemptionReport => "CON-0044",
            Self::PointInTimeReport => "CON-0045",
            Self::RuleEffectivenessReport => "CON-0046",
            Self::HookFrictionReport => "CON-0047",
            Self::HookCoverageReport => "CON-0048",
            Self::ReleasesReport => "CON-0051",
            Self::DeploymentsReport => "CON-0058",
            Self::StateChangesReport => "CON-0052",
            Self::RuleSetVersionsReport => "CON-0054",
            Self::RuleFailures => "CON-0050",
            Self::RuleUsage => "CON-0056",
        }
    }
}

impl LedgerClient {
    pub fn new(base_url: &str) -> Result<Self> {
        let base_url = Url::parse(base_url).context("Expected an absolute ledger URL")?;
        ensure!(
            matches!(base_url.scheme(), "http" | "https")
                && base_url.has_host()
                && base_url.username().is_empty()
                && base_url.password().is_none()
                && base_url.path() == "/"
                && base_url.query().is_none()
                && base_url.fragment().is_none(),
            "Expected an HTTP or HTTPS origin without credentials, path, query or fragment"
        );

        let client = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .redirect(Policy::none())
            .no_proxy()
            .build()
            .context("Cannot initialize the ledger HTTP client")?;

        Ok(Self {
            client,
            base_url,
            schemas: Arc::new(load_schemas()?),
        })
    }

    pub async fn newest_by_point_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::NewestByPoint, query, viewer).await
    }

    pub async fn repository_overview_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RepositoryOverview, query, viewer).await
    }

    pub async fn policy_bindings_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::PolicyBindings, query, viewer).await
    }

    pub async fn policy_summary_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::PolicySummary, query, viewer).await
    }

    pub async fn policies_as_of_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::PoliciesAsOf, query, viewer).await
    }

    pub async fn policy_registration_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::PolicyRegistration, query, viewer).await
    }

    pub async fn policy_registrations_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::PolicyRegistrations, query, viewer)
            .await
    }

    pub async fn repository_policy_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RepositoryPolicy, query, viewer).await
    }

    pub async fn monitoring_history_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::MonitoringHistory, query, viewer).await
    }

    pub async fn report_response(
        &self,
        report: Report,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        let endpoint = match report {
            Report::Compliance => Endpoint::ComplianceReport,
            Report::Violations => Endpoint::ViolationReport,
            Report::Exemptions => Endpoint::ExemptionReport,
            Report::PointInTime => Endpoint::PointInTimeReport,
            Report::RuleEffectiveness => Endpoint::RuleEffectivenessReport,
            Report::HookFriction => Endpoint::HookFrictionReport,
            Report::HookCoverage => Endpoint::HookCoverageReport,
            Report::Releases => Endpoint::ReleasesReport,
            Report::Deployments => Endpoint::DeploymentsReport,
            Report::StateChanges => Endpoint::StateChangesReport,
            Report::RuleSetVersions => Endpoint::RuleSetVersionsReport,
        };
        self.read(endpoint, query, viewer).await
    }

    pub async fn rule_failures_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleFailures, query, viewer).await
    }

    pub async fn rule_usage_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleUsage, query, viewer).await
    }

    pub async fn completed_rule_sets_response(&self, viewer: &str) -> Result<Bytes, ReadError> {
        self.read(Endpoint::CompletedRuleSets, None, viewer).await
    }

    pub async fn list_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::List, query, viewer).await
    }

    pub async fn count_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::Count, query, viewer).await
    }

    pub async fn attestation_response(&self, viewer: &str, id: &str) -> Result<Bytes, ReadError> {
        if matches!(id, "" | "." | ".." | "latest" | "newest-by-point" | "count") {
            return Err(ReadError::InvalidId);
        }
        self.read(Endpoint::Attestation(id), None, viewer).await
    }

    pub async fn rules_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::Rules, query, viewer).await
    }

    pub async fn rule_sets_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleSets, query, viewer).await
    }

    pub async fn rule_set_compliance_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleSetCompliance, query, viewer).await
    }

    pub async fn rule_versions_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleVersions, query, viewer).await
    }

    pub async fn rule_set_versions_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::RuleSetVersions, query, viewer).await
    }

    pub async fn releases_response(
        &self,
        viewer: &str,
        latest: bool,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        let endpoint = if latest {
            Endpoint::LatestReleases
        } else {
            Endpoint::ReleaseHistory
        };
        self.read(endpoint, query, viewer).await
    }

    pub async fn release_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::ReleaseDetail, query, viewer).await
    }

    pub async fn commit_verdict_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::CommitVerdict, query, viewer).await
    }

    pub async fn commit_detail_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::CommitDetail, query, viewer).await
    }

    pub async fn commit_pushes_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::CommitPushes, query, viewer).await
    }

    pub async fn deployments_response(
        &self,
        viewer: &str,
        query: Option<&str>,
    ) -> Result<Bytes, ReadError> {
        self.read(Endpoint::Deployments, query, viewer).await
    }

    /// Writes a repository's monitoring setting to the ledger's internal route.
    /// The actor is the viewer of the session, never a value of the request.
    pub async fn write_monitoring(
        &self,
        repository: &str,
        actor: (&str, &str),
        monitoring: Monitoring<'_>,
    ) -> Result<(), WriteError> {
        let mut body = serde_json::json!({
            "sender": "cockpit",
            "repository": repository,
            "actor": actor.0,
            "actor_name": actor.1,
        });
        let path = match monitoring {
            Monitoring::Set { mode, note } => {
                body["mode"] = mode.into();
                body["note"] = note.into();
                "/v1/repositories/monitoring"
            }
            Monitoring::Clear => "/v1/repositories/monitoring/clear",
        };
        match self.post_write(path, actor.0, &body).await? {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::BAD_REQUEST => Err(WriteError::Invalid),
            StatusCode::NOT_FOUND => Err(WriteError::RepositoryNotFound),
            StatusCode::FORBIDDEN => Err(WriteError::NotAdministrator),
            status => Err(unexpected_write_status(status)),
        }
    }

    pub async fn write_policy_binding(
        &self,
        binding: &PolicyBinding,
        actor: (&str, &str),
        action: BindingAction,
    ) -> Result<(), WriteError> {
        let path = match action {
            BindingAction::Bind => "/v1/policy-bindings",
            BindingAction::Unbind => "/v1/policy-bindings/remove",
        };
        let body = serde_json::json!({
            "sender": "cockpit",
            "owner": binding.owner,
            "policy": binding.policy,
            "actor": actor.0,
            "actor_name": actor.1,
        });
        match self.post_write(path, actor.0, &body).await? {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::BAD_REQUEST => Err(WriteError::InvalidPolicyBinding),
            StatusCode::FORBIDDEN => Err(WriteError::NotAdministrator),
            StatusCode::CONFLICT => Err(WriteError::PolicyBindingLimit),
            status => Err(unexpected_write_status(status)),
        }
    }

    async fn post_write(
        &self,
        path: &str,
        viewer: &str,
        body: &Value,
    ) -> Result<StatusCode, WriteError> {
        let mut url = self.base_url.clone();
        url.set_path(path);

        let response = correlated(
            self.client
                .post(url)
                .header("x-viewer-id", viewer)
                .json(body),
        )
        .send()
        .await
        .map_err(|error| {
            // The reqwest error may contain a URL. Log only the failure class.
            let reason = if error.is_timeout() {
                "timeout"
            } else {
                "request_failed"
            };
            tracing::warn!(reason, "ledger write failed");
            WriteError::Unavailable
        })?;
        Ok(response.status())
    }

    fn validate(&self, endpoint: Endpoint<'_>, body: &[u8]) -> Result<(), ReadError> {
        let reason = match (
            self.schemas.get(endpoint.contract()),
            serde_json::from_slice::<Value>(body),
        ) {
            (Some(schema), Ok(response)) if schema.is_valid(&response) => {
                if !matches!(endpoint, Endpoint::RepositoryOverview) || has_conditions(&response) {
                    return Ok(());
                }
                "missing_conditions"
            }
            (Some(_), Ok(_)) => "schema_mismatch",
            (Some(_), Err(_)) => "invalid_json",
            (None, _) => "missing_schema",
        };
        tracing::warn!(reason, contract = endpoint.contract(), "ledger read failed");
        Err(ReadError::Unavailable)
    }

    /// Asks the ledger's readiness once; an error is the reason code of why it is not ready.
    pub async fn check_readiness(&self) -> Result<(), &'static str> {
        let mut url = self.base_url.clone();
        url.set_path("/readyz");
        let answer = correlated(self.client.get(url)).send().await;
        match answer {
            Ok(response) if response.status() == StatusCode::OK => Ok(()),
            Ok(_) => Err("ledger_not_ready"),
            Err(_) => Err("ledger_unreachable"),
        }
    }

    /// Whether the ledger reports derived access for a viewer who may sign in.
    pub async fn viewer_access_response(&self, viewer: &str) -> Result<Bytes, ReadError> {
        self.read(Endpoint::ViewerAccess, None, viewer).await
    }

    pub async fn viewer_may_sign_in(&self, viewer: u64) -> Result<bool, ReadError> {
        #[derive(Deserialize)]
        struct Access {
            eligible: bool,
        }
        let body = self
            .read(Endpoint::ViewerAccess, None, &viewer.to_string())
            .await?;
        serde_json::from_slice::<Access>(&body)
            .map(|access| access.eligible)
            .map_err(|_| ReadError::Unavailable)
    }

    async fn read(
        &self,
        endpoint: Endpoint<'_>,
        query: Option<&str>,
        viewer: &str,
    ) -> Result<Bytes, ReadError> {
        let mut url = self.base_url.clone();
        url.set_path(match endpoint {
            Endpoint::NewestByPoint => "/v1/attestations/newest-by-point",
            Endpoint::RepositoryOverview => "/v1/repositories/overview",
            Endpoint::CompletedRuleSets => "/v1/repositories/completed-rule-sets",
            Endpoint::List | Endpoint::Attestation(_) => "/v1/attestations",
            Endpoint::Count => "/v1/attestations/count",
            Endpoint::Rules => "/v1/rules",
            Endpoint::RuleVersions => "/v1/rules/detail",
            Endpoint::RuleSets => "/v1/rule-sets",
            Endpoint::RuleSetVersions => "/v1/rule-sets/detail",
            Endpoint::RuleSetCompliance => "/v1/rule-sets/compliance",
            Endpoint::LatestReleases => "/v1/releases/latest",
            Endpoint::ReleaseHistory => "/v1/releases",
            Endpoint::ReleaseDetail => "/v1/releases/detail",
            Endpoint::CommitDetail => "/v1/commits/detail",
            Endpoint::CommitPushes => "/v1/commits/pushes",
            Endpoint::CommitVerdict => "/v1/repositories/commit-verdict",
            Endpoint::Deployments => "/v1/deployments",
            Endpoint::ViewerAccess => "/v1/viewer/access",
            Endpoint::PolicyBindings => "/v1/policy-bindings",
            Endpoint::PolicySummary => "/v1/policy-bindings/summary",
            Endpoint::PoliciesAsOf => "/v1/policy-bindings/as-of",
            Endpoint::PolicyRegistration => "/v1/policy-registrations/detail",
            Endpoint::PolicyRegistrations => "/v1/policy-registrations",
            Endpoint::RepositoryPolicy => "/v1/repositories/policy",
            Endpoint::MonitoringHistory => "/v1/repositories/monitoring-history",
            Endpoint::ComplianceReport => "/v1/reports/compliance",
            Endpoint::ViolationReport => "/v1/reports/violations",
            Endpoint::ExemptionReport => "/v1/reports/exemptions",
            Endpoint::PointInTimeReport => "/v1/reports/point-in-time",
            Endpoint::RuleEffectivenessReport => "/v1/reports/rule-effectiveness",
            Endpoint::HookFrictionReport => "/v1/reports/hook-friction",
            Endpoint::HookCoverageReport => "/v1/reports/hook-coverage",
            Endpoint::ReleasesReport => "/v1/reports/releases",
            Endpoint::DeploymentsReport => "/v1/reports/deployments",
            Endpoint::StateChangesReport => "/v1/reports/state-changes",
            Endpoint::RuleSetVersionsReport => "/v1/reports/rule-set-versions",
            Endpoint::RuleFailures => "/v1/rules/failures",
            Endpoint::RuleUsage => "/v1/rules/usage",
        });
        if let Endpoint::Attestation(id) = endpoint {
            url.path_segments_mut()
                .map_err(|()| {
                    tracing::warn!(reason = "invalid_ledger_url", "ledger read failed");
                    ReadError::Unavailable
                })?
                .push(id);
        }
        url.set_query(without_scope_parameters(query).as_deref());

        let mut request = self.client.get(url).header("x-viewer-id", viewer);
        if matches!(
            endpoint,
            Endpoint::ComplianceReport | Endpoint::ViolationReport | Endpoint::ExemptionReport
        ) {
            request = request.timeout(HISTORY_REQUEST_TIMEOUT);
        }
        let response = correlated(request).send().await.map_err(|error| {
            // The reqwest error may contain a URL. Log only the failure class.
            let reason = if error.is_timeout() {
                "timeout"
            } else {
                "request_failed"
            };
            tracing::warn!(reason, "ledger read failed");
            ReadError::Unavailable
        })?;

        match (response.status(), endpoint) {
            (StatusCode::OK, _) => {
                let body = response_body(response).await?;
                self.validate(endpoint, &body)?;
                Ok(body)
            }
            (StatusCode::BAD_REQUEST, Endpoint::Attestation(_)) => Err(ReadError::InvalidId),
            (
                StatusCode::BAD_REQUEST,
                Endpoint::List
                | Endpoint::Count
                | Endpoint::NewestByPoint
                | Endpoint::RepositoryOverview
                | Endpoint::Rules
                | Endpoint::RuleSets
                | Endpoint::RuleSetCompliance
                | Endpoint::LatestReleases
                | Endpoint::ReleaseHistory
                | Endpoint::ReleaseDetail
                | Endpoint::CommitDetail
                | Endpoint::CommitPushes
                | Endpoint::CommitVerdict
                | Endpoint::Deployments
                | Endpoint::PolicyBindings
                | Endpoint::PolicySummary
                | Endpoint::PoliciesAsOf
                | Endpoint::PolicyRegistration
                | Endpoint::PolicyRegistrations
                | Endpoint::RepositoryPolicy
                | Endpoint::MonitoringHistory
                | Endpoint::ComplianceReport
                | Endpoint::ViolationReport
                | Endpoint::ExemptionReport
                | Endpoint::PointInTimeReport
                | Endpoint::RuleEffectivenessReport
                | Endpoint::HookFrictionReport
                | Endpoint::HookCoverageReport
                | Endpoint::ReleasesReport
                | Endpoint::DeploymentsReport
                | Endpoint::StateChangesReport
                | Endpoint::RuleSetVersionsReport
                | Endpoint::RuleFailures
                | Endpoint::RuleUsage,
            ) => Err(ReadError::InvalidQuery),
            (StatusCode::NOT_FOUND, Endpoint::ReleaseDetail) => Err(ReadError::ReleaseNotFound),
            (StatusCode::NOT_FOUND, Endpoint::Attestation(_)) => Err(ReadError::NotFound),
            (StatusCode::NOT_FOUND, Endpoint::PolicyRegistration) => {
                Err(ReadError::PolicyStateNotFound)
            }
            (StatusCode::BAD_REQUEST, Endpoint::RuleVersions) => {
                Err(ReadError::InvalidRuleIdentity)
            }
            (StatusCode::NOT_FOUND, Endpoint::RuleVersions) => Err(ReadError::RuleNotFound),
            (StatusCode::BAD_REQUEST, Endpoint::RuleSetVersions) => {
                Err(ReadError::InvalidRuleSetIdentity)
            }
            (StatusCode::NOT_FOUND, Endpoint::RuleSetVersions) => Err(ReadError::RuleSetNotFound),
            (status, _) => {
                tracing::warn!(ledger_status = status.as_u16(), "unexpected ledger status");
                Err(ReadError::Unavailable)
            }
        }
    }
}

/// Whether every overview entry that takes part in a state carries it. The schema leaves the field
/// optional, so an entry without it comes from a ledger older than the cockpit requires.
fn has_conditions(overview: &Value) -> bool {
    overview["repositories"]
        .as_array()
        .into_iter()
        .flatten()
        .all(|entry| {
            entry.get("conditions").is_some()
                || entry.get("deleted_at").is_some()
                || entry["unverified"] == Value::Bool(true)
                || entry["archived"] == Value::Bool(true)
        })
}

fn unexpected_write_status(status: StatusCode) -> WriteError {
    tracing::warn!(ledger_status = status.as_u16(), "unexpected ledger status");
    WriteError::Unavailable
}

// The viewer is named only by the session, in a header. A parameter that
// claims a viewer or actor must never reach the ledger.
pub(crate) fn without_scope_parameters(query: Option<&str>) -> Option<String> {
    let kept: Vec<&str> = query?
        .split('&')
        .filter(|pair| {
            let name = pair
                .split('=')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase();
            !(name.starts_with("viewer") || name.starts_with("x-viewer") || name == "actor")
        })
        .collect();
    (!kept.is_empty()).then(|| kept.join("&"))
}

async fn response_body(response: Response) -> Result<Bytes, ReadError> {
    response.bytes().await.map_err(|error| {
        let reason = if error.is_timeout() {
            "timeout"
        } else {
            "response_body_failed"
        };
        tracing::warn!(reason, "ledger read failed");
        ReadError::Unavailable
    })
}
