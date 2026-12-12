use std::{cell::RefCell, io, sync::Once};

use serde_json::Value;
use tracing_subscriber::fmt::MakeWriter;

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

static INSTALL: Once = Once::new();

/// Starts collecting the JSON log lines of the cockpit's configuration that this thread writes.
/// A test must run on a current-thread runtime, which keeps the tasks of its servers on its thread.
/// One global subscriber serves all tests, since per-test subscribers race on cached callsites.
pub fn capture() {
    INSTALL.call_once(|| {
        tracing_subscriber::fmt()
            .json()
            .flatten_event(true)
            .with_current_span(true)
            .with_span_list(false)
            .with_writer(Writer)
            .init();
    });
    OUTPUT.with_borrow_mut(Vec::clear);
}

pub fn text() -> String {
    OUTPUT.with_borrow(|output| String::from_utf8(output.clone()).unwrap())
}

pub fn with_message(message: &str) -> Vec<Value> {
    text()
        .lines()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .filter(|line| line["message"] == message)
        .collect()
}

struct Writer;

impl io::Write for Writer {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        OUTPUT.with_borrow_mut(|output| output.extend_from_slice(buffer));
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl MakeWriter<'_> for Writer {
    type Writer = Self;

    fn make_writer(&self) -> Self {
        Self
    }
}
