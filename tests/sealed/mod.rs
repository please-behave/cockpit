//! @verifies REQ-0097

use std::time::Duration;

use cookie::Key;

use super::{Purpose, open, seal};

const HOUR: Duration = Duration::from_hours(1);

fn key() -> Key {
    Key::from(&[7; 64])
}

#[test]
fn a_value_opens_only_for_its_purpose_and_with_its_key() {
    let code = seal(&key(), Purpose::AuthorizationCode, HOUR, "viewer").unwrap();
    let opened = open::<String>(&key(), Purpose::AuthorizationCode, &code).unwrap();
    assert_eq!(opened.0, "viewer");
    assert!(open::<String>(&key(), Purpose::AccessToken, &code).is_none());
    assert!(open::<String>(&Key::from(&[8; 64]), Purpose::AuthorizationCode, &code).is_none());
}

#[test]
fn an_expired_value_does_not_open() {
    let code = seal(&key(), Purpose::AuthorizationCode, Duration::ZERO, "viewer").unwrap();
    assert!(open::<String>(&key(), Purpose::AuthorizationCode, &code).is_none());
    let token = seal(&key(), Purpose::AccessToken, Duration::ZERO, "viewer").unwrap();
    assert!(open::<String>(&key(), Purpose::AccessToken, &token).is_none());
}
