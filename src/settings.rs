//! Every environment variable the cockpit reads, as published in `why/contracts/settings.json`.

use std::env::{self, VarError};

use anyhow::{Result, anyhow};

pub(crate) struct Setting<D> {
    pub(crate) name: &'static str,
    pub(crate) default: D,
}

/// Stands in the place of a default for a setting without one.
pub(crate) struct Required;

/// Stands in the place of a default for a required setting whose value is a secret.
pub(crate) struct RequiredSecret;

/// Declares the settings and, for the test, their list, so that none can be left out of it.
/// The compiler reports a setting that nothing reads.
macro_rules! settings {
    ($($constant:ident: $default:ty = $name:literal, $value:expr;)*) => {
        $(pub(crate) const $constant: Setting<$default> = Setting { name: $name, default: $value };)*

        #[cfg(test)]
        fn published() -> Vec<tests::Published> {
            vec![$((&$constant).into()),*]
        }
    };
}

settings! {
    BIND_ADDR: &str = "COCKPIT_BIND_ADDR", "127.0.0.1:8080";
    COOKIE_KEY: RequiredSecret = "COCKPIT_COOKIE_KEY", RequiredSecret;
    GITHUB_CALLBACK_URL: Required = "COCKPIT_GITHUB_CALLBACK_URL", Required;
    GITHUB_CLIENT_ID: Required = "COCKPIT_GITHUB_CLIENT_ID", Required;
    GITHUB_CLIENT_SECRET: RequiredSecret = "COCKPIT_GITHUB_CLIENT_SECRET", RequiredSecret;
    LEDGER_URL: Required = "COCKPIT_LEDGER_URL", Required;
    LOG: &str = "COCKPIT_LOG", "info";
    MCP_ENABLED: &str = "COCKPIT_MCP_ENABLED", "false";
}

impl<D> Setting<D> {
    pub(crate) fn required(&self) -> Result<String> {
        env::var(self.name).map_err(|_| anyhow!("{} must be set", self.name))
    }
}

impl Setting<&str> {
    /// The configured value or the default; an empty value counts as unset.
    pub(crate) fn text(&self) -> Result<String, VarError> {
        match env::var(self.name) {
            Ok(value) if !value.is_empty() => Ok(value),
            Ok(_) | Err(VarError::NotPresent) => Ok(self.default.to_owned()),
            Err(error) => Err(error),
        }
    }
}

#[cfg(test)]
#[path = "../tests/settings/mod.rs"]
mod tests;
