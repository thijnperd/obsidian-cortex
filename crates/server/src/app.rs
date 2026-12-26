//! HTTP layer: a local-first vault server.
//!
//! Security posture:
//! - binds to loopback unless the operator opts into a wider bind;
//! - mutations need a custom header (defeats simple-form CSRF) and a
//!   same-origin `Origin` check;
//! - every note id is validated by `cortex_core::store` (no traversal, no
//!   symlinks, size caps);
//! - strict CSP, no inline script, no CORS, no directory listing.
//!
//! Multiple vaults can be open at once. Each one owns its snapshot and its own
//! watcher; `?vault=<id>` selects one, and the last opened is the default.

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::Context;
use axum::body::Bytes;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Query, State};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::{watch, RwLock};

use cortex_core::dates;
use cortex_core::demo::{self, DemoSize};
use cortex_core::graph::GraphData;
use cortex_core::layout::LayoutOptions;
use cortex_core::registry::{self, Registry};
use cortex_core::search::{Hit, SearchIndex};
use cortex_core::store::{self, MAX_NOTE_BYTES, MAX_PDF_BYTES};
use cortex_core::synthesis::{self, Evidence, Template, MAX_EVIDENCE};
use cortex_core::vault::{fingerprint_of, ScanOptions};
use cortex_core::Vault;

use crate::assets;
use crate::desktop;
use crate::{instance, mcp_setup, update, version};

const MAX_BODY: usize = MAX_PDF_BYTES as usize + 128 * 1024;
const MAX_MARKS_BYTES: usize = 2 * 1024 * 1024;
/// Stat-only check. Cheap enough to feel instant without an OS watcher crate,
/// and it behaves the same on network shares and every platform.
const WATCH_INTERVAL: Duration = Duration::from_millis(400);
const EVENT_WAIT: Duration = Duration::from_secs(25);
/// A release check reaches GitHub; once every half hour is plenty.
const UPDATE_TTL: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Clone)]
pub struct Config {
    /// Vaults named on the command line. Empty means "use the remembered one".
    pub roots: Vec<PathBuf>,
    pub title: Option<String>,
    pub read_only: bool,
    pub allow_any_origin: bool,
    pub allow_framing: bool,
    /// Open the UI in the default browser once the listener is up.
    pub open_browser: bool,
    /// Prefer a chromeless Chromium window over a browser tab.
    pub app_window: bool,
    pub bind: String,
    pub port: u16,
    /// Take the next free port when `port` is busy instead of failing.
    pub port_fallback: bool,
    /// Disable outbound network calls such as release update checks.
    pub offline: bool,
    /// Accepted by `POST /api/stop`, from loopback only.
    pub stop_token: String,
}

#[derive(Clone)]
pub struct AppState {
    config: Config,
    vaults: Arc<RwLock<Vec<Arc<VaultHandle>>>>,
    registry: Arc<RwLock<Registry>>,
    active: Arc<RwLock<Option<String>>>,
    revision: watch::Sender<u64>,
    last_write: Arc<RwLock<Instant>>,
    update: Arc<RwLock<Option<(Instant, update::Check)>>>,
    stop: Option<watch::Sender<bool>>,
}

pub struct VaultHandle {
    id: String,
    root: PathBuf,
    name: String,
    snapshot: RwLock<Arc<Snapshot>>,
    alive: AtomicBool,
}

impl VaultHandle {
    async fn current(&self) -> Arc<Snapshot> {
        self.snapshot.read().await.clone()
    }
}

pub struct Snapshot {
    vault: Vault,
    search: SearchIndex,
    backlinks: Vec<Vec<(usize, u32)>>,
    neighbours: Vec<Vec<usize>>,
    graph_json: String,
    positions: HashMap<String, [f32; 3]>,
    version: String,
}

#[derive(Serialize)]
struct VersionInfo {
    version: String,
    notes: usize,
    live: bool,
}

#[derive(Serialize)]
struct VaultSummary {
    id: String,
    name: String,
    path: String,
    notes: Option<usize>,
    loaded: bool,
    active: bool,
    missing: bool,
    /// True when the folder carries an `.obsidian/` directory: it can be opened
    /// as-is, and Cortex writes plain Markdown that Obsidian will pick up.
    obsidian: bool,
    /// AI clients may operate this vault: the MCP switch, kept in the registry.
    agents: bool,
}

#[derive(Serialize)]
struct VaultList {
    vaults: Vec<VaultSummary>,
    active: Option<String>,
    read_only: bool,
}

#[derive(Deserialize)]
struct VaultQuery {
    vault: Option<String>,
}

#[derive(Deserialize)]
struct AgentsRequest {
    id: String,
    enabled: bool,
}

#[derive(Deserialize)]
struct RevealRequest {
    vault: Option<String>,
    /// A note id to highlight, or nothing for the vault folder itself.
    note: Option<String>,
}

#[derive(Deserialize)]
struct NoteQuery {
    id: String,
    vault: Option<String>,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    limit: Option<usize>,
    vault: Option<String>,
}

#[derive(Deserialize)]
struct EventsQuery {
    vault: Option<String>,
    since: Option<String>,
}

#[derive(Deserialize)]
struct AddVaultRequest {
    path: String,
}

#[derive(Deserialize)]
struct ForgetVaultRequest {
    id: String,
}

#[derive(Deserialize)]
struct SaveRequest {
    id: Option<String>,
    title: Option<String>,
    content: String,
    /// Optional folder for a new note; ignored when `id` is present.
    folder: Option<String>,
}

#[derive(Deserialize)]
struct PdfMarksRequest {
    vault: Option<String>,
    id: String,
    #[serde(default)]
    marks: Vec<serde_json::Value>,
    pages: Option<u32>,
}

#[derive(Serialize)]
struct SaveResponse {
    id: String,
    version: String,
}

#[derive(Serialize)]
struct DailyResponse {
    id: String,
    created: bool,
    version: String,
}

#[derive(Deserialize)]
struct SynthesizeRequest {
    title: String,
    template: String,
    notes: Vec<String>,
    vault: Option<String>,
}

#[derive(Serialize)]
struct NoteDetail {
    id: String,
    title: String,
    folder: String,
    created: String,
    words: usize,
    tags: Vec<String>,
    kind: Option<String>,
    status: Option<String>,
    confidence: Option<u8>,
    review_on: Option<String>,
    supersedes: Option<NoteRef>,
    evidence: Vec<NoteRef>,
    markdown: String,
    /// Full file (frontmatter included) for the editor. Live mode only.
    raw: Option<String>,
    backlinks: Vec<NoteRef>,
    mentions: Vec<NoteRef>,
    related: Vec<NoteRef>,
}

#[derive(Serialize)]
struct NoteRef {
    id: String,
    title: String,
    folder: String,
    weight: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    snippet: Option<String>,
}

/// Builds the app, the remembered vault (if any) and one watcher per vault.
pub async fn serve(config: Config) -> anyhow::Result<()> {
    serve_with(config, None, None).await
}

