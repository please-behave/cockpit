// @verifies REQ-0082.

mod support;

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    process::{Child, Command, ExitStatus, Output, Stdio},
    sync::mpsc,
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use axum::response::IntoResponse;
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar};
use reqwest::header;
use serde_json::Value;

const OVERVIEW: &str = r#"{"heartbeat":{"completed_at":null,"stale":false},"repositories":[]}"#;

struct Cockpit {
    process: Child,
    address: SocketAddr,
    log: mpsc::Receiver<String>,
}

impl Cockpit {
    fn start(ledger: SocketAddr) -> Self {
        let mut process = support::command()
            .envs(support::AUTH_SETTINGS)
            .env("COCKPIT_LEDGER_URL", format!("http://{ledger}"))
            .env("COCKPIT_BIND_ADDR", "127.0.0.1:0")
            .stderr(Stdio::piped())
            .spawn()
            .expect("start cockpit");
        let stderr = process.stderr.take().expect("piped log");
        let (sender, log) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines() {
                let _ = sender.send(line.expect("read log"));
            }
        });
        let line = log
            .recv_timeout(Duration::from_secs(10))
            .expect("startup log");
        let started: Value = serde_json::from_str(&line).expect("JSON log");
        let address = started["address"]
            .as_str()
            .and_then(|address| address.parse().ok())
            .expect("listening address");
        Self {
            process,
            address,
            log,
        }
    }

    fn signal(&self, name: &str) {
        let status = Command::new("kill")
            .args([name, &self.process.id().to_string()])
            .status()
            .expect("send signal");
        assert!(status.success());
    }

    /// The messages logged until the message, which the last one carries.
    fn logged_until(&self, message: &str) -> Vec<String> {
        let mut messages = Vec::new();
        while messages.last().is_none_or(|last| last != message) {
            let line = self
                .log
                .recv_timeout(Duration::from_secs(20))
                .expect("log line");
            let line: Value = serde_json::from_str(&line).expect("JSON log");
            messages.push(line["message"].as_str().expect("message").to_owned());
        }
        messages
    }

    /// The listener closes right after the log line that starts the shutdown.
    fn stops_listening(&self) {
        let started = Instant::now();
        while TcpStream::connect(self.address).is_ok() {
            assert!(
                started.elapsed() < Duration::from_secs(1),
                "still listening"
            );
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn wait(&mut self) -> ExitStatus {
        self.process.wait().expect("wait for cockpit")
    }
}

impl Drop for Cockpit {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn session() -> String {
    let bytes: Vec<u8> = (0..64).collect();
    let response = PrivateCookieJar::new(Key::from(&bytes))
        .add(Cookie::new(
            "__Host-cockpit-session",
            "4102444800:42:Viewer",
        ))
        .into_response();
    let set = response.headers()[header::SET_COOKIE]
        .to_str()
        .expect("cookie header");
    let cookie = Cookie::parse_encoded(set.to_owned()).expect("cookie");
    cookie.encoded().stripped().to_string()
}

fn read_head(stream: &TcpStream) -> Vec<String> {
    BufReader::new(stream)
        .lines()
        .map(|line| line.expect("read head"))
        .take_while(|line| !line.is_empty())
        .collect()
}

/// A ledger that answers one read only after the given delay, and says when it was asked.
fn slow_ledger(delay: Duration) -> (SocketAddr, mpsc::Receiver<()>, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind ledger");
    let address = listener.local_addr().expect("ledger address");
    let (sender, asked) = mpsc::channel();
    let ledger = thread::spawn(move || {
        // The cockpit asks for the ledger's readiness at its start, apart from the read.
        let mut stream = loop {
            let (stream, _) = listener.accept().expect("accept read");
            if !read_head(&stream)[0].starts_with("GET /readyz ") {
                break stream;
            }
        };
        sender.send(()).expect("report read");
        thread::sleep(delay);
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{OVERVIEW}",
            OVERVIEW.len()
        )
        .expect("answer read");
    });
    (address, asked, ledger)
}

#[test]
fn a_terminated_cockpit_completes_a_running_slow_read() {
    for signal in ["-TERM", "-INT"] {
        let (ledger, asked, answering) = slow_ledger(Duration::from_secs(2));
        let mut cockpit = Cockpit::start(ledger);
        let mut browser = TcpStream::connect(cockpit.address).expect("connect");
        write!(
            browser,
            "GET /v1/repositories/overview HTTP/1.1\r\nHost: cockpit\r\nCookie: {}\r\n\r\n",
            session()
        )
        .expect("send request");
        asked
            .recv_timeout(Duration::from_secs(10))
            .expect("ledger read");

        cockpit.signal(signal);
        cockpit.logged_until("shutdown started");
        cockpit.stops_listening();

        let mut response = String::new();
        browser.read_to_string(&mut response).expect("response");
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.ends_with(OVERVIEW), "{response}");
        cockpit.logged_until("shutdown completed");
        assert!(cockpit.wait().success());
        answering.join().expect("ledger");
    }
}

