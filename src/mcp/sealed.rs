//! Credentials that the cockpit seals with its cookie key and stores nowhere. The purpose is the
//! associated data of the encryption, so a value opens only for the purpose it was sealed for,
//! and neither does a session cookie, whose purpose is its name.

use std::time::Duration;

use cookie::{Cookie, CookieJar, Key};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::auth::unix_time;

#[derive(Clone, Copy)]
pub(super) enum Purpose {
    AuthorizationCode,
    AccessToken,
}

impl Purpose {
    fn name(self) -> &'static str {
        match self {
            Self::AuthorizationCode => "cockpit-mcp-authorization-code",
            Self::AccessToken => "cockpit-mcp-access-token",
        }
    }
}

#[derive(Deserialize, Serialize)]
struct Envelope<T> {
    expires: u64,
    claims: T,
}

pub(super) fn seal<T: Serialize>(
    key: &Key,
    purpose: Purpose,
    age: Duration,
    claims: T,
) -> Option<String> {
    let envelope = Envelope {
        expires: unix_time().saturating_add(age.as_secs()),
        claims,
    };
    let value = serde_json::to_string(&envelope).ok()?;
    let mut jar = CookieJar::new();
    jar.private_mut(key).add(Cookie::new(purpose.name(), value));
    jar.get(purpose.name())
        .map(|sealed| sealed.value().to_owned())
}

/// The claims of an unexpired value sealed for this purpose, with the time it expires.
pub(super) fn open<T: DeserializeOwned>(
    key: &Key,
    purpose: Purpose,
    sealed: &str,
) -> Option<(T, u64)> {
    let opened = CookieJar::new()
        .private(key)
        .decrypt(Cookie::new(purpose.name(), sealed.to_owned()))?;
    let envelope: Envelope<T> = serde_json::from_str(opened.value()).ok()?;
    (envelope.expires > unix_time()).then_some((envelope.claims, envelope.expires))
}

#[cfg(test)]
#[path = "../../tests/sealed/mod.rs"]
mod tests;