/// The same server, with a ready signal for the app and a shutdown channel for
/// the stop route. `serve` is the console path: Ctrl+C, and no discovery file.
pub async fn serve_with(
    config: Config,
    ready: Option<tokio::sync::oneshot::Sender<u16>>,
    stop: Option<watch::Sender<bool>>,
) -> anyhow::Result<()> {
    let mut registry = Registry::load();
    let mut wanted: Vec<(PathBuf, String)> = Vec::new();

    for (index, root) in config.roots.iter().enumerate() {
        let canonical = std::fs::canonicalize(root)
            .with_context(|| format!("vault not found: {}", root.display()))?;
        if !canonical.is_dir() {
            anyhow::bail!("vault path is not a directory: {}", canonical.display());
        }
        registry.add(&canonical);
        let name = if index == 0 {
            config
                .title
                .clone()
                .unwrap_or_else(|| registry::name_for(&canonical))
        } else {
            registry::name_for(&canonical)
        };
        wanted.push((canonical, name));
    }

    if wanted.is_empty() {
        // No path on the command line: reopen whatever was open last.
        let remembered = registry
            .active
            .clone()
            .or_else(|| registry.recent().first().map(|entry| entry.path.clone()));
        if let Some(path) = remembered.filter(|path| path.is_dir()) {
            let name = registry
                .active
                .as_ref()
                .filter(|active| **active == path)
                .and_then(|_| config.title.clone())
                .unwrap_or_else(|| registry::name_for(&path));
            wanted.push((path, name));
        }
    }

    let (revision, _) = watch::channel(0u64);
    let mut handles: Vec<Arc<VaultHandle>> = Vec::new();
    for (root, name) in &wanted {
        match open_vault(root, name, None).await {
            Ok(snapshot) => {
                println!(
                    "[cortex] indexed {} notes, {} links from {}",
                    snapshot.vault.notes.len(),
                    snapshot.vault.edges.len(),
                    root.display()
                );
                handles.push(Arc::new(VaultHandle {
                    id: vault_id(root),
                    root: root.clone(),
                    name: name.clone(),
                    snapshot: RwLock::new(Arc::new(snapshot)),
                    alive: AtomicBool::new(true),
                }));
            }
            Err(error) => eprintln!("[cortex] could not open {}: {error}", root.display()),
        }
    }

    let active = handles.first().map(|handle| handle.id.clone());
    registry.active = handles
        .first()
        .map(|handle| handle.root.clone())
        .or(registry.active);
    if registry.save().is_err() {
        eprintln!("[cortex] warning: could not save the vault list");
    }

    let listener = bind_with_fallback(&config).await?;
    let address = listener.local_addr()?;
    if address.port() != config.port {
        println!(
            "[cortex] port {} is busy — listening on {}",
            config.port,
            address.port()
        );
    }
    println!("[cortex] listening on http://{address}");
    if !address.ip().is_loopback() {
        println!("[cortex] note: bound beyond loopback; ensure the network is trusted");
    }

    let state = AppState {
        config: Config {
            port: address.port(),
            ..config.clone()
        },
        vaults: Arc::new(RwLock::new(handles.clone())),
        registry: Arc::new(RwLock::new(registry)),
        active: Arc::new(RwLock::new(active)),
        revision,
        last_write: Arc::new(RwLock::new(Instant::now() - Duration::from_secs(60))),
        update: Arc::new(RwLock::new(None)),
        stop: stop.clone(),
    };
    for handle in &handles {
        tokio::spawn(watch(handle.clone(), state.revision.clone()));
    }

    let csp = if config.allow_framing {
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors *"
    } else {
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
    };
    let csp = HeaderValue::from_str(csp)
        .unwrap_or_else(|_| HeaderValue::from_static("default-src 'none'"));

    let app = Router::new()
        .route("/api/vaults", get(api_vaults).post(api_add_vault))
        .route("/api/tutorial", post(api_tutorial_vault))
        .route("/api/vaults/forget", post(api_forget_vault))
        .route("/api/vaults/agents", post(api_vault_agents))
        .route("/api/reveal", post(api_reveal))
        .route("/api/about", get(api_about))
        .route("/api/update", get(api_update).post(api_download_update))
        .route("/api/pick-folder", post(api_pick_folder))
        .route("/api/mcp/status", get(api_mcp_status))
        .route("/api/mcp/test", post(api_mcp_test))
        .route("/api/stop", post(api_stop))
        .route("/api/events", get(api_events))
        .route("/api/graph", get(api_graph))
        .route("/api/daily", post(api_daily))
        .route("/api/note", get(api_note).post(api_save).delete(api_delete))
        .route("/api/pdf", get(api_pdf).post(api_pdf_import))
        .route(
            "/api/pdf/marks",
            get(api_pdf_marks).post(api_pdf_marks_save),
        )
        .route("/api/search", get(api_search))
        .route("/api/version", get(api_version))
        .route("/api/synthesize", post(api_synthesize))
        .route("/api/health", get(api_health))
        .fallback(static_asset)
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn(move |request, next| {
            security_headers(csp.clone(), request, next)
        }))
        .with_state(state.clone());

    if let Some(ready) = ready {
        let _ = ready.send(address.port());
    }
    if config.open_browser {
        let url = if address.ip().is_unspecified() {
            format!("http://127.0.0.1:{}", address.port())
        } else {
            format!("http://{address}")
        };
        if config.app_window {
            desktop::open_window(&url, 1440, 900);
        } else {
            desktop::open_url(&url);
        }
    }

    let shutdown = async move {
        match stop {
            Some(sender) => {
                let mut receiver = sender.subscribe();
                let _ = receiver.changed().await;
            }
            None => {
                let _ = tokio::signal::ctrl_c().await;
            }
        }
        println!("[cortex] shutting down");
    };
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await?;
    Ok(())
}

/// Bind `port`, or the next free one when the app asked for a fallback. A raw
/// `os error 10048` is never the user's problem: the message names the fix.
async fn bind_with_fallback(config: &Config) -> anyhow::Result<tokio::net::TcpListener> {
    let ip: std::net::IpAddr = config
        .bind
        .parse()
        .map_err(|_| anyhow::anyhow!("invalid bind address: {}", config.bind))?;
    let first = config.port;
    let mut candidates = vec![first];
    if config.port_fallback {
        candidates.extend(
            (first.saturating_add(1)..=first.saturating_add(20)).filter(|port| *port != first),
        );
        candidates.push(0);
    }
    let mut last = None;
    for port in candidates {
        match tokio::net::TcpListener::bind(SocketAddr::new(ip, port)).await {
            Ok(listener) => return Ok(listener),
            Err(error) => last = Some(error),
        }
    }
    let error = last.unwrap_or_else(|| std::io::Error::other("no port available"));
    anyhow::bail!(
        "could not listen on {}:{} — {} (is Cortex already running? try `cortex stop`, or pass --port)",
        config.bind,
        first,
        error
    )
}

/// Stable id for a vault path: FNV-1a, so the UI can bookmark one without
/// exposing the filesystem path as a key.
fn vault_id(root: &Path) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in root.to_string_lossy().as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn build_snapshot(
    root: &Path,
    title: &str,
    previous: Option<&Snapshot>,
) -> anyhow::Result<Snapshot> {
    let vault = Vault::load_with(
        root,
        title,
        ScanOptions::default(),
        previous.map(|snapshot| &snapshot.vault),
    )?;
    let graph = GraphData::build_with_positions(
        &vault,
        "live",
        &LayoutOptions::default(),
        previous.map(|snapshot| &snapshot.positions),
    );
    let positions = graph
        .nodes
        .iter()
        .map(|node| (node.id.clone(), [node.x, node.y, node.z]))
        .collect();
    // The snapshot is immutable. Build both directions once per scan, not
    // each time the reader follows a link. Reciprocal links count only once.
    let mut neighbours = vec![Vec::new(); vault.notes.len()];
    for edge in &vault.edges {
        neighbours[edge.from].push(edge.to);
        neighbours[edge.to].push(edge.from);
    }
    for list in &mut neighbours {
        list.sort_unstable();
        list.dedup();
    }
    Ok(Snapshot {
        neighbours,
        backlinks: vault.backlinks(),
        version: vault.fingerprint().to_string(),
        graph_json: graph.to_json(),
        positions,
        search: SearchIndex::build(&vault),
        vault,
    })
}

