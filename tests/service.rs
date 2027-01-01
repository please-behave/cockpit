// @verifies REQ-0001, REQ-0004, REQ-0005, REQ-0008, REQ-0014, REQ-0045.

mod support;

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::{SocketAddr, TcpListener},
    path::Path,
    process::{Child, Stdio},
    sync::mpsc,
    time::Duration,
};

use axum::http::StatusCode;
use reqwest::{Client, header};
use serde_json::Value;

struct RunningCockpit(Child);

impl Drop for RunningCockpit {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn startup_rejects_invalid_configuration_with_json_diagnostics() {
    for (ledger_url, bind, setting) in [
        (None, None, "COCKPIT_LEDGER_URL"),
        (
            Some("not a url synthetic-secret"),
            None,
            "COCKPIT_LEDGER_URL",
        ),
        (Some("ftp://example.test"), None, "COCKPIT_LEDGER_URL"),
        (
            Some("https://someone:synthetic-secret@example.test"),
            None,
            "COCKPIT_LEDGER_URL",
        ),
        (
            Some("https://example.test/extra"),
            None,
            "COCKPIT_LEDGER_URL",
        ),
        (
            Some("https://example.test?token=synthetic-secret"),
            None,
            "COCKPIT_LEDGER_URL",
        ),
        (
            Some("http://127.0.0.1:8080"),
            Some("synthetic-secret"),
            "COCKPIT_BIND_ADDR",
        ),
    ] {
        let mut command = support::command();
        command.envs(support::AUTH_SETTINGS);
        if let Some(url) = ledger_url {
            command.env("COCKPIT_LEDGER_URL", url);
        }
        if let Some(addr) = bind {
            command.env("COCKPIT_BIND_ADDR", addr);
        }
        let output = command.output().expect("run cockpit");
        assert!(!output.status.success());
        assert_eq!(output.stdout, [] as [u8; 0]);
        let stderr = String::from_utf8(output.stderr).expect("UTF-8 logs");
        let log: Value = serde_json::from_str(&stderr).expect("JSON log");
        assert_eq!(log["level"], "ERROR");
        assert_eq!(log["message"], "cockpit stopped");
        assert!(log["error"].as_str().unwrap().contains(setting));
        assert!(!stderr.contains("synthetic-secret"));
    }
}

#[test]
fn startup_rejects_an_unparsable_log_filter() {
    let output = support::command()
        .envs(support::AUTH_SETTINGS)
        .env("COCKPIT_LEDGER_URL", "http://127.0.0.1:8080")
        .env("COCKPIT_LOG", "cockpit=synthetic-secret")
        .output()
        .expect("run cockpit");
    assert!(!output.status.success());
    let stderr = String::from_utf8(output.stderr).unwrap();
    let log: Value = serde_json::from_str(&stderr).expect("one startup error");
    assert_eq!(log["level"], "ERROR");
    assert!(log["error"].as_str().unwrap().contains("COCKPIT_LOG"));
    assert!(!stderr.contains("synthetic-secret"));
}

#[test]
fn startup_requires_valid_github_configuration() {
    for (setting, invalid_value) in [
        ("COCKPIT_GITHUB_CLIENT_ID", "bad synthetic-secret"),
        ("COCKPIT_GITHUB_CLIENT_SECRET", "bad synthetic-secret"),
        (
            "COCKPIT_GITHUB_CALLBACK_URL",
            "http://synthetic-secret.example.test/sign-in/callback",
        ),
        ("COCKPIT_COOKIE_KEY", "bad synthetic-secret"),
    ] {
        for value in [None, Some(""), Some(invalid_value)] {
            let mut command = support::command();
            command
                .env("COCKPIT_LEDGER_URL", "http://127.0.0.1:8080")
                .envs(support::AUTH_SETTINGS);
            match value {
                Some(value) => command.env(setting, value),
                None => command.env_remove(setting),
            };
            let output = command.output().expect("run cockpit");
            assert!(!output.status.success());
            let stderr = String::from_utf8(output.stderr).unwrap();
            let log: Value = serde_json::from_str(&stderr).expect("one startup error");
            assert_eq!(log["level"], "ERROR");
            assert!(log["error"].as_str().unwrap().contains(setting));
            assert!(!stderr.contains("synthetic-secret"));
            assert!(!stderr.contains("syntheticsecret"));
        }
    }
}

/// The one line that the cockpit logs before it stops on an unusable ledger URL.
fn failed_start(log_filter: &str, ledger_url: &str) -> Value {
    let output = support::command()
        .envs(support::AUTH_SETTINGS)
        .env("COCKPIT_LOG", log_filter)
        .env("COCKPIT_LEDGER_URL", ledger_url)
        .output()
        .expect("run cockpit");
    assert_eq!(output.status.code(), Some(1));
    serde_json::from_slice(&output.stderr).expect("one JSON startup error")
}

// @verifies REQ-0001, REQ-0005.
#[test]
fn a_failed_start_is_logged_whatever_the_filter_says() {
    for log_filter in ["", "off", "cockpit=off", "ledger=info"] {
        for ledger_url in ["", "not a URL"] {
            let log = failed_start(log_filter, ledger_url);
            assert_eq!(log["level"], "ERROR");
            assert_eq!(log["target"], "cockpit");
            assert_eq!(log["message"], "cockpit stopped");
            let error = log["error"].as_str().unwrap();
            assert!(error.contains("COCKPIT_LEDGER_URL"), "{error}");
        }
    }
}

// @verifies REQ-0001.
#[test]
fn empty_optional_variables_count_as_unset() {
    let mut cockpit = RunningCockpit(
        support::command()
            .envs(support::AUTH_SETTINGS)
            .env("COCKPIT_LEDGER_URL", "http://127.0.0.1:1")
            .env("COCKPIT_BIND_ADDR", "")
            .env("COCKPIT_LOG", "")
            .stderr(Stdio::piped())
            .spawn()
            .expect("start cockpit"),
    );
    let mut line = String::new();
    BufReader::new(cockpit.0.stderr.take().unwrap())
        .read_line(&mut line)
        .expect("startup log");
    let log: Value = serde_json::from_str(&line).expect("JSON startup log");
    // Another process may hold the default port, which the cockpit then names.
    match log["address"].as_str() {
        Some(address) => assert_eq!(address, "127.0.0.1:8080"),
        None => assert!(
            log["error"]
                .as_str()
                .unwrap()
                .starts_with("Cannot bind COCKPIT_BIND_ADDR")
        ),
    }
}

#[test]
fn startup_ignores_a_leftover_allow_list() {
    let ledger = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut cockpit = RunningCockpit(
        support::command()
            .envs(support::AUTH_SETTINGS)
            .env("COCKPIT_GITHUB_ALLOWED_IDS", "not a list")
            .env(
                "COCKPIT_LEDGER_URL",
                format!("http://{}", ledger.local_addr().unwrap()),
            )
            .env("COCKPIT_BIND_ADDR", "127.0.0.1:0")
            .stderr(Stdio::piped())
            .spawn()
            .expect("start cockpit"),
    );
    std::thread::sleep(Duration::from_secs(2));
    assert!(cockpit.0.try_wait().unwrap().is_none());
}

/// The address of a ledger that answers its readiness with the given status, or refuses every connection.
fn ledger_with_readiness(status: Option<&'static str>) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    if let Some(status) = status {
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let head: Vec<_> = BufReader::new(&stream)
                .lines()
                .map(Result::unwrap)
                .take_while(|line| !line.is_empty())
                .collect();
            assert_eq!(head[0], "GET /readyz HTTP/1.1");
            assert!(head.iter().any(|line| line.starts_with("x-request-id: ")));
            write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
        });
    }
    address
}

