use std::{env, process::ExitCode};

use anyhow::{Context, Result};
use cockpit::{
    auth::Auth, healthcheck::healthcheck, ledger::LedgerClient, shutdown::Shutdown, web,
};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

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
    // An invalid filter is reported through the default one, as the start's failure.
    let (filter, configuration) = match log_filter() {
        Ok(filter) => (filter, Ok(())),
        Err(error) => (EnvFilter::new(DEFAULT_LOG_FILTER), Err(error)),
    };
    tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_span_list(false)
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .init();

    let outcome = match configuration {
        Ok(()) => run().await,
        Err(error) => Err(error),
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(error = %format_args!("{error:#}"), "cockpit stopped");
            ExitCode::FAILURE
        }
    }
}

fn log_filter() -> Result<EnvFilter> {
    let error = || {
        anyhow::anyhow!(
            "COCKPIT_LOG must be a tracing filter directive such as info or cockpit=debug"
        )
    };
    match env::var("COCKPIT_LOG") {
        Ok(value) => EnvFilter::try_new(value).map_err(|_| error()),
        Err(env::VarError::NotPresent) => Ok(EnvFilter::new(DEFAULT_LOG_FILTER)),
        Err(env::VarError::NotUnicode(_)) => Err(error()),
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
    shutdown.serve(listener, web::router(ledger, &auth)).await
}
