use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use axum::body::Bytes;

/// The bound on the bodies kept by one server instance.
pub const CAPACITY: usize = 64 * 1024 * 1024;
/// How long a repository overview is kept.
pub(crate) const OVERVIEW_LIFETIME: Duration = Duration::from_mins(1);

type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// The validated ledger responses of slow reads, per viewer, in the memory of this instance.
#[derive(Clone)]
pub struct ResponseCache {
    entries: Arc<Mutex<Entries>>,
    capacity: usize,
    clock: Clock,
}

#[derive(Clone, Eq, Hash, PartialEq)]
pub(crate) struct CacheKey {
    viewer: String,
    path: String,
    query: Option<String>,
}

impl CacheKey {
    pub(crate) fn new(viewer: &str, path: &str, query: Option<String>) -> Self {
        Self {
            viewer: viewer.to_owned(),
            path: path.to_owned(),
            query,
        }
    }
}

/// How the cache took part in answering a read; absent for a read that is never cached.
#[derive(Clone, Copy)]
pub(crate) enum CacheOutcome {
    Hit,
    Miss,
    Bypass,
}

impl CacheOutcome {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Hit => "hit",
            Self::Miss => "miss",
            Self::Bypass => "bypass",
        }
    }
}

struct Entry {
    body: Bytes,
    stored_at: Instant,
    lifetime: Duration,
    last_use: u64,
}

#[derive(Default)]
struct Entries {
    by_key: HashMap<CacheKey, Entry>,
    by_use: BTreeMap<u64, CacheKey>,
    size: usize,
    uses: u64,
}

impl Entries {
    fn next_use(&mut self) -> u64 {
        self.uses += 1;
        self.uses
    }

    fn remove(&mut self, key: &CacheKey) {
        if let Some(entry) = self.by_key.remove(key) {
            self.by_use.remove(&entry.last_use);
            self.size -= entry.body.len();
        }
    }

    fn evict_least_recently_used(&mut self) {
        if let Some((_, key)) = self.by_use.pop_first() {
            self.remove(&key);
        }
    }
}

impl Default for ResponseCache {
    fn default() -> Self {
        Self::new(CAPACITY, Instant::now)
    }
}

impl ResponseCache {
    /// A cache that keeps at most `capacity` bytes of bodies and reads the time from `clock`.
    pub fn new(capacity: usize, clock: impl Fn() -> Instant + Send + Sync + 'static) -> Self {
        Self {
            entries: Arc::default(),
            capacity,
            clock: Arc::new(clock),
        }
    }

    fn entries(&self) -> MutexGuard<'_, Entries> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The body kept for `key` and its age, unless it is missing or expired.
    pub(crate) fn get(&self, key: &CacheKey) -> Option<(Bytes, Duration)> {
        let now = (self.clock)();
        let mut entries = self.entries();
        let (stored_at, lifetime, last_use) = entries
            .by_key
            .get(key)
            .map(|entry| (entry.stored_at, entry.lifetime, entry.last_use))?;
        let age = now.saturating_duration_since(stored_at);
        if age >= lifetime {
            entries.remove(key);
            return None;
        }
        let used = entries.next_use();
        entries.by_use.remove(&last_use);
        entries.by_use.insert(used, key.clone());
        let entry = entries.by_key.get_mut(key)?;
        entry.last_use = used;
        Some((entry.body.clone(), age))
    }

    /// Keeps `body` for `lifetime`, dropping the least recently used entries until it fits.
    pub(crate) fn put(&self, key: CacheKey, body: Bytes, lifetime: Duration) {
        let stored_at = (self.clock)();
        let mut entries = self.entries();
        entries.remove(&key);
        if body.len() > self.capacity {
            return;
        }
        while entries.size + body.len() > self.capacity {
            entries.evict_least_recently_used();
        }
        let last_use = entries.next_use();
        entries.size += body.len();
        entries.by_use.insert(last_use, key.clone());
        entries.by_key.insert(
            key,
            Entry {
                body,
                stored_at,
                lifetime,
                last_use,
            },
        );
    }

    /// Drops every entry of `viewer`.
    pub(crate) fn forget(&self, viewer: &str) {
        let mut entries = self.entries();
        let keys: Vec<_> = entries
            .by_key
            .keys()
            .filter(|key| key.viewer == viewer)
            .cloned()
            .collect();
        for key in keys {
            entries.remove(&key);
        }
    }

    /// The bytes of the bodies kept now.
    #[must_use]
    pub fn size(&self) -> usize {
        self.entries().size
    }
}