async fn open_vault(
    root: &Path,
    title: &str,
    previous: Option<Arc<Snapshot>>,
) -> anyhow::Result<Snapshot> {
    let root = root.to_path_buf();
    let title = title.to_string();
    tokio::task::spawn_blocking(move || {
        build_snapshot(&root, &title, previous.as_deref()).context("index failed")
    })
    .await?
}

async fn rebuild(handle: &Arc<VaultHandle>) -> anyhow::Result<String> {
    let previous = handle.current().await;
    let root = handle.root.clone();
    let title = handle.name.clone();
    let built = open_vault(&root, &title, Some(previous)).await?;
    let version = built.version.clone();
    *handle.snapshot.write().await = Arc::new(built);
    Ok(version)
}

async fn watch(handle: Arc<VaultHandle>, revision: watch::Sender<u64>) {
    loop {
        tokio::time::sleep(WATCH_INTERVAL).await;
        if !handle.alive.load(Ordering::Relaxed) {
            break;
        }
        let root = handle.root.clone();
        let fingerprint =
            tokio::task::spawn_blocking(move || fingerprint_of(&root, ScanOptions::default()))
                .await;
        let Ok(Ok(fingerprint)) = fingerprint else {
            continue;
        };
        let current = handle.current().await;
        if current.version == fingerprint {
            continue;
        }
        match open_vault(&handle.root, &handle.name, Some(current)).await {
            Ok(snapshot) => {
                *handle.snapshot.write().await = Arc::new(snapshot);
                revision.send_modify(|value| *value = value.wrapping_add(1));
                println!("[cortex] {} changed — reindexed", handle.name);
            }
            Err(error) => eprintln!("[cortex] reindex failed for {}: {error}", handle.name),
        }
    }
}

async fn find_vault(state: &AppState, id: Option<&str>) -> Option<Arc<VaultHandle>> {
    let vaults = state.vaults.read().await.clone();
    if let Some(id) = id {
        return vaults.iter().find(|handle| handle.id == id).cloned();
    }
    let active = state.active.read().await.clone();
    if let Some(active) = active {
        if let Some(handle) = vaults.iter().find(|handle| handle.id == active) {
            return Some(handle.clone());
        }
    }
    vaults.first().cloned()
}

/// Best-effort hand-off to the desktop's file manager. The note id is
/// validated exactly like a write, so a request cannot turn into "open any path
/// on this machine".
async fn api_reveal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RevealRequest>,
) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, payload.vault.as_deref()).await else {
        return bad_request("no vault is open");
    };
    match desktop::reveal_target(&handle.root, payload.note.as_deref()) {
        Ok((path, select)) => {
            if desktop::reveal(&path, select) {
                json_response(StatusCode::OK, r#"{"opened":true}"#.to_string())
            } else {
                json_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    r#"{"error":"no file manager could be started","code":"no_opener"}"#
                        .to_string(),
                )
            }
        }
        Err(error) => bad_request(&error.to_string()),
    }
}

/// The MCP switch. A separate route from a note write: it changes Cortex's own
/// settings, not the vault, so `--read-only` does not block it.
async fn api_vault_agents(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<AgentsRequest>,
) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let root = {
        let registry = state.registry.read().await;
        registry
            .vaults
            .iter()
            .find(|entry| vault_id(&entry.path) == payload.id)
            .map(|entry| entry.path.clone())
    };
    let Some(root) = root else {
        return bad_request("unknown vault");
    };
    let applied = {
        let mut registry = state.registry.write().await;
        let applied = registry.set_agents(&root, payload.enabled);
        if applied && registry.save().is_err() {
            eprintln!("[cortex] warning: could not save the agent switch");
        }
        applied
    };
    if !applied {
        return bad_request("unknown vault");
    }
    println!(
        "[cortex] agent access {} for {}",
        if payload.enabled { "on" } else { "off" },
        registry::name_for(&root)
    );
    json_response(
        StatusCode::OK,
        json!({"id": payload.id, "agents": payload.enabled}).to_string(),
    )
}

async fn api_vaults(State(state): State<AppState>) -> Response {
    let handles = state.vaults.read().await.clone();
    let registry = state.registry.read().await.clone();
    let active = state.active.read().await.clone();

    let mut vaults = Vec::new();
    for entry in registry.recent() {
        let handle = handles.iter().find(|handle| handle.root == entry.path);
        let notes = match handle {
            Some(handle) => Some(handle.current().await.vault.notes.len()),
            None => None,
        };
        let id = handle
            .map(|handle| handle.id.clone())
            .unwrap_or_else(|| vault_id(&entry.path));
        vaults.push(VaultSummary {
            active: active.as_deref() == Some(id.as_str()),
            id,
            name: entry.name.clone(),
            path: entry.path.display().to_string(),
            notes,
            loaded: handle.is_some(),
            missing: !entry.path.is_dir(),
            obsidian: entry.path.join(".obsidian").is_dir(),
            agents: entry.agents,
        });
    }
    // A vault opened by flag but missing from the registry should still appear.
    for handle in &handles {
        if vaults.iter().any(|vault| vault.id == handle.id) {
            continue;
        }
        vaults.push(VaultSummary {
            id: handle.id.clone(),
            name: handle.name.clone(),
            path: handle.root.display().to_string(),
            notes: Some(handle.current().await.vault.notes.len()),
            loaded: true,
            active: active.as_deref() == Some(handle.id.as_str()),
            missing: false,
            obsidian: handle.root.join(".obsidian").is_dir(),
            agents: registry
                .get(&handle.root)
                .map(|entry| entry.agents)
                .unwrap_or(true),
        });
    }

    json_response(
        StatusCode::OK,
        serde_json::to_string(&VaultList {
            vaults,
            active,
            read_only: state.config.read_only,
        })
        .unwrap_or_default(),
    )
}

struct RegisteredVault {
    id: String,
    name: String,
    path: String,
    notes: usize,
}