#[test]
fn a_request_that_never_ends_is_cut_after_ten_seconds() {
    let ledger = TcpListener::bind("127.0.0.1:0").expect("bind ledger");
    let mut cockpit = Cockpit::start(ledger.local_addr().expect("ledger address"));
    let mut browser = TcpStream::connect(cockpit.address).expect("connect");
    // The body that the header announces never follows.
    write!(
        browser,
        "POST /v1/repositories/monitoring HTTP/1.1\r\nHost: cockpit\r\nCookie: {}\r\nSec-Fetch-Site: same-origin\r\nExpect: 100-continue\r\nContent-Length: 100\r\n\r\n",
        session()
    )
    .expect("send request head");
    assert_eq!(read_head(&browser), ["HTTP/1.1 100 Continue"]);

    let started = Instant::now();
    cockpit.signal("-TERM");
    cockpit.logged_until("shutdown completed");
    assert!(cockpit.wait().success());
    assert!(started.elapsed() >= Duration::from_secs(10));
    assert!(started.elapsed() < Duration::from_secs(15));
}

fn healthcheck(bind_addr: &str) -> Output {
    support::command()
        .arg("healthcheck")
        .env("COCKPIT_BIND_ADDR", bind_addr)
        // A proxy must not divert the loopback request.
        .env("HTTP_PROXY", "http://proxy.test:3128")
        .output()
        .expect("run health check")
}

fn answer_once(listener: TcpListener, status: &'static str) -> JoinHandle<String> {
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept health check");
        let request = read_head(&stream).remove(0);
        write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        .expect("answer health check");
        request
    })
}

fn assert_ready(output: &Output) {
    let error = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(0), "{error}");
    assert!(error.is_empty(), "{error}");
}

fn assert_not_ready(output: &Output, cause: &str) {
    let error = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(1), "{error}");
    assert_eq!(error.lines().count(), 1, "{error}");
    assert!(error.contains(cause), "{error}");
}

#[test]
fn the_health_check_succeeds_on_a_ready_instance() {
    let ledger = TcpListener::bind("127.0.0.1:0").expect("bind ledger");
    let cockpit = Cockpit::start(ledger.local_addr().expect("ledger address"));

    assert_ready(&healthcheck(&cockpit.address.to_string()));
    assert_ready(&healthcheck(&format!("0.0.0.0:{}", cockpit.address.port())));
}

#[test]
fn the_health_check_fails_without_a_listener() {
    let free = TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .expect("free address");

    assert_not_ready(&healthcheck(&free.to_string()), "readiness request failed");
}

#[test]
fn the_health_check_fails_on_a_failure_status() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind stub");
    let address = listener.local_addr().expect("stub address");
    let stub = answer_once(listener, "503 Service Unavailable");

    assert_not_ready(&healthcheck(&address.to_string()), "503");
    assert_eq!(stub.join().expect("stub"), "GET /readyz HTTP/1.1");
}

#[test]
fn the_health_check_gives_up_on_a_listener_that_never_answers() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind silent listener");
    let address = listener.local_addr().expect("listener address");
    let started = Instant::now();

    assert_not_ready(&healthcheck(&address.to_string()), "timed out");
    assert!(started.elapsed() >= Duration::from_secs(2));
    assert!(started.elapsed() < Duration::from_secs(10));
}
