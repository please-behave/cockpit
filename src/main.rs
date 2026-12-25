use std::{env, process::ExitCode};

use anyhow::{Context, Result};
use cockpit::{
    auth::Auth,
    healthcheck::healthcheck,
    ledger::{self, LedgerClient},
    shutdown::Shutdown,
    web,
};
use tokio::net::TcpListener;
use tracing::{Instrument, Subscriber};
use tracing_subscriber::{EnvFilter, util::SubscriberInitExt};
use uuid::Uuid;

const DEFAULT_LOG_FILTER: &str = "info";

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    match args.as_slice() {
        [] => serve().await,
        // A health check reports its failure on a single line.
        [command] if command == "healthcheck" => match healthcheck().await {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error:#}");
                ExitCode::FAILURE
            }
        },
        _ => {
            eprintln!("usage: cockpit [healthcheck]");
            ExitCode::FAILURE
        }
    }
}

async fn serve() -> ExitCode {
    let outcome = match log_filter() {
        Ok(filter) => {
            json_log(filter).init();
            run().await
        }
        Err(error) => Err(error),
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            // The configured filter may drop errors, but the reason for a stop is always logged.
            let default_log = json_log(EnvFilter::new(DEFAULT_LOG_FILTER));
            tracing::subscriber::with_default(default_log, || {
                tracing::error!(error = %format_args!("{error:#}"), "cockpit stopped");
            });
            ExitCode::FAILURE
        }
    }
}

fn json_log(filter: EnvFilter) -> impl Subscriber + Send + Sync {
    tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_span_list(false)
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .finish()
}

fn log_filter() -> Result<EnvFilter> {
    let error = || {
        anyhow::anyhow!(
            "COCKPIT_LOG must be a tracing filter directive such as info or cockpit=debug"
        )
    };
    match cockpit::optional("COCKPIT_LOG") {
        Ok(Some(value)) => EnvFilter::try_new(value).map_err(|_| error()),
        Ok(None) => Ok(EnvFilter::new(DEFAULT_LOG_FILTER)),
        Err(_) => Err(error()),
    }
}

async fn run() -> Result<()> {
    let ledger_url =
        env::var("COCKPIT_LEDGER_URL").context("COCKPIT_LEDGER_URL must be set to a ledger URL")?;
    let ledger = LedgerClient::new(&ledger_url).context("Invalid COCKPIT_LEDGER_URL")?;

    let bind_addr = cockpit::bind_addr()?;

    let auth = Auth::from_env()?;
    let listener = TcpListener::bind(bind_addr)
        .await
        .context("Cannot bind COCKPIT_BIND_ADDR")?;
    let shutdown = Shutdown::listen()?;
    tracing::info!(address = %listener.local_addr()?, "cockpit listening");
    tokio::spawn(report_ledger_readiness(ledger.clone()));
    shutdown.serve(listener, web::router(ledger, &auth)).await
}

/// An operator sees at the start that the ledger is missing; the cockpit runs without it.
async fn report_ledger_readiness(ledger: LedgerClient) {
    let request_id = Uuid::now_v7();
    async {
        if let Err(reason) = ledger::with_request_id(request_id, ledger.check_readiness()).await {
            tracing::warn!(reason, "ledger is not ready");
        }
    }
    .instrument(tracing::info_span!("ledger_readiness", request_id = %request_id))
    .await;
}