/// Adds a folder to the registry and (if needed) opens it. Used by both the
/// folder picker and the guided tour, so the two paths cannot drift.
async fn register_vault(state: &AppState, path: PathBuf) -> Result<RegisteredVault, Box<Response>> {
    let root = match std::fs::canonicalize(&path) {
        Ok(root) => root,
        Err(_) => return Err(Box::new(bad_request("that folder does not exist"))),
    };
    if !root.is_dir() {
        return Err(Box::new(bad_request("that path is not a folder")));
    }

    let id = vault_id(&root);
    let existing = state
        .vaults
        .read()
        .await
        .iter()
        .find(|handle| handle.id == id)
        .cloned();
    let name = {
        let mut registry = state.registry.write().await;
        let entry = registry.add(&root);
        if registry.save().is_err() {
            eprintln!("[cortex] warning: could not save the vault list");
        }
        entry.name
    };
    *state.active.write().await = Some(id.clone());

    if let Some(handle) = existing {
        return Ok(RegisteredVault {
            id,
            name: handle.name.clone(),
            path: handle.root.display().to_string(),
            notes: handle.current().await.vault.notes.len(),
        });
    }

    let snapshot = match open_vault(&root, &name, None).await {
        Ok(snapshot) => snapshot,
        Err(error) => {
            eprintln!("[cortex] could not open {}: {error}", root.display());
            return Err(Box::new(bad_request("Cortex could not read that folder")));
        }
    };
    let notes = snapshot.vault.notes.len();
    let handle = Arc::new(VaultHandle {
        id: id.clone(),
        root,
        name,
        snapshot: RwLock::new(Arc::new(snapshot)),
        alive: AtomicBool::new(true),
    });
    state.vaults.write().await.push(handle.clone());
    tokio::spawn(watch(handle.clone(), state.revision.clone()));
    println!("[cortex] opened {} ({notes} notes)", handle.root.display());

    Ok(RegisteredVault {
        id,
        name: handle.name.clone(),
        path: handle.root.display().to_string(),
        notes,
    })
}

async fn api_add_vault(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<AddVaultRequest>,
) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let Some(path) = registry::expand(&payload.path) else {
        return bad_request("enter a folder path");
    };
    match register_vault(&state, path).await {
        Ok(vault) => json_response(
            StatusCode::OK,
            serde_json::json!({
                "id": vault.id,
                "name": vault.name,
                "path": vault.path,
                "notes": vault.notes,
            })
            .to_string(),
        ),
        Err(response) => *response,
    }
}

/// The guided tour needs a complete example even when the user's vault is not
/// there yet. This generates the small demo inside Cortex's config directory;
/// it never writes into the vault the user is currently reading.
async fn api_tutorial_vault(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    if state.config.read_only {
        return forbidden();
    }
    let Some(config) = instance::config_dir() else {
        return json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            r#"{"error":"Cortex could not find its config folder","code":"no_config"}"#.to_string(),
        );
    };
    let root = config.join("Cortex Tour");
    let created = !root.join(".cortex-demo").exists();
    if created {
        let seed_root = root.clone();
        let seeded = tokio::task::spawn_blocking(move || {
            demo::seed_with(&seed_root, false, DemoSize::Small)
        })
        .await;
        match seeded {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => {
                return bad_request(&format!("could not create the tour demo: {error}"));
            }
            Err(_) => return bad_request("the tour demo task stopped unexpectedly"),
        }
    }

    match register_vault(&state, root).await {
        Ok(vault) => json_response(
            StatusCode::OK,
            serde_json::json!({
                "id": vault.id,
                "name": vault.name,
                "path": vault.path,
                "notes": vault.notes,
                "created": created,
            })
            .to_string(),
        ),
        Err(response) => *response,
    }
}

async fn api_forget_vault(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ForgetVaultRequest>,
) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let mut vaults = state.vaults.write().await;
    if let Some(position) = vaults.iter().position(|handle| handle.id == payload.id) {
        let handle = vaults.remove(position);
        handle.alive.store(false, Ordering::Relaxed);
        let mut registry = state.registry.write().await;
        registry.remove(&handle.root);
        if registry.save().is_err() {
            eprintln!("[cortex] warning: could not save the vault list");
        }
    }
    let remaining = vaults.first().map(|handle| handle.id.clone());
    drop(vaults);
    *state.active.write().await = remaining;
    json_response(StatusCode::OK, r#"{"ok":true}"#.to_string())
}

async fn api_events(State(state): State<AppState>, Query(query): Query<EventsQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let mut receiver = state.revision.subscribe();
    let current = handle.current().await;
    if query.since.as_deref() != Some(current.version.as_str()) {
        return events_response(&handle, &current);
    }
    // Long poll: the connection parks here until something in this vault (or
    // any other) changes, then the client asks for the new graph.
    let _ = tokio::time::timeout(EVENT_WAIT, receiver.changed()).await;
    let latest = handle.current().await;
    events_response(&handle, &latest)
}

fn events_response(handle: &VaultHandle, snapshot: &Snapshot) -> Response {
    json_response(
        StatusCode::OK,
        serde_json::json!({
            "vault": handle.id,
            "version": snapshot.version,
            "notes": snapshot.vault.notes.len(),
            "links": snapshot.vault.edges.len(),
        })
        .to_string(),
    )
}

fn no_vault() -> Response {
    json_response(
        StatusCode::NOT_FOUND,
        r#"{"error":"no vault is open","code":"no_vault"}"#.to_string(),
    )
}

fn json_response(status: StatusCode, body: String) -> Response {
    let mut response = (status, body).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn bad_request(message: &str) -> Response {
    json_response(
        StatusCode::BAD_REQUEST,
        serde_json::json!({ "error": message, "code": "invalid_request" }).to_string(),
    )
}

fn error_response(error: cortex_core::Error) -> Response {
    let status = match error.code() {
        "invalid_path" => StatusCode::BAD_REQUEST,
        "too_large" => StatusCode::PAYLOAD_TOO_LARGE,
        "not_found" => StatusCode::NOT_FOUND,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    let body =
        serde_json::json!({ "error": error.public_message(), "code": error.code() }).to_string();
    json_response(status, body)
}

#[derive(Serialize)]
struct AboutInfo {
    version: &'static str,
    build: &'static str,
    port: u16,
    pid: u32,
    config: Option<String>,
    log: Option<String>,
    releases: &'static str,
    read_only: bool,
    offline: bool,
}

async fn api_about(State(state): State<AppState>) -> Response {
    let info = AboutInfo {
        version: version::VERSION,
        build: version::build(),
        port: state.config.port,
        pid: std::process::id(),
        config: instance::config_dir().map(|path| path.display().to_string()),
        log: instance::log_path().map(|path| path.display().to_string()),
        releases: version::RELEASES_URL,
        read_only: state.config.read_only,
        offline: state.config.offline,
    };
    json_response(
        StatusCode::OK,
        serde_json::to_string(&info).unwrap_or_default(),
    )
}

#[derive(Deserialize)]
struct UpdateQuery {
    #[serde(default)]
    refresh: bool,
}

async fn api_update(State(state): State<AppState>, Query(query): Query<UpdateQuery>) -> Response {
    if state.config.offline {
        return json_response(
            StatusCode::OK,
            serde_json::to_string(&update::Check::disabled()).unwrap_or_default(),
        );
    }
    if let Some((checked, info)) = state.update.read().await.clone() {
        if !query.refresh && checked.elapsed() < UPDATE_TTL {
            return json_response(
                StatusCode::OK,
                serde_json::to_string(&info).unwrap_or_default(),
            );
        }
    }
    // curl is blocking; GitHub must never stall the app's own event loop.
    let info = tokio::task::spawn_blocking(update::check)
        .await
        .unwrap_or_else(|_| update::Check::failed("The update check stopped unexpectedly"));
    *state.update.write().await = Some((Instant::now(), info.clone()));
    json_response(
        StatusCode::OK,
        serde_json::to_string(&info).unwrap_or_default(),
    )
}

async fn api_download_update(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: String,
) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    if state.config.offline {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({
                "error": "Offline mode is enabled; updates cannot be downloaded",
                "code": "offline"
            })
            .to_string(),
        );
    }
    #[derive(Deserialize)]
    struct Request {
        version: String,
        install: bool,
    }
    let Ok(request) = serde_json::from_str::<Request>(&body) else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({"error":"Choose a release first"}).to_string(),
        );
    };
    let result =
        tokio::task::spawn_blocking(move || update::download(&request.version, request.install))
            .await;
    match result {
        Ok(Ok(message)) => json_response(
            StatusCode::OK,
            json!({ "ok": true, "message": message }).to_string(),
        ),
        Ok(Err(message)) => json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": message, "code": "update_failed" }).to_string(),
        ),
        Err(_) => json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "The update stopped unexpectedly", "code": "update_failed" })
                .to_string(),
        ),
    }
}

