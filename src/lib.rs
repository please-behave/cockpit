use std::{env, net::SocketAddr};

use anyhow::{Result, bail};

pub mod auth;
pub mod cache;
pub mod healthcheck;
pub mod ledger;
pub mod shutdown;
pub mod web;

/// The address of `COCKPIT_BIND_ADDR`, by default port 8080 on loopback.
pub fn bind_addr() -> Result<SocketAddr> {
    let invalid = "COCKPIT_BIND_ADDR must be an IP address and port";
    match env::var("COCKPIT_BIND_ADDR") {
        Ok(value) => value.parse().map_err(|_| anyhow::anyhow!(invalid)),
        Err(env::VarError::NotPresent) => Ok(SocketAddr::from(([127, 0, 0, 1], 8080))),
        Err(env::VarError::NotUnicode(_)) => bail!(invalid),
    }
}
