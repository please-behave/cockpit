use std::net::SocketAddr;

use anyhow::{Context, Result};
use tracing_subscriber::EnvFilter;

pub mod auth;
pub mod cache;
pub mod healthcheck;
pub mod ledger;
mod settings;
pub mod shutdown;
pub mod web;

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
        .and_then(|value| EnvFilter::try_new(value).ok())
        .context("COCKPIT_LOG must be a tracing filter directive such as info or cockpit=debug")
}

#[must_use]
pub fn default_log_filter() -> EnvFilter {
    EnvFilter::new(settings::LOG.default)
}
