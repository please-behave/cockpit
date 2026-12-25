use std::{env, net::SocketAddr};

use anyhow::{Result, bail};

pub mod auth;
pub mod cache;
pub mod healthcheck;
pub mod ledger;
pub mod shutdown;
pub mod web;

/// The value of an optional environment variable; an empty one counts as unset.
pub fn optional(name: &str) -> Result<Option<String>, env::VarError> {
    match env::var(name) {
        Ok(value) => Ok(Some(value).filter(|value| !value.is_empty())),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(error) => Err(error),
    }
}

/// The address of `COCKPIT_BIND_ADDR`, by default port 8080 on loopback.
pub fn bind_addr() -> Result<SocketAddr> {
    let invalid = "COCKPIT_BIND_ADDR must be an IP address and port";
    match optional("COCKPIT_BIND_ADDR") {
        Ok(Some(value)) => value.parse().map_err(|_| anyhow::anyhow!(invalid)),
        Ok(None) => Ok(SocketAddr::from(([127, 0, 0, 1], 8080))),
        Err(_) => bail!(invalid),
    }
}
