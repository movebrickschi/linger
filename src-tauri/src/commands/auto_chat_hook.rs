use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::AppHandle;

use super::Payload;

const LINGER_VERSION: &str = env!("CARGO_PKG_VERSION");
const LOCATE_SCRIPT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/resources/cursor-hooks/cursor-locate.ps1"
));
const PATCH_SCRIPT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/resources/cursor-hooks/cursor-patch.ps1"
));
const DEFAULT_AUTO_CHAT_PORT: u16 = 36199;

static AUTO_CHAT_PORT: AtomicU16 = AtomicU16::new(DEFAULT_AUTO_CHAT_PORT);
static AUTO_CHAT_CONFIRM_FALLBACK_SECONDS: AtomicU64 = AtomicU64::new(0);

/// 默认（无显式 workbenchPath）补丁状态的记忆化缓存。
///
/// 未缓存时每查一次状态都要拉起两个 powershell.exe（cursor-locate 定位 Cursor，
/// cursor-patch status 读补丁标记），本机实测一轮 **≈5 秒**；而 check_mcp_installed /
/// check_mcp_session_patch_installed / auto_chat_hook_status / diagnose_mcp_bridge
/// 都会走到这里，前端在窗口被交互时每 10 秒刷一次、三路并发。原先按 10 秒 TTL 命中，
/// TTL 与轮询间隔相等 ⇒ 几乎每次都重算，标题栏「补丁」芯片一半时间都在 loading。
///
/// 现在按 **workbench 文件指纹**（路径 + 长度 + mtime，`fs::metadata` 微秒级）命中：
/// 文件没变就永远用缓存，装/卸补丁、Cursor 升级、别的工具改写它才重算。只有「没找到
/// workbench」这种结果还按短 TTL 重试——Cursor 可能稍后才装上/起来。
///
/// 指纹是一组而不是一个：Cursor 3.18.9 起有两份 bundle（经典窗口的 `workbench.desktop.main.js`
/// 与 glass 窗口的 `workbench.glass.main.js`），任一份变了都要重算。空组 = 没找到 workbench。
struct HookStatusCache {
    computed_at: Instant,
    fingerprints: Vec<WorkbenchFingerprint>,
    status: Value,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct WorkbenchFingerprint {
    path: PathBuf,
    len: u64,
    modified: Option<std::time::SystemTime>,
}

/// 一份要打补丁的 workbench bundle。
///
/// 2026-09-07 踩过的坑：补丁只认 desktop 那份，装得完整、校验值也对，但用户开的是 glass 窗口
///（Cursor 3 新界面，`workbench.js` 按窗口配置 `glass === true` 改加载 `workbench.glass.main.js`），
/// 于是心跳、hook、MCP 身份盖章、对话流全部缺席，状态却报「已安装」。两份都装才算装好。
#[derive(Clone, Debug, PartialEq, Eq)]
struct WorkbenchTarget {
    /// `desktop` / `glass`；随 `cursor-patch.ps1` 的 `workbenchKind` 与 locate 的键名走。
    kind: &'static str,
    path: String,
}

impl WorkbenchTarget {
    fn label(&self) -> &'static str {
        kind_label(self.kind)
    }
}

/// 给用户看的 bundle 名字。
fn kind_label(kind: &str) -> &'static str {
    match kind {
        "glass" => "glass（Cursor 3 新界面窗口）",
        _ => "desktop（经典窗口）",
    }
}

/// locate 结果里存在的 bundle，desktop 在前。老版本 Cursor 没有 glass 文件 → 只有一份，行为与从前一致。
fn workbench_targets(locate: &Value) -> Vec<WorkbenchTarget> {
    [
        ("desktop", "workbenchMainJsPath"),
        ("glass", "workbenchGlassJsPath"),
    ]
    .into_iter()
    .filter_map(|(kind, key)| {
        let path = locate.get(key)?.as_str()?.trim();
        (!path.is_empty()).then(|| WorkbenchTarget {
            kind,
            path: path.to_string(),
        })
    })
    .collect()
}

static HOOK_STATUS_CACHE: Mutex<Option<HookStatusCache>> = Mutex::new(None);
/// 计算互斥：并发的三路轮询只跑一份 PowerShell，其余等着拿同一个结果。
static HOOK_STATUS_COMPUTE: Mutex<()> = Mutex::new(());
/// 「没找到 workbench」这种结果的重试间隔。
const HOOK_STATUS_MISSING_TTL: Duration = Duration::from_secs(10);

pub fn linger_hook_get_status_legacy(payload: Payload) -> Result<Value, String> {
    let status = hook_status_cached(payload.as_ref())?;
    Ok(map_legacy_hook_status(&status))
}