async fn api_pick_folder(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let picked = desktop::pick_folder()
        .await
        .map(|path| path.display().to_string());
    json_response(StatusCode::OK, json!({ "path": picked }).to_string())
}

async fn api_mcp_status(State(state): State<AppState>) -> Response {
    let Some(handle) = find_vault(&state, None).await else {
        return no_vault();
    };
    let agents = state
        .registry
        .read()
        .await
        .agents(&handle.root)
        .unwrap_or(false);
    let body = json!({
        "vault": handle.id,
        "name": handle.name,
        "agents": agents,
        "binary": mcp_setup::binary().display().to_string(),
        "snippet": serde_json::to_string_pretty(&mcp_setup::snippet(&handle.root)).unwrap_or_default(),
        "clients": mcp_setup::status(&handle.root),
    });
    json_response(StatusCode::OK, body.to_string())
}

/// The test the client will run: start `cortex mcp`, initialize, list tools.
async fn api_mcp_test(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(rejection) = begin_admin(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, None).await else {
        return no_vault();
    };
    let root = handle.root.clone();
    let result = tokio::task::spawn_blocking(move || mcp_setup::handshake(&root)).await;
    let body = match result {
        Ok(Ok(handshake)) => json!({
            "ok": true,
            "server": handshake.server,
            "tools": handshake.tools.len(),
            "names": handshake.tools,
        }),
        Ok(Err(message)) => json!({ "ok": false, "error": message }),
        Err(_) => json!({ "ok": false, "error": "the handshake test crashed" }),
    };
    json_response(StatusCode::OK, body.to_string())
}

async fn api_stop(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !peer.ip().is_loopback() {
        return forbidden();
    }
    let token = headers
        .get("x-cortex-stop")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if token.is_empty() || token != state.config.stop_token {
        return forbidden();
    }
    let requested = state
        .stop
        .as_ref()
        .map(|sender| sender.send(true).is_ok())
        .unwrap_or(false);
    if !requested {
        return json_response(
            StatusCode::CONFLICT,
            r#"{"error":"this instance was started in the foreground; press Ctrl+C","code":"not_stoppable"}"#
                .to_string(),
        );
    }
    println!("[cortex] stop requested");
    json_response(StatusCode::OK, r#"{"ok":true}"#.to_string())
}

async fn api_health() -> Response {
    json_response(
        StatusCode::OK,
        json!({
            "ok": true,
            "app": "cortex",
            "version": version::VERSION,
            "build": version::build(),
        })
        .to_string(),
    )
}

async fn api_graph(State(state): State<AppState>, Query(query): Query<VaultQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let mut response = json_response(StatusCode::OK, snapshot.graph_json.clone());
    if let Ok(value) = HeaderValue::from_str(&snapshot.version) {
        response.headers_mut().insert("x-cortex-version", value);
    }
    response
}

async fn api_version(State(state): State<AppState>, Query(query): Query<VaultQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let info = VersionInfo {
        version: snapshot.version.clone(),
        notes: snapshot.vault.notes.len(),
        live: true,
    };
    json_response(
        StatusCode::OK,
        serde_json::to_string(&info).unwrap_or_default(),
    )
}

async fn api_search(State(state): State<AppState>, Query(query): Query<SearchQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let limit = query.limit.unwrap_or(24).clamp(1, 50);
    let hits: Vec<Hit> = snapshot.search.search(&query.q, limit);
    json_response(
        StatusCode::OK,
        serde_json::to_string(&hits).unwrap_or_default(),
    )
}

async fn api_note(State(state): State<AppState>, Query(query): Query<NoteQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let Some(index) = snapshot.vault.index_of(&query.id) else {
        return error_response(cortex_core::Error::NotFound);
    };
    let note = &snapshot.vault.notes[index];

    let backlinks = snapshot.backlinks[index]
        .iter()
        .copied()
        .take(24)
        .map(|(source, weight)| {
            let src_note = &snapshot.vault.notes[source];
            NoteRef {
                id: src_note.id.clone(),
                title: src_note.title.clone(),
                folder: src_note.folder.clone(),
                weight,
                snippet: mention_snippet(&src_note.body, &note.title, &src_note.excerpt),
            }
        })
        .collect::<Vec<_>>();

    let mentions = snapshot
        .vault
        .unlinked_mentions(index, &note.title, 12)
        .into_iter()
        .map(|source| {
            let src_note = &snapshot.vault.notes[source];
            NoteRef {
                id: src_note.id.clone(),
                title: src_note.title.clone(),
                folder: src_note.folder.clone(),
                weight: 0,
                snippet: mention_snippet(&src_note.body, &note.title, &src_note.excerpt),
            }
        })
        .collect::<Vec<_>>();

    let related = related_notes(&snapshot, index, 8);

    let mut seen = HashSet::new();
    let evidence = note
        .links
        .iter()
        .filter_map(|link| snapshot.vault.resolve(&link.target))
        .filter(|target| *target != index)
        .filter(|target| seen.insert(*target))
        .take(24)
        .map(|target| {
            let tgt_note = &snapshot.vault.notes[target];
            NoteRef {
                id: tgt_note.id.clone(),
                title: tgt_note.title.clone(),
                folder: tgt_note.folder.clone(),
                weight: 0,
                snippet: Some(tgt_note.excerpt.clone()),
            }
        })
        .collect::<Vec<_>>();
    let supersedes = note
        .supersedes
        .as_deref()
        .and_then(|target| snapshot.vault.resolve(target))
        .filter(|target| *target != index)
        .map(|target| NoteRef {
            id: snapshot.vault.notes[target].id.clone(),
            title: snapshot.vault.notes[target].title.clone(),
            folder: snapshot.vault.notes[target].folder.clone(),
            weight: 0,
            snippet: None,
        });

    // Read the raw file for editing so frontmatter survives a save. PDF notes
    // are binary sources, not editable Markdown.
    let raw = if note.kind.as_deref() == Some("pdf") {
        None
    } else {
        let root = handle.root.clone();
        let note_id = note.id.clone();
        tokio::task::spawn_blocking(move || store::read_note(&root, &note_id))
            .await
            .ok()
            .and_then(|result| result.ok())
    };

    let detail = NoteDetail {
        id: note.id.clone(),
        title: note.title.clone(),
        folder: note.folder.clone(),
        created: note.created.clone(),
        words: note.words,
        tags: note.tags.clone(),
        kind: note.kind.clone(),
        status: note.status.clone(),
        confidence: note.confidence,
        review_on: note.review_on.clone(),
        supersedes,
        evidence,
        markdown: note.body.clone(),
        raw,
        backlinks,
        mentions,
        related,
    };
    json_response(
        StatusCode::OK,
        serde_json::to_string(&detail).unwrap_or_default(),
    )
}

fn related_notes(snapshot: &Snapshot, target: usize, limit: usize) -> Vec<NoteRef> {
    let vault = &snapshot.vault;
    let neighbours = &snapshot.neighbours;
    let base = &neighbours[target];
    // Only two-hop candidates have a nonzero Jaccard similarity. Each
    // distinct path via a shared neighbour contributes one to the numerator.
    let mut shared = HashMap::new();
    for &via in base {
        for &candidate in &neighbours[via] {
            if candidate != target {
                *shared.entry(candidate).or_insert(0usize) += 1;
            }
        }
    }
    let mut scored: Vec<_> = shared
        .into_iter()
        .map(|(candidate, count)| {
            let union = base.len() + neighbours[candidate].len() - count;
            (candidate, count as f32 / union as f32)
        })
        .collect();
    scored.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.0.cmp(&b.0))
    });
    scored
        .into_iter()
        .take(limit)
        .map(|(index, _)| NoteRef {
            id: vault.notes[index].id.clone(),
            title: vault.notes[index].title.clone(),
            folder: vault.notes[index].folder.clone(),
            weight: 0,
            snippet: Some(vault.notes[index].excerpt.clone()),
        })
        .collect()
}

