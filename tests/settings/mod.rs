//! @verifies REQ-0092

use std::{fs, path::Path};

use serde::{Deserialize, Serialize};

use super::{Required, RequiredSecret, Setting, published};

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Published {
    name: String,
    required: bool,
    default: Option<String>,
    secret: bool,
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    format: u32,
    settings: Vec<Published>,
}

impl Published {
    fn required(name: &str, secret: bool) -> Self {
        Self {
            name: name.to_owned(),
            required: true,
            default: None,
            secret,
        }
    }

    fn optional(name: &str, default: String) -> Self {
        Self {
            name: name.to_owned(),
            required: false,
            default: Some(default),
            secret: false,
        }
    }
}

impl From<&Setting<Required>> for Published {
    fn from(setting: &Setting<Required>) -> Self {
        Self::required(setting.name, false)
    }
}

impl From<&Setting<RequiredSecret>> for Published {
    fn from(setting: &Setting<RequiredSecret>) -> Self {
        Self::required(setting.name, true)
    }
}

impl From<&Setting<&str>> for Published {
    fn from(setting: &Setting<&str>) -> Self {
        Self::optional(setting.name, setting.default.to_owned())
    }
}

/// Operators run the image, so a value that the image sets is the default they see.
fn apply_image_defaults(settings: &mut [Published]) {
    let dockerfile =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("Dockerfile")).unwrap();
    for (name, value) in dockerfile
        .lines()
        .filter_map(|line| line.strip_prefix("ENV COCKPIT_")?.split_once('='))
    {
        let setting = settings
            .iter_mut()
            .find(|setting| setting.name.strip_prefix("COCKPIT_") == Some(name))
            .unwrap_or_else(|| panic!("the image sets COCKPIT_{name}, which nothing reads"));
        setting.default = Some(value.to_owned());
    }
}

#[test]
fn the_published_list_matches_the_settings_in_the_code() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("why/contracts/settings.json");
    let document: Document = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    let mut settings = published();
    apply_image_defaults(&mut settings);
    settings.sort_by(|left, right| left.name.cmp(&right.name));
    let expected = Document {
        format: 1,
        settings,
    };
    assert_eq!(
        document,
        expected,
        "why/contracts/settings.json must read:\n{}",
        serde_json::to_string_pretty(&expected).unwrap()
    );
}

#[test]
fn only_the_settings_module_reads_the_environment() {
    let mut open = vec![Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
    while let Some(path) = open.pop() {
        if path.is_dir() {
            open.extend(
                fs::read_dir(path)
                    .unwrap()
                    .map(|entry| entry.unwrap().path()),
            );
        } else if path.file_name().unwrap() != "settings.rs" {
            let source = fs::read_to_string(&path).unwrap();
            assert!(
                !source.contains("env::var") && !source.contains("env::{"),
                "{} reads the environment, declare the variable in src/settings.rs",
                path.display()
            );
        }
    }
}
