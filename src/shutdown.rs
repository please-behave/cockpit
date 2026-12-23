use std::{future, time::Duration};

use anyhow::{Context, Result};
use axum::Router;
use tokio::{
    net::TcpListener,
    signal::unix::{Signal, SignalKind, signal},
    sync::oneshot,
    time,
};

/// How long running requests may take once a shutdown is asked for.
const LIMIT: Duration = Duration::from_secs(10);

/// The signals that ask for a shutdown, listened for from the moment of creation.
pub struct Shutdown {
    terminate: Signal,
    interrupt: Signal,
}

impl Shutdown {
    pub fn listen() -> Result<Self> {
        let listen = |kind| signal(kind).context("Cannot listen for shutdown signals");
        Ok(Self {
            terminate: listen(SignalKind::terminate())?,
            interrupt: listen(SignalKind::interrupt())?,
        })
    }

    /// Serves until a signal arrives, then finishes the running requests within ten seconds.
    pub async fn serve(mut self, listener: TcpListener, router: Router) -> Result<()> {
        let (started, stopping) = oneshot::channel();
        let running = axum::serve(listener, router).with_graceful_shutdown(async move {
            tokio::select! {
                _ = self.terminate.recv() => {}
                _ = self.interrupt.recv() => {}
            }
            tracing::info!("shutdown started");
            let _ = started.send(());
        });
        let deadline = async {
            if stopping.await.is_ok() {
                time::sleep(LIMIT).await;
            } else {
                future::pending::<()>().await;
            }
        };
        tokio::select! {
            served = async { running.await } => served.context("HTTP server failed")?,
            () = deadline => {}
        }
        tracing::info!("shutdown completed");
        Ok(())
    }
}