fn mention_snippet(body: &str, needle: &str, fallback: &str) -> Option<String> {
    let lower_needle = needle.to_lowercase();
    if !lower_needle.is_empty() {
        for line in body.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if trimmed.to_lowercase().contains(&lower_needle) {
                let clean: String = trimmed.chars().take(160).collect();
                return Some(clean);
            }
        }
    }
    if fallback.is_empty() {
        None
    } else {
        Some(fallback.to_string())
    }
}

fn has_write_header(headers: &HeaderMap) -> bool {
    headers
        .get("x-cortex")
        .and_then(|value| value.to_str().ok())
        == Some("write")
}

/// CSRF defence in depth: a browser always sends `Origin` for cross-site POSTs,
/// so the host must match exactly. Suffix matching would accept look-alikes.
fn same_origin(state: &AppState, headers: &HeaderMap) -> bool {
    if state.config.allow_any_origin {
        return true;
    }
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let origin_host = origin
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(origin)
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("");
    let host_name = host.split(':').next().unwrap_or("");
    origin_host.eq_ignore_ascii_case(host_name)
}

fn forbidden() -> Response {
    json_response(
        StatusCode::FORBIDDEN,
        r#"{"error":"writes are disabled","code":"forbidden"}"#.to_string(),
    )
}

/// Note writes: read-only mode, CSRF header, origin and a ~20/s brake.
async fn begin_write(state: &AppState, headers: &HeaderMap) -> Option<Response> {
    if state.config.read_only || !has_write_header(headers) || !same_origin(state, headers) {
        return Some(forbidden());
    }
    throttle(state).await
}

/// Vault management: still needs the header and origin, but opening a folder is
/// not a note write, so `--read-only` does not block it.
async fn begin_admin(state: &AppState, headers: &HeaderMap) -> Option<Response> {
    if !has_write_header(headers) || !same_origin(state, headers) {
        return Some(forbidden());
    }
    throttle(state).await
}

async fn throttle(state: &AppState) -> Option<Response> {
    let mut last = state.last_write.write().await;
    if last.elapsed() < Duration::from_millis(50) {
        return Some(json_response(
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"error":"slow down","code":"rate_limited"}"#.to_string(),
        ));
    }
    *last = Instant::now();
    None
}

/// Opens today's note, creating a plain-Markdown page in `Journal/` once.
async fn api_daily(
    State(state): State<AppState>,
    Query(query): Query<VaultQuery>,
    headers: HeaderMap,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let day = dates::iso_date(dates::today_days());
    let id = format!("Journal/{day}");
    let snapshot = handle.current().await;
    let exists = snapshot.vault.index_of(&id).is_some()
        || store::note_path(&handle.root, &id)
            .map(|path| path.exists())
            .unwrap_or(false);
    if exists {
        let body = DailyResponse {
            id,
            created: false,
            version: snapshot.version.clone(),
        };
        return json_response(
            StatusCode::OK,
            serde_json::to_string(&body).unwrap_or_default(),
        );
    }

    let content = format!(
        "---\ndate: {day}\ntype: journal\ntags: [journal]\n---\n\n# {day}\n\n## Notes\n\n## Decisions\n\n## Tomorrow\n"
    );
    let root = handle.root.clone();
    let write_id = id.clone();
    let write =
        tokio::task::spawn_blocking(move || store::write_note(&root, &write_id, &content)).await;
    match write {
        Ok(Ok(_)) => {}
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("write task failed".into())),
    }

    match rebuild(&handle).await {
        Ok(version) => {
            let body = DailyResponse {
                id,
                created: true,
                version,
            };
            json_response(
                StatusCode::OK,
                serde_json::to_string(&body).unwrap_or_default(),
            )
        }
        Err(_) => error_response(cortex_core::Error::Vault("reindex failed".into())),
    }
}

async fn api_save(
    State(state): State<AppState>,
    Query(query): Query<VaultQuery>,
    headers: HeaderMap,
    Json(payload): Json<SaveRequest>,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };

    if payload.content.len() as u64 > MAX_NOTE_BYTES {
        return error_response(cortex_core::Error::TooLarge {
            limit: MAX_NOTE_BYTES,
        });
    }

    let SaveRequest {
        id,
        title,
        content,
        folder,
    } = payload;
    let root = handle.root.clone();
    let write = tokio::task::spawn_blocking(move || -> cortex_core::Result<String> {
        let id = match id.as_deref().map(str::trim).filter(|id| !id.is_empty()) {
            // Existing note: reuse its id. `write_note` validates it again.
            Some(existing) => store::strip_md(existing).to_string(),
            None => {
                let title = title.as_deref().unwrap_or("").trim();
                if title.is_empty() {
                    return Err(cortex_core::Error::InvalidPath("title required".into()));
                }
                let slug = store::slugify(title);
                let folder = folder
                    .as_deref()
                    .map(str::trim)
                    .map(|value| value.trim_matches('/'))
                    .filter(|value| !value.is_empty());
                let base = match folder {
                    Some(folder) => {
                        // Validate the folder before unique_id loops over candidates.
                        store::note_path(&root, &format!("{folder}/placeholder"))?;
                        format!("{folder}/{slug}")
                    }
                    None => slug,
                };
                store::unique_id(&root, &base)
            }
        };
        store::write_note(&root, &id, &content)?;
        Ok(store::strip_md(&id).to_string())
    })
    .await;

    let id = match write {
        Ok(Ok(id)) => id,
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("write task failed".into())),
    };

    match rebuild(&handle).await {
        Ok(version) => json_response(
            StatusCode::OK,
            serde_json::to_string(&SaveResponse { id, version }).unwrap_or_default(),
        ),
        Err(_) => error_response(cortex_core::Error::Vault("reindex failed".into())),
    }
}

