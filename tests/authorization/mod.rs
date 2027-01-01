//! Expiry, which a test of the running endpoint could only reach by waiting.
//! @verifies REQ-0097

use std::time::Duration;

use axum::extract::FromRef;
use axum_extra::extract::cookie::Key;

use super::{CODE_AGE, CodeClaims, Parameters, Server, TokenClaims};
use crate::{
    auth::{Auth, GitHubEndpoints},
    mcp::sealed::{self, Purpose},
};

const ORIGIN: &str = "https://cockpit.example.test";
const VERIFIER: &str = "synthetic-verifier-synthetic-verifier-0000000";

fn server() -> Server {
    let auth = Auth::new(
        "syntheticclient",
        "syntheticsecret",
        "https://cockpit.example.test/sign-in/callback",
        &"0".repeat(128),
        GitHubEndpoints {
            authorize: "http://127.0.0.1:1/authorize",
            token: "http://127.0.0.1:1/token",
            user: "http://127.0.0.1:1/user",
        },
    )
    .unwrap();
    Server::new(&auth, ORIGIN.to_owned(), "form-action 'none'")
}

fn exchange_of_code_living(server: &Server, age: Duration) -> Result<String, &'static str> {
    let claims = CodeClaims {
        id: "synthetic-code".to_owned(),
        viewer: "42".to_owned(),
        redirect_uri: "http://127.0.0.1:5000/callback".to_owned(),
        challenge: oauth2::PkceCodeChallenge::from_code_verifier_sha256(
            &oauth2::PkceCodeVerifier::new(VERIFIER.to_owned()),
        )
        .as_str()
        .to_owned(),
        resource: server.resource.to_string(),
    };
    let code = sealed::seal(
        &Key::from_ref(server),
        Purpose::AuthorizationCode,
        age,
        claims,
    )
    .unwrap();
    let form = format!(
        "grant_type=authorization_code&client_id=please-behave-agent&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback&code_verifier={VERIFIER}&code={}",
        oauth2::url::form_urlencoded::byte_serialize(code.as_bytes()).collect::<String>()
    );
    server.exchange(&Parameters::parse(form.as_bytes()))
}

#[test]
fn a_code_lasts_a_minute_and_an_expired_one_is_refused() {
    assert_eq!(CODE_AGE, Duration::from_mins(1));
    assert!(exchange_of_code_living(&server(), CODE_AGE).is_ok());
    assert_eq!(
        exchange_of_code_living(&server(), Duration::ZERO),
        Err("invalid_grant")
    );
}

#[test]
fn an_expired_token_is_refused() {
    let server = server();
    let token = |age| {
        let claims = TokenClaims {
            viewer: "42".to_owned(),
            resource: server.resource.to_string(),
        };
        sealed::seal(&Key::from_ref(&server), Purpose::AccessToken, age, claims).unwrap()
    };
    assert!(server.viewer_of(&token(Duration::from_hours(8))).is_some());
    assert!(server.viewer_of(&token(Duration::ZERO)).is_none());
}
