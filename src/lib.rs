use std::net::SocketAddr;

use anyhow::{Context, Result};
use tracing_subscriber::{EnvFilter, filter::LevelFilter};

pub mod auth;
pub mod cache;
pub mod healthcheck;
pub mod ledger;
mod mcp;
mod settings;
pub mod shutdown;
pub mod web;

/// Whether `COCKPIT_MCP_ENABLED` turns the MCP endpoint on.
pub fn mcp_enabled() -> Result<bool> {
    settings::MCP_ENABLED
        .text()
        .ok()
        .and_then(|value| match value.as_str() {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        })
        .context("COCKPIT_MCP_ENABLED must be true or false")
}

/// The address of `COCKPIT_BIND_ADDR`, by default port 8080 on loopback.
pub fn bind_addr() -> Result<SocketAddr> {
    settings::BIND_ADDR
        .text()
        .ok()
        .and_then(|value| value.parse().ok())
        .context("COCKPIT_BIND_ADDR must be an IP address and port")
}

pub fn ledger_url() -> Result<String> {
    settings::LEDGER_URL.required()
}

pub fn log_filter() -> Result<EnvFilter> {
    settings::LOG
        .text()
        .ok()
        .and_then(|value| log_directives(&value))
        .context("COCKPIT_LOG must be a tracing filter directive such as info or cockpit=debug")
}

// The MCP library logs several lines per request at info. A filter that lets info through is
// therefore limited to its warnings, unless a directive of the operator names its target.
fn log_directives(value: &str) -> Option<EnvFilter> {
    let filter = EnvFilter::try_new(value).ok()?;
    if filter.max_level_hint() > Some(LevelFilter::WARN) {
        EnvFilter::try_new(format!("rmcp=warn,{value}")).ok()
    } else {
        Some(filter)
    }
}

#[must_use]
pub fn default_log_filter() -> EnvFilter {
    EnvFilter::new(settings::LOG.default)
}