async fn api_delete(
    State(state): State<AppState>,
    Query(query): Query<NoteQuery>,
    headers: HeaderMap,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let Some(index) = snapshot.vault.index_of(&query.id) else {
        return error_response(cortex_core::Error::NotFound);
    };
    let id = snapshot.vault.notes[index].id.clone();
    drop(snapshot);
    let root = handle.root.clone();
    let write_id = id.clone();
    let write = tokio::task::spawn_blocking(move || -> cortex_core::Result<()> {
        store::delete_note(&root, &write_id)?;
        if write_id.to_ascii_lowercase().ends_with(".pdf") {
            let _ = store::remove_pdf_marks(&root, &write_id);
        }
        Ok(())
    })
    .await;
    match write {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("delete task failed".into())),
    }

    match rebuild(&handle).await {
        Ok(version) => json_response(
            StatusCode::OK,
            json!({ "ok": true, "id": id, "version": version }).to_string(),
        ),
        Err(_) => error_response(cortex_core::Error::Vault("reindex failed".into())),
    }
}

async fn api_pdf(State(state): State<AppState>, Query(query): Query<NoteQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let Some(index) = snapshot.vault.index_of(&query.id) else {
        return error_response(cortex_core::Error::NotFound);
    };
    let note = &snapshot.vault.notes[index];
    if note.kind.as_deref() != Some("pdf") {
        return error_response(cortex_core::Error::NotFound);
    }
    let root = handle.root.clone();
    let id = note.id.clone();
    drop(snapshot);
    let read = tokio::task::spawn_blocking(move || store::read_pdf(&root, &id)).await;
    match read {
        Ok(Ok(bytes)) => {
            let mut response = bytes.into_response();
            response.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/pdf"),
            );
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Ok(Err(error)) => error_response(error),
        Err(_) => error_response(cortex_core::Error::Vault("read task failed".into())),
    }
}

async fn api_pdf_import(
    State(state): State<AppState>,
    Query(query): Query<VaultQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let Some(raw_name) = header_text(&headers, "x-cortex-filename") else {
        return bad_request("file name required");
    };
    if raw_name.is_empty()
        || raw_name.chars().count() > 200
        || raw_name.chars().any(char::is_control)
    {
        return bad_request("invalid file name");
    }
    if !raw_name.to_ascii_lowercase().ends_with(".pdf") {
        return bad_request("only .pdf files can be imported as PDF sources");
    }
    let title = sanitize_pdf_title(&raw_name[..raw_name.len() - 4]);
    let folder = match header_text(&headers, "x-cortex-folder")
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        None => "Books".to_string(),
        Some(raw) => match sanitize_pdf_folder(raw) {
            Some(folder) => folder,
            None => return bad_request("invalid folder"),
        },
    };
    if body.len() as u64 > MAX_PDF_BYTES {
        return error_response(cortex_core::Error::TooLarge {
            limit: MAX_PDF_BYTES,
        });
    }
    if !body.starts_with(b"%PDF-") {
        return bad_request("file is not a PDF");
    }

    let base = format!("{folder}/{title}");
    let root = handle.root.clone();
    let folder_out = folder.clone();
    let title_out = title.clone();
    let write = tokio::task::spawn_blocking(move || -> cortex_core::Result<String> {
        let id = store::unique_pdf_id(&root, &base);
        store::write_pdf(&root, &id, &body)?;
        Ok(id)
    })
    .await;
    let id = match write {
        Ok(Ok(id)) => id,
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("write task failed".into())),
    };
    match rebuild(&handle).await {
        Ok(version) => json_response(
            StatusCode::OK,
            json!({
                "id": id,
                "title": title_out,
                "folder": folder_out,
                "version": version,
            })
            .to_string(),
        ),
        Err(_) => error_response(cortex_core::Error::Vault("reindex failed".into())),
    }
}

async fn api_pdf_marks(State(state): State<AppState>, Query(query): Query<NoteQuery>) -> Response {
    let Some(handle) = find_vault(&state, query.vault.as_deref()).await else {
        return no_vault();
    };
    let snapshot = handle.current().await;
    let Some(index) = snapshot.vault.index_of(&query.id) else {
        return error_response(cortex_core::Error::NotFound);
    };
    let note = &snapshot.vault.notes[index];
    if note.kind.as_deref() != Some("pdf") {
        return error_response(cortex_core::Error::NotFound);
    }
    let id = note.id.clone();
    let root = handle.root.clone();
    drop(snapshot);
    let read = tokio::task::spawn_blocking(move || store::read_pdf_marks(&root)).await;
    let existing = match read {
        Ok(Ok(value)) => value,
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("read task failed".into())),
    };
    let value: serde_json::Value = existing
        .as_deref()
        .and_then(|text| serde_json::from_str(text).ok())
        .unwrap_or_else(|| json!({}));
    let entry = value.get("files").and_then(|files| files.get(&id));
    let pages = entry
        .and_then(|entry| entry.get("pages"))
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let marks = entry
        .and_then(|entry| entry.get("marks"))
        .cloned()
        .unwrap_or_else(|| json!([]));
    json_response(
        StatusCode::OK,
        json!({ "pages": pages, "marks": marks }).to_string(),
    )
}

async fn api_pdf_marks_save(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<PdfMarksRequest>,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(handle) = find_vault(&state, payload.vault.as_deref()).await else {
        return no_vault();
    };
    let id = payload.id.trim().to_string();
    if id.is_empty() || id.chars().count() > 400 {
        return bad_request("invalid PDF id");
    }
    if payload.marks.len() > 500 {
        return bad_request("too many marks on one PDF");
    }
    let snapshot = handle.current().await;
    let Some(index) = snapshot.vault.index_of(&id) else {
        return error_response(cortex_core::Error::NotFound);
    };
    let note = &snapshot.vault.notes[index];
    if note.kind.as_deref() != Some("pdf") {
        return error_response(cortex_core::Error::NotFound);
    }
    let canonical_id = note.id.clone();
    drop(snapshot);
    let root = handle.root.clone();
    let marks = payload.marks;
    let pages = payload.pages;
    let write = tokio::task::spawn_blocking(move || -> cortex_core::Result<()> {
        let existing = store::read_pdf_marks(&root)?;
        let mut value: serde_json::Value = existing
            .as_deref()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
            .filter(|value: &serde_json::Value| value.is_object())
            .unwrap_or_else(|| json!({ "version": 1, "files": {} }));
        let object = value.as_object_mut().ok_or_else(|| {
            cortex_core::Error::InvalidPath("marks store is not an object".into())
        })?;
        object.insert("version".into(), json!(1));
        let files = object
            .entry("files".to_string())
            .or_insert_with(|| json!({}));
        if !files.is_object() {
            *files = json!({});
        }
        if let Some(files) = files.as_object_mut() {
            files.insert(canonical_id, json!({ "pages": pages, "marks": marks }));
        }
        let text = value.to_string();
        if text.len() > MAX_MARKS_BYTES {
            return Err(cortex_core::Error::TooLarge {
                limit: MAX_MARKS_BYTES as u64,
            });
        }
        store::write_pdf_marks(&root, &text)
    })
    .await;
    match write {
        Ok(Ok(())) => json_response(StatusCode::OK, r#"{"ok":true}"#.to_string()),
        Ok(Err(error)) => error_response(error),
        Err(_) => error_response(cortex_core::Error::Vault("write task failed".into())),
    }
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = raw.get(index + 1..index + 3)?;
            let value = u8::from_str_radix(hex, 16).ok()?;
            if value == 0 {
                return None;
            }
            out.push(value);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn header_text(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .and_then(percent_decode)
}

fn sanitize_pdf_label(raw: &str, limit: usize) -> String {
    let mut out = String::new();
    let mut pending_space = false;
    for ch in raw.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            pending_space = true;
            continue;
        }
        if ch.is_whitespace() {
            pending_space = true;
            continue;
        }
        if pending_space && !out.is_empty() {
            out.push(' ');
        }
        pending_space = false;
        out.push(ch);
        if out.chars().count() >= limit {
            break;
        }
    }
    out.trim().to_string()
}