// @verifies REQ-0095.
#[test]
fn startup_rejects_an_mcp_setting_that_is_neither_true_nor_false() {
    for value in ["yes", "TRUE", "1", " true", "synthetic-secret"] {
        let output = support::command()
            .envs(support::AUTH_SETTINGS)
            .env("COCKPIT_LEDGER_URL", "http://127.0.0.1:8080")
            .env("COCKPIT_MCP_ENABLED", value)
            .output()
            .expect("run cockpit");
        assert_eq!(output.status.code(), Some(1), "{value}");
        let log: Value = serde_json::from_slice(&output.stderr).expect("one startup error");
        assert_eq!(log["error"], "COCKPIT_MCP_ENABLED must be true or false");
    }
}

// @verifies REQ-0095.
#[tokio::test]
async fn the_running_cockpit_offers_the_mcp_endpoint_only_when_turned_on() {
    for (value, status) in [
        (None, StatusCode::SEE_OTHER),
        (Some(""), StatusCode::SEE_OTHER),
        (Some("false"), StatusCode::SEE_OTHER),
        (Some("true"), StatusCode::UNAUTHORIZED),
    ] {
        let mut command = support::command();
        command
            .envs(support::AUTH_SETTINGS)
            .env("COCKPIT_LEDGER_URL", "http://127.0.0.1:1")
            .env("COCKPIT_BIND_ADDR", "127.0.0.1:0")
            .stderr(Stdio::piped());
        if let Some(value) = value {
            command.env("COCKPIT_MCP_ENABLED", value);
        }
        let mut cockpit = RunningCockpit(command.spawn().expect("start cockpit"));
        let mut line = String::new();
        let mut stderr = BufReader::new(cockpit.0.stderr.take().unwrap());
        stderr.read_line(&mut line).expect("startup log");
        let log: Value = serde_json::from_str(&line).expect("JSON startup log");
        let address = log["address"].as_str().expect("listening");
        let response = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap()
            .get(format!("http://{address}/mcp"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status, "{value:?}");
    }
}

// @verifies REQ-0001, REQ-0005.
#[test]
fn a_ledger_that_is_not_ready_is_logged_once_at_the_start() {
    for (status, reason) in [
        (None, Some("ledger_unreachable")),
        (Some("503 Service Unavailable"), Some("ledger_not_ready")),
        (Some("200 OK"), None),
    ] {
        let ledger = ledger_with_readiness(status);
        let mut cockpit = RunningCockpit(
            support::command()
                .envs(support::AUTH_SETTINGS)
                .env("COCKPIT_LEDGER_URL", format!("http://{ledger}"))
                .env("COCKPIT_BIND_ADDR", "127.0.0.1:0")
                .stderr(Stdio::piped())
                .spawn()
                .expect("start cockpit"),
        );
        let stderr = cockpit.0.stderr.take().unwrap();
        std::thread::sleep(Duration::from_secs(3));
        assert!(cockpit.0.try_wait().unwrap().is_none());
        drop(cockpit);

        let lines: Vec<_> = BufReader::new(stderr).lines().map(Result::unwrap).collect();
        assert!(lines.iter().all(|line| !line.contains(&ledger.to_string())));
        let warnings: Vec<Value> = lines[1..]
            .iter()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(warnings.len(), usize::from(reason.is_some()), "{lines:?}");
        if let Some(reason) = reason {
            assert_eq!(warnings[0]["level"], "WARN");
            assert_eq!(warnings[0]["reason"], reason);
            assert!(warnings[0]["span"]["request_id"].is_string());
        }
    }
}

#[tokio::test]
async fn public_routes_and_protective_headers_work_without_a_responding_ledger() {
    let ledger = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut cockpit = RunningCockpit(
        support::command()
            .envs(support::AUTH_SETTINGS)
            .env(
                "COCKPIT_LEDGER_URL",
                format!("http://{}", ledger.local_addr().unwrap()),
            )
            .env("COCKPIT_BIND_ADDR", "127.0.0.1:0")
            .stderr(Stdio::piped())
            .spawn()
            .expect("start cockpit"),
    );
    let stderr = cockpit.0.stderr.take().unwrap();
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let _ = sender.send(line.unwrap());
        }
    });
    let line = receiver
        .recv_timeout(Duration::from_secs(10))
        .expect("startup log");
    let log: Value = serde_json::from_str(&line).expect("JSON startup log");
    assert_eq!(log["level"], "INFO");
    assert_eq!(log["message"], "cockpit listening");
    let address: SocketAddr = log["address"].as_str().unwrap().parse().unwrap();

    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(2))
        .build()
        .unwrap();
    assert_frontend_assets(&client, address).await;

    for (path, method, status, content_type, text) in [
        (
            "/healthz",
            reqwest::Method::GET,
            StatusCode::OK,
            "text/plain",
            "ok\n",
        ),
        (
            "/readyz",
            reqwest::Method::GET,
            StatusCode::OK,
            "text/plain",
            "ok\n",
        ),
        (
            "/missing",
            reqwest::Method::GET,
            StatusCode::SEE_OTHER,
            "",
            "",
        ),
        (
            "/readyz",
            reqwest::Method::POST,
            StatusCode::METHOD_NOT_ALLOWED,
            "",
            "",
        ),
    ] {
        let response = client
            .request(method, format!("http://{address}{path}"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        let headers = response.headers();
        assert_eq!(
            headers[header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        );
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(headers[header::REFERRER_POLICY], "no-referrer");
        assert_eq!(headers[header::CACHE_CONTROL], "no-store");
        if !content_type.is_empty() {
            assert!(
                headers[header::CONTENT_TYPE]
                    .to_str()
                    .unwrap()
                    .starts_with(content_type)
            );
        }
        let body = response.text().await.unwrap();
        assert!(body.contains(text));
        assert!(!body.contains("<script"));
    }

    let line = receiver
        .recv_timeout(Duration::from_secs(5))
        .expect("request line");
    let request: Value = serde_json::from_str(&line).expect("JSON request line");
    assert_eq!(request["message"], "request completed");
    assert_eq!(request["status"], 303);
    assert!(request.get("route").is_none());
    assert!(request["span"]["request_id"].is_string());
    assert!(receiver.recv_timeout(Duration::from_millis(200)).is_err());
}

async fn assert_frontend_assets(client: &Client, address: SocketAddr) {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("frontend/dist");
    let index = fs::read_to_string(directory.join("index.html")).unwrap();
    let (asset_url, _) = index
        .split_once(r#"src="/assets/"#)
        .and_then(|(_, path)| path.split_once('"'))
        .expect("built entry script in index.html");
    let hash = asset_url
        .strip_prefix("index-")
        .and_then(|name| name.strip_suffix(".js"))
        .expect("content-hashed JavaScript name");
    assert!(hash.len() >= 8);

    let url = format!("http://{address}/assets/{asset_url}");
    let response = client.get(&url).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let headers = response.headers();
    assert!(matches!(
        headers[header::CONTENT_TYPE].to_str().unwrap(),
        "text/javascript" | "application/javascript"
    ));
    assert_eq!(
        headers[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(
        response.bytes().await.unwrap().as_ref(),
        fs::read(directory.join("assets").join(asset_url)).unwrap()
    );

    let response = client.head(url).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    assert!(response.bytes().await.unwrap().is_empty());

    for path in [
        "/assets",
        "/assets/",
        "/assets/unknown.js",
        "/assets/missing/nested.js",
    ] {
        let response = client
            .get(format!("http://{address}{path}"))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    }
}