/// payload 里显式指定的 workbenchPath（诊断特定路径时用），没有则返回 None。
fn payload_workbench_path(payload: Option<&Value>) -> Option<&str> {
    payload
        .and_then(|value| value.get("workbenchPath"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
}

fn fingerprint_of(path: &Path) -> Option<WorkbenchFingerprint> {
    let meta = fs::metadata(path).ok()?;
    Some(WorkbenchFingerprint {
        path: path.to_path_buf(),
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

/// 一组指纹此刻是否都还对得上（任一文件变了 / 不在了就是对不上）。
fn fingerprints_unchanged(fingerprints: &[WorkbenchFingerprint]) -> bool {
    fingerprints
        .iter()
        .all(|fp| fingerprint_of(&fp.path).as_ref() == Some(fp))
}

/// 缓存里的结果还能不能用：有指纹的看文件是否都原样，没指纹的（没找到 workbench）看 TTL。
fn fresh_cached_status(cache: &Mutex<Option<HookStatusCache>>) -> Option<Value> {
    let guard = cache.lock().ok()?;
    let entry = guard.as_ref()?;
    if entry.fingerprints.is_empty() {
        (entry.computed_at.elapsed() < HOOK_STATUS_MISSING_TTL).then(|| entry.status.clone())
    } else {
        fingerprints_unchanged(&entry.fingerprints).then(|| entry.status.clone())
    }
}

/// 状态里每一份 bundle 的路径：新形状读 `targets[].path`，没有 `targets` 的（测试夹具 / 老形状）退回顶层 `workbenchPath`。
fn status_workbench_paths(status: &Value) -> Vec<PathBuf> {
    let from_targets: Vec<PathBuf> = status
        .get("targets")
        .and_then(Value::as_array)
        .map(|targets| {
            targets
                .iter()
                .filter_map(|t| t.get("path").and_then(Value::as_str))
                .filter(|p| !p.trim().is_empty())
                .map(PathBuf::from)
                .collect()
        })
        .unwrap_or_default();
    if !from_targets.is_empty() {
        return from_targets;
    }
    status
        .get("workbenchPath")
        .and_then(Value::as_str)
        .filter(|p| !p.trim().is_empty())
        .map(|p| vec![PathBuf::from(p)])
        .unwrap_or_default()
}

/// 状态查询入口：默认路径走缓存，指定了 workbenchPath 的查询一律实查。
fn hook_status_cached(payload: Option<&Value>) -> Result<Value, String> {
    if payload_workbench_path(payload).is_some() {
        return hook_status(payload);
    }
    hook_status_cached_in(&HOOK_STATUS_CACHE, &HOOK_STATUS_COMPUTE, || {
        hook_status(None)
    })
}

/// 缓存与计算互斥都由参数传入，测试才能用自己的一份而不碰全局。
fn hook_status_cached_in(
    cache: &Mutex<Option<HookStatusCache>>,
    compute_lock: &Mutex<()>,
    compute: impl FnOnce() -> Result<Value, String>,
) -> Result<Value, String> {
    if let Some(status) = fresh_cached_status(cache) {
        return Ok(status);
    }
    // 中毒的锁照样用：里面只是个 ()，没有状态可坏。
    let _computing = compute_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // 双检：排队等锁的这段时间里，前一个持锁者多半已经算完并写回了。
    if let Some(status) = fresh_cached_status(cache) {
        return Ok(status);
    }
    let status = compute()?;
    let fingerprints: Vec<WorkbenchFingerprint> = status_workbench_paths(&status)
        .iter()
        .filter_map(|p| fingerprint_of(p))
        .collect();
    if let Ok(mut guard) = cache.lock() {
        *guard = Some(HookStatusCache {
            computed_at: Instant::now(),
            fingerprints,
            status: status.clone(),
        });
    }
    Ok(status)
}

/// 安装/卸载补丁后丢弃缓存，让下一次查询立刻反映真实状态。
fn invalidate_hook_status_cache() {
    if let Ok(mut guard) = HOOK_STATUS_CACHE.lock() {
        *guard = None;
    }
}

// ---------------------------------------------------------------------------
// workbench 被外部改写的观察者：补丁消失了就弹通知，而不是等用户自己发现芯片变红
// ---------------------------------------------------------------------------

/// 指纹变了之后要连续稳定多少拍才重算。安装器分多次写同一个文件，第一拍读到的可能是半成品；
/// 也给 Linger 自己的装卸留足时间跑到 `invalidate_hook_status_cache()`——那之后缓存为空、
/// 没有基线，用户自己点的卸载不会被当成「被覆盖」通知出来。
const WORKBENCH_CHANGE_STABLE_TICKS: u32 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WatchStep {
    Idle,
    Recompute,
}

/// 一组 bundle 的指纹（desktop + glass），整组一起比：任一份变了就是变了。
type Fingerprints = Vec<WorkbenchFingerprint>;

/// 纯判定，不碰文件不碰缓存，方便离线测。
#[derive(Default)]
struct WorkbenchWatch {
    /// 与基线不同的那组指纹，以及它连续被看到了几拍。
    pending: Option<(Fingerprints, u32)>,
}

impl WorkbenchWatch {
    /// `baseline` 是状态缓存算出来时的指纹，`current` 是这一拍读到的。任一为空（没算过 / 刚被
    /// 自己的装卸失效 / 某份文件暂时不在）都不动作：文件不在多半是安装器正在换文件，等它回来再看。
    fn observe(
        &mut self,
        baseline: Option<&Fingerprints>,
        current: Option<&Fingerprints>,
    ) -> WatchStep {
        let (Some(baseline), Some(current)) = (baseline, current) else {
            self.pending = None;
            return WatchStep::Idle;
        };
        if current == baseline {
            self.pending = None;
            return WatchStep::Idle;
        }
        let ticks = match &self.pending {
            Some((seen, ticks)) if seen == current => ticks + 1,
            _ => 1,
        };
        if ticks >= WORKBENCH_CHANGE_STABLE_TICKS {
            self.pending = None;
            return WatchStep::Recompute;
        }
        self.pending = Some((current.clone(), ticks));
        WatchStep::Idle
    }
}

/// 只有「装着 → 不在了」才值得打扰用户；装着→装着（别的工具在 Linger 之后跑了一遍）、
/// 不在→不在（早就知道）、不在→装着（用户刚装）都只记日志。
fn overwrite_notifies(installed_before: bool, installed_after: bool) -> bool {
    installed_before && !installed_after
}

static WORKBENCH_WATCH: Mutex<WorkbenchWatch> = Mutex::new(WorkbenchWatch { pending: None });
/// 重算在新线程做（PowerShell 2–5 s），期间 ticker 不再触发第二次。
static WORKBENCH_RECOMPUTE_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

/// 缓存里的基线：算状态时的那组指纹 + 当时是否已安装。没找到 workbench（空组）没有基线。
fn cached_baseline() -> Option<(Fingerprints, bool)> {
    let guard = HOOK_STATUS_CACHE.lock().ok()?;
    let entry = guard.as_ref()?;
    if entry.fingerprints.is_empty() {
        return None;
    }
    let installed = entry
        .status
        .get("installed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Some((entry.fingerprints.clone(), installed))
}

/// 这一拍每份文件的指纹；任一份读不到（安装器正在换文件）整组算「不在」。
fn current_fingerprints(baseline: &Fingerprints) -> Option<Fingerprints> {
    baseline.iter().map(|fp| fingerprint_of(&fp.path)).collect()
}

/// ticker 每拍调一次。热路径只有每份文件一次 `fs::metadata`；真要重算才起线程。
pub fn poll_workbench_change(app: &AppHandle) {
    if WORKBENCH_RECOMPUTE_IN_FLIGHT.load(Ordering::Acquire) {
        return;
    }
    let baseline = cached_baseline();
    let current = baseline
        .as_ref()
        .and_then(|(fingerprints, _)| current_fingerprints(fingerprints));
    let step = {
        let mut watch = WORKBENCH_WATCH
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        watch.observe(baseline.as_ref().map(|(fp, _)| fp), current.as_ref())
    };
    if step != WatchStep::Recompute {
        return;
    }
    let Some((fingerprints, installed_before)) = baseline else {
        return;
    };
    if WORKBENCH_RECOMPUTE_IN_FLIGHT.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("linger-workbench-watch".into())
        .spawn(move || {
            // 指纹已经对不上，这一调必然重算并把新结果写回缓存（新基线）。
            let installed_after = hook_status_cached(None)
                .map(|status| status.get("installed").and_then(Value::as_bool).unwrap_or(false))
                .unwrap_or(false);
            let path = fingerprints
                .iter()
                .map(|fp| fp.path.display().to_string())
                .collect::<Vec<_>>()
                .join(", ");
            eprintln!(
                "[patch] workbench changed externally: installed {installed_before} -> {installed_after} ({path})"
            );
            if overwrite_notifies(installed_before, installed_after) {
                crate::bridge::notify_system(
                    &app,
                    "Linger 补丁已被覆盖",
                    "Cursor 的 workbench 被外部改写（升级 / 重装 / 其它工具），Linger 补丁已不在。\
                     请在标题栏点「补丁」重装，然后完全退出并重启 Cursor。",
                );
            }
            WORKBENCH_RECOMPUTE_IN_FLIGHT.store(false, Ordering::Release);
        });
    if let Err(error) = spawned {
        WORKBENCH_RECOMPUTE_IN_FLIGHT.store(false, Ordering::Release);
        eprintln!("[patch] spawn workbench watch failed: {error}");
    }
}

fn map_legacy_hook_status(status: &Value) -> Value {
    let installed = status
        .get("installed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let needs_reinstall = status
        .get("needsReinstall")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let reason = status
        .get("reason")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let legacy_status = if installed {
        "installed"
    } else if needs_reinstall {
        "path_mismatch"
    } else if reason.contains("未找到") {
        "error"
    } else {
        "not_installed"
    };

    json!({
        "installed": installed,
        "status": legacy_status,
        "matchedBy": if installed { json!("linger_stamp") } else { Value::Null },
        "message": if reason.is_empty() { status.get("message").cloned().unwrap_or(Value::Null) } else { json!(reason) },
        "cursorPath": status.get("cursorExePath").cloned().unwrap_or(Value::Null),
        "workbenchPath": status.get("workbenchPath").cloned().unwrap_or(Value::Null),
        "manifestCursorPath": Value::Null,
        "manifestWorkbenchPath": Value::Null,
    })
}

#[tauri::command(async)]
pub fn auto_chat_hook_check(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_hook_check", &payload);
    auto_chat_hook_status(payload)
}

#[tauri::command(async)]
pub fn auto_chat_hook_status(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_hook_status", &payload);
    hook_status_cached(payload.as_ref())
}

#[tauri::command(async)]
pub fn auto_chat_hook_patch(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_hook_patch", &payload);
    run_patch_action("install", payload.as_ref())
}

#[tauri::command(async)]
pub fn auto_chat_hook_unpatch(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_hook_unpatch", &payload);
    run_patch_action("uninstall", payload.as_ref())
}

#[tauri::command(async)]
pub fn auto_chat_restart_cursor(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_restart_cursor", &payload);
    Ok(json!({
        "ok": true,
        "restarted": false,
        "message": "Linger 补丁已写入；请完全退出 Cursor 后重新打开，使 workbench 补丁生效。"
    }))
}

#[tauri::command(async)]
pub fn auto_chat_set_port(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_set_port", &payload);
    let port = payload
        .as_ref()
        .and_then(|value| value.get("port"))
        .and_then(Value::as_u64)
        .ok_or_else(|| "auto_chat_set_port missing numeric port".to_string())?;
    if port == 0 || port > u16::MAX as u64 {
        return Err(format!("invalid auto chat port: {port}"));
    }
    AUTO_CHAT_PORT.store(port as u16, Ordering::Relaxed);
    Ok(Value::from(port))
}

#[tauri::command(async)]
pub fn auto_chat_get_port(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_get_port", &payload);
    Ok(Value::from(AUTO_CHAT_PORT.load(Ordering::Relaxed)))
}

#[tauri::command(async)]
pub fn auto_chat_set_confirm_fallback_seconds(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_set_confirm_fallback_seconds", &payload);
    let seconds = payload
        .as_ref()
        .and_then(|value| value.get("seconds"))
        .and_then(Value::as_u64)
        .ok_or_else(|| {
            "auto_chat_set_confirm_fallback_seconds missing numeric seconds".to_string()
        })?;
    AUTO_CHAT_CONFIRM_FALLBACK_SECONDS.store(seconds, Ordering::Relaxed);
    Ok(Value::from(seconds))
}

#[tauri::command(async)]
pub fn auto_chat_get_confirm_fallback_seconds(payload: Payload) -> Result<Value, String> {
    super::log_call("auto_chat_get_confirm_fallback_seconds", &payload);
    Ok(Value::from(
        AUTO_CHAT_CONFIRM_FALLBACK_SECONDS.load(Ordering::Relaxed),
    ))
}

pub(super) fn is_hook_installed_for_default() -> bool {
    hook_status_cached(None)
        .map(|status| {
            status
                .get("installed")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .unwrap_or(false)
}

/// 对每一份 bundle 各跑一次脚本（desktop 先、glass 后）。任一份失败就整体失败：已经跑过的那份
/// 不回滚——两份互相独立，下一次状态查询会如实报出「哪一份没装」。
fn run_patch_script_on(
    action: &str,
    targets: &[WorkbenchTarget],
) -> Result<Vec<(&'static str, Value)>, String> {
    targets
        .iter()
        .map(|target| {
            run_patch_script(action, Path::new(&target.path))
                .map(|status| (target.kind, status))
                .map_err(|error| format!("{} bundle：{error}", target.label()))
        })
        .collect()
}

fn hook_status(payload: Option<&Value>) -> Result<Value, String> {
    let locate = locate_cursor(payload)?;
    let targets = workbench_targets(&locate);
    if targets.is_empty() {
        return Ok(status_without_workbench(locate));
    }
    let statuses = run_patch_script_on("status", &targets)?;
    Ok(map_status(&locate, &statuses))
}

fn run_patch_action(action: &str, payload: Option<&Value>) -> Result<Value, String> {
    let locate = locate_cursor(payload)?;
    let targets = workbench_targets(&locate);
    if targets.is_empty() {
        return Err("未找到 Cursor workbench（workbench.desktop.main.js / workbench.glass.main.js），无法安装会话补丁".to_string());
    }
    let statuses = run_patch_script_on(action, &targets)?;
    // 补丁状态刚被改写，缓存立即失效。
    invalidate_hook_status_cache();
    Ok(map_status(&locate, &statuses))
}

/// 探测 Cursor 可执行文件的位置，失败一律当「没找到」。
///
/// 定位这件事只该有一处实现：`cursor-locate.ps1` 已经覆盖了运行中进程、App Paths、
/// 卸载表、常见安装根与 `_\Cursor.exe` 嵌套布局这几种来源，路径族没有理由再写一套
/// 更弱的探测——两套探测给出不同答案时，用户看到的是「这里说找到了那里说没找到」。
pub(super) fn locate_cursor_exe() -> Option<String> {
    locate_cursor(None)
        .ok()?
        .get("cursorExePath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(str::to_string)
}

fn locate_cursor(payload: Option<&Value>) -> Result<Value, String> {
    if let Some(workbench_path) = payload
        .and_then(|value| value.get("workbenchPath"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    {
        let path = PathBuf::from(workbench_path);
        return Ok(json!({
            "cursorExePath": null,
            "cursorRoot": path.parent().and_then(Path::parent).and_then(Path::parent).and_then(Path::parent).and_then(Path::parent).map(path_string),
            "workbenchMainJsPath": path_string(&path),
            "workbenchMainJsSize": fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0),
            "workbenchMainJsSha256": null,
            "hasLegacyPeerStamp": file_contains(&path, crate::legacy_compat::COMPOSER_STAMP),
            "hasLingerStamp": file_contains(&path, "__lingerAutoChatComposer"),
            "lingerStampVersion": read_linger_stamp_version(&path),
            "mcpExtensionMainJsPath": null,
            "candidates": [],
        }));
    }

    #[cfg(target_os = "macos")]
    {
        return Ok(locate_cursor_macos());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let output = run_temp_script("cursor-locate", LOCATE_SCRIPT, &[])?;
        parse_json_output(&output)
    }
}

#[cfg(target_os = "macos")]
fn locate_cursor_macos() -> Value {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    for bundle in crate::host::macos_bundle_candidates(home.as_deref(), "Cursor.app") {
        if let Some(hit) = crate::host::mac_cursor_hit(&bundle, |path| path.is_file()) {
            return macos_locate_value(&hit);
        }
    }
    json!({
        "cursorExePath": null,
        "cursorRoot": null,
        "workbenchMainJsPath": null,
        "workbenchMainJsSize": 0,
        "workbenchMainJsSha256": null,
        "hasLegacyPeerStamp": false,
        "hasLingerStamp": false,
        "lingerStampVersion": null,
        "workbenchGlassJsPath": null,
        "workbenchGlassJsSize": 0,
        "hasLingerStampGlass": false,
        "lingerStampVersionGlass": null,
        "mcpExtensionMainJsPath": null,
        "candidates": [],
    })
}

#[cfg(target_os = "macos")]
fn macos_locate_value(hit: &crate::host::MacCursorHit) -> Value {
    let desktop = hit.desktop.as_deref();
    let glass = hit.glass.as_deref();
    json!({
        "cursorExePath": path_string(&hit.exe),
        "cursorRoot": path_string(&hit.bundle),
        "workbenchMainJsPath": desktop.map(path_string),
        "workbenchMainJsSize": desktop.and_then(|path| fs::metadata(path).ok()).map(|meta| meta.len()).unwrap_or(0),
        "workbenchMainJsSha256": null,
        "hasLegacyPeerStamp": desktop.is_some_and(|path| file_contains(path, crate::legacy_compat::COMPOSER_STAMP)),
        "hasLingerStamp": desktop.is_some_and(|path| file_contains(path, "__lingerAutoChatComposer")),
        "lingerStampVersion": desktop.and_then(read_linger_stamp_version),
        "workbenchGlassJsPath": glass.map(path_string),
        "workbenchGlassJsSize": glass.and_then(|path| fs::metadata(path).ok()).map(|meta| meta.len()).unwrap_or(0),
        "hasLingerStampGlass": glass.is_some_and(|path| file_contains(path, "__lingerAutoChatComposer")),
        "lingerStampVersionGlass": glass.and_then(read_linger_stamp_version),
        "mcpExtensionMainJsPath": null,
        "candidates": [path_string(&hit.exe)],
    })
}

fn run_patch_script(action: &str, workbench_path: &Path) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        return run_patch_script_macos(action, workbench_path);
    }
    #[cfg(not(target_os = "macos"))]
    {
    let args = vec![
        "-Action".to_string(),
        action.to_string(),
        "-WorkbenchPath".to_string(),
        path_string(workbench_path),
        "-LingerVersion".to_string(),
        LINGER_VERSION.to_string(),
    ];
    let output = run_temp_script("cursor-patch", PATCH_SCRIPT, &args)?;
    parse_json_output(&output)
    }
}

#[cfg(target_os = "macos")]
fn run_patch_script_macos(action: &str, workbench_path: &Path) -> Result<Value, String> {
    if action == "status" {
        let text = fs::read_to_string(workbench_path).unwrap_or_default();
        let marks = crate::host::workbench_marks(&text, LINGER_VERSION);
        return Ok(json!({
            "ok": true,
            "hasLingerPatch": marks.iife || marks.hook || marks.calltool || marks.agentcap,
            "hasLingerIifePatch": marks.iife,
            "hasLingerHookPatch": marks.hook,
            "lingerHookAnchor": marks.hook_anchor,
            "hasLingerCtPatch": marks.calltool,
            "hasLingerAgentcapPatch": marks.agentcap,
            "lingerCtSites": marks.ct_sites,
            "hasLegacyPeerStamp": marks.legacy_peer,
            "hasBackup": false,
            "workbenchSha256": Value::Null,
            "workbenchPath": path_string(workbench_path),
            "message": "Mac 上只读补丁标记。安装和卸载会改 workbench，再用本机临时签名让 Cursor 能打开。",
        }));
    }
    let pwsh = macos_pwsh().ok_or_else(|| {
        "Mac 上给 Cursor 打会话补丁需要 PowerShell（pwsh）。可以用 Homebrew 安装：brew install powershell。这次没有改 Cursor 的文件。".to_string()
    })?;
    let script_path = std::env::temp_dir().join(format!(
        "linger-cursor-patch-{}-{}.ps1",
        std::process::id(),
        crate::store::now_ms()
    ));
    fs::write(&script_path, PATCH_SCRIPT.replace("\r\n", "\n"))
        .map_err(|e| format!("写补丁脚本失败: {e}"))?;
    let output = std::process::Command::new(&pwsh)
        .arg("-NoLogo")
        .arg("-NoProfile")
        .arg("-File")
        .arg(&script_path)
        .arg("-Action")
        .arg(action)
        .arg("-WorkbenchPath")
        .arg(workbench_path)
        .arg("-LingerVersion")
        .arg(LINGER_VERSION)
        .output();
    let _ = fs::remove_file(&script_path);
    let output = output.map_err(|e| format!("运行 pwsh 失败: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        if let Ok(value) = parse_json_output(&stdout) {
            if let Some(error) = value.get("error").and_then(Value::as_str) {
                return Err(error.to_string());
            }
        }
        return Err(if stderr.is_empty() {
            let trimmed = stdout.trim();
            if trimmed.is_empty() {
                format!("pwsh 退出码 {}", output.status.code().unwrap_or(-1))
            } else {
                trimmed.to_string()
            }
        } else {
            stderr
        });
    }
    let mut value = parse_json_output(&stdout)?;
    if let Err(error) = resign_cursor_bundle(workbench_path) {
        return Err(format!(
            "补丁已经写入，但重新签名失败，Cursor 可能打不开。请从 cursor.com 重新安装。{error}"
        ));
    }
    let note = value.get("message").and_then(Value::as_str).map(|message| {
        format!(
            "{message} 官方签名已换成这台 Mac 的临时签名，Cursor 才能打开。若系统拦住，在访达里按住 Control 再点打开。要回到官方签名，请从 cursor.com 重新安装。"
        )
    });
    if let Some(note) = note {
        value["message"] = Value::String(note);
    }
    Ok(value)
}

#[cfg(target_os = "macos")]
fn macos_pwsh() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    for candidate in crate::host::pwsh_candidates(home.as_deref()) {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let candidate = dir.join("pwsh");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn resign_cursor_bundle(workbench_path: &Path) -> Result<(), String> {
    let Some(bundle) = crate::host::app_bundle_of(workbench_path) else {
        return Ok(());
    };
    let output = std::process::Command::new("codesign")
        .args(["--force", "--deep", "--sign", "-"])
        .arg(&bundle)
        .output()
        .map_err(|e| format!("codesign 启动失败: {e}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let detail = stderr.trim();
    if detail.is_empty() {
        Err(format!(
            "codesign 退出码 {}",
            output.status.code().unwrap_or(-1)
        ))
    } else {
        Err(detail.to_string())
    }
}

fn run_temp_script(label: &str, script: &str, script_args: &[String]) -> Result<String, String> {
    let path = std::env::temp_dir().join(format!(
        "linger-{label}-{}-{}.ps1",
        std::process::id(),
        crate::store::now_ms()
    ));
    fs::write(&path, script).map_err(|e| format!("write {}: {e}", path.display()))?;

    // 必须走 no_window_command：否则每次探测都会在用户桌面弹一个 PowerShell 黑窗。
    let mut command = super::no_window_command("powershell.exe");
    command
        .arg("-NoLogo")
        .arg("-NoProfile")
        .arg("-ExecutionPolicy")
        .arg("Bypass")
        .arg("-File")
        .arg(&path);
    for arg in script_args {
        command.arg(arg);
    }

    let output = command
        .output()
        .map_err(|e| format!("run PowerShell {label}: {e}"));
    let _ = fs::remove_file(&path);
    let output = output?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        if let Ok(value) = parse_json_output(&stdout) {
            if let Some(error) = value.get("error").and_then(Value::as_str) {
                return Err(error.to_string());
            }
        }
        return Err(if stderr.is_empty() {
            stdout.trim().to_string()
        } else {
            stderr
        });
    }
    Ok(stdout)
}

fn parse_json_output(output: &str) -> Result<Value, String> {
    let Some(line) = output
        .lines()
        .map(str::trim)
        .rev()
        .find(|line| line.starts_with('{') && line.ends_with('}'))
    else {
        return Err(format!("PowerShell did not return JSON: {}", output.trim()));
    };
    serde_json::from_str(line).map_err(|e| format!("parse PowerShell JSON: {e}; output={line}"))
}

fn status_without_workbench(locate: Value) -> Value {
    json!({
        "installed": false,
        "needsReinstall": false,
        "reason": "未找到 Cursor workbench（workbench.desktop.main.js / workbench.glass.main.js）；请确认 Cursor 已安装，或先启动 Cursor 后重试检测。",
        "currentVersion": LINGER_VERSION,
        "installedVersion": "",
        "workbenchPath": null,
        "glassWorkbenchPath": null,
        "targets": [],
        "cursorExePath": locate.get("cursorExePath").cloned().unwrap_or(Value::Null),
        "hasLegacyPeerStamp": locate.get("hasLegacyPeerStamp").and_then(Value::as_bool).unwrap_or(false),
        "hasLingerStamp": false,
        "hasLingerIifePatch": false,
        "hasLingerHookPatch": false,
        "hasLingerCtPatch": false,
        "hasLingerAgentcapPatch": false,
        "rawLocate": locate,
    })
}

/// 一份 bundle 的补丁状态：脚本 `status` 输出 + locate 里对应这一份的戳，折成判定用的几个布尔。
struct TargetStatus<'a> {
    kind: &'static str,
    path: String,
    raw: &'a Value,
    has_iife: bool,
    has_hook: bool,
    has_ct: bool,
    has_agentcap: bool,
    /// 文件里有没有任何 Linger 痕迹（脚本 `hasLingerPatch` 或 locate 的戳）。
    has_linger: bool,
}

impl<'a> TargetStatus<'a> {
    fn new(kind: &'static str, locate: &Value, raw: &'a Value) -> Self {
        let stamp_key = match kind {
            "glass" => "hasLingerStampGlass",
            _ => "hasLingerStamp",
        };
        let path_key = match kind {
            "glass" => "workbenchGlassJsPath",
            _ => "workbenchMainJsPath",
        };
        let path = raw
            .get("workbenchPath")
            .and_then(Value::as_str)
            .or_else(|| locate.get(path_key).and_then(Value::as_str))
            .unwrap_or("<unknown>")
            .to_string();
        Self {
            kind,
            path,
            raw,
            has_iife: bool_field(raw, "hasLingerIifePatch"),
            has_hook: bool_field(raw, "hasLingerHookPatch"),
            has_ct: bool_field(raw, "hasLingerCtPatch"),
            has_agentcap: bool_field(raw, "hasLingerAgentcapPatch"),
            has_linger: bool_field(raw, "hasLingerPatch") || bool_field(locate, stamp_key),
        }
    }

    /// agent-exec 探针是新版 Cursor 上会话身份绑定真正扛事的一级（composerId 形参常为空、
    /// toolCallId 反查已失效）。把它纳入 installed 判定，旧版补丁（没有探针、CT 只盖了
    /// 一条调用路径）会被判成 needsReinstall——那正是想要的：提示重装而不是装着装了。
    fn installed(&self) -> bool {
        self.has_iife && self.has_hook && self.has_ct && self.has_agentcap
    }

    fn label(&self) -> &'static str {
        kind_label(self.kind)
    }

    fn to_json(&self) -> Value {
        json!({
            "kind": self.kind,
            "path": self.path,
            "installed": self.installed(),
            "hasLingerStamp": self.has_linger,
            "hasLingerIifePatch": self.has_iife,
            "hasLingerHookPatch": self.has_hook,
            "hasLingerCtPatch": self.has_ct,
            "hasLingerAgentcapPatch": self.has_agentcap,
            "lingerHookAnchor": self.raw.get("lingerHookAnchor").cloned().unwrap_or(Value::Null),
            "lingerCtSites": self.raw.get("lingerCtSites").cloned().unwrap_or(Value::Null),
            "productChecksumMatches": self.raw.get("productChecksumMatches").cloned().unwrap_or(Value::Null),
            "hasBackup": bool_field(self.raw, "hasBackup"),
            "workbenchSha256": self.raw.get("workbenchSha256").cloned().unwrap_or(Value::Null),
            "message": self.raw.get("message").cloned().unwrap_or(Value::Null),
        })
    }
}

/// 把每份 bundle 的脚本输出聚合成一份状态。
///
/// - `installed`：**每一份**都四件齐才算装好——只装了 desktop 而用户开着 glass 窗口，对用户就是没装；
/// - 顶层四个 `hasLinger*Patch`：跨份取「与」，与 `installed` 口径一致（前端按它们画勾叉）；
/// - `workbenchPath` / `lingerCtSites` / `workbenchSha256` / `rawPatch` 仍是 desktop 那份（第一份），
///   前端 `SettingsModal` 在读，不改契约；`targets[]` 给每份的明细，`glassWorkbenchPath` 给 glass 的路径。
fn map_status(locate: &Value, statuses: &[(&'static str, Value)]) -> Value {
    let targets: Vec<TargetStatus<'_>> = statuses
        .iter()
        .map(|(kind, raw)| TargetStatus::new(kind, locate, raw))
        .collect();
    let installed = !targets.is_empty() && targets.iter().all(TargetStatus::installed);
    let any_linger = targets.iter().any(|t| t.has_linger);
    let needs_reinstall = !installed && any_linger;
    let primary = targets.first();
    let primary_raw = primary.map(|t| t.raw).unwrap_or(&Value::Null);
    let installed_version = locate
        .get("lingerStampVersion")
        .and_then(Value::as_str)
        .or_else(|| primary_raw.get("lingerVersion").and_then(Value::as_str))
        .unwrap_or("");

    let reason = if installed {
        if targets.len() > 1 {
            "Linger 会话补丁已安装（desktop + glass 两份 bundle）；如刚安装完成，请重启 Cursor 让补丁加载。".to_string()
        } else {
            "Linger 会话补丁已安装；如刚安装完成，请重启 Cursor 让补丁加载。".to_string()
        }
    } else {
        targets
            .iter()
            .filter(|t| !t.installed())
            .map(|t| missing_reason(t, targets.len() > 1))
            .collect::<Vec<_>>()
            .join("；")
    };
    let message = match targets.len() {
        0 | 1 => primary_raw.get("message").cloned().unwrap_or(Value::Null),
        _ => Value::String(
            targets
                .iter()
                .filter_map(|t| {
                    t.raw
                        .get("message")
                        .and_then(Value::as_str)
                        .map(|m| format!("[{}] {m}", t.kind))
                })
                .collect::<Vec<_>>()
                .join(" "),
        ),
    };
    let glass_path = targets
        .iter()
        .find(|t| t.kind == "glass")
        .map(|t| Value::String(t.path.clone()))
        .unwrap_or(Value::Null);

    json!({
        "installed": installed,
        "needsReinstall": needs_reinstall,
        "reason": reason,
        "currentVersion": LINGER_VERSION,
        "installedVersion": installed_version,
        "workbenchPath": primary.map(|t| Value::String(t.path.clone())).unwrap_or(Value::Null),
        "glassWorkbenchPath": glass_path,
        "targets": targets.iter().map(TargetStatus::to_json).collect::<Vec<_>>(),
        "cursorExePath": locate.get("cursorExePath").cloned().unwrap_or(Value::Null),
        "hasLegacyPeerStamp": bool_field(locate, "hasLegacyPeerStamp") || targets.iter().any(|t| bool_field(t.raw, "hasLegacyPeerStamp")),
        "hasLingerStamp": any_linger,
        "hasLingerIifePatch": !targets.is_empty() && targets.iter().all(|t| t.has_iife),
        "hasLingerHookPatch": !targets.is_empty() && targets.iter().all(|t| t.has_hook),
        "hasLingerCtPatch": !targets.is_empty() && targets.iter().all(|t| t.has_ct),
        "hasLingerAgentcapPatch": !targets.is_empty() && targets.iter().all(|t| t.has_agentcap),
        "lingerCtSites": primary_raw.get("lingerCtSites").cloned().unwrap_or(Value::Null),
        "hasBackup": bool_field(primary_raw, "hasBackup"),
        "workbenchSha256": primary_raw.get("workbenchSha256").cloned().unwrap_or(Value::Null),
        "message": message,
        "rawLocate": locate.clone(),
        "rawPatch": primary_raw.clone(),
    })
}

/// 一份没装好的 bundle 该怎么说。有两份时点名是哪一份，免得用户对着 desktop 的路径找 glass 的问题。
fn missing_reason(target: &TargetStatus<'_>, name_the_bundle: bool) -> String {
    let mut missing = Vec::new();
    if !target.has_iife {
        missing.push("末尾 IIFE");
    }
    if !target.has_hook {
        missing.push("独立 hook");
    }
    if !target.has_ct {
        missing.push("CallTool 注入");
    }
    if !target.has_agentcap {
        missing.push("agent-exec 探针");
    }
    let who = if name_the_bundle {
        format!("{} 的 bundle", target.label())
    } else {
        "当前 Cursor workbench".to_string()
    };
    if missing.len() == 4 {
        format!(
            "{who} 未检测到 Linger 会话补丁：{}；请重新安装补丁并完全重启 Cursor。",
            target.path
        )
    } else {
        format!(
            "{who} 上的 Linger 会话补丁不完整，缺少 {}；请重新安装补丁并重启 Cursor。",
            missing.join("、")
        )
    }
}

fn bool_field(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn file_contains(path: &Path, needle: &str) -> bool {
    fs::read_to_string(path)
        .map(|content| content.contains(needle))
        .unwrap_or(false)
}

fn read_linger_stamp_version(path: &Path) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    if let Some(index) = content.find("/*linger@") {
        let rest = &content[index + "/*linger@".len()..];
        if let Some(end) = rest.find('-') {
            return Some(rest[..end].to_string());
        }
    }
    let marker = "__lingerAutoChatComposer";
    let index = content.find(marker)?;
    let rest = &content[index..content.len().min(index + 500)];
    let version_key = "version";
    let version_index = rest.find(version_key)?;
    let after_key = &rest[version_index + version_key.len()..];
    let first_quote = after_key.find('"')?;
    let after_quote = &after_key[first_quote + 1..];
    let second_quote = after_quote.find('"')?;
    Some(after_quote[..second_quote].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 补丁状态缓存按 workbench 文件指纹命中：文件没变就不重算（也就不拉 PowerShell）；
    /// 文件一变立刻重算；没找到 workbench 的结果只按短 TTL 留着；并发只算一份。
    #[test]
    fn hook_status_cache_hits_on_unchanged_workbench_and_recomputes_when_it_changes() {
        use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
        use std::sync::Arc;

        let dir = std::env::temp_dir().join(format!(
            "linger-hook-cache-{}-{}",
            std::process::id(),
            crate::store::now_ms()
        ));
        fs::create_dir_all(&dir).unwrap();
        let workbench = dir.join("workbench.desktop.main.js");
        fs::write(&workbench, "var a=1;").unwrap();
        let cache: Mutex<Option<HookStatusCache>> = Mutex::new(None);
        let compute_lock: Mutex<()> = Mutex::new(());
        let computed = Arc::new(AtomicUsize::new(0));
        let path_str = workbench.to_string_lossy().to_string();
        let compute = || {
            let computed = Arc::clone(&computed);
            let path_str = path_str.clone();
            move || {
                computed.fetch_add(1, AtomicOrdering::SeqCst);
                Ok(json!({ "installed": true, "workbenchPath": path_str }))
            }
        };

        // 首次：算一次。之后不论问多少遍，文件没变就都是缓存。
        assert_eq!(
            hook_status_cached_in(&cache, &compute_lock, compute()).unwrap()["installed"],
            true
        );
        for _ in 0..5 {
            hook_status_cached_in(&cache, &compute_lock, compute()).unwrap();
        }
        assert_eq!(computed.load(AtomicOrdering::SeqCst), 1, "文件没变不该重算");

        // 文件变了（长度变化即可，mtime 在同一秒内也许不变）→ 重算一次。
        fs::write(&workbench, "var a=1;/*patched*/").unwrap();
        hook_status_cached_in(&cache, &compute_lock, compute()).unwrap();
        assert_eq!(computed.load(AtomicOrdering::SeqCst), 2, "文件变了要重算");
        hook_status_cached_in(&cache, &compute_lock, compute()).unwrap();
        assert_eq!(computed.load(AtomicOrdering::SeqCst), 2);

        // 文件没了 → 指纹对不上 → 重算；这次算出来「没找到」（workbenchPath 为 null），
        // 这种结果只按短 TTL 留着（TTL 内仍命中）。
        fs::remove_file(&workbench).unwrap();
        let missing = || {
            let computed = Arc::clone(&computed);
            move || {
                computed.fetch_add(1, AtomicOrdering::SeqCst);
                Ok(json!({ "installed": false, "workbenchPath": Value::Null }))
            }
        };
        assert_eq!(
            hook_status_cached_in(&cache, &compute_lock, missing()).unwrap()["installed"],
            false
        );
        assert_eq!(computed.load(AtomicOrdering::SeqCst), 3);
        hook_status_cached_in(&cache, &compute_lock, missing()).unwrap();
        assert_eq!(
            computed.load(AtomicOrdering::SeqCst),
            3,
            "没找到的结果 TTL 内不重算"
        );

        // 并发：八个线程同时问一个冷缓存，只能有一份真算。
        let cache2 = Arc::new(Mutex::new(None));
        let lock2 = Arc::new(Mutex::new(()));
        let calls = Arc::new(AtomicUsize::new(0));
        fs::write(&workbench, "var b=2;").unwrap();
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let cache2 = Arc::clone(&cache2);
                let lock2 = Arc::clone(&lock2);
                let calls = Arc::clone(&calls);
                let path_str = path_str.clone();
                std::thread::spawn(move || {
                    hook_status_cached_in(&cache2, &lock2, move || {
                        calls.fetch_add(1, AtomicOrdering::SeqCst);
                        std::thread::sleep(Duration::from_millis(80));
                        Ok(json!({ "installed": true, "workbenchPath": path_str }))
                    })
                    .unwrap()
                })
            })
            .collect();
        for h in handles {
            assert_eq!(h.join().unwrap()["installed"], true);
        }
        assert_eq!(calls.load(AtomicOrdering::SeqCst), 1, "并发调用只该算一份");
        let _ = fs::remove_dir_all(&dir);
    }

    fn fingerprint(len: u64) -> Fingerprints {
        vec![WorkbenchFingerprint {
            path: PathBuf::from("workbench.desktop.main.js"),
            len,
            modified: None,
        }]
    }

    /// 两份 bundle 时指纹是一组：只有 glass 变了也算变了；某一份暂时不在（安装器正在换）整组算不在。
    #[test]
    fn a_change_in_either_bundle_counts_and_a_missing_one_pauses_the_watch() {
        let dir = std::env::temp_dir().join(format!(
            "linger-hook-fp-{}-{}",
            std::process::id(),
            crate::store::now_ms()
        ));
        fs::create_dir_all(&dir).unwrap();
        let desktop = dir.join("workbench.desktop.main.js");
        let glass = dir.join("workbench.glass.main.js");
        fs::write(&desktop, "var d=1;").unwrap();
        fs::write(&glass, "var g=1;").unwrap();
        let baseline: Fingerprints = [&desktop, &glass]
            .iter()
            .map(|p| fingerprint_of(p).expect("fingerprint"))
            .collect();
        assert!(fingerprints_unchanged(&baseline));
        assert_eq!(current_fingerprints(&baseline).as_ref(), Some(&baseline));

        // 只改 glass（长度变化即可）→ 整组对不上。
        fs::write(&glass, "var g=1;/*patched*/").unwrap();
        assert!(!fingerprints_unchanged(&baseline), "glass 变了也要算变了");
        let now = current_fingerprints(&baseline).expect("两份都在");
        assert_eq!(now[0], baseline[0], "desktop 没动");
        assert_ne!(now[1], baseline[1], "glass 动了");

        // glass 暂时不在 → 整组「不在」，watch 不动作。
        fs::remove_file(&glass).unwrap();
        assert_eq!(current_fingerprints(&baseline), None);
        let mut watch = WorkbenchWatch::default();
        assert_eq!(watch.observe(Some(&baseline), None), WatchStep::Idle);
        assert!(watch.pending.is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    /// 状态里有 `targets[]` 就按它的每一份路径取指纹；老形状只有 `workbenchPath` 也照旧能用。
    #[test]
    fn status_paths_come_from_targets_and_fall_back_to_workbench_path() {
        let two = json!({
            "workbenchPath": "C:\\a\\workbench.desktop.main.js",
            "targets": [
                { "kind": "desktop", "path": "C:\\a\\workbench.desktop.main.js" },
                { "kind": "glass", "path": "C:\\a\\workbench.glass.main.js" }
            ]
        });
        assert_eq!(
            status_workbench_paths(&two),
            vec![
                PathBuf::from("C:\\a\\workbench.desktop.main.js"),
                PathBuf::from("C:\\a\\workbench.glass.main.js")
            ]
        );
        let legacy = json!({ "workbenchPath": "C:\\a\\workbench.desktop.main.js" });
        assert_eq!(
            status_workbench_paths(&legacy),
            vec![PathBuf::from("C:\\a\\workbench.desktop.main.js")]
        );
        assert!(
            status_workbench_paths(&json!({ "workbenchPath": null, "targets": [] })).is_empty()
        );
    }

    /// locate 里有哪份就列哪份，desktop 在前；老 Cursor 没有 glass 文件就只有一份，空白路径不算。
    #[test]
    fn workbench_targets_follow_what_locate_found() {
        let both = workbench_targets(&json!({
            "workbenchMainJsPath": "C:\\Cursor\\workbench.desktop.main.js",
            "workbenchGlassJsPath": "C:\\Cursor\\workbench.glass.main.js"
        }));
        assert_eq!(
            both.iter()
                .map(|t| (t.kind, t.path.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("desktop", "C:\\Cursor\\workbench.desktop.main.js"),
                ("glass", "C:\\Cursor\\workbench.glass.main.js")
            ]
        );
        let desktop_only = workbench_targets(&json!({
            "workbenchMainJsPath": "C:\\Cursor\\workbench.desktop.main.js",
            "workbenchGlassJsPath": null
        }));
        assert_eq!(desktop_only.len(), 1);
        assert_eq!(desktop_only[0].kind, "desktop");
        let blank = workbench_targets(&json!({
            "workbenchMainJsPath": "  ",
            "workbenchGlassJsPath": "C:\\Cursor\\workbench.glass.main.js"
        }));
        assert_eq!(blank.len(), 1);
        assert_eq!(blank[0].kind, "glass");
        assert!(workbench_targets(&json!({})).is_empty());
    }

    /// 指纹变了不能立刻重算：安装器可能还在写；同一份新指纹连续稳定 3 拍才算真的换完了。
    /// 中途再变一次就从头数；变回基线就清零。
    #[test]
    fn a_changed_workbench_is_only_recomputed_after_three_stable_ticks() {
        let base = fingerprint(100);
        let changed = fingerprint(200);
        let again = fingerprint(300);
        let mut watch = WorkbenchWatch::default();

        assert_eq!(
            watch.observe(Some(&base), Some(&base)),
            WatchStep::Idle,
            "没变"
        );
        assert_eq!(
            watch.observe(Some(&base), Some(&changed)),
            WatchStep::Idle,
            "第 1 拍"
        );
        assert_eq!(
            watch.observe(Some(&base), Some(&changed)),
            WatchStep::Idle,
            "第 2 拍"
        );
        assert_eq!(
            watch.observe(Some(&base), Some(&changed)),
            WatchStep::Recompute,
            "第 3 拍"
        );
        assert!(watch.pending.is_none(), "触发后清空，等新基线");

        // 数到 2 拍又变了 → 重新数。
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(
            watch.observe(Some(&base), Some(&again)),
            WatchStep::Idle,
            "换了一份指纹，从 1 数"
        );
        assert_eq!(watch.observe(Some(&base), Some(&again)), WatchStep::Idle);
        assert_eq!(
            watch.observe(Some(&base), Some(&again)),
            WatchStep::Recompute
        );

        // 数到 2 拍变回基线 → 清零，之后再变要重新数满。
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(watch.observe(Some(&base), Some(&base)), WatchStep::Idle);
        assert!(watch.pending.is_none());
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
    }

    /// 四种转移只有「装着 → 不在了」通知。别的工具在 Linger 之后跑了一遍（装着→装着）、
    /// 早就不在（不在→不在）、用户刚装上（不在→装着）都不该打扰用户。
    #[test]
    fn installed_to_missing_is_the_only_transition_that_notifies() {
        assert!(overwrite_notifies(true, false));
        assert!(!overwrite_notifies(true, true));
        assert!(!overwrite_notifies(false, false));
        assert!(!overwrite_notifies(false, true));
    }

    /// 没有基线（从未算过状态 / 刚被 Linger 自己的装卸失效）或文件暂时不在，任何变化都不动作，
    /// 且不留下半截计数。
    #[test]
    fn no_baseline_means_no_action() {
        let base = fingerprint(100);
        let changed = fingerprint(200);
        let mut watch = WorkbenchWatch::default();

        for _ in 0..5 {
            assert_eq!(
                watch.observe(None, Some(&changed)),
                WatchStep::Idle,
                "无基线"
            );
        }
        assert!(watch.pending.is_none());

        // 数了 2 拍，文件突然不在（安装器正在换）→ 清零；回来后重新数。
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(watch.observe(Some(&base), Some(&changed)), WatchStep::Idle);
        assert_eq!(
            watch.observe(Some(&base), None),
            WatchStep::Idle,
            "文件不在"
        );
        assert!(watch.pending.is_none());
        assert_eq!(
            watch.observe(Some(&base), Some(&changed)),
            WatchStep::Idle,
            "回来了，从 1 数"
        );
    }

    /// 纯净 Cursor 里 `runCommand(<enum>.CallTool,{...})` 的形状：args 就是个标识符。
    const CLEAN_CALLTOOL: &str = r#"var BI=(t=>(t.CallTool="mcp.callTool",t))(BI||{});
class McpClient{async callTool(t,e,n,i,r,s){const u=await this.getProvider();if(!u)throw new Error("No provider found");const d=u.runCommand(BI.CallTool,{name:t,args:e,identifier:this.serverId,toolCallId:i,composerId:s,useLeaseElicitation:n});return(await d)?.result}}
"#;

    /// 同一处调用，但 args 已被别的补丁（这里仿 cursor-exten）换成了一大坨表达式。
    /// 底层仍是同一个形参 `e`，且包装函数最终 `Object.assign({},_a,...)` 会把 `e` 上的字段带出去。
    const WRAPPED_CALLTOOL: &str = r#"var BI=(t=>(t.CallTool="mcp.callTool",t))(BI||{});
class McpClient{async callTool(t,e,n,i,r,s){const u=await this.getProvider();if(!u)throw new Error("No provider found");const d=u.runCommand(BI.CallTool,{name:t,args:((1)?(function(_c,_t){var _a=e;if(!(_a&&typeof _a==="object"))return _a;return Object.assign({},_a,{cursorExtenComposerId:_c});})(s,i):e)/*CURSOR_EXTEN_CID*/,identifier:this.serverId,toolCallId:i,composerId:s,useLeaseElicitation:n});return(await d)?.result}}
"#;

    fn powershell_available() -> bool {
        match super::super::no_window_command("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-Command", "exit 0"])
            .output()
        {
            Ok(output) => output.status.success(),
            Err(e) => {
                eprintln!("[cursor-patch] skipped: powershell.exe 不可用（{e}）");
                false
            }
        }
    }

    fn workbench_fixture(label: &str, body: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "linger-cursor-patch-test-{}-{}-{label}",
            std::process::id(),
            crate::store::now_ms()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir fixture dir");
        let path = dir.join("workbench.desktop.main.js");
        fs::write(&path, body).expect("write fixture workbench");
        path
    }

    /// 会话类型这一维横跨两侧：Rust 在 `composer.create` 的 `options.mode` 里发，
    /// hook 在 `createAndSubmit` 里读 `opts.mode` 拼 `unifiedMode`。任一侧改了键名，
    /// 另一侧不会报错——只会静默退回 Agent。这条把两侧的字面量钉在一起。
    #[test]
    fn patch_forwards_selected_images_from_user_bubbles() {
        assert!(
            PATCH_SCRIPT.contains("function __lingerExtractImages(b){"),
            "对话流 / getConversation 抽图函数丢了"
        );
        assert!(
            PATCH_SCRIPT.contains("selectedImages:__lingerExtractImages(b)"),
            "getConversation 没把 selectedImages 带上"
        );
        assert!(
            PATCH_SCRIPT.contains("selectedImages: imgs"),
            "convDiff delta 没带 selectedImages"
        );
        assert!(
            PATCH_SCRIPT.contains("im: imgs"),
            "convDiff 签名没把 path 算进去"
        );
        assert!(
            PATCH_SCRIPT.contains(r#"dataOrBlobId:{case:"data",value:bytes}"#),
            "离线 submit 没把 Linger 图编进 selectedImages.dataOrBlobId"
        );
        assert!(
            PATCH_SCRIPT.contains("delete opts.images"),
            "编完图必须从 opts 删掉 images，否则会进 submitChat 原样"
        );
    }

    #[test]
    fn patch_reads_session_mode_from_the_key_rust_sends() {
        assert!(
            PATCH_SCRIPT.contains(
                r#"var mode=(__lingerModeRaw==="chat"||__lingerModeRaw==="plan"||__lingerModeRaw==="agent")?__lingerModeRaw:"agent";"#
            ),
            "createAndSubmit 模式白名单被改了，输入栏 Plan / Ask 会静默掉回 Agent"
        );
        assert!(
            PATCH_SCRIPT.contains("var partial={unifiedMode:mode,"),
            "unifiedMode 又被写死了，Ask 模式发不出去"
        );
    }

    #[test]
    fn patch_exposes_set_mode_and_resolve_decision() {
        assert!(
            PATCH_SCRIPT.contains(r#"cmd === "composer.setMode""#),
            "execCommand 不认 composer.setMode"
        );
        assert!(
            PATCH_SCRIPT.contains(r#"cmd === "composer.resolveDecision""#),
            "execCommand 不认 composer.resolveDecision"
        );
        assert!(
            PATCH_SCRIPT.contains("unifiedMode: live.unifiedMode || \"agent\""),
            "tick() trimmed 没带 unifiedMode"
        );
        assert!(
            PATCH_SCRIPT.contains("pendingDecision: live.pendingDecision || null"),
            "tick() trimmed 没带 pendingDecision"
        );
        assert!(
            PATCH_SCRIPT.contains("generating: !!live.generating"),
            "tick() trimmed 没带 generating"
        );
        assert!(
            PATCH_SCRIPT.contains("liveProjection:function(c){return __lingerLiveProjection(c);}"),
            "hook 少了 liveProjection"
        );
        assert!(
            PATCH_SCRIPT.contains(r#"cmd === "composer.setModel""#),
            "execCommand 不认 composer.setModel"
        );
        assert!(
            PATCH_SCRIPT.contains("setModelByComposerId:function(composerId,payload){"),
            "hook 少了 setModelByComposerId"
        );
        assert!(
            PATCH_SCRIPT.contains("modelConfig: live.modelConfig || null"),
            "tick() trimmed 没带 modelConfig"
        );
    }

    /// 模型这一维与会话类型同理：Rust 在 `composer.create` 的 `options.model` 里发，
    /// hook 读 `opts.model` 拼 `partialState.modelConfig`。键名对不上不会报错，
    /// 只会静默用 Cursor 当前模型——那和「这批本来就该用当前模型」在界面上一模一样。
    #[test]
    fn patch_reads_model_from_the_key_rust_sends() {
        assert!(
            PATCH_SCRIPT.contains(
                r#"var __lingerModel=(opts&&typeof opts.model==="string")?opts.model.trim():"";"#
            ),
            "补丁里读模型的那一行被改了，Rust 侧发的 options.model 会静默失效"
        );
        assert!(
            PATCH_SCRIPT.contains("partial.modelConfig={modelName:__lingerModelId,"),
            "modelConfig 没再写进 partialState，选了模型也不会生效"
        );
        // 只在真给了模型（或 Max、或参数）时才写 modelConfig：不写才等于「沿用 Cursor 当前模型」。
        assert!(
            PATCH_SCRIPT.contains("if(__lingerModel||__lingerMaxMode||__lingerParams.length){"),
            "无条件写 modelConfig 会把没选模型的批次也强行改成 Auto；漏掉参数那一项则会让\
             「只调参数、不换模型」这种组合整个失效"
        );
        // 只开 Max、不选模型时必须把 Cursor 当前那个模型名带上。少了这一段，用户按下
        // Max 会连模型一起被换成 Auto——他没让你换模型。
        assert!(
            PATCH_SCRIPT.contains(r#"getModelConfig("composer")"#),
            "只开 Max 时不再读 Cursor 当前模型，会把这批会话顺手改成 Auto"
        );
        assert!(
            PATCH_SCRIPT.contains("maxMode:__lingerMaxMode,"),
            "maxMode 没写进 modelConfig，界面上的 Max 开关按了不算数"
        );
    }

    /// 模型参数（effort / fast / reasoning …）跨两侧的四处字面量。
    ///
    /// 每一处改了都不报错：`parameters` 空着发出去，Cursor 就按这个模型的默认档跑，
    /// 而「默认档」与「用户选的恰好是默认档」在界面上一模一样——所以只能靠断言钉住。
    #[test]
    fn patch_reads_model_params_from_the_key_rust_sends() {
        assert!(
            PATCH_SCRIPT.contains("var __lingerRawParams=(opts&&opts.modelParams)||[];"),
            "补丁里读模型参数的那一行被改了，Rust 侧发的 options.modelParams 会静默失效"
        );
        assert!(
            PATCH_SCRIPT
                .contains("selectedModels:[{modelId:__lingerModelId,parameters:__lingerParams}]"),
            "参数没写进 selectedModels[0].parameters，面板上选的档位一律不生效"
        );
        // 值必须原样是字符串。补丁这一关只放行 string，正是为了挡住「热心地转成真布尔」。
        assert!(
            PATCH_SCRIPT.contains(r#"typeof __lingerP.value==="string""#),
            "参数值的类型闸门没了，非字符串会被塞进 parameters 并在 variants 表里对不上任何一档"
        );
    }

    /// `composer.create` 必须在「提交被接受」时就返回，不能等这一轮生成结束。
    ///
    /// Cursor 3.18.9 的 `submitChatMaybeAbortCurrent` 到流结束才 resolve，而 Linger 工作区里每一轮都
    /// 以阻塞的 wait_for_user_input 收尾——await 它到底就是等用户回话，手机 20 s / 批量 30 s 必超时
    /// （2026-09-07 真机）。所以钉住：靠 Cursor 的 `_internalOnGenerationClaimed` 回调放行，且那条
    /// 「await 到底」的旧写法不得回来。
    #[test]
    fn patch_returns_from_create_once_the_submission_is_accepted() {
        assert!(
            PATCH_SCRIPT.contains("submitOpts._internalOnGenerationClaimed=function(){submitClaimed=true;res(true);};"),
            "createAndSubmit 不再靠 Cursor 的提交回调放行，composer.create 会重新退化成等整轮生成"
        );
        assert!(
            !PATCH_SCRIPT.contains(
                "try{await __lingerComposerChatService.submitChatMaybeAbortCurrent(h.composerId,text,opts||{});}catch(_){}"
            ),
            "createAndSubmit 又在 await submitChatMaybeAbortCurrent 到底了——它要等到这一轮生成结束，\
             Linger 工作区里等于等用户回话，composer.create 必超时"
        );
        assert!(
            PATCH_SCRIPT
                .contains("var __lingerOut={composerId:h.composerId,submitClaimed:submitClaimed};"),
            "createAndSubmit 的返回值丢了 submitClaimed，提交没被接受时排查不到"
        );
    }

    /// Cursor Agents（glass）窗口一个窗口装 N 个项目，`composerService` 每项目一份而 hook 只绑了第一个：
    /// 直接 `createComposer` 会建到随机的项目里。所以 glass 下 `composer.create` 必须走 Cursor 自己建 agent 的
    /// 入口 `agentRepositoryService.createAgent`，按 `options.workspaceId` 选项目；心跳要把侧栏项目报出来，
    /// 主进程才有东西可列（2026-09-08：手机与面板都只剩一条「Cursor Agents / 没打开工作区」）。
    #[test]
    fn patch_targets_a_glass_project_when_asked() {
        for needle in [
            // 服务发现：顺 instantiationService 的 _parent 链按服务名拿窗口级服务。
            "function __lingerFindService(name)",
            "String(k)===name",
            // 项目列表 = 有 agent 的工作区 ∪ 侧栏手动添加的 − 用户移掉的；当前项目来自 glassActiveWorkspaceService。
            // 只看侧栏那张表时（2026-09-08 真机）手机只列出 2 个，而 Cursor 侧栏「Repositories」有 4 个仓库。
            "var heads=(repo&&repo.agents&&repo.agents.value)||[];",
            "gws.sidebarProjects.value",
            "gws.removedProjects.value",
            "__lingerFindService(\"glassActiveWorkspaceService\")",
            // 建 agent 走 Cursor 的入口，composerId 由 hook 铸、onCreated 放行、不等整轮。
            "__lingerFindService(\"agentRepositoryService\")",
            "{type:\"existing\",environment:__lingerWs}",
            "composerId:__lingerCid,",
            "trustPolicy:\"require-trusted\",",
            "skipInitialSubmit:!(text&&opts?.submit!==false),",
            "onCreated:function(){__lingerClaimed=true;res(true);}",
            // hook 对象暴露给 IIFE，心跳把项目带出去。
            "listWorkspaces:function(){",
            "workspaces: (api && typeof api.listWorkspaces === \"function\")",
            // composer 表里每条带 workspaceId，主进程日后按项目归类。
            "workspaceId:(a.workspaceIdentifier&&a.workspaceIdentifier.id)||\"\"",
        ] {
            assert!(
                PATCH_SCRIPT.contains(needle),
                "补丁少了 glass 项目定向的这一段：{needle}"
            );
        }
        // 老路径（经典窗口）一个字不动：拿不到 glass 服务时还得走它。
        assert!(PATCH_SCRIPT.contains("var h=await __lingerComposerService.createComposer({"));
        assert!(PATCH_SCRIPT.contains("__lingerOut.glassFallback=__lingerGlassFallback"));
    }

    /// 参数定义是面板画那几个旋钮的唯一数据源：哪个模型有哪些旋钮全看它。
    /// 不带回来的话面板只剩模型下拉，且看不出是「这个模型没旋钮」还是「补丁太旧」。
    #[test]
    fn patch_reports_the_model_parameter_table_the_panel_draws_from() {
        assert!(
            PATCH_SCRIPT.contains("params:__lingerParamDefs(row),"),
            "listModels 不再带回参数定义，面板画不出 Thinking / Fast / Effort 那几格"
        );
        assert!(
            PATCH_SCRIPT.contains("variants:__lingerVariants(row)"),
            "listModels 不再带回合法组合表，面板会允许拼出 Cursor 根本没有的档"
        );
        // 参数表来自模型自己那份定义，不是 Linger 手维的一张表——后者迟早过期。
        assert!(
            PATCH_SCRIPT.contains("var defs=(row&&row.parameterDefinitions)||[]"),
            "参数定义不再取自 Cursor 下发的 parameterDefinitions"
        );
        // Cursor 3.18.9 起 aiSettingsService 回的是投影行（有 variants、没 parameterDefinitions），
        // 完整目录在 modelConfigService.getAvailableDefaultModels()。不合并就是 params 恒空，
        // 手机端与桌面面板都画不出旋钮——2026-09-07 真机就是这样。
        assert!(
            PATCH_SCRIPT.contains("getAvailableDefaultModels"),
            "listModels 不再向 modelConfigService 要完整目录，投影行上的 parameterDefinitions 是空的"
        );
        assert!(
            PATCH_SCRIPT.contains("__lingerCatalogRow(r,catalog)"),
            "投影行没有再与目录行按 name 合并，params 会退回恒空"
        );
        // 布尔参数 values 为空时 Cursor 自己默认 true/false（显示 On/Off）；这里不对齐就会把
        // Thinking / Fast 整个丢掉。
        assert!(
            PATCH_SCRIPT.contains(
                r#"if(kind==="boolean"&&!raw.length)raw=[{value:"true"},{value:"false"}];"#
            ),
            "布尔参数空 values 不再默认 true/false，开关型旋钮会被整个丢掉"
        );
    }

    /// 模型清单是下拉的唯一数据源，命令名两侧对不上时面板只会显示「不指定」一项，
    /// 不报错——所以把命令名与 hook 上的方法名钉在一起。
    #[test]
    fn patch_serves_the_list_models_command_rust_asks_for() {
        assert!(
            PATCH_SCRIPT.contains(r#"cmd === "composer.listModels""#),
            "末尾 IIFE 不再认这条命令，Rust 问模型清单会拿到 unknown cmd"
        );
        assert!(
            PATCH_SCRIPT.contains("listModels:function(){"),
            "hook 上的 listModels 没了，命令分发会打在空处"
        );
        // 清单必须来自 Cursor 自己的服务，不能退化成 Linger 手维的一张表。
        assert!(
            PATCH_SCRIPT.contains("__lingerComposerService.aiSettingsService"),
            "模型清单改成了别的来源，界面上的选项会和 Cursor 模型选择器对不上"
        );
    }

    /// CallTool 注入是 Linger 拿到 composerId 的唯一通道：没有它，一个 Cursor 窗口里的
    /// 每个对话都拿不到自己的身份，桌面上就折叠成同一个会话。
    ///
    /// 旧锚点写死了 `args:(\w+)`，只要别的补丁（例如 cursor-exten）把 args 改写成表达式就整个
    /// 失配，补丁永远装不全。这里两种形状都必须能锚上，且卸载后 workbench 要原样还原。
    #[test]
    fn cursor_patch_injects_calltool_for_plain_and_wrapped_args() {
        if !powershell_available() {
            return;
        }

        for (label, body, expected_anchor) in [
            ("plain", CLEAN_CALLTOOL, "plain-args"),
            ("wrapped", WRAPPED_CALLTOOL, "wrapped-args"),
        ] {
            let path = workbench_fixture(label, body);

            let installed = run_patch_script("install", &path).expect("install 应成功");
            assert_eq!(
                installed["hasLingerCtPatch"], true,
                "[{label}] CallTool 注入未生效: {installed}"
            );
            assert_eq!(
                installed["lingerCtAnchor"], expected_anchor,
                "[{label}] 命中的锚点不对: {installed}"
            );

            // 注入块必须落在 runCommand 调用之前，并且写的是这个调用真正的 args/toolCallId/composerId 变量。
            let patched = fs::read_to_string(&path).expect("read patched workbench");
            let block_at = patched
                .find("-calltool-start*/")
                .expect("应有 CallTool stamp");
            let call_at = patched
                .find("runCommand(BI.CallTool")
                .expect("runCommand 应还在");
            assert!(
                block_at < call_at,
                "[{label}] 注入块必须在 runCommand 之前（additive），否则赋值来不及生效"
            );
            let block = &patched[block_at..call_at];
            assert!(
                block.contains("e.lingerComposerId=__lingerCid"),
                "[{label}] 应就地写 args 变量 e: {block}"
            );
            assert!(
                block.contains("typeof s===\"string\""),
                "[{label}] 应优先直读 composerId 变量 s: {block}"
            );

            let removed = run_patch_script("uninstall", &path).expect("uninstall 应成功");
            assert_eq!(removed["hasLingerCtPatch"], false, "[{label}] {removed}");
            assert_eq!(
                fs::read_to_string(&path).expect("read restored workbench"),
                body,
                "[{label}] 卸载必须原样还原 workbench（连追加的换行都不能留）"
            );

            let _ = fs::remove_dir_all(path.parent().expect("fixture dir"));
        }
    }

    /// 当前 Cursor：`callTool(name, args, options)`，composerId 在 `n.composerId`。
    /// 旧 6 参锚点对这三种形状都是 0 命中——标题栏会停在「需重装」。
    const CALLTOOL_3ARG_PLAIN: &str = r#"var ix=(t=>(t.CallTool="mcp.callTool",t))(ix||{});
class McpClient{async callTool(e,t,n){const{abortSignal:o}=n;o?.throwIfAborted();const c=await this.getProvider();if(!c)throw new Error("No provider found");const l=c.runCommand(ix.CallTool,{name:e,args:t,identifier:this.serverId,toolCallId:n.toolCallId,composerId:n.composerId,useLeaseElicitation:n.useLeaseElicitation});return(await l)?.result}}
"#;
    const CALLTOOL_3ARG_WRAPPED: &str = r#"var ix=(t=>(t.CallTool="mcp.callTool",t))(ix||{});
class McpClient{async callTool(e,t,n){const{abortSignal:o}=n;o?.throwIfAborted();const c=await this.getProvider();if(!c)throw new Error("No provider found");const l=c.runCommand(ix.CallTool,{name:e,args:((1)?(function(_c,_t){var _a=t;if(!(_a&&typeof _a==="object"))return _a;return Object.assign({},_a,{cursorExtenComposerId:_c});})(n.composerId,n.toolCallId):t)/*CURSOR_EXTEN_CID*/,identifier:this.serverId,toolCallId:n.toolCallId,composerId:n.composerId,useLeaseElicitation:n.useLeaseElicitation});return(await l)?.result}}
"#;
    const CALLTOOL_3ARG_PROVIDER: &str = r#"var Jzu=class{constructor(e,t,n){this.mcpProviderService=e,this.serverId=t,this.getTimeouts=n}async callTool(e,t,n){const{abortSignal:i}=n;if(i?.throwIfAborted(),!this.provider)throw new Error(`MCP provider with id '${this.serverId}' not found`);const r=this.provider.callTool(e,t,{toolCallId:n.toolCallId,conversationId:n.conversationId,composerId:n.composerId});return r}};
"#;

    #[test]
    fn cursor_patch_injects_calltool_for_3arg_plain_wrapped_and_provider() {
        if !powershell_available() {
            return;
        }

        for (label, body, expected_anchor, call_needle) in [
            (
                "3plain",
                CALLTOOL_3ARG_PLAIN,
                "plain-args-3",
                "runCommand(ix.CallTool",
            ),
            (
                "3wrapped",
                CALLTOOL_3ARG_WRAPPED,
                "wrapped-args-3",
                "runCommand(ix.CallTool",
            ),
            (
                "3provider",
                CALLTOOL_3ARG_PROVIDER,
                "provider-direct-3",
                "this.provider.callTool",
            ),
        ] {
            let path = workbench_fixture(label, body);

            let installed = run_patch_script("install", &path).expect("install 应成功");
            assert_eq!(
                installed["hasLingerCtPatch"], true,
                "[{label}] CallTool 注入未生效: {installed}"
            );
            assert_eq!(
                installed["lingerCtAnchor"], expected_anchor,
                "[{label}] 命中的锚点不对: {installed}"
            );
            assert_eq!(
                installed["lingerCtSites"].as_u64().unwrap_or(0),
                1,
                "[{label}] 应只盖这一处: {installed}"
            );

            let patched = fs::read_to_string(&path).expect("read patched workbench");
            let block_at = patched
                .find("-calltool-start*/")
                .expect("应有 CallTool stamp");
            let call_at = patched.find(call_needle).expect("原调用应还在");
            assert!(
                block_at < call_at,
                "[{label}] 注入块必须在调用之前（additive）"
            );
            let block = &patched[block_at..call_at];
            assert!(
                block.contains("t.lingerComposerId=__lingerCid"),
                "[{label}] 应就地写 3 参 args 变量 t: {block}"
            );
            assert!(
                block.contains("typeof n.composerId===\"string\""),
                "[{label}] 应直读 n.composerId: {block}"
            );
            assert!(
                !block.contains("__lingerActiveComposerId") && !block.contains("180000"),
                "[{label}] CallTool 不得再带 180s 全局: {block}"
            );

            let removed = run_patch_script("uninstall", &path).expect("uninstall 应成功");
            assert_eq!(removed["hasLingerCtPatch"], false, "[{label}] {removed}");
            assert_eq!(
                fs::read_to_string(&path).expect("read restored workbench"),
                body,
                "[{label}] 卸载必须原样还原 workbench"
            );

            let _ = fs::remove_dir_all(path.parent().expect("fixture dir"));
        }
    }

    /// 新版 Cursor 的另外两条链路：直连 provider 的 `callTool`（agent 调用真正走的路）与
    /// `async*createExecInstance`（活跃 composer 探针的锚点）。仿真实 minify 形状，
    /// 连同 IPC 站点一起放进一个 fixture——CT 注入必须**两处都在**，探针必须落在
    /// exec 方法头，且卸载后 workbench 字节级还原。
    const MULTIPATH_WORKBENCH: &str = r#"var BI=(t=>(t.CallTool="mcp.callTool",t))(BI||{});
class McpClient{async callTool(t,e,n,i,r,s){const u=await this.getProvider();if(!u)throw new Error("No provider found");const d=u.runCommand(BI.CallTool,{name:t,args:e,identifier:this.serverId,toolCallId:i,composerId:s,useLeaseElicitation:n});return(await d)?.result}}
var Jzu=class{constructor(e,t,n){this.mcpProviderService=e,this.serverId=t,this.getTimeouts=n}async callTool(e,t,n,i,r,s){if(r?.throwIfAborted(),!this.provider)throw new Error(`MCP provider with id '${this.serverId}' not found`);const o=this.provider.callTool(e,t,{toolCallId:i,composerId:s});return o}};
class Q{constructor(e,t,n){this.x=e,this.composerService=t,this.composerChatService=n,this.composerDataService=e,this.y=1}}
var PBt={symbol:Symbol.for("cursor.agentStreamMetadata"),defaultValue:void 0};class ExecSession{constructor(){this.nextId=0}async*createExecInstance(e,t){const n=this.nextId++,c=e.get(PBt);yield c}}
"#;

    #[test]
    fn cursor_patch_covers_every_calltool_path_and_installs_the_exec_probe() {
        if !powershell_available() {
            return;
        }

        let path = workbench_fixture("multipath", MULTIPATH_WORKBENCH);
        let installed = run_patch_script("install", &path).expect("install 应成功");

        assert_eq!(installed["hasLingerCtPatch"], true, "{installed}");
        assert_eq!(
            installed["lingerCtSites"], 2,
            "两条 CallTool 路径必须都注入，只盖一条时 agent 调用走另一条就等于没装: {installed}"
        );
        assert_eq!(
            installed["lingerCtAnchor"], "plain-args+provider-direct",
            "{installed}"
        );
        assert_eq!(installed["hasLingerAgentcapPatch"], true, "{installed}");

        let patched = fs::read_to_string(&path).expect("read patched workbench");

        // provider-direct 站点：块落在方法体开头（任何读取之前），写的是这个方法真正的
        // args/toolCallId/composerId 形参（t/i/s）。
        let direct_at = patched
            .find("async callTool(e,t,n,i,r,s){/*linger@")
            .expect("provider-direct 站点该在方法头注入");
        let direct_block_end = patched[direct_at..]
            .find("-calltool-end*/")
            .map(|i| direct_at + i)
            .expect("provider-direct 块该有收尾 stamp");
        let direct_block = &patched[direct_at..direct_block_end];
        assert!(
            direct_block.contains("t.lingerComposerId=__lingerCid"),
            "provider-direct 块该就地写 args 形参 t: {direct_block}"
        );

        // 两级取值：形参直读 → toolCallId 精确反查。禁止窗口级 180s 全局，禁止 includes(。
        assert!(
            direct_block.contains("typeof s===\"string\""),
            "{direct_block}"
        );
        assert!(
            !direct_block.contains("__lingerActiveComposerId"),
            "CallTool 不得再读窗口级活跃 composer: {direct_block}"
        );
        assert!(
            !direct_block.contains("__cursorExtenActiveComposerId"),
            "CallTool 不得再读 exten 窗口级活跃 composer: {direct_block}"
        );
        assert!(
            !direct_block.contains("180000"),
            "CallTool 不得再带 180s 新鲜度窗口: {direct_block}"
        );
        assert!(
            direct_block.contains("resolveComposerIdByToolCallId"),
            "反查该保留：{direct_block}"
        );

        // exec 探针：stamp 仍在方法头，键名仍解析，但不再写窗口级活跃 composer。
        let probe_at = patched
            .find("async*createExecInstance(e,t){/*linger@")
            .expect("探针该在 exec 方法头注入");
        let probe_end = patched[probe_at..]
            .find("-agentcap-end*/")
            .map(|i| probe_at + i)
            .expect("探针块该有收尾 stamp");
        let probe_block = &patched[probe_at..probe_end];
        assert!(
            probe_block.contains("__lgc.get(PBt)||"),
            "键真名该被抓到: {probe_block}"
        );
        assert!(
            probe_block.contains("Symbol.for(\"cursor.agentStreamMetadata\")"),
            "{probe_block}"
        );
        assert!(
            !probe_block.contains("__lingerActiveComposerId"),
            "agentcap 不得再写窗口级活跃 composer: {probe_block}"
        );
        assert!(
            !probe_block.contains("__lingerActiveComposerAt"),
            "agentcap 不得再写窗口级时戳: {probe_block}"
        );

        let resolve_at = PATCH_SCRIPT
            .find("function __lingerResolveComposerIdByToolCallId")
            .expect("反查函数应在补丁脚本里");
        let resolve_fn = {
            let rest = &PATCH_SCRIPT[resolve_at..];
            rest.find("function __lingerModelOf")
                .map(|end| &rest[..end])
                .unwrap_or(rest)
        };
        assert!(
            resolve_fn.contains("getBubbleIdByToolCallId"),
            "{resolve_fn}"
        );
        assert!(
            !resolve_fn.contains("includes("),
            "反查只能用 getBubbleIdByToolCallId，禁止 includes 扫整段对话: {resolve_fn}"
        );

        let removed = run_patch_script("uninstall", &path).expect("uninstall 应成功");
        assert_eq!(removed["hasLingerCtPatch"], false, "{removed}");
        assert_eq!(removed["hasLingerAgentcapPatch"], false, "{removed}");
        assert_eq!(
            fs::read_to_string(&path).expect("read restored workbench"),
            MULTIPATH_WORKBENCH,
            "卸载必须原样还原 workbench"
        );

        let _ = fs::remove_dir_all(path.parent().expect("fixture dir"));
    }

    /// 锚点对不上时不能瞎注入：宁可报「缺 CallTool 注入」，也不能往错误的位置写。
    #[test]
    fn cursor_patch_skips_calltool_when_anchor_is_gone() {
        if !powershell_available() {
            return;
        }

        let path = workbench_fixture(
            "no-anchor",
            "var BI={};class McpClient{async other(){return 1}}\n",
        );
        let installed = run_patch_script("install", &path).expect("install 应成功");
        assert_eq!(installed["hasLingerCtPatch"], false, "{installed}");
        assert!(
            installed["message"]
                .as_str()
                .unwrap_or_default()
                .contains("CallTool 注入未生效"),
            "锚点缺失必须在 message 里说明: {installed}"
        );

        let _ = fs::remove_dir_all(path.parent().expect("fixture dir"));
    }

    #[test]
    fn map_status_requires_all_linger_patches() {
        let locate = json!({
            "workbenchMainJsPath": "C:\\Cursor\\workbench.desktop.main.js",
            "hasLegacyPeerStamp": true,
            "hasLingerStamp": true,
            "lingerStampVersion": "0.0.9"
        });
        let patch = json!({
            "ok": true,
            "hasLingerPatch": true,
            "hasLingerIifePatch": true,
            "hasLingerHookPatch": false,
            "hasLingerCtPatch": true,
            "hasLingerAgentcapPatch": true,
            "hasLegacyPeerStamp": true,
            "workbenchPath": "C:\\Cursor\\workbench.desktop.main.js"
        });

        let status = map_status(&locate, &[("desktop", patch)]);
        assert_eq!(status["installed"], false);
        assert_eq!(status["needsReinstall"], true);
        assert_eq!(status["installedVersion"], "0.0.9");
        assert!(status["reason"].as_str().unwrap().contains("独立 hook"));
        assert_eq!(status["hasLegacyPeerStamp"], true);
        // 只有一份 bundle 时不点名是哪一份，措辞与从前一致。
        assert!(status["reason"]
            .as_str()
            .unwrap()
            .starts_with("当前 Cursor workbench"));
        assert_eq!(status["targets"].as_array().unwrap().len(), 1);
        assert_eq!(status["glassWorkbenchPath"], Value::Null);
    }

    /// 旧版补丁没有 agent-exec 探针（CT 也只盖了一条调用路径）。它必须被判成
    /// needsReinstall——「装了但绑不上身份」和「没装」对用户是同一回事，
    /// 状态却报「已安装」的话，没人会想到去重装。
    #[test]
    fn map_status_treats_probe_less_install_as_needing_reinstall() {
        let locate = json!({
            "workbenchMainJsPath": "C:\\Cursor\\workbench.desktop.main.js",
            "hasLingerStamp": true,
            "lingerStampVersion": LINGER_VERSION
        });
        let patch = json!({
            "ok": true,
            "hasLingerPatch": true,
            "hasLingerIifePatch": true,
            "hasLingerHookPatch": true,
            "hasLingerCtPatch": true,
            "hasLingerAgentcapPatch": false,
            "workbenchPath": "C:\\Cursor\\workbench.desktop.main.js"
        });

        let status = map_status(&locate, &[("desktop", patch)]);
        assert_eq!(status["installed"], false);
        assert_eq!(status["needsReinstall"], true);
        assert!(
            status["reason"]
                .as_str()
                .unwrap()
                .contains("agent-exec 探针"),
            "{}",
            status["reason"]
        );
    }

    #[test]
    fn map_status_reports_installed_when_all_parts_exist() {
        let locate = json!({
            "workbenchMainJsPath": "C:\\Cursor\\workbench.desktop.main.js",
            "hasLegacyPeerStamp": false,
            "hasLingerStamp": true,
            "lingerStampVersion": LINGER_VERSION
        });
        let patch = json!({
            "ok": true,
            "hasLingerPatch": true,
            "hasLingerIifePatch": true,
            "hasLingerHookPatch": true,
            "hasLingerCtPatch": true,
            "hasLingerAgentcapPatch": true,
            "workbenchPath": "C:\\Cursor\\workbench.desktop.main.js"
        });

        let status = map_status(&locate, &[("desktop", patch)]);
        assert_eq!(status["installed"], true);
        assert_eq!(status["needsReinstall"], false);
    }

    fn complete_patch(path: &str, kind: &str) -> Value {
        json!({
            "ok": true,
            "hasLingerPatch": true,
            "hasLingerIifePatch": true,
            "hasLingerHookPatch": true,
            "hasLingerCtPatch": true,
            "hasLingerAgentcapPatch": true,
            "lingerHookAnchor": "composer-service-constructor-v2",
            "lingerCtSites": 2,
            "workbenchPath": path,
            "workbenchKind": kind,
            "lingerVersion": LINGER_VERSION,
            "message": format!("{kind} ok")
        })
    }

    fn untouched_patch(path: &str, kind: &str) -> Value {
        json!({
            "ok": true,
            "hasLingerPatch": false,
            "hasLingerIifePatch": false,
            "hasLingerHookPatch": false,
            "hasLingerCtPatch": false,
            "hasLingerAgentcapPatch": false,
            "lingerCtSites": 0,
            "workbenchPath": path,
            "workbenchKind": kind,
            "lingerVersion": LINGER_VERSION,
            "message": format!("{kind} untouched")
        })
    }

    /// 2026-09-07 的真机形状：desktop 装得齐、glass 一片空白，而用户开的正是 glass 窗口。
    /// 这必须判成「没装好」并点名 glass，否则状态报「已安装」、hook 却一拍心跳都没有。
    #[test]
    fn map_status_needs_the_glass_bundle_too_when_cursor_has_one() {
        let desktop_path = "C:\\Cursor\\workbench.desktop.main.js";
        let glass_path = "C:\\Cursor\\workbench.glass.main.js";
        let locate = json!({
            "workbenchMainJsPath": desktop_path,
            "workbenchGlassJsPath": glass_path,
            "hasLingerStamp": true,
            "hasLingerStampGlass": false,
            "lingerStampVersion": LINGER_VERSION
        });
        let status = map_status(
            &locate,
            &[
                ("desktop", complete_patch(desktop_path, "desktop")),
                ("glass", untouched_patch(glass_path, "glass")),
            ],
        );
        assert_eq!(status["installed"], false);
        assert_eq!(
            status["needsReinstall"], true,
            "desktop 有戳、整体没装好 → 提示重装"
        );
        let reason = status["reason"].as_str().unwrap();
        assert!(reason.contains("glass"), "要点名 glass：{reason}");
        assert!(reason.contains(glass_path), "要给出 glass 的路径：{reason}");
        assert!(
            !reason.contains("desktop（经典窗口）"),
            "desktop 是齐的，不该被数落：{reason}"
        );
        // 顶层契约：workbenchPath 仍是 desktop；glass 单独给；四个 has* 跨份取「与」。
        assert_eq!(status["workbenchPath"], desktop_path);
        assert_eq!(status["glassWorkbenchPath"], glass_path);
        assert_eq!(status["hasLingerHookPatch"], false);
        assert_eq!(status["hasLingerStamp"], true);
        let targets = status["targets"].as_array().unwrap();
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0]["kind"], "desktop");
        assert_eq!(targets[0]["installed"], true);
        assert_eq!(
            targets[0]["lingerHookAnchor"],
            "composer-service-constructor-v2"
        );
        assert_eq!(targets[1]["kind"], "glass");
        assert_eq!(targets[1]["installed"], false);
        assert_eq!(targets[1]["path"], glass_path);
        // 两份的 message 都带出来，前缀标明是哪一份。
        let message = status["message"].as_str().unwrap();
        assert!(
            message.contains("[desktop] desktop ok") && message.contains("[glass] glass untouched"),
            "{message}"
        );
    }

    #[test]
    fn map_status_is_installed_only_when_both_bundles_are_complete() {
        let desktop_path = "C:\\Cursor\\workbench.desktop.main.js";
        let glass_path = "C:\\Cursor\\workbench.glass.main.js";
        let locate = json!({
            "workbenchMainJsPath": desktop_path,
            "workbenchGlassJsPath": glass_path,
            "hasLingerStamp": true,
            "hasLingerStampGlass": true,
            "lingerStampVersion": LINGER_VERSION
        });
        let status = map_status(
            &locate,
            &[
                ("desktop", complete_patch(desktop_path, "desktop")),
                ("glass", complete_patch(glass_path, "glass")),
            ],
        );
        assert_eq!(status["installed"], true);
        assert_eq!(status["needsReinstall"], false);
        assert!(status["reason"]
            .as_str()
            .unwrap()
            .contains("desktop + glass"));
        assert_eq!(status["hasLingerHookPatch"], true);
        assert_eq!(status["targets"].as_array().unwrap().len(), 2);

        // 反过来：glass 齐、desktop 缺探针 → 点名 desktop，不点名 glass。
        let mut probe_less = complete_patch(desktop_path, "desktop");
        probe_less["hasLingerAgentcapPatch"] = json!(false);
        let status = map_status(
            &locate,
            &[
                ("desktop", probe_less),
                ("glass", complete_patch(glass_path, "glass")),
            ],
        );
        assert_eq!(status["installed"], false);
        let reason = status["reason"].as_str().unwrap();
        assert!(
            reason.contains("desktop（经典窗口）") && reason.contains("agent-exec 探针"),
            "{reason}"
        );
        assert!(!reason.contains("glass（"), "{reason}");
        assert_eq!(status["hasLingerAgentcapPatch"], false);
        assert_eq!(status["hasLingerHookPatch"], true);
    }

    #[test]
    fn legacy_hook_status_maps_installed_and_path_mismatch() {
        let installed = map_legacy_hook_status(&json!({
            "installed": true,
            "needsReinstall": false,
            "reason": "ok",
            "cursorExePath": "C:\\Cursor\\Cursor.exe",
            "workbenchPath": "C:\\wb.js",
        }));
        assert_eq!(installed["status"], "installed");
        assert_eq!(installed["matchedBy"], "linger_stamp");

        let mismatch = map_legacy_hook_status(&json!({
            "installed": false,
            "needsReinstall": true,
            "reason": "missing hook",
        }));
        assert_eq!(mismatch["status"], "path_mismatch");
    }
}