fn sanitize_pdf_title(stem: &str) -> String {
    let clean = sanitize_pdf_label(stem, 100);
    let trimmed = clean.trim_matches(|ch: char| ch == '.' || ch.is_whitespace());
    if trimmed.is_empty() {
        "document".to_string()
    } else {
        trimmed.to_string()
    }
}

fn sanitize_pdf_folder(raw: &str) -> Option<String> {
    let raw = raw.trim().trim_matches('/');
    if raw.is_empty() || raw.contains('\\') || raw.contains('\0') {
        return None;
    }
    let mut segments = Vec::new();
    for segment in raw.split('/') {
        let trimmed = segment.trim();
        if trimmed.is_empty() || trimmed.starts_with('.') || trimmed.chars().any(char::is_control) {
            return None;
        }
        let clean = sanitize_pdf_label(trimmed, 120);
        if clean.is_empty() || clean.starts_with('.') {
            return None;
        }
        segments.push(clean);
        if segments.len() > 8 {
            return None;
        }
    }
    Some(segments.join("/"))
}

async fn api_synthesize(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SynthesizeRequest>,
) -> Response {
    if let Some(rejection) = begin_write(&state, &headers).await {
        return rejection;
    }
    let Some(template) = Template::parse(&payload.template) else {
        return bad_request("template must be research or idea");
    };
    let title = payload.title.trim();
    let length = title.chars().count();
    if !(3..=120).contains(&length) || title.chars().any(char::is_control) {
        return bad_request("title must be 3-120 printable characters");
    }
    if payload.notes.len() < 2 {
        return bad_request("collect at least two notes first");
    }
    if payload.notes.len() > MAX_EVIDENCE {
        return bad_request("too many notes in one synthesis");
    }
    let Some(handle) = find_vault(&state, payload.vault.as_deref()).await else {
        return no_vault();
    };

    let snapshot = handle.current().await;
    let mut seen = HashSet::new();
    let mut evidence = Vec::new();
    for id in &payload.notes {
        let Some(index) = snapshot.vault.index_of(store::strip_md(id)) else {
            return bad_request("one of the selected notes no longer exists");
        };
        if !seen.insert(index) {
            continue;
        }
        let note = &snapshot.vault.notes[index];
        let links = note
            .links
            .iter()
            .map(|link| {
                snapshot
                    .vault
                    .resolve(&link.target)
                    .map(|target| snapshot.vault.notes[target].title.clone())
                    .unwrap_or_else(|| link.target.clone())
            })
            .collect();
        evidence.push(Evidence {
            title: note.title.clone(),
            folder: note.folder.clone(),
            excerpt: note.excerpt.clone(),
            created: note.created.clone(),
            tags: note.tags.clone(),
            body: note.body.clone(),
            links,
        });
    }
    if evidence.len() < 2 {
        return bad_request("collect at least two different notes first");
    }

    let markdown = synthesis::build(template, title, &evidence);
    let root = handle.root.clone();
    let title = title.to_string();
    let write = tokio::task::spawn_blocking(move || -> cortex_core::Result<String> {
        let base = format!("Synthesis/{}", store::slugify(&title));
        let id = store::unique_id(&root, &base);
        store::write_note(&root, &id, &markdown)?;
        Ok(store::strip_md(&id).to_string())
    })
    .await;

    let id = match write {
        Ok(Ok(id)) => id,
        Ok(Err(error)) => return error_response(error),
        Err(_) => return error_response(cortex_core::Error::Vault("write task failed".into())),
    };

    match rebuild(&handle).await {
        Ok(version) => json_response(
            StatusCode::OK,
            serde_json::to_string(&SaveResponse { id, version }).unwrap_or_default(),
        ),
        Err(_) => error_response(cortex_core::Error::Vault("reindex failed".into())),
    }
}

async fn static_asset(State(_state): State<AppState>, uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    let Some((bytes, mime)) = assets::get(path) else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let mut response = bytes.into_response();
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    response
}

async fn security_headers(
    csp: HeaderValue,
    request: axum::extract::Request,
    next: Next,
) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, csp);
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_connections_deduplicate_reciprocal_links_and_refresh() {
        let dir = tempfile::tempdir().unwrap();
        let write = |name, text| std::fs::write(dir.path().join(name), text).unwrap();
        write("Start.md", "[[Hub]] [[Other]]");
        write("Hub.md", "[[Start]] [[Alpha]] [[Beta]]");
        write("Other.md", "[[Beta]]");
        write("Alpha.md", "[[Hub]]");
        write("Beta.md", "");
        write("Isolated.md", "Start");
        let first = build_snapshot(dir.path(), "test", None).unwrap();
        let index = first.vault.index_of("Start").unwrap();
        assert_eq!(first.backlinks[index].len(), 1);
        let related = related_notes(&first, index, 8);
        assert_eq!(
            related.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(),
            ["Beta", "Alpha"]
        );
        assert_eq!(
            first.vault.unlinked_mentions(index, "Start", 12),
            [first.vault.index_of("Isolated").unwrap()]
        );

        write("Start.md", "No more links");
        write("Hub.md", "No more links");
        let next = build_snapshot(dir.path(), "test", Some(&first)).unwrap();
        let index = next.vault.index_of("Start").unwrap();
        assert!(next.backlinks[index].is_empty());
        assert!(related_notes(&next, index, 8).is_empty());
    }

    #[test]
    fn vault_ids_are_stable_and_distinct() {
        let a = vault_id(Path::new("/tmp/notes"));
        assert_eq!(a, vault_id(Path::new("/tmp/notes")));
        assert_ne!(a, vault_id(Path::new("/tmp/other")));
        assert_eq!(a.len(), 16);
    }

    #[test]
    fn decodes_upload_headers_and_sanitizes_pdf_names() {
        assert_eq!(
            percent_decode("Some%20Book.pdf").as_deref(),
            Some("Some Book.pdf")
        );
        assert_eq!(
            percent_decode("Books%2FReading").as_deref(),
            Some("Books/Reading")
        );
        assert_eq!(
            percent_decode("%E4%B8%AD%E6%96%87.pdf").as_deref(),
            Some("中文.pdf")
        );
        assert_eq!(percent_decode("bad%2"), None);
        assert_eq!(percent_decode("bad%00name").as_deref(), None);
        assert_eq!(
            sanitize_pdf_title("  Deep: Work / Rules?  "),
            "Deep Work Rules"
        );
        assert_eq!(sanitize_pdf_title("..."), "document");
        assert_eq!(
            sanitize_pdf_folder("Books/Reading").as_deref(),
            Some("Books/Reading")
        );
        assert_eq!(sanitize_pdf_folder("../Books"), None);
        assert_eq!(sanitize_pdf_folder("Books/.hidden"), None);
        assert_eq!(sanitize_pdf_folder("Books\\x"), None);
    }
}
