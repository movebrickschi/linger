# Cursor 补丁安装/卸载脚本（Linger 独立版 · 完全不依赖 Linger）
#
# 四处 inline patch（全部 additive ⇒ 可按 stamp 边界安全卸载，与 Linger 等其它补丁共存互不影响）：
#   1. workbench 末尾追加 IIFE：心跳 + SSE + 命令执行（仅用 Linger 自研 __lingerAutoChatComposer，
#      不再 fallback 到 Linger）
#   2. `quickAgentService` 类 constructor 内 inline 注入独立 hook IIFE：捕获
#      composerService/composerChatService/composerDataService 三个内部 service 实例，
#      挂 __lingerAutoChatComposer 真实实现（完全独立，不 proxy Linger）
#   3. `async callTool` 方法内 inline 注入 Linger 拦截块（additive）：新版 Cursor 有多条 MCP
#      调用路径（runCommand IPC 客户端 + 直连 provider 客户端），**每一条都要注入**——
#      只盖一条时，agent 调用走另一条路就等于没装。块内按两级取值解析 composerId，仅在
#      serverId === "linger" / "user-linger" 时就地把 lingerComposerId 写进出参对象。
#   4. `async*createExecInstance` 方法头仍打 stamp（卸载边界），但不再把 composerId 写进
#      窗口级全局：整窗一份、≤180s 的活跃号会把并行对话的 wait 标成别人的 composer。
#
# 子命令：
#   install    安装 Linger 补丁（3 处 inline patch 同时上）
#   uninstall  卸载 Linger 补丁（按 stamp 边界删除 Linger 自己注入的块，绝不整文件还原误删 Linger；
#              仅历史遗留的替换式 Path B 补丁才需从 .linger.bak 还原）
#   status     不改文件，只返回当前 patch 状态
#
# 必须以管理员权限运行（写 Program Files 需要 elevation）。
#
# 输出 UTF-8 JSON 单行。退出码 0=成功，>0=失败。
#
# 命名约定（stamp）：
#   /*linger@<v>-iife-start*/ ... /*linger@<v>-iife-end*/         — 末尾 IIFE
#   /*linger@<v>-hook-start*/ ... /*linger@<v>-hook-end*/         — quickAgentService inline hook
#   /*linger@<v>-calltool-start*/ ... /*linger@<v>-calltool-end*/ — callTool 内联拦截（additive）
#   <workbench>.linger.bak                                        — 参考副本：每次 install 刷新为「去掉全部
#                                                                   Linger 注入后的当前文件」；只给历史 Path B
#                                                                   还原和手工对照用，写失败回滚走内存原始字节
#
# 另：install / uninstall 成功写盘后会把 <app>/product.json 里 workbench 的 checksums 值定点改成新文件的
# base64(sha256)，否则 Cursor 启动时报「安装似乎已损坏 / [Unsupported]」（与 SandClaimer 的同步算法一致）。

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('install', 'uninstall', 'status')]
  [string]$Action,

  [Parameter(Mandatory = $true)]
  [string]$WorkbenchPath,

  [Parameter(Mandatory = $true)]
  [string]$LingerVersion
)

$ErrorActionPreference = 'Stop'
$env:LIB = $null
$env:INCLUDE = $null

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function To-Json {
  param([hashtable]$Obj)
  return ($Obj | ConvertTo-Json -Depth 4 -Compress)
}

function Fail {
  param([string]$Reason)
  Write-Output (To-Json @{ ok = $false; error = $Reason })
  exit 1
}

if (-not (Test-Path -LiteralPath $WorkbenchPath -PathType Leaf)) {
  Fail "workbench 文件不存在: $WorkbenchPath"
}

$backupPath = "$WorkbenchPath.linger.bak"
$iifeStart  = "/*linger@$LingerVersion-iife-start*/"
$iifeEnd    = "/*linger@$LingerVersion-iife-end*/"
$hookStart  = "/*linger@$LingerVersion-hook-start*/"
$hookEnd    = "/*linger@$LingerVersion-hook-end*/"
$ctStart    = "/*linger@$LingerVersion-calltool-start*/"
$ctEnd      = "/*linger@$LingerVersion-calltool-end*/"
$ctFallbackStart = "/*linger@$LingerVersion-calltool-fallback-start*/"
$ctFallbackEnd   = "/*linger@$LingerVersion-calltool-fallback-end*/"
$agentcapStart = "/*linger@$LingerVersion-agentcap-start*/"
$agentcapEnd   = "/*linger@$LingerVersion-agentcap-end*/"
$legacyPeerCtAnchor = ('/* ' + ('p' + 'chat') + '-mcp-tool-composer-bridge */')

function Read-WorkbenchText {
  return [System.IO.File]::ReadAllText($WorkbenchPath, [System.Text.Encoding]::UTF8)
}

function Write-WorkbenchText {
  param([string]$Text)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
  $tmp = "$WorkbenchPath.linger.tmp"
  [System.IO.File]::WriteAllBytes($tmp, $bytes)
  Move-Item -LiteralPath $tmp -Destination $WorkbenchPath -Force
}

function Get-Sha256Hash {
  param([byte[]]$Bytes)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return $sha.ComputeHash($Bytes) } finally { $sha.Dispose() }
}

function Get-Sha256Hex {
  param([byte[]]$Hash)
  return ([System.BitConverter]::ToString($Hash) -replace '-', '').ToLower()
}

# ─── product.json 校验值 ─────────────────────────────────────────────────────
# Cursor 把 out/ 下几个文件的 base64(sha256)（去掉尾部 '='）写在 product.json 的 checksums 里，启动时复算，
# 对不上就报「安装似乎已损坏 / [Unsupported]」。Linger 改了 workbench 就得把这一个值跟着改——否则不但
# Cursor 报损坏，SandClaimer 之类刚同步好的值也被撞成不一致。只定点替换那一个字串：不整文件重序列化
# （ConvertTo-Json 会重排键、转义、默认 -Depth 2 还会截断嵌套），BOM / 缩进 / 其它键一律字节不动。
#
# 键按**目标文件名**取，不写死 desktop：Cursor 3.18.9 有两套 workbench bundle——经典窗口加载
# workbench.desktop.main.js，glass 模式（Cursor 3 新界面）的窗口加载 workbench.glass.main.js，两份都要装。
# product.json 里只有 desktop 的键、没有 glass 的；键名写死时装 glass 会把 glass 的哈希写进 desktop 的键，
# Cursor 转而对 desktop 报损坏。没有键 = Cursor 不校验这个文件，跳过同步即可。
$workbenchFileName = [System.IO.Path]::GetFileName($WorkbenchPath)
$workbenchKind = 'other'
if ($workbenchFileName -eq 'workbench.glass.main.js') { $workbenchKind = 'glass' }
elseif ($workbenchFileName -eq 'workbench.desktop.main.js') { $workbenchKind = 'desktop' }
$productChecksumRx = '("vs/workbench/' + [System.Text.RegularExpressions.Regex]::Escape($workbenchFileName) + '"\s*:\s*")([A-Za-z0-9+/]+)(")'

function Get-ChecksumBase64 {
  param([byte[]]$Hash)
  return [System.Convert]::ToBase64String($Hash).TrimEnd('=')
}

# <app>/out/vs/workbench/workbench.desktop.main.js → <app>/product.json；不在标准布局里（测试夹具）就是 $null。
function Get-ProductJsonPath {
  # 不用 Split-Path：PowerShell 5.1 里 -LiteralPath 与 -Parent 不在同一参数集，会报 AmbiguousParameterSet。
  $appRoot = [System.IO.Path]::GetDirectoryName($WorkbenchPath)
  for ($i = 0; $i -lt 3; $i++) {
    if (-not $appRoot) { return $null }
    $appRoot = [System.IO.Path]::GetDirectoryName($appRoot)
  }
  if (-not $appRoot) { return $null }
  $candidate = Join-Path $appRoot 'product.json'
  if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  return $null
}

# 当前 product.json 里这个 workbench 的校验值是否等于 $Base64：$null = 没有 product.json，或这个文件在
# product.json 里没有校验键（glass bundle，Cursor 不校验它）；$false = 值对不上，或键出现了多处。
function Test-ProductChecksum {
  param([string]$Base64)
  $productPath = Get-ProductJsonPath
  if (-not $productPath) { return $null }
  $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($productPath))
  $hits = [System.Text.RegularExpressions.Regex]::Matches($text, $productChecksumRx)
  if ($hits.Count -eq 0) { return $null }
  if ($hits.Count -ne 1) { return $false }
  return ($hits[0].Groups[2].Value -eq $Base64)
}

# 把 product.json 里 workbench 的校验值改成 $WorkbenchBytes 的。永不抛错：补丁本体已经落盘，
# 校验值同步失败只该出现在 message 里，不能让整次安装报失败。返回一句给 message 用的说明。
function Sync-ProductChecksum {
  param([byte[]]$WorkbenchBytes)
  try {
    $productPath = Get-ProductJsonPath
    if (-not $productPath) { return '未找到 product.json，跳过校验值同步。' }
    $base64 = Get-ChecksumBase64 -Hash (Get-Sha256Hash -Bytes $WorkbenchBytes)
    $bytes = [System.IO.File]::ReadAllBytes($productPath)
    # GetString 把 BOM 留作 U+FEFF、GetBytes 再原样编回去，所以有 BOM 的文件也是逐字节往返。
    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    $hits = [System.Text.RegularExpressions.Regex]::Matches($text, $productChecksumRx)
    if ($hits.Count -eq 0) {
      return ('product.json 里没有 ' + $workbenchFileName + ' 的校验键（Cursor 不校验这个文件），跳过同步。')
    }
    if ($hits.Count -ne 1) {
      return ('product.json 里 ' + $workbenchFileName + ' 的校验键命中 ' + $hits.Count + ' 处（应为 1），未同步。')
    }
    $value = $hits[0].Groups[2]
    if ($value.Value -eq $base64) { return 'product.json 校验值已一致。' }
    $next = $text.Substring(0, $value.Index) + $base64 + $text.Substring($value.Index + $value.Length)
    $tmp = "$productPath.linger.tmp"
    [System.IO.File]::WriteAllBytes($tmp, [System.Text.Encoding]::UTF8.GetBytes($next))
    Move-Item -LiteralPath $tmp -Destination $productPath -Force
    return 'product.json 校验值已同步。'
  } catch {
    return ('product.json 校验值同步失败：' + $_.Exception.Message)
  }
}

function Patch-Status {
  $orig = Read-WorkbenchText
  $hasLingerIife = $orig.Contains($iifeStart)
  $hasLingerHook = $orig.Contains($hookStart)
  $hasLingerCtA  = $orig.Contains($ctStart)
  $hasLingerCtB  = $orig.Contains($ctFallbackStart)
  $hasLingerCt   = ($hasLingerCtA -or $hasLingerCtB)
  $ctPath        = if ($hasLingerCtA) { 'A' } elseif ($hasLingerCtB) { 'B' } else { $null }
  # CT 注入的站点数。新版 Cursor 有多条 MCP 调用路径，只盖住一条时 agent 调用可能
  # 走另一条——这个数让「装了但只装了一半」在状态里看得见。
  $ctSites       = [System.Text.RegularExpressions.Regex]::Matches(
    $orig, [System.Text.RegularExpressions.Regex]::Escape($ctStart)).Count
  $hasLingerAgentcap = $orig.Contains($agentcapStart)
  # hook 挂在哪个锚点上（注入时以注释留在块里）。旧版补丁没这条注释 → null。
  # 「已安装」不等于「挂对了类」：2026-09-07 就有过 hook 装进 smoke-test driver、从未被实例化的事。
  $hookAnchorMatch = [System.Text.RegularExpressions.Regex]::Match($orig, '/\*linger-hook-anchor:([\w\-]+)\*/')
  $hookAnchor    = if ($hasLingerHook -and $hookAnchorMatch.Success) { $hookAnchorMatch.Groups[1].Value } else { $null }
  $hasLegacyPeer      = $orig.Contains(('__' + ('p' + 'chat') + 'AutoChatComposer'))
  $hasBackup     = Test-Path -LiteralPath $backupPath -PathType Leaf
  # 一次哈希两种表示：hex 给状态 / 日志看，base64 去 '=' 是 Cursor product.json 里的写法。
  $hash          = Get-Sha256Hash -Bytes ([System.IO.File]::ReadAllBytes($WorkbenchPath))
  $sha           = Get-Sha256Hex -Hash $hash
  $productMatch  = Test-ProductChecksum -Base64 (Get-ChecksumBase64 -Hash $hash)
  return @{
    ok                     = $true
    hasLingerPatch         = ($hasLingerIife -or $hasLingerHook -or $hasLingerCt -or $hasLingerAgentcap)
    hasLingerIifePatch     = $hasLingerIife
    hasLingerHookPatch     = $hasLingerHook
    lingerHookAnchor       = $hookAnchor
    hasLingerCtPatch       = $hasLingerCt
    hasLingerAgentcapPatch = $hasLingerAgentcap
    lingerCtPath           = $ctPath
    lingerCtSites          = $ctSites
    hasLegacyPeerStamp          = $hasLegacyPeer
    hasLegacyPeerCtAnchor       = $orig.Contains($legacyPeerCtAnchor)
    hasBackup              = $hasBackup
    workbenchSha256        = $sha
    # $null = 这套布局里没有 product.json（测试夹具），或这个文件在 product.json 里没有校验键（glass）；
    # $false = 值对不上，或键出现了多处。
    productChecksumMatches = $productMatch
    productJsonPath        = (Get-ProductJsonPath)
    workbenchPath          = $WorkbenchPath
    # desktop / glass / other：Rust 侧按它聚合两份 bundle 的状态，前端文案也按它说「哪一份没装」。
    workbenchKind          = $workbenchKind
    backupPath             = $backupPath
    lingerVersion          = $LingerVersion
  }
}

# ─── Build trailing IIFE（心跳 + SSE，调用 __lingerAutoChatComposer） ──────
# 仅使用 inline hook 挂的 Linger 自研 __lingerAutoChatComposer；若没装（注入失败 / Cursor 升级
# 把 quickAgentService 改名导致 hook 锚点失配），则无可用 api（不再 fallback 到 Linger）。
function Build-IIFE {
  $port = 7801
  $iife = @"
$iifeStart
;(function(){try{
  if (typeof globalThis === "undefined") return;
  if (globalThis.__lingerComposerTrail && globalThis.__lingerComposerTrail.version === "$LingerVersion") return;
  globalThis.__lingerComposerTrail = { version: "$LingerVersion", installedAt: Date.now() };

  // Diff 1：每窗口稳定 clientId（linger 专用 sessionStorage key，绝不复用 Linger 的 __lingerAutoChatClientId）
  // + 工作区身份，供主进程把 composer.create 等命令「定向」到目标窗口（对齐 Linger register 的
  // clientId / workspacePaths / title(document.title) / focused）。均为只读，不碰 Linger。
  var LINGER_CLIENT_ID_KEY = "__lingerAutoChatClientId";
  function lingerClientId(){
    try {
      var ex = sessionStorage.getItem(LINGER_CLIENT_ID_KEY);
      if (ex) return ex;
      var id = "cursor-window-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(LINGER_CLIENT_ID_KEY, id);
      return id;
    } catch(_) { return "cursor-window-fallback"; }
  }
  var CLIENT_ID = lingerClientId();
  // UriComponents（IPC 过来的 URI，没有方法）-> 本地路径。Windows 上 path 形如 /c:/proj，
  // 前导斜杠要吃掉，否则拼出来的是 file:////c:/proj，面板那支 file:/// 解析认不出盘符。
  function lingerUriToPath(u){
    try {
      if (!u) return "";
      if (typeof u === "string") return u;
      if (u.fsPath) return String(u.fsPath);
      if (u.uri) return lingerUriToPath(u.uri);
      if (u.configPath) return lingerUriToPath(u.configPath);
      if (u.scheme && u.scheme !== "file") return "";
      var p = u.path ? String(u.path) : "";
      if (!p) return "";
      try { p = decodeURIComponent(p); } catch(_) {}
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
      return p;
    } catch(_) { return ""; }
  }
  // 工作区路径的权威来源是沙箱 preload 暴露的 window.vscode.context.configuration()
  // （见 Cursor 的 vs/base/parts/sandbox/electron-sandbox/preload.js）。
  //
  // 别再走 globalThis.process.env.WORKSPACE_FOLDER_PATHS：contextIsolation 下主世界里
  // 压根没有 process（只有 window.vscode.process），而 WORKSPACE_FOLDER_PATHS 本来也只在
  // 集成终端的环境里有。两头落空 ⇒ 心跳恒报空数组 ⇒ 面板那排窗口全叫「未识别工作区」，
  // 连会话标题模板都退化成整条窗口标题。旧路子留作兜底，万一遇上带 node 集成的构建。
  function lingerWorkspacePaths(){
    var out = [];
    function add(v){ var p = lingerUriToPath(v); if (p && out.indexOf(p) === -1) out.push(p); }
    try {
      var ctx = globalThis.vscode && globalThis.vscode.context;
      var cfg = (ctx && typeof ctx.configuration === "function") ? ctx.configuration() : null;
      if (cfg) {
        // 单文件夹窗口是 workspace.uri；多根窗口只有 workspace.configPath（.code-workspace 文件本身）。
        add(cfg.workspace);
        add(cfg.folderUri);
        add(cfg.workspaceUri);
      }
    } catch(_) {}
    try {
      var env = (typeof globalThis !== "undefined" && globalThis.process && globalThis.process.env) ? globalThis.process.env : null;
      var raw = env && env.WORKSPACE_FOLDER_PATHS ? env.WORKSPACE_FOLDER_PATHS : "";
      if (raw) String(raw).split(",").forEach(function(s){ var t = String(s||"").trim(); if (t && out.indexOf(t) === -1) out.push(t); });
    } catch(_) {}
    return out;
  }
  function lingerWindowTitle(){ try { return (typeof document!=="undefined" && document.title) ? document.title : ""; } catch(_){ return ""; } }
  function lingerFocused(){ try { return (typeof document!=="undefined" && typeof document.hasFocus==="function") ? document.hasFocus() : false; } catch(_){ return false; } }

  function targetApi(){
    try {
      var l = globalThis.__lingerAutoChatComposer;
      if (l && typeof l.listComposers === "function") return l;
    } catch(_){}
    return null;
  }
  function apiSource(){
    try {
      if (globalThis.__lingerAutoChatComposer && typeof globalThis.__lingerAutoChatComposer.listComposers === "function") return "linger";
    } catch(_){}
    return "none";
  }

  try { console.info("[Linger] trail loader v$LingerVersion ready, api=" + apiSource()); } catch(_){}

  var BRIDGE_BASE = "http://127.0.0.1:$port";
  function postJson(p, body){
    try {
      return fetch(BRIDGE_BASE + p, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store",
        mode: "cors"
      }).then(function(r){ return !!(r && r.ok); }).catch(function(){ return false; });
    } catch(_) { return Promise.resolve(false); }
  }

  // 4.3：心跳应答会下发 pollMs（composerModelPollMs），上报节奏自适应
  var pollMs = 2000;
  function postHeartbeat(body){
    try {
      return fetch(BRIDGE_BASE + "/linger-bridge/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store",
        mode: "cors"
      }).then(function(r){
        if (!r || !r.ok) return null;
        return r.json().catch(function(){ return null; });
      }).then(function(j){
        if (j && typeof j.pollMs === "number" && j.pollMs >= 500 && j.pollMs <= 60000) pollMs = j.pollMs;
        return true;
      }).catch(function(){ return false; });
    } catch(_) { return Promise.resolve(false); }
  }

  function tick(){
    try {
      var api = targetApi();
      var composers = [];
      try { composers = (api && typeof api.listComposers === "function") ? (api.listComposers() || []) : []; } catch(_){}
      composers.sort(function(a,b){
        var a0=(a&&a.lastUpdatedAt)||0, a1=(a&&a.convCkpt)||0;
        var b0=(b&&b.lastUpdatedAt)||0, b1=(b&&b.convCkpt)||0;
        return (b1>b0?b1:b0)-(a1>a0?a1:a0);
      });
      var trimmed = composers.map(function(c){
        var live = {};
        try { live = (api && typeof api.liveProjection === "function") ? (api.liveProjection(c) || {}) : {}; } catch(_){ live = {}; }
        return {
          composerId: c && c.composerId || "",
          name: c && c.name || "",
          status: c && c.status || "",
          text: c && typeof c.text === "string" ? c.text.slice(0, 200) : "",
          lastUpdatedAt: c && c.lastUpdatedAt || 0,
          model: c && typeof c.model === "string" ? c.model.slice(0, 80) : "",
          ctxPercent: c && c.ctx && typeof c.ctx.percent === "number" ? c.ctx.percent : null,
          ctxUsed: c && c.ctx && typeof c.ctx.used === "number" ? c.ctx.used : 0,
          ctxMax: c && c.ctx && typeof c.ctx.max === "number" ? c.ctx.max : 0,
          unifiedMode: live.unifiedMode || "agent",
          generating: !!live.generating,
          isSubagent: !!live.isSubagent,
          pendingDecision: live.pendingDecision || null,
          decisions: live.decisions || (live.pendingDecision ? [live.pendingDecision] : []),
          decisionCount: (live.decisions || (live.pendingDecision ? [live.pendingDecision] : [])).length,
          modelConfig: live.modelConfig || null
        };
      }).filter(function(row,index){return index<50||row.decisions.length>0;});
      var hb = {
        ts: Date.now(),
        url: (typeof location !== "undefined" && location && location.href) || "",
        composerCount: trimmed.length,
        proxyOnline: !!api,
        apiSource: apiSource(),
        clientId: CLIENT_ID,
        title: lingerWindowTitle(),
        workspacePaths: lingerWorkspacePaths(),
        focused: lingerFocused(),
        // glass（Cursor Agents）窗口不绑定文件夹，workspacePaths 恒空；项目在侧栏里，一个窗口 N 个。
        // 主进程据 workspaces 把这个窗口展开成「每项目一条」目标；经典窗口这三项是 false / "" / []。
        glass: !!(api && typeof api.isGlass === "function" && api.isGlass()),
        activeWorkspaceId: (api && typeof api.activeWorkspaceId === "function") ? (api.activeWorkspaceId() || "") : "",
        workspaces: (api && typeof api.listWorkspaces === "function") ? (api.listWorkspaces() || []) : [],
        // P2-I：上报已安装补丁版本，主进程据此做派发前「补丁版本匹配」健康预检（版本过旧→P0-A/B 权威信号缺失）。
        patchVersion: "$LingerVersion"
      };
      postHeartbeat(hb);
      postJson("/linger-bridge/composer/state", { ts: hb.ts, clientId: CLIENT_ID, composers: trimmed });
    } catch(_){}
  }
  setTimeout(function loop(){
    tick();
    try { setTimeout(loop, pollMs); } catch(_){}
  }, 2000);

  // ── Route B：流式镜像 Cursor 对话（不再依赖已废弃的 c.status；改为 lastUpdatedAt 近期变动 + 热窗驱动）──
  // 背景：新版 Cursor 的 composer 对象已无 status 字段（c.status 恒空），旧的 busy 正则判定永不触发，
  // 整条镜像（含思考过程）从不推送。改为：composer 的 lastUpdatedAt 最近有变动（近 RECENT_MS 内更新过，
  // 或相比上轮发生变化）= 有活动 → 进入热窗；热窗内每轮按 getConversation 内容 diff 推增量气泡；
  // 热窗到期且曾推过 → 补一帧 done 收尾。getConversation 对未加载/非热 composer 不调用，稳态开销近乎为零。
  var __lingerConvLast = {};       // composerId -> { bubbleId -> sig }（已推送签名）
  var __lingerConvUpd = {};        // composerId -> 上轮见到的 lastUpdatedAt
  var __lingerConvHotUntil = {};   // composerId -> 保持轮询到的时间戳（活动后热窗）
  var __lingerConvStreaming = {};  // composerId -> 是否已推过 delta（用于补 done）
  var __LINGER_RECENT_MS = 6000;   // lastUpdatedAt 距今多久内算「仍在活动」
  var __LINGER_HOT_MS = 10000;     // 末次活动后保持轮询的热窗时长（覆盖思考/工具调用的稀疏间隔）
  function __lingerExtractImages(b){
    try{
      var src = null;
      if (b && b.context && Array.isArray(b.context.selectedImages) && b.context.selectedImages.length) src = b.context.selectedImages;
      else if (b && Array.isArray(b.selectedImages) && b.selectedImages.length) src = b.selectedImages;
      else if (b && Array.isArray(b.images)) src = b.images;
      if (!src) return [];
      var out = [];
      for (var i = 0; i < src.length && out.length < 8; i++) {
        var it = src[i]; if (!it || typeof it !== "object") continue;
        var path = typeof it.path === "string" ? it.path : "";
        if (!path.trim()) continue;
        if (path.length > 512) path = path.slice(0, 512);
        var row = { uuid: typeof it.uuid === "string" ? it.uuid : "", path: path };
        if (it.dimension && typeof it.dimension === "object") row.dimension = it.dimension;
        out.push(row);
      }
      return out;
    } catch(_){ return []; }
  }
  function __lingerConvDiff(cid, conv){
    var last = __lingerConvLast[cid] || (__lingerConvLast[cid] = {});
    var deltas = [];
    for (var j = 0; j < conv.length; j++) {
      var b = conv[j]; if (!b || !b.bubbleId) continue;
      var t = typeof b.text === "string" ? b.text : "";
      var th = typeof b.thinking === "string" ? b.thinking : "";
      var imgs = __lingerExtractImages(b);
      var sig; try { sig = JSON.stringify({ t: t, th: th, cb: b.codeBlocks || [], tl: b.tool || null, tr: b.toolResult || "", rf: b.refs || [], im: imgs }); } catch(_){ sig = th + "\u0000" + t; }
      if (last[b.bubbleId] !== sig) { last[b.bubbleId] = sig; deltas.push({ bubbleId: b.bubbleId, type: b.type, text: t, thinking: th, codeBlocks: b.codeBlocks || [], tool: b.tool || null, toolResult: b.toolResult || "", refs: b.refs || [], selectedImages: imgs }); }
    }
    return deltas;
  }
  function __lingerStreamTick(){
    try {
      var api = targetApi();
      if (!api || typeof api.getConversation !== "function") return;
      var comps = [];
      try { comps = api.listComposers() || []; } catch(_){ comps = []; }
      var seen = {};
      var now = Date.now();
      for (var k = 0; k < comps.length; k++) {
        var c = comps[k]; if (!c || !c.composerId) continue;
        var cid = c.composerId; seen[cid] = true;
        // 3.7.x：AI 回复期间仅 conversationCheckpointLastUpdatedAt 递增，lastUpdatedAt 只在元数据变更时更新；取两者较大值判活动
        var upd0 = (typeof c.lastUpdatedAt === "number" && c.lastUpdatedAt) || 0;
        var ckpt = (typeof c.convCkpt === "number" && c.convCkpt) || 0;
        var upd = ckpt > upd0 ? ckpt : upd0;
        var prevUpd = __lingerConvUpd[cid];
        var updChanged = (prevUpd !== undefined) && (upd !== prevUpd);
        var recent = upd && (now - upd < __LINGER_RECENT_MS);
        __lingerConvUpd[cid] = upd;
        if (updChanged || recent) __lingerConvHotUntil[cid] = now + __LINGER_HOT_MS;
        var hot = __lingerConvHotUntil[cid] && now < __lingerConvHotUntil[cid];
        if (!hot) {
          if (__lingerConvStreaming[cid]) {
            postJson("/linger-bridge/conversation", { ts: now, composerId: cid, clientId: CLIENT_ID, bubbles: [], done: true });
            delete __lingerConvStreaming[cid];
          }
          if (__lingerConvLast[cid]) delete __lingerConvLast[cid];
          if (__lingerConvHotUntil[cid]) delete __lingerConvHotUntil[cid];
          continue;
        }
        var conv = [];
        try { conv = api.getConversation(cid) || []; } catch(_){ conv = []; }
        var deltas = __lingerConvDiff(cid, conv);
        if (deltas.length) {
          __lingerConvStreaming[cid] = true;
          __lingerConvHotUntil[cid] = now + __LINGER_HOT_MS;
          postJson("/linger-bridge/conversation", { ts: now, composerId: cid, clientId: CLIENT_ID, bubbles: deltas, done: false });
        }
      }
      for (var id in __lingerConvStreaming) {
        if (!seen[id]) {
          postJson("/linger-bridge/conversation", { ts: now, composerId: id, clientId: CLIENT_ID, bubbles: [], done: true });
          delete __lingerConvStreaming[id]; delete __lingerConvLast[id]; delete __lingerConvHotUntil[id]; delete __lingerConvUpd[id];
        }
      }
    } catch(_){}
  }
  setTimeout(function sloop(){
    __lingerStreamTick();
    try { setTimeout(sloop, 100); } catch(_){}
  }, 2500);

  // ── SSE 通道：接收主进程下发的命令 ──────────────────────────────────
  var sseBackoff = 1000;
  var sseEs = null;
  async function execCommand(frame){
    var id = frame && frame.id;
    var cmd = frame && frame.cmd;
    var payload = (frame && frame.payload) || {};
    var api = targetApi();
    if (!api) {
      return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "no linger composer hook available (reinstall patch & restart Cursor)" });
    }
    var task;
    try {
      if (payload.expectedClientAccount) {
        var account = typeof api.accountIdentity === "function" ? await api.accountIdentity() : null;
        if (!account || account.key !== payload.expectedClientAccount) throw Error("Cursor 执行窗口的登录身份已变化");
      }
      if (cmd === "account.identity") {
        task = Promise.resolve(typeof api.accountIdentity === "function" ? api.accountIdentity() : null);
      } else if (cmd === "composer.stop") {
        task = Promise.resolve(api.stopByComposerId(payload.composerId));
      } else if (cmd === "composer.submit") {
        task = Promise.resolve(api.submitByComposerId(payload.composerId, payload.text, payload.options));
      } else if (cmd === "composer.getDecisionStatus") {
        if (typeof api.getDecisionStatus !== "function") throw Error("getDecisionStatus not available (reinstall patch & restart Cursor)");
        task = Promise.resolve(api.getDecisionStatus(payload.composerId,payload.bubbleId));
      } else if (cmd === "composer.getStatus") {
        if (typeof api.getStatus === "function") {
          task = Promise.resolve(api.getStatus(payload.composerId));
        } else {
          var all = api.listComposers() || [];
          var c = all.find(function(x){ return x.composerId === payload.composerId; });
          task = Promise.resolve(c || null);
        }
      } else if (cmd === "composer.create") {
        var fn = api.createAndSubmit || api.createAgent;
        task = Promise.resolve(fn ? fn(payload.text, payload.title, payload.options) : null);
      } else if (cmd === "composer.listModels") {
        // 热替换过 hook 对象但末尾 IIFE 还是新的时会走到这里；报出来比回一个空清单强，
        // 空清单在面板上和「这台机器就只有 Auto」长得一模一样。
        if (typeof api.listModels !== "function") {
          return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "listModels not available (reinstall patch & restart Cursor)" });
        }
        task = Promise.resolve(api.listModels());
      } else if (cmd === "composer.delete") {
        task = Promise.resolve(api.deleteByComposerId(payload.composerId));
      } else if (cmd === "composer.probe") {
        task = Promise.resolve(typeof api.probe === "function" ? api.probe(payload.composerId) : { error: "probe not available (reinstall patch & restart Cursor)" });
      } else if (cmd === "composer.select") {
        task = Promise.resolve(typeof api.selectByComposerId === "function" ? api.selectByComposerId(payload.composerId) : { ok:false, error: "select not available (reinstall patch & restart Cursor)" });
      } else if (cmd === "composer.setMode") {
        if (typeof api.setModeByComposerId !== "function") {
          return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "setMode not available (reinstall patch & restart Cursor)" });
        }
        task = Promise.resolve(api.setModeByComposerId(payload.composerId, payload.mode));
      } else if (cmd === "composer.setModel") {
        if (typeof api.setModelByComposerId !== "function") {
          return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "setModel not available (reinstall patch & restart Cursor)" });
        }
        task = Promise.resolve(api.setModelByComposerId(payload.composerId, payload));
      } else if (cmd === "composer.resolveDecision") {
        if (typeof api.resolveDecisionByComposerId !== "function") {
          return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "resolveDecision not available (reinstall patch & restart Cursor)" });
        }
        task = Promise.resolve(api.resolveDecisionByComposerId(payload));
      } else {
        return postJson("/linger-bridge/command-result", { id: id, ok: false, error: "unknown cmd: " + cmd });
      }
    } catch (e) {
      return postJson("/linger-bridge/command-result", { id: id, ok: false, error: String(e && e.message || e) });
    }
    return task.then(function(result){
      var safe = null;
      try { safe = result == null ? null : JSON.parse(JSON.stringify(result)); } catch (_) { safe = String(result); }
      return postJson("/linger-bridge/command-result", { id: id, ok: true, result: safe });
    }).catch(function(err){
      return postJson("/linger-bridge/command-result", { id: id, ok: false, error: String(err && err.message || err) });
    });
  }
  function connectSse(){
    try {
      if (sseEs) { try { sseEs.close(); } catch(_){} sseEs = null; }
      if (typeof EventSource === "undefined") return;
      sseEs = new EventSource(BRIDGE_BASE + "/linger-bridge/events?clientId=" + encodeURIComponent(CLIENT_ID));
      sseEs.addEventListener("hello", function(){
        sseBackoff = 1000;
        try { console.info("[Linger] SSE channel connected"); } catch(_){}
      });
      sseEs.addEventListener("ping", function(){});
      sseEs.addEventListener("command", function(ev){
        try { var frame = JSON.parse(ev.data); execCommand(frame); }
        catch (e) { try { console.error("[Linger] SSE command parse failed", e); } catch(_){} }
      });
      sseEs.onerror = function(){
        try { sseEs && sseEs.close(); } catch(_){}
        sseEs = null;
        var delay = sseBackoff;
        sseBackoff = Math.min(sseBackoff * 2, 30000);
        setTimeout(connectSse, delay);
      };
    } catch (e) {
      try { console.error("[Linger] SSE connect failed", e); } catch(_){}
      setTimeout(connectSse, 5000);
    }
  }
  setTimeout(connectSse, 3000);

  // ── Phase 0-B：自跑 2×2 生成实验（skipSelect × submit 第三参 opts）──────────
  // 触发条件：本机 127.0.0.1:7899 有「已武装」的 collector（=用户主动跑了 phase0-run.ps1）。
  // 无 collector / 未武装 → 静默 no-op（对普通 Cursor 零副作用）。collector 的 /phase0/armed
  // 为一次性消费：多窗口下只有第一个抢到 armed:true 的窗口执行，避免重复建 composer。
  var PHASE0_BASE = "http://127.0.0.1:7899";
  function phase0Get(p){
    try{
      return fetch(PHASE0_BASE+p,{method:"GET",cache:"no-store",credentials:"omit",mode:"cors"})
        .then(function(r){ return (r&&r.ok)?r.json().catch(function(){return null;}):null; })
        .catch(function(){ return null; });
    }catch(_){ return Promise.resolve(null); }
  }
  function phase0Post(p,body){
    try{
      return fetch(PHASE0_BASE+p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",credentials:"omit",mode:"cors"})
        .then(function(r){ return !!(r&&r.ok); }).catch(function(){ return false; });
    }catch(_){ return Promise.resolve(false); }
  }
  function phase0Sleep(ms){ return new Promise(function(res){ try{setTimeout(res,ms);}catch(_){res();} }); }
  async function phase0Sample(api,cid){
    var st=null,pr=null;
    try{ st=await api.getStatus(cid); }catch(_){}
    try{ pr=(typeof api.probe==="function")?api.probe(cid):null; }catch(_){}
    var cb=(pr&&pr.convBubbles)||{};
    return {
      running: st?st.lingerIsComposerRunning:null,
      generating: st?st.lingerIsGenerating:null,
      status: (st&&typeof st.status==="string")?st.status:"",
      textLen: (st&&typeof st.text==="string")?st.text.length:0,
      upd: (st&&typeof st.lastUpdatedAt==="number")?st.lastUpdatedAt:0,
      loaded: (cb&&("loaded" in cb))?cb.loaded:null,
      convTotal: (cb&&typeof cb.total==="number")?cb.total:0,
      nonEmptyText: (cb&&typeof cb.nonEmptyText==="number")?cb.nonEmptyText:0,
      assistantContent: (cb&&typeof cb.assistantContent==="number")?cb.assistantContent:0
    };
  }
  async function phase0Run(){
    try{
      if(globalThis.__lingerPhase0Started) return;
      globalThis.__lingerPhase0Started=true;
      var arm=await phase0Get("/phase0/armed");
      if(!arm||!arm.armed) return;
      var api=targetApi();
      if(!api||typeof api.phase0Create!=="function"){
        await phase0Post("/phase0/result",{ok:false,error:"phase0Create unavailable (reinstall patch & restart Cursor)",patchVersion:"$LingerVersion"});
        return;
      }
      var windowMs=(arm&&typeof arm.windowMs==="number"&&arm.windowMs>=20000)?arm.windowMs:120000;
      var prompt=(arm&&typeof arm.prompt==="string"&&arm.prompt)?arm.prompt:"PHASE0 probe: reply with exactly the token PHASE0_OK and nothing else.";
      try{ console.info("[Linger][phase0] armed; running 2x2, windowMs="+windowMs); }catch(_){}
      var cells=[
        {id:"A_skipFalse_bgTrue", skipSelect:false, submitOpts:{background:true}},
        {id:"B_skipFalse_bgEmpty", skipSelect:false, submitOpts:{}},
        {id:"C_skipTrue_bgTrue", skipSelect:true, submitOpts:{background:true}},
        {id:"D_linger_skipTrue_bgEmpty", skipSelect:true, submitOpts:{}}
      ];
      var runs=[];
      for(var i=0;i<cells.length;i++){
        var cell=cells[i];
        var rec={cell:cell,composerId:"",createError:null,submitError:null,samples:[],maxAssistantContent:0,maxTextLen:0,maxConvTotal:0,baseUpd:0,maxUpd:0,everRunning:false,everGenerating:false};
        try{
          var r=await api.phase0Create(prompt,"Phase0-"+cell.id,cell.skipSelect,cell.submitOpts);
          rec.composerId=(r&&r.composerId)||"";
          rec.submitError=(r&&r.submitError)||null;
        }catch(e){ rec.createError=String(e&&e.message||e); }
        runs.push(rec);
        await phase0Sleep(1200);
      }
      var startedAt=Date.now();
      var stepMs=3000;
      while(Date.now()-startedAt<windowMs){
        for(var j=0;j<runs.length;j++){
          var rc=runs[j]; if(!rc.composerId) continue;
          var s=await phase0Sample(api,rc.composerId);
          rc.samples.push({t:Date.now()-startedAt,a:s.assistantContent,tl:s.textLen,ct:s.convTotal,upd:s.upd,r:s.running,g:s.generating,st:s.status,ld:s.loaded});
          if(s.assistantContent>rc.maxAssistantContent)rc.maxAssistantContent=s.assistantContent;
          if(s.textLen>rc.maxTextLen)rc.maxTextLen=s.textLen;
          if(s.convTotal>rc.maxConvTotal)rc.maxConvTotal=s.convTotal;
          if(s.upd>0){ if(rc.baseUpd===0)rc.baseUpd=s.upd; if(s.upd>rc.maxUpd)rc.maxUpd=s.upd; }
          if(s.running===true)rc.everRunning=true;
          if(s.generating===true)rc.everGenerating=true;
        }
        await phase0Sleep(stepMs);
      }
      // 末段：强制 select 加载每个 composer（破 loaded=false 失明），读定论 assistantContent。
      for(var q=0;q<runs.length;q++){
        var rq=runs[q]; if(!rq.composerId){ continue; }
        try{ if(typeof api.selectByComposerId==="function") await api.selectByComposerId(rq.composerId); }catch(_){}
        await phase0Sleep(2500);
        var fs=await phase0Sample(api,rq.composerId);
        rq.finalLoaded=fs.loaded;
        rq.finalAssistantContent=fs.assistantContent;
        rq.finalTextLen=fs.textLen;
        rq.finalConvTotal=fs.convTotal;
        if(fs.assistantContent>rq.maxAssistantContent)rq.maxAssistantContent=fs.assistantContent;
      }
      for(var m=0;m<runs.length;m++){
        var arr=runs[m].samples;
        if(arr.length>40){ var keep=Math.ceil(arr.length/40); runs[m].samples=arr.filter(function(_x,idx){ return idx%keep===0; }); }
      }
      var summary=runs.map(function(rc){
        var updAdvanced=(rc.maxUpd>0&&rc.baseUpd>0)?(rc.maxUpd-rc.baseUpd):0;
        var finalAC=(typeof rc.finalAssistantContent==="number")?rc.finalAssistantContent:0;
        return {cell:rc.cell.id,skipSelect:rc.cell.skipSelect,submitOpts:rc.cell.submitOpts,composerId:rc.composerId,createError:rc.createError,submitError:rc.submitError,generated:(rc.maxAssistantContent>=1||finalAC>=1),finalAssistantContent:finalAC,finalLoaded:(typeof rc.finalLoaded==="undefined")?null:rc.finalLoaded,finalTextLen:(typeof rc.finalTextLen==="number")?rc.finalTextLen:0,maxAssistantContent:rc.maxAssistantContent,maxTextLen:rc.maxTextLen,maxConvTotal:rc.maxConvTotal,updAdvancedMs:updAdvanced,everRunning:rc.everRunning,everGenerating:rc.everGenerating};
      });
      await phase0Post("/phase0/result",{ok:true,ts:Date.now(),patchVersion:"$LingerVersion",windowMs:windowMs,prompt:prompt,summary:summary,runs:runs});
      try{ console.info("[Linger][phase0] 2x2 done",summary); }catch(_){}
    }catch(e){
      try{ await phase0Post("/phase0/result",{ok:false,error:String(e&&e.message||e),patchVersion:"$LingerVersion"}); }catch(_){}
    }
  }
  setTimeout(function(){ try{ phase0Run(); }catch(_){} }, 8000);

} catch (e) { try { console.error("[Linger] outer init failed", e); } catch(_){} }})();
$iifeEnd
"@
  return $iife
}

# ─── Build inline hook IIFE for quickAgentService constructor ─────────────
# Anchor: `,this.composerService=$1,this.composerChatService=$2,this.composerDataService=$3,`
# 注入位置：在第三个赋值后追加 IIFE（用闭包捕获 $1/$2/$3，挂 __lingerAutoChatComposer 真实实现）
function Build-InlineHook {
  param(
    [string]$VarComposerService,
    [string]$VarComposerChatService,
    [string]$VarComposerDataService,
    # 命中的锚点名，以注释形式留在块里：status 靠它回答「hook 到底挂在哪个类上」，
    # 不必再反查 42 MB 的 bundle。只允许 [\w-]，防止把注释闭合掉。
    [string]$AnchorName = 'unknown'
  )
  $t = $VarComposerService
  $i = $VarComposerChatService
  $r = $VarComposerDataService
  $anchorTag = ($AnchorName -replace '[^\w\-]', '')
  $body = @"
$hookStart/*linger-hook-anchor:$anchorTag*/(()=>{try{
var n=globalThis;
if(n.__lingerAutoChatComposer&&n.__lingerAutoChatComposer.version==="$LingerVersion")return;
var __lingerComposerService=$t,__lingerComposerChatService=$i,__lingerComposerDataService=$r;
// glass（Cursor Agents 窗口）：一个窗口装 N 个项目，composerService / composerChatService 每项目一份，
// 这个 hook 只绑了「第一个被构造」的那份。项目列表、当前项目、建 agent 的入口都挂在窗口级服务上，
// 顺着 ComposerService 自己的 instantiationService 的 _parent 链、按服务名（ServiceIdentifier.toString()）去拿。
var __lingerSvcCache={};
function __lingerFindService(name){
  if(__lingerSvcCache[name])return __lingerSvcCache[name];
  var found=null;
  try{
    var inst=__lingerComposerService&&__lingerComposerService.instantiationService;
    outer:for(var s=inst;s;s=s._parent){
      var entries=s._services&&s._services._entries;
      if(!entries||typeof entries.keys!=="function")continue;
      for(var k of entries.keys()){
        if(k&&String(k)===name){
          try{found=inst.invokeFunction(function(a){return a.get(k);})||null;}catch(_){found=null;}
          break outer;
        }
      }
    }
  }catch(_){found=null;}
  if(found)__lingerSvcCache[name]=found;
  return found;
}
function __lingerIsGlass(){
  try{var env=__lingerFindService("environmentService");if(env&&typeof env.isGlass==="boolean")return env.isGlass;}catch(_){}
  return !!__lingerFindService("glassWorkspacesService");
}
var __lingerStopSuppress={};
var __lingerStopSuppressMs=30*60*1000;
function __lingerLooksLikeBgResume(text){
  return String(text||"").indexOf("Briefly inform the user about the task result")>=0;
}
function __lingerInStopSuppress(id){
  var t=__lingerStopSuppress[id];
  return typeof t==="number"&&(Date.now()-t)<__lingerStopSuppressMs;
}
function __lingerWrapSubmitOnce(){
  var svc=__lingerComposerChatService;
  if(!svc||typeof svc.submitChatMaybeAbortCurrent!=="function"||svc.__lingerSubmitWrapped)return;
  var orig=svc.submitChatMaybeAbortCurrent.bind(svc);
  svc.submitChatMaybeAbortCurrent=function(composerId,text,opts){
    if(__lingerInStopSuppress(composerId)&&__lingerLooksLikeBgResume(text)){
      try{if(typeof __lingerComposerService.cancelCurrentStep==="function")__lingerComposerService.cancelCurrentStep(composerId,{focusBottomInput:false});}catch(_){}
      return Promise.resolve({ok:true,suppressed:"bg-resume"});
    }
    return orig(composerId,text,opts);
  };
  svc.__lingerSubmitWrapped=true;
}
function __lingerAbortChat(composerId){
  var svcs=[__lingerComposerChatService,__lingerComposerService,__lingerComposerDataService];
  var names=["abortChatAndWaitForFinish","abortChat"];
  for(var s=0;s<svcs.length;s++){
    for(var n=0;n<names.length;n++){
      if(svcs[s]&&typeof svcs[s][names[n]]==="function"){
        var name=names[n];
        var fn=svcs[s][name];
        return Promise.race([
          Promise.resolve(fn.call(svcs[s],composerId)),
          new Promise(function(res){setTimeout(function(){res("timeout");},2000);})
        ]).then(function(){return name;},function(){return name;});
      }
    }
  }
  return Promise.resolve("");
}
__lingerWrapSubmitOnce();
// UriComponents（可能是没 revive 的纯对象）-> 本地路径；Windows 上 path 形如 /c:/proj，吃掉前导斜杠。
function __lingerWsPath(u){
  try{
    if(!u)return"";
    if(typeof u==="string")return u;
    if(u.fsPath)return String(u.fsPath);
    if(u.scheme&&u.scheme!=="file")return"";
    var p=u.path?String(u.path):"";
    if(!p)return"";
    try{p=decodeURIComponent(p);}catch(_){}
    if(/^\/[A-Za-z]:/.test(p))p=p.slice(1);
    return p;
  }catch(_){return"";}
}
function __lingerGlassActiveWorkspace(){
  try{
    var aws=__lingerFindService("glassActiveWorkspaceService");
    var a=aws&&typeof aws.getActiveWorkspaceIdentifier==="function"?aws.getActiveWorkspaceIdentifier():null;
    return a&&a.id?a:null;
  }catch(_){return null;}
}
function __lingerGlassSidebarWorkspaces(){
  try{
    var gws=__lingerFindService("glassWorkspacesService");
    var list=(gws&&gws.sidebarProjects&&gws.sidebarProjects.value)||[];
    var out=[];
    for(var i=0;i<list.length;i++){
      var p=list[i];
      var w=p&&p.type==="workspace"&&p.workspaceIdentifier;
      if(w&&w.id)out.push(p);
    }
    return out;
  }catch(_){return[];}
}
function __lingerBasename(p){try{var s=String(p||"").replace(/[\\\/]+$/,"");var m=/[^\\\/]+$/.exec(s);return m?m[0]:s;}catch(_){return"";}}
// "https://github.com/o/r.git" / "git@host:o/r.git" -> 比对用的 "host/o/r"（小写）与显示用的 "o/r"。
function __lingerRepoKey(url){
  try{
    var s=String(url||"").trim().toLowerCase().replace(/\.git$/,"").replace(/\/+$/,"");
    s=s.replace(/^[a-z][a-z0-9+.-]*:\/\//,"").replace(/^[^@\/]+@/,"").replace(/:(?=[^\/])/,"/");
    return s;
  }catch(_){return"";}
}
function __lingerRepoName(url){
  try{var k=__lingerRepoKey(url);var m=/([^\/]+\/[^\/]+)$/.exec(k);return m?m[1]:k;}catch(_){return"";}
}
// Agents 窗口「有哪些项目」的权威来源不是一张表，而是两张的并集：
//   1) 有 agent 的工作区——侧栏「Repositories」列的就是这些（按 repo 归组、只列还有未归档 agent 的）；
//   2) 用户手动添加的项目（glass.additionalProjects）——Cursor 自己的「新建 agent」选项目器也列它们。
// 再去掉用户从侧栏移掉的（removedProjects，按工作区 id 或 repo URL 匹配）。
// 2026-09-08 真机：只看 2) 时手机只列出 2 个，而侧栏里是 4 个仓库。
// 返回 { order:[id…], byId:{ id -> {ws,id,name,path,lastUsedAt,agents,pinned} } }，按最近活动降序。
function __lingerGlassProjectMap(){
  var byId={},order=[];
  function add(ws,name,lastUsed,fromAgent){
    if(!ws||!ws.id)return;
    var path=__lingerWsPath(ws.uri)||__lingerWsPath(ws.configPath);
    if(!path)return;
    var id=String(ws.id),e=byId[id];
    if(!e){e={ws:ws,id:id,name:"",path:path,lastUsedAt:0,agents:0,pinned:false};byId[id]=e;order.push(id);}
    if(name&&!e.name)e.name=String(name);
    if(typeof lastUsed==="number"&&lastUsed>e.lastUsedAt)e.lastUsedAt=lastUsed;
    if(fromAgent)e.agents++;else e.pinned=true;
  }
  try{
    var repo=__lingerFindService("agentRepositoryService");
    var heads=(repo&&repo.agents&&repo.agents.value)||[];
    for(var i=0;i<heads.length;i++){
      var h=heads[i];
      if(!h||h.source!=="local")continue;
      if(h.isArchived&&h.isArchived.value===true)continue;
      var env=h.environment&&h.environment.value!==undefined?h.environment.value:h.environment;
      var upd=h.lastUpdatedAt&&typeof h.lastUpdatedAt.value==="number"?h.lastUpdatedAt.value:(typeof h.lastUpdatedAt==="number"?h.lastUpdatedAt:0);
      add(env,"",upd,true);
    }
  }catch(_){}
  try{
    var list=__lingerGlassSidebarWorkspaces();
    for(var j=0;j<list.length;j++){var p=list[j];add(p.workspaceIdentifier,p.name,typeof p.lastUsedAt==="number"?p.lastUsedAt:0,false);}
  }catch(_){}
  try{
    var gws=__lingerFindService("glassWorkspacesService");
    var removed=(gws&&gws.removedProjects&&gws.removedProjects.value)||[];
    var removedIds={},removedRepos={};
    for(var r=0;r<removed.length;r++){
      var rp=removed[r];if(!rp)continue;
      if(rp.type==="workspace"&&rp.workspaceIdentifier&&rp.workspaceIdentifier.id)removedIds[String(rp.workspaceIdentifier.id)]=true;
      if(rp.type==="repo"&&Array.isArray(rp.repoUrls))for(var q=0;q<rp.repoUrls.length;q++){var rk=__lingerRepoKey(rp.repoUrls[q]);if(rk)removedRepos[rk]=true;}
    }
    var kept=[];
    for(var k=0;k<order.length;k++){
      var e=byId[order[k]];
      if(removedIds[e.id]){delete byId[e.id];continue;}
      var urls=[];
      try{urls=(gws&&typeof gws.getWorkspaceRepoUrls==="function"?gws.getWorkspaceRepoUrls(e.ws):[])||[];}catch(_){urls=[];}
      e.repoUrls=urls;
      var gone=false;
      for(var u=0;u<urls.length;u++){if(removedRepos[__lingerRepoKey(urls[u])]){gone=true;break;}}
      if(gone){delete byId[e.id];continue;}
      kept.push(e.id);
    }
    order=kept;
  }catch(_){}
  order.sort(function(a,b){return byId[b].lastUsedAt-byId[a].lastUsedAt;});
  return{order:order,byId:byId};
}
function __lingerGlassProjects(){
  var out=[];
  try{
    var map=__lingerGlassProjectMap();
    var active=__lingerGlassActiveWorkspace();
    var mats=[];
    try{var wcs=__lingerFindService("workspaceCollectionService");mats=(wcs&&typeof wcs.getMaterializedWorkspaceIdentifiers==="function"?wcs.getMaterializedWorkspaceIdentifiers():[])||[];}catch(_){mats=[];}
    for(var i=0;i<map.order.length&&out.length<30;i++){
      var e=map.byId[map.order[i]],w=e.ws;
      var urls=e.repoUrls||[];
      out.push({
        id:e.id,
        name:String(e.name||__lingerBasename(e.path)).slice(0,80),
        path:String(e.path).slice(0,260),
        repoName:(urls.length?__lingerRepoName(urls[0]):"").slice(0,120),
        kind:w.uri?"folder":(w.configPath?"multi-root":"unknown"),
        active:!!(active&&active.id===w.id),
        materialized:mats.some(function(m){return !!(m&&m.id===w.id);}),
        lastUsedAt:e.lastUsedAt,
        agents:e.agents,
        pinned:e.pinned
      });
    }
  }catch(_){}
  return out;
}
// 按 id 找 workspaceIdentifier 原对象（createAgent 要的就是它）。没给 id 取当前项目；当前项目不在项目表里
// （空态 / 根工作区）就取最近活动的那个；给了 id 但表里没有再去已实体化的表里找；都没有回 null。
function __lingerGlassWorkspaceIdentifier(id){
  try{
    var map=__lingerGlassProjectMap();
    var want=id?String(id):"";
    if(!want){var active=__lingerGlassActiveWorkspace();want=active?String(active.id):"";}
    if(want&&map.byId[want])return map.byId[want].ws;
    if(!id)return map.order.length?map.byId[map.order[0]].ws:null;
    var wcs=__lingerFindService("workspaceCollectionService");
    var mats=(wcs&&typeof wcs.getMaterializedWorkspaceIdentifiers==="function"?wcs.getMaterializedWorkspaceIdentifiers():[])||[];
    for(var j=0;j<mats.length;j++){if(mats[j]&&mats[j].id===want)return mats[j];}
  }catch(_){}
  return null;
}
function __lingerUuid(){
  try{if(typeof crypto!=="undefined"&&typeof crypto.randomUUID==="function")return crypto.randomUUID();}catch(_){}
  var b=new Uint8Array(16);
  try{crypto.getRandomValues(b);}catch(_){for(var i=0;i<16;i++)b[i]=Math.floor(Math.random()*256);}
  b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;
  var h=Array.prototype.map.call(b,function(x){return(x<16?"0":"")+x.toString(16);}).join("");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
// createAgent 返回的是引用计数句柄，计数归零时空闲 agent 可能被卸载；先留着，composer.delete 时释放。
var __lingerAgentRefs={};
function __lingerResolveComposerIdByToolCallId(a){
  try{
    if(!a)return"";
    var all=__lingerComposerDataService.allComposersData?.allComposers||[];
    for(var u of all){
      var h=u&&u.composerId;
      if(!h)continue;
      var m=null;
      try{m=__lingerComposerDataService.getHandleIfLoaded_MIGRATED?.(h)||__lingerComposerDataService.getHandleIfLoaded?.(h)||null;}catch(_){m=null;}
      if(!m)continue;
      try{
        var c=__lingerComposerDataService.getToolFormer?.(m),
            p=c&&c.getBubbleIdByToolCallId?.(a);
        if(p)return h;
      }catch(_){}
    }
  }catch(_){}
  return"";
}
function __lingerModelOf(a){
  try{
    if(!a)return"";
    if(typeof a.model==="string"&&a.model)return a.model;
    if(typeof a.modelName==="string"&&a.modelName)return a.modelName;
    var mc=a.modelConfig||a.modelConfiguration||null;
    if(mc){
      if(typeof mc.displayName==="string"&&mc.displayName)return mc.displayName;
      if(typeof mc.modelName==="string"&&mc.modelName)return mc.modelName;
      if(typeof mc.name==="string"&&mc.name)return mc.name;
    }
    if(typeof a.latestModelName==="string"&&a.latestModelName)return a.latestModelName;
  }catch(_){}
  return"";
}
function __lingerNum2(){
  for(var i=0;i<arguments.length;i++){var v=arguments[i];if(typeof v==="number"&&isFinite(v)&&v>0)return v;}
  return 0;
}
// 4.5：从 composer 对象多候选读取上下文使用量（字段名未知，尽力而为；读不到返回 null）。
function __lingerCtxOf(a){
  try{
    if(!a)return null;
    var direct=[a.contextUsagePercent,a.contextPercent,a.usagePercent,a.contextUsageRatio,a.contextRatio,a.percentContextUsed];
    for(var i=0;i<direct.length;i++){
      var p=direct[i];
      if(typeof p==="number"&&isFinite(p)){
        var pct=p<=1?p*100:p;
        if(pct>=0&&pct<=100)return{percent:Math.round(pct),used:0,max:0};
      }
    }
    var u=__lingerNum2(a.usedTokens,a.tokenCount,a.totalTokens,a.contextTokens,a.promptTokens,a.usage&&(a.usage.totalTokens||a.usage.used||a.usage.promptTokens));
    var m=__lingerNum2(a.contextWindow,a.contextWindowSize,a.maxTokens,a.maxContextTokens,a.modelContextWindow,a.modelConfig&&(a.modelConfig.contextWindow||a.modelConfig.maxTokens),a.usage&&(a.usage.maxTokens||a.usage.max||a.usage.limit||a.usage.contextWindow));
    if(u>0&&m>0)return{percent:Math.max(0,Math.min(100,Math.round(u/m*100))),used:u,max:m};
    if(u>0)return{percent:0,used:u,max:0};
  }catch(_){}
  return null;
}
function __lingerExtractThinking(b){
  try{
    if(!b)return"";
    var th=b.thinking;
    var out="";
    if(typeof th==="string")out=th;
    else if(th&&typeof th==="object"&&typeof th.text==="string")out=th.text;
    if(!out&&Array.isArray(b.allThinkingBlocks)){
      out=b.allThinkingBlocks.map(function(x){return x&&typeof x.text==="string"?x.text:(typeof x==="string"?x:"");}).filter(Boolean).join("\n\n");
    }
    return typeof out==="string"?out:"";
  }catch(_){return"";}
}
function __lingerMapCodeBlocks(arr,suggested){
  try{
    if(!Array.isArray(arr))return[];
    return arr.map(function(c){
      var code=c&&(typeof c.content==="string"?c.content:(typeof c.code==="string"?c.code:""));
      var lang=c&&typeof c.languageId==="string"?c.languageId:"";
      var file="";
      try{var u=c&&c.uri;file=(u&&(u._fsPath||u.fsPath||u.path))||"";}catch(_){}
      return{lang:lang||"",file:file||"",code:typeof code==="string"?code:"",suggested:!!suggested};
    }).filter(function(x){return x.code;});
  }catch(_){return[];}
}
function __lingerExtractCodeBlocks(b){
  try{return __lingerMapCodeBlocks(b&&b.codeBlocks,false).concat(__lingerMapCodeBlocks(b&&b.suggestedCodeBlocks,true));}catch(_){return[];}
}
function __lingerTxtOf(x){
  if(x==null)return"";
  if(typeof x==="string")return x;
  if(typeof x==="object"){
    if(typeof x.text==="string")return x.text;
    if(typeof x.content==="string")return x.content;
    if(typeof x.stdout==="string")return x.stdout;
    if(typeof x.output==="string")return x.output;
    if(typeof x.result==="string")return x.result;
    if(typeof x.message==="string")return x.message;
    try{return JSON.stringify(x);}catch(_){return"";}
  }
  return String(x);
}
function __lingerExtractToolResult(b){
  try{
    var out="";
    var tr=b&&b.toolResults;
    if(Array.isArray(tr))out=tr.map(__lingerTxtOf).filter(Boolean).join("\n\n");
    else if(tr)out=__lingerTxtOf(tr);
    if(!out){var t=b&&b.toolFormerData;if(t&&typeof t==="object"){if(t.result!=null)out=__lingerTxtOf(t.result);else if(typeof t.resultText==="string")out=t.resultText;}}
    return typeof out==="string"?out.slice(0,4000):"";
  }catch(_){return"";}
}
function __lingerExtractRefs(b){
  try{
    var files=[];
    function pushFile(x){if(!x)return;var f=typeof x==="string"?x:((x._fsPath||x.fsPath||x.path||x.relativeWorkspacePath||x.name||(x.uri&&(x.uri._fsPath||x.uri.fsPath||x.uri.path)))||"");if(f&&typeof f==="string")files.push(f);}
    var ctx=b&&b.context;
    if(ctx&&typeof ctx==="object"){["fileSelections","selections","attachedFiles","files","mentions"].forEach(function(k){if(Array.isArray(ctx[k]))ctx[k].forEach(pushFile);});}
    ["relevantFiles","attachedFolders","attachedFoldersNew"].forEach(function(k){if(Array.isArray(b&&b[k]))b[k].forEach(pushFile);});
    var seen={},out=[];
    files.forEach(function(f){var base=(f.split(/[\\/]/).pop())||f;if(base&&!seen[base]){seen[base]=1;out.push(base);}});
    return out.slice(0,20);
  }catch(_){return[];}
}
function __lingerExtractImages(b){
  try{
    var src=null;
    if(b&&b.context&&Array.isArray(b.context.selectedImages)&&b.context.selectedImages.length)src=b.context.selectedImages;
    else if(b&&Array.isArray(b.selectedImages)&&b.selectedImages.length)src=b.selectedImages;
    else if(b&&Array.isArray(b.images))src=b.images;
    if(!src)return[];
    var out=[];
    for(var i=0;i<src.length&&out.length<8;i++){
      var it=src[i]; if(!it||typeof it!=="object")continue;
      var path=typeof it.path==="string"?it.path:"";
      if(!path.trim())continue;
      if(path.length>512)path=path.slice(0,512);
      var row={uuid:typeof it.uuid==="string"?it.uuid:"",path:path};
      if(it.dimension&&typeof it.dimension==="object")row.dimension=it.dimension;
      out.push(row);
    }
    return out;
  }catch(_){return[];}
}
function __lingerExtractTool(b){
  try{
    var t=b&&b.toolFormerData;
    if(!t||typeof t!=="object")return null;
    var name=typeof t.name==="string"?t.name:(t.tool!=null?("tool "+t.tool):"");
    if(!name)return null;
    var status=typeof t.status==="string"?t.status:"";
    var arg="";
    try{
      var ra=typeof t.rawArgs==="string"?JSON.parse(t.rawArgs):(t.rawArgs||null);
      if(ra&&typeof ra==="object")arg=ra.target_file||ra.relativeWorkspacePath||ra.command||ra.path||ra.query||"";
    }catch(_){}
    return{name:name,status:status,arg:typeof arg==="string"?arg:""};
  }catch(_){return null;}
}
// Linger 调试：当某气泡的 thinking 与 tool 都提取为空时，dump 该气泡的原始 top-level 字段
// （类型 + 短样本）到控制台与 globalThis.__lingerLastBubbleDebug，帮助定位 Cursor 新版把
// 思考/工具数据放到了哪个字段。仅在提取为空时触发（修好后自动静默），5s 节流防刷屏；
// 在 Cursor DevTools 控制台执行 globalThis.__lingerBubbleDebug=false 可临时关闭。
function __lingerDebugBubble(b,out){
  try{
    if(!b||typeof b!=="object")return;
    if(globalThis.__lingerBubbleDebug===false)return;
    if((out&&out.thinking&&out.thinking.length)||(out&&out.tool))return;
    var now=Date.now();
    if(globalThis.__lingerBubbleDbgAt&&now-globalThis.__lingerBubbleDbgAt<5000)return;
    globalThis.__lingerBubbleDbgAt=now;
    var info={bubbleId:(out&&out.bubbleId)||"",type:(out&&out.type)||"",keys:[],hints:{}};
    try{info.keys=Object.keys(b);}catch(_){}
    info.keys.forEach(function(k){
      try{
        var v=b[k];var t=typeof v;
        if(v==null)info.hints[k]="null";
        else if(t==="string")info.hints[k]="str("+v.length+"):"+v.slice(0,80);
        else if(t==="number"||t==="boolean")info.hints[k]=t+":"+String(v);
        else if(Array.isArray(v))info.hints[k]="arr("+v.length+")"+(v.length&&v[0]&&typeof v[0]==="object"?"{"+Object.keys(v[0]).slice(0,12).join(",")+"}":"");
        else if(t==="object")info.hints[k]="obj{"+Object.keys(v).slice(0,16).join(",")+"}";
        else info.hints[k]=t;
      }catch(_){info.hints[k]="<err>";}
    });
    globalThis.__lingerLastBubbleDebug=info;
    try{console.info("[Linger][bubble-debug] thinking/tool 提取为空，原始气泡结构（复制此对象或 __lingerLastBubbleDebug 发给开发）：",info);}catch(_){}
  }catch(_){}
}
// 模型参数（Cursor 模型选择器里的 Thinking / Fast / Context / Effort 那一片）。
// 它不是固定四项：每个模型自带一张 parameterDefinitions，服务端下发，一家一个样
// （Grok 有 effort+fast，Composer 只有 fast，GLM 是 reasoning）。所以这里只做搬运与裁剪，
// 一个具体参数名都不认识——面板照着这张表画，Cursor 上新参数自动跟着出现。
// 布尔参数的 values 允许为空：Cursor 自己这时默认 true/false 并显示 On/Off，这里对齐，否则
// Thinking / Fast 这类开关会被整个丢掉；被管理员白名单禁掉的取值 Cursor 不显示，这里也不显示。
function __lingerParamDefs(row){
  var defs=(row&&row.parameterDefinitions)||[],out=[];
  for(var i=0;i<defs.length;i++){
    var d=defs[i]||{},t=d.parameterType||{};
    var kind=t.enumParameter?"enum":(t.booleanParameter?"boolean":"");
    if(!kind)continue;
    var raw=((kind==="enum"?t.enumParameter:t.booleanParameter).values)||[],values=[];
    if(kind==="boolean"&&!raw.length)raw=[{value:"true"},{value:"false"}];
    for(var j=0;j<raw.length;j++){
      var v=raw[j]||{};
      if(typeof v.value!=="string")continue;
      if(v.blockedByAdminAllowlist===true)continue;
      var label=v.displayName||(kind==="boolean"?(v.value==="true"?"On":"Off"):v.value);
      values.push({value:v.value,label:String(label)});
    }
    if(!d.id||!values.length)continue;
    out.push({id:String(d.id),name:String(d.name||d.id),tooltip:String(d.markdownTooltip||""),kind:kind,values:values});
  }
  return out;
}
// 合法组合表。带上它，面板翻一个旋钮时能把其余几个吸附到最近的合法组合上——
// 不然用户能拼出一个 Cursor 根本没有的档（如 effort=max 配 fast=true），
// 而那种组合发过去只会被悄悄改成别的，界面上看不出来。
function __lingerVariants(row){
  var vs=(row&&row.variants)||[],out=[];
  for(var i=0;i<vs.length;i++){
    var v=vs[i]||{},pv=v.parameterValues||[],vals=[];
    for(var j=0;j<pv.length;j++){
      var p=pv[j]||{};
      if(typeof p.id==="string"&&typeof p.value==="string")vals.push({id:p.id,value:p.value});
    }
    if(!vals.length)continue;
    out.push({values:vals,isMax:!!v.isMaxMode,isDefaultMax:!!v.isDefaultMaxConfig,isDefaultNonMax:!!v.isDefaultNonMaxConfig});
  }
  return out;
}
// Cursor 3.18.9 起 aiSettingsService.getAvailableModelsWithStatus 回的是投影行：带 variants、
// 不带 parameterDefinitions，直接读只会得到一张空参数表。Cursor 自己的模型选择器是拿
// modelConfigService.getAvailableDefaultModels() 的完整目录按 name 合起来用的，这里做同一件事：
// 投影行缺什么就从目录行补什么；目录里没有这个名字就原样用投影行（结果与不补相同，不会更差）。
function __lingerCatalogRow(r,catalog){
  var full=(r&&typeof r.name==="string"&&catalog)?catalog[r.name]:null;
  if(!full)return r;
  var defs=(Array.isArray(r.parameterDefinitions)&&r.parameterDefinitions.length)?r.parameterDefinitions:(full.parameterDefinitions||[]);
  var vs=(Array.isArray(r.variants)&&r.variants.length)?r.variants:(full.variants||[]);
  var out={};
  try{Object.keys(r).forEach(function(k){out[k]=r[k];});}catch(_){}
  out.parameterDefinitions=defs;
  out.variants=vs;
  return out;
}
var __lingerPendingHot={};
function __lingerClipText(s,n){s=String(s||"");return s.length>n?s.slice(0,n):s;}
function __lingerGetHandle(composerId){
  try{
    var ds=__lingerComposerDataService;
    return (ds.getHandleIfLoaded_MIGRATED?.(composerId))||(ds.getHandleIfLoaded?.(composerId))||null;
  }catch(_){return null;}
}
function __lingerNormalizeComposerMode(raw){
  var s=String(raw||"").trim();
  if(s==="chat"||s==="plan"||s==="agent")return s;
  return "agent";
}
function __lingerComposerGenerating(hd){
  var ds=__lingerComposerDataService;
  try{
    if(hd&&typeof ds.isComposerRunning==="function"){
      var r=ds.isComposerRunning(hd);
      if(typeof r==="boolean")return r;
    }
  }catch(_){}
  try{if(hd&&hd.data&&hd.data.status==="generating")return true;}catch(_){}
  return false;
}
function __lingerKindFromTool(tool){
  var name="";
  if(tool==null)return "unknown";
  if(typeof tool==="string")name=tool;
  else if(typeof tool==="number"){
    if(tool===51)return "ask_question";
    if(tool===52)return "switch_mode";
    if(tool===43)return "create_plan";
    name=String(tool);
  }else{
    name=String(tool.localName||tool.name||tool);
  }
  name=name.toUpperCase();
  if(name.indexOf("ASK_QUESTION")>=0)return "ask_question";
  if(name.indexOf("SWITCH_MODE")>=0)return "switch_mode";
  if(name.indexOf("CREATE_PLAN")>=0)return "create_plan";
  if(name.indexOf("TERMINAL")>=0)return "run_terminal";
  return "unknown";
}
function __lingerBubbleIdOf(item){
  if(!item)return "";
  return String(item.bubbleId||item.id||(item.bubble&&item.bubble.bubbleId)||"");
}
function __lingerProjectQuestions(qs){
  if(!Array.isArray(qs))return [];
  return qs.slice(0,8).map(function(q,i){
    var rawOpts=q&&(q.options||q.opts)||[];
    var options=rawOpts.slice(0,8).map(function(o,j){
      if(typeof o==="string")return {id:String(j),label:__lingerClipText(o,80)};
      return {id:String((o&&(o.id||o.value))!=null?(o.id||o.value):j),label:__lingerClipText((o&&(o.label||o.text||o.value))||"",80)};
    });
    return {id:String((q&&q.id)!=null?q.id:i),prompt:__lingerClipText((q&&(q.prompt||q.text||q.question))||"",200),options:options};
  });
}
function __lingerProjectOptions(opts){
  if(!Array.isArray(opts))return [];
  return opts.slice(0,8).map(function(o,j){
    if(typeof o==="string")return {id:String(j),label:__lingerClipText(o,80)};
    return {id:String((o&&(o.id||o.value))!=null?(o.id||o.value):j),label:__lingerClipText((o&&(o.label||o.text||o.value))||"",80)};
  });
}
function __lingerPendingGroup(hd){
  var ds=__lingerComposerDataService;
  var group=[];
  try{group=ds.getPendingUserDecisionGroup(hd)||[];}catch(_){group=[];}
  if(typeof group==="function"){try{group=group()||[];}catch(_){group=[];}}
  return Array.isArray(group)?group:[];
}
function __lingerProjectPending(hd,composerId,pendingItem){
  var ds=__lingerComposerDataService;
  var group=__lingerPendingGroup(hd);
  if(!group.length)return null;
  var item=pendingItem||group[0];
  var kind=__lingerKindFromTool(item&&item.clientSideTool);
  var bubbleId=__lingerBubbleIdOf(item);
  var params=(item&&item.params)||{};
  try{
    var bid=bubbleId||item.bubbleId;
    var bubble=bid&&typeof ds.getComposerBubble==="function"?ds.getComposerBubble(hd,bid):null;
    if(bubble&&bubble.toolFormerData){
      params=bubble.toolFormerData.params||params;
      if(!kind||kind==="unknown")kind=__lingerKindFromTool(bubble.toolFormerData.tool);
      if(!bubbleId)bubbleId=String(bubble.bubbleId||bid||"");
    }
  }catch(_){}
  var title="";
  var questions=[];
  var command="";
  var options=[];
  if(kind==="ask_question"){
    title=__lingerClipText(params.title||"提问",120);
    questions=__lingerProjectQuestions(params.questions);
  }else if(kind==="run_terminal"){
    command=__lingerClipText(params.command||params.cmd||"",200);
    title="运行命令";
  }else if(kind==="switch_mode"){
    var to=params.toModeId||params.targetModeId||params.to||"";
    title=to?("切换到 "+to):"切换模式";
  }else if(kind==="create_plan"){
    title=__lingerClipText(params.name||params.title||params.overview||"计划",120);
  }else{
    title=__lingerClipText(item.title||params.title||"需要确认",120);
    options=__lingerProjectOptions(params.options||item.options);
  }
  if(!bubbleId)return null;
  var out={kind:kind,bubbleId:String(bubbleId),ownerId:composerId,sourceRequestId:item.toolCallId||item.callId||String(bubbleId),title:title,allowReject:kind!=="create_plan"};
  if(questions.length)out.questions=questions;
  if(command)out.command=command;
  if(options.length)out.options=options;
  return out;
}
function __lingerLiveProjection(c){
  var id=c&&c.composerId||"";
  var isSubagent=!!(c&&(c.isSubagent||c.subagentInfo));
  var hd=id?__lingerGetHandle(id):null;
  var unifiedMode="agent";
  var generating=false;
  var pendingDecision=null;
  var decisions=[];
  if(hd){
    try{unifiedMode=__lingerNormalizeComposerMode(hd.data&&hd.data.unifiedMode);}catch(_){}
    generating=__lingerComposerGenerating(hd);
    // Loaded native handles retain the original callback even when their
    // conversation is cold, in the background, or belongs to a subagent.
    decisions=__lingerPendingGroup(hd).map(function(item){return __lingerProjectPending(hd,id,item);}).filter(Boolean);
    pendingDecision=decisions[0]||null;
  }
  if(pendingDecision&&pendingDecision.bubbleId)__lingerPendingHot[id]=pendingDecision.bubbleId;
  else delete __lingerPendingHot[id];
  var modelConfig=hd?__lingerProjectModelConfig(hd):null;
  return {unifiedMode:unifiedMode,generating:generating,isSubagent:isSubagent,pendingDecision:pendingDecision,decisions:decisions,decisionCount:decisions.length,modelConfig:modelConfig};
}
function __lingerProjectModelConfig(hd){
  var mc=hd&&hd.data&&hd.data.modelConfig;
  if(!mc)return null;
  var name="";
  try{name=String(mc.modelName||"").trim();}catch(_){name="";}
  if(!name){
    try{name=String(mc.selectedModels&&mc.selectedModels[0]&&mc.selectedModels[0].modelId||"").trim();}catch(_){name="";}
  }
  if(!name)return null;
  var params=[];
  try{
    var raw=(mc.selectedModels&&mc.selectedModels[0]&&mc.selectedModels[0].parameters)||[];
    for(var i=0;i<raw.length;i++){
      var p=raw[i]||{};
      if(p.id&&typeof p.id==="string"&&typeof p.value==="string")params.push({id:p.id,value:p.value});
    }
  }catch(_){}
  return {modelName:name,maxMode:!!mc.maxMode,params:params};
}
function __lingerSetModeById(composerId,mode){
  mode=__lingerNormalizeComposerMode(mode);
  var hd=__lingerGetHandle(composerId);
  if(!hd)return {ok:false,error:"no handle"};
  if(typeof hd.setData!=="function")return {ok:false,error:"setData missing"};
  hd.setData("unifiedMode",mode);
  return {ok:true,unifiedMode:mode};
}
function __lingerCollectModelParams(raw){
  var out=[];
  try{
    var list=raw||[];
    for(var i=0;i<list.length;i++){
      var p=list[i]||{};
      if(p.id&&typeof p.id==="string"&&typeof p.value==="string")out.push({id:p.id,value:p.value});
    }
  }catch(_){}
  return out;
}
function __lingerSetModelById(composerId,payload){
  payload=payload||{};
  var hd=__lingerGetHandle(composerId);
  if(!hd)return {ok:false,error:"no handle"};
  if(typeof hd.setData!=="function")return {ok:false,error:"setData missing"};
  var model=typeof payload.model==="string"?payload.model.trim():"";
  var maxMode=!!payload.maxMode;
  var params=__lingerCollectModelParams(payload.modelParams);
  if(!model){
    try{
      var cur=hd.data&&hd.data.modelConfig;
      if(cur&&typeof cur.modelName==="string")model=String(cur.modelName).trim();
    }catch(_){}
  }
  if(!model){
    try{
      var mcs=__lingerComposerService&&__lingerComposerService.modelConfigService;
      var cfg=(mcs&&typeof mcs.getModelConfig==="function")?mcs.getModelConfig("composer"):null;
      if(cfg&&typeof cfg.modelName==="string")model=String(cfg.modelName).trim();
    }catch(_){}
  }
  if(!model)model="default";
  hd.setData("modelConfig",{modelName:model,maxMode:maxMode,selectedModels:[{modelId:model,parameters:params}]});
  return {ok:true,modelConfig:{modelName:model,maxMode:maxMode,params:params}};
}
function __lingerBuildToolResult(kind,action,payload,params){
  params=params||{};
  if(kind==="ask_question"){
    var answers=action==="reject"?[]:(payload&&payload.answers||[]).map(function(a){
      return {questionId:a.questionId,selectedOptionIds:a.selected||a.selectedOptionIds||[],freeformText:a.freeformText||""};
    });
    return {case:"askQuestionResult",value:{answers:answers}};
  }
  if(kind==="switch_mode"){
    var from=params.fromModeId||params.from||"";
    var to=params.toModeId||params.targetModeId||params.to||"";
    return {case:"switchModeResult",value:{fromModeId:from,toModeId:to,autoApproved:false,userApproved:action==="accept"}};
  }
  if(kind==="create_plan"){
    return {case:"createPlanResult",value:{result:{case:action==="accept"?"accepted":"rejected",value:{}}}};
  }
  if(kind==="run_terminal"){
    if(action==="reject")return {case:"runTerminalCommandV2Result",value:{output:"Rejected: linger",exitCode:1,rejected:true}};
    return {case:"runTerminalCommandV2Result",value:{output:"",exitCode:0,rejected:false}};
  }
  return null;
}
async function __lingerResolveDecision(payload){
  var composerId=payload&&payload.composerId||"";
  var bubbleId=payload&&payload.bubbleId||"";
  var kind=payload&&payload.kind||"unknown";
  var action=payload&&payload.action||"";
  var hd=__lingerGetHandle(composerId);
  if(!hd)return {ok:false,error:"no handle"};
  var ds=__lingerComposerDataService;
  var tf=null;
  try{tf=typeof ds.getToolFormer==="function"?ds.getToolFormer(hd):null;}catch(_){tf=null;}
  var group=__lingerPendingGroup(hd);
  var item=null;
  for(var i=0;i<group.length;i++){
    if(__lingerBubbleIdOf(group[i])===String(bubbleId)){item=group[i];break;}
  }
  if(!item)return {ok:true,skipped:"stale"};
  if(!kind||kind==="unknown")kind=__lingerKindFromTool(item.clientSideTool);
  var params=item.params||{};
  var toolCallId=item.toolCallId||item.callId||"";
  try{
    var bubble=typeof ds.getComposerBubble==="function"?ds.getComposerBubble(hd,bubbleId):null;
    if(bubble&&bubble.toolFormerData){
      params=bubble.toolFormerData.params||params;
      toolCallId=toolCallId||bubble.toolFormerData.toolCallId||"";
      if(!kind||kind==="unknown")kind=__lingerKindFromTool(bubble.toolFormerData.tool);
    }
  }catch(_){}
  var result=__lingerBuildToolResult(kind,action,payload,params);
  if(!result)return {ok:false,error:"unsupported decision kind"};
  var callId=toolCallId||bubbleId;
  var frame={tool:item.clientSideTool,toolCallId:callId,result:result};
  var fn=tf&&tf.handleToolResult;
  if(typeof fn!=="function")fn=__lingerComposerChatService&&__lingerComposerChatService.handleToolResult;
  if(typeof fn!=="function")return {ok:false,error:"handleToolResult missing"};
  await fn.call(tf||__lingerComposerChatService,frame,callId,false);
  return {ok:true};
}
n.__lingerAutoChatComposer={
  version:"$LingerVersion",
  source:"linger-independent-hook",
  installedAt:Date.now(),
  ping:function(){return"linger composer hook $LingerVersion @ "+new Date().toISOString();},
  accountIdentity:async function(){
    var auth=__lingerFindService("authenticationService");
    if(!auth||typeof auth.isAuthenticated!=="function"||typeof auth.getEmailAndSignUpType!=="function")return null;
    if(!await auth.isAuthenticated())return null;
    var info=await auth.getEmailAndSignUpType();
    var email=typeof info?.email==="string"?info.email.trim():"";
    if(!email.includes("@")||!await auth.isAuthenticated())return null;
    var team=typeof auth.getTeamId==="function"?await auth.getTeamId():null;
    team=typeof team==="string"&&team.trim()?team.trim():null;
    return {key:JSON.stringify([email.toLowerCase(),team]),label:email};
  },
  isGlass:function(){try{return __lingerIsGlass();}catch(_){return false;}},
  // glass 窗口侧栏里的项目；经典窗口恒空数组（心跳照旧只报 workspacePaths）。
  listWorkspaces:function(){try{return __lingerIsGlass()?__lingerGlassProjects():[];}catch(_){return[];}},
  activeWorkspaceId:function(){try{var a=__lingerGlassActiveWorkspace();return a?String(a.id):"";}catch(_){return"";}},
  listComposers:function(){
    try{
      return(__lingerComposerDataService.allComposersData?.allComposers||[]).map(function(a){
        var hd=__lingerGetHandle(a.composerId);
        var mode="agent";
        try{if(hd&&hd.data)mode=__lingerNormalizeComposerMode(hd.data.unifiedMode);}catch(_){}
        return{composerId:a.composerId,name:a.name||"",status:a.status||"",text:a.text||"",lastUpdatedAt:a.lastUpdatedAt||a.createdAt||0,convCkpt:a.conversationCheckpointLastUpdatedAt||0,model:__lingerModelOf(a),ctx:__lingerCtxOf(a),workspaceId:(a.workspaceIdentifier&&a.workspaceIdentifier.id)||"",unifiedMode:mode,isSubagent:!!(a.isSubagent||a.subagentInfo)};
      });
    }catch(_){return[];}
  },
  liveProjection:function(c){return __lingerLiveProjection(c);},
  getDecisionStatus:function(composerId,bubbleId){
    var hd=__lingerGetHandle(composerId);
    if(!hd)return {state:"unknown",authoritative:false,connected:false};
    var pending=__lingerPendingGroup(hd).some(function(item){return __lingerBubbleIdOf(item)===String(bubbleId);});
    return {state:pending?"pending":"resolved",authoritative:true,connected:true};
  },
  setModeByComposerId:function(composerId,mode){
    var r=__lingerSetModeById(composerId,mode);
    if(!r.ok)throw new Error(r.error||"setMode failed");
    return r;
  },
  setModelByComposerId:function(composerId,payload){
    var r=__lingerSetModelById(composerId,payload);
    if(!r.ok)throw new Error(r.error||"setModel failed");
    return r;
  },
  resolveDecisionByComposerId:async function(payload){
    var r=await __lingerResolveDecision(payload);
    if(!r.ok)throw new Error(r.error||"resolveDecision failed");
    return r;
  },
  resolveComposerIdByToolCallId:__lingerResolveComposerIdByToolCallId,
  getStatus:function(composerId){
    try{
      var all=__lingerComposerDataService.allComposersData?.allComposers||[];
      var found=all.find(function(x){return x.composerId===composerId;});
      if(!found)return null;
      // v0.24.0 (Phase 2/L1)：权威生成态优先级链。本版 Cursor 无 isGenerating（实测三 service 全 no-fn），但
      // dataService 有 isComposerRunning、composerService 有 isComposerSettled——优先用它们，旧版回落 isGenerating，
      // 最后才 canComposerSubmit(P1c)。同时把 running/settled 原始值暴露给主进程（消费侧 composerIsComposerRunning 已就绪）。
      var out={};
      try{Object.keys(found).forEach(function(k){try{out[k]=found[k];}catch(_){}});}catch(_){out=found;}
      var __svcs=[__lingerComposerService,__lingerComposerChatService,__lingerComposerDataService];
      var __probePred=function(name){for(var i=0;i<__svcs.length;i++){try{if(typeof __svcs[i][name]==="function"){var v=__svcs[i][name](composerId);if(typeof v==="boolean")return v;}}catch(_){}}return null;};
      // 3.18.9 起 isComposerRunning(e) 收的是 handle（内部读 e.data），传 composerId 字串恒 false——
      // 先拿 handle 再问。本窗口有 getHandleIfLoaded* 却拿不到 handle = 列着没加载 = 不可能在生成；
      // 连 getHandleIfLoaded* 都没有的老版本谓词确实收 id，才回到按 id 问的旧链。
      var __ds=__lingerComposerDataService;
      var __hasHandleApi=typeof __ds.getHandleIfLoaded_MIGRATED==="function"||typeof __ds.getHandleIfLoaded==="function";
      var __hd=null;
      try{__hd=(__ds.getHandleIfLoaded_MIGRATED?.(composerId))||(__ds.getHandleIfLoaded?.(composerId))||null;}catch(_){__hd=null;}
      var runRaw=null;
      if(__hd){
        try{var __r=typeof __ds.isComposerRunning==="function"?__ds.isComposerRunning(__hd):null;runRaw=(typeof __r==="boolean")?__r:null;}catch(_){runRaw=null;}
        if(runRaw===null){try{var __st=__hd.data&&__hd.data.status;if(typeof __st==="string")runRaw=(__st==="generating");}catch(_){}}
      }else if(__hasHandleApi){
        runRaw=false;
      }else{
        runRaw=__probePred("isComposerRunning");
      }
      var settledRaw=__probePred("isComposerSettled");
      out.lingerIsComposerRunning=runRaw;
      out.lingerIsComposerSettled=settledRaw;
      var authGen=(function(){
        if(runRaw!==null)return runRaw;       // 1) 权威 running（最直接：true=生成中 / false=未生成）
        if(settledRaw===true)return false;     // 2) settled=true ⇒ 必未生成（settled=false 含义模糊，不据此判定）
        return __probePred("isGenerating");    // 3) 旧版 Cursor 兼容
      })();
      // P1c：上述权威谓词全缺失(null)时才用 canComposerSubmit 反推（旧版兜底）——canSubmit===false ⇒ 生成中。
      if(authGen===null){
        try{
          var canSub=typeof __lingerComposerService.canComposerSubmit==="function"?__lingerComposerService.canComposerSubmit(composerId):null;
          if(canSub===false)authGen=true;else if(canSub===true)authGen=false;
        }catch(_){}
      }
      out.lingerIsGenerating=authGen;
      // P1c：补 text（会话尾最后一条非空文本）+ 合成 status，让主进程 composerTextLen/isComposerStatusBusy
      // 对原本只有纯元数据的后台 composer 生效。轻量只读尾部、不 map 整段会话，适配热轮询。
      if(typeof out.text!=="string"||!out.text){
        try{
          var __h=__hd;
          var __conv=__h?(__lingerComposerDataService.getLoadedConversation?.(__h)||[]):[];
          for(var j=__conv.length-1;j>=0;j--){var __b=__conv[j];if(__b&&typeof __b.text==="string"&&__b.text){out.text=__b.text;break;}}
        }catch(_){}
      }
      if((typeof out.status!=="string"||!out.status)&&authGen===true)out.status="generating";
      return out;
    }catch(_){return null;}
  },
  submitByComposerId:async function(composerId,text,opts){
    if(typeof __lingerComposerChatService.submitChatMaybeAbortCurrent!=="function")
      throw new Error("submitChatMaybeAbortCurrent not available");
    opts=opts?Object.assign({},opts):{};
    var imgs=opts.images;
    if(Array.isArray(imgs)&&imgs.length){
      var selected=[];
      for(var i=0;i<imgs.length;i++){
        var img=imgs[i]||{};
        var raw=typeof img.data==="string"?img.data.replace(/\s+/g,""):"";
        if(raw.indexOf("data:")===0){
          var cut=raw.indexOf(";base64,");
          if(cut<0)throw new Error("image data is not base64");
          raw=raw.slice(cut+8);
        }
        if(!raw)throw new Error("image data empty");
        var bin;
        try{bin=atob(raw);}catch(_){throw new Error("image base64 decode failed");}
        var bytes=new Uint8Array(bin.length);
        for(var j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);
        selected.push({
          uuid:__lingerUuid(),
          mimeType:typeof img.mimeType==="string"&&img.mimeType?img.mimeType:"image/png",
          dataOrBlobId:{case:"data",value:bytes}
        });
      }
      var ctx={};
      try{
        var hd=__lingerComposerDataService.getHandleIfLoaded_MIGRATED?.(composerId)||__lingerComposerDataService.getHandleIfLoaded?.(composerId)||null;
        var src=hd&&hd.data&&hd.data.context;
        if(src)ctx=JSON.parse(JSON.stringify(src));
      }catch(_){ctx={};}
      if(!Array.isArray(ctx.selectedImages))ctx.selectedImages=[];
      for(var k=0;k<selected.length;k++)ctx.selectedImages.push(selected[k]);
      opts.contextOverride=ctx;
      delete opts.images;
    }
    // 同步 throw（服务没了）必须冒泡成 command-result 失败，Linger 才能撤点亮、不落盘。
    // 返回的 Promise 不能 await：3.18.9 要等整轮生成结束才 resolve，会卡满 send_command 超时。
    if(__lingerInStopSuppress(composerId)&&__lingerLooksLikeBgResume(text)){
      try{if(typeof __lingerComposerService.cancelCurrentStep==="function")__lingerComposerService.cancelCurrentStep(composerId,{focusBottomInput:false});}catch(_){}
      return{ok:true,suppressed:"bg-resume"};
    }
    var started=__lingerComposerChatService.submitChatMaybeAbortCurrent(composerId,text||"",opts);
    Promise.resolve(started).catch(function(_){});
    return{ok:true,kicked:true};
  },
  stopByComposerId:async function(composerId){
    if(!__lingerGetHandle(composerId))throw new Error("composer_stop_target_not_loaded");
    var methods=[];
    try{
      __lingerStopSuppress[composerId]=Date.now();
      __lingerWrapSubmitOnce();
      if(typeof __lingerComposerService.cancelCurrentStep==="function"){
        await __lingerComposerService.cancelCurrentStep(composerId,{focusBottomInput:false});
        methods.push("cancelCurrentStep");
      }
      if(typeof __lingerComposerService.cancelAll==="function"){
        await __lingerComposerService.cancelAll(composerId);
        methods.push("composerCancelAll");
      }
      if(typeof __lingerComposerChatService.cancelAll==="function"){
        await __lingerComposerChatService.cancelAll(composerId);
        methods.push("chatCancelAll");
      }
      var aborted=await __lingerAbortChat(composerId);
      if(aborted)methods.push(aborted);
      if(methods.length)return{ok:true,method:methods.join("+")};
      throw new Error("composer_stop_method_missing");
    }catch(e){throw e;}
  },
  createAndSubmit:async function(text,title,opts){
    if(typeof __lingerComposerService.createComposer!=="function")
      throw new Error("createComposer not available");
    var auto=!!opts?.autoSubmit;
    // Linger 路线：autoSubmit:false 时建空壳（partialState.text=""），由下方 !auto 分支单独显式
    // submitChatMaybeAbortCurrent(原文) 驱动，杜绝「草稿原文 + 显式 submit 原文」双发；
    // autoSubmit:true（兼容旧调用）时仍把原文塞进 partialState 供 createComposer 内部自动提交。
    // 会话类型：opts.mode==="chat" 走 Ask，其余（含缺省与未知值）维持 agent。
    // 老调用方不传 mode 时行为与改动前逐字一致。
    var __lingerModeRaw=(opts&&typeof opts.mode==="string")?opts.mode:"";
    var mode=(__lingerModeRaw==="chat"||__lingerModeRaw==="plan"||__lingerModeRaw==="agent")?__lingerModeRaw:"agent";
    var partial={unifiedMode:mode,text:auto?(text||""):"",name:title||"Linger AutoChat"};
    // 模型：只有真给了才写 modelConfig——不写就沿用 Cursor 自己模型选择器上的那一个，
    // 也就是老调用方的行为逐字不变。形状照 Cursor 内部的 aiSettings.modelConfig：
    // modelName + maxMode + selectedModels[0]，缺一个 createComposer 就当没设过。
    var __lingerModel=(opts&&typeof opts.model==="string")?opts.model.trim():"";
    var __lingerMaxMode=!!(opts&&opts.maxMode);
    // 模型参数（effort / fast / reasoning …）：面板选好的 [{id,value}] 原样搬进来。
    // 值一律是字符串，布尔也是 "true" / "false"——Cursor 自己就是这么存的，
    // 转成真布尔会让它在 variants 里对不上任何一档，静默退回默认档。
    var __lingerParams=[];
    try{
      var __lingerRawParams=(opts&&opts.modelParams)||[];
      for(var __lingerPi=0;__lingerPi<__lingerRawParams.length;__lingerPi++){
        var __lingerP=__lingerRawParams[__lingerPi]||{};
        if(__lingerP.id&&typeof __lingerP.id==="string"&&typeof __lingerP.value==="string")
          __lingerParams.push({id:__lingerP.id,value:__lingerP.value});
      }
    }catch(_){}
    // 只给了参数、没给模型也算「真给了」：那时下面会把 Cursor 当前模型名带上，只改参数。
    if(__lingerModel||__lingerMaxMode||__lingerParams.length){
      var __lingerModelId=__lingerModel;
      // 只开了 Max、没指定模型：得把 Cursor 当前那个模型名原样带上。直接写 "default"
      // 等于顺手把这批会话的模型改成 Auto——用户按的是 Max，没让你换模型。
      if(!__lingerModelId){
        try{
          var __lingerMcs=__lingerComposerService.modelConfigService;
          var __lingerCur=(__lingerMcs&&typeof __lingerMcs.getModelConfig==="function")?__lingerMcs.getModelConfig("composer"):null;
          if(__lingerCur&&typeof __lingerCur.modelName==="string")__lingerModelId=__lingerCur.modelName;
        }catch(_){}
      }
      if(!__lingerModelId)__lingerModelId="default";
      partial.modelConfig={modelName:__lingerModelId,maxMode:__lingerMaxMode,selectedModels:[{modelId:__lingerModelId,parameters:__lingerParams}]};
    }
    // glass（Cursor Agents 窗口）：下面那句 createComposer 只会建在 hook 绑定的那个项目里，与用户选的无关。
    // 改走 Cursor 自己建 agent 的入口 agentRepositoryService.createAgent：它按 environment 里的 workspaceIdentifier
    // 去该项目自己的 composerService 建 composer、登记 agent header、再提交首句。composerId 由这里铸
    // （createAgent 认 opts.composerId），onCreated 在首次提交之前触发——不必等整轮生成结束。
    // 拿不到这些服务（Cursor 改名 / 不是 glass）就落回下面的老路径，行为与今天逐字一致。
    if(__lingerIsGlass()){
      var __lingerRepo=__lingerFindService("agentRepositoryService");
      var __lingerWs=__lingerGlassWorkspaceIdentifier(opts&&opts.workspaceId);
      if(__lingerRepo&&typeof __lingerRepo.createAgent==="function"&&__lingerWs){
        var __lingerCid=__lingerUuid();
        var __lingerClaimed=false;
        var __lingerCreated=new Promise(function(res){
          var createOpts={
            composerId:__lingerCid,
            unifiedMode:mode,
            destination:{type:"local"},
            promptPreview:title||(text||"").slice(0,80),
            trustPolicy:"require-trusted",
            skipFocusAfterSubmission:!!opts?.background,
            skipInitialSubmit:!(text&&opts?.submit!==false),
            onCreated:function(){__lingerClaimed=true;res(true);}
          };
          if(partial.modelConfig)createOpts.modelConfig=partial.modelConfig;
          Promise.resolve().then(function(){return __lingerRepo.createAgent(text||"",{type:"existing",environment:__lingerWs},createOpts);})
            .then(function(ref){if(ref)__lingerAgentRefs[__lingerCid]=ref;res(true);},function(err){res(err instanceof Error?err:new Error(String(err&&err.message||err||"createAgent failed")));});
        });
        var __lingerOutcome=await Promise.race([__lingerCreated,new Promise(function(res){setTimeout(function(){res("timeout");},8000);})]);
        if(__lingerOutcome instanceof Error)throw __lingerOutcome;
        return{composerId:__lingerCid,submitClaimed:__lingerClaimed,workspaceId:String(__lingerWs.id||""),glass:true,timedOut:__lingerOutcome==="timeout"};
      }
      // 没走成就记下原因随老路径的结果一起回去，排查时能一眼看出是哪一环缺了。
      var __lingerGlassFallback=!__lingerRepo?"no-agentRepositoryService":"no-workspace";
    }
    var h=await __lingerComposerService.createComposer({
      partialState:partial,
      autoSubmit:auto,
      skipShowAndFocus:!!opts?.background,
      skipFocus:!!opts?.background,
      skipSelect:false
    });
    if(!h)throw new Error("linger_create_composer_failed");
    // autoSubmit:true 时 createComposer 已提交一次，这里绝不能再调 submitChatMaybeAbortCurrent，否则同一句被发两遍；
    // 仅在未走 autoSubmit 时才手动补一次提交（兼容老调用方 background-only 路径）。
    //
    // 不能 await 它到底：Cursor 3.18.9 的 submitChatMaybeAbortCurrent 要到这一轮生成整个结束才 resolve，而装了
    // Linger 规则的对话每一轮都以阻塞的 wait_for_user_input 收尾——等它等于等用户回话，composer.create 必超时
    // （2026-09-07 真机：手机 20 s 红字，composer 其实早建好了）。Cursor 在把用户气泡 append 进对话后会立刻调
    // opts._internalOnGenerationClaimed / _internalOnMessageRendered，这两个回调就是「提交已被接受」；只等到这一拍，
    // 最多再兜 2.5 s。submitClaimed 只作诊断，Rust 侧不认识它也没关系。
    var submitClaimed=false;
    if(text&&opts?.submit!==false&&!auto){
      var submitOpts={};
      try{Object.keys(opts||{}).forEach(function(k){submitOpts[k]=opts[k];});}catch(_){}
      var accepted=new Promise(function(res){
        submitOpts._internalOnGenerationClaimed=function(){submitClaimed=true;res(true);};
        submitOpts._internalOnMessageRendered=function(){res(true);};
      });
      try{
        Promise.resolve().then(function(){return __lingerComposerChatService.submitChatMaybeAbortCurrent(h.composerId,text,submitOpts);}).catch(function(_){});
      }catch(_){}
      await Promise.race([accepted,new Promise(function(res){setTimeout(function(){res(false);},2500);})]);
    }
    // P1b 一次性激活兜底：skipSelect:false 后 composer 已激活，但 autoSubmit 仍偶发不真正起生成。短窗后若
    // canComposerSubmit===true（明确可提交＝当前没有在生成）则判定 autoSubmit 未起，补发一次原文驱动；严格用
    // ===true 守卫＝绝不在生成中双发（生成中 canComposerSubmit 为 false）。fire-and-forget 不阻塞派发热路径。
    if(auto&&text&&opts?.background){
      var __acid=h.composerId;
      try{setTimeout(function(){
        try{
          var canSub=typeof __lingerComposerService.canComposerSubmit==="function"?__lingerComposerService.canComposerSubmit(__acid):null;
          if(canSub===true){try{__lingerComposerChatService.submitChatMaybeAbortCurrent(__acid,text,opts||{});}catch(_){}}
        }catch(_){}
      },900);}catch(_){}
    }
    var __lingerOut={composerId:h.composerId,submitClaimed:submitClaimed};
    if(typeof __lingerGlassFallback==="string")__lingerOut.glassFallback=__lingerGlassFallback;
    return __lingerOut;
  },
  createAgent:async function(text,title){
    return(globalThis.__lingerAutoChatComposer).createAndSubmit(text,title,{background:true});
  },
  // 可选模型清单。问的是 Cursor 自己的 aiSettingsService（composerService 上就挂着这一个），
  // 所以面板里的选项与模型选择器里的永远同一份，不用在 Linger 这边另维护一张表。
  // "default" 是 Cursor 的 Auto，面板用「不指定」表达同一件事，这里滤掉免得两条一个意思。
  // 拿不到服务（Cursor 改名/换接口）时兜底列出库里现有会话用过的模型：宁可少几条，不要空。
  listModels:function(){
    var out=[],seen={};
    function push(name,label,supportsMax,row){
      var n=String(name||"");
      if(!n||n==="default"||seen[n])return;
      seen[n]=1;
      out.push({
        name:n,
        label:String(label||n),
        supportsMaxMode:!!supportsMax,
        params:__lingerParamDefs(row),
        variants:__lingerVariants(row)
      });
    }
    try{
      var ai=__lingerComposerService&&__lingerComposerService.aiSettingsService;
      // 完整目录（带 parameterDefinitions），按 name 建表。ComposerService 与 aiSettingsService 上
      // 都挂着 modelConfigService；两处都拿不到就是空目录，下面照旧只用投影行。
      var catalog=Object.create(null);
      try{
        var mcs=(__lingerComposerService&&__lingerComposerService.modelConfigService)||(ai&&ai.modelConfigService)||null;
        var full=(mcs&&typeof mcs.getAvailableDefaultModels==="function")?(mcs.getAvailableDefaultModels()||[]):[];
        for(var q=0;q<full.length;q++){var fr=full[q];if(fr&&typeof fr.name==="string")catalog[fr.name]=fr;}
      }catch(_){}
      if(ai){
        // 带 status 的那两支多给 clientDisplayName / supportsMaxMode，面板才有人话可显示。
        // 非 reactive 的一支优先：它自带 untracked 包装，在响应式作用域外调用才是安全的。
        var rows=null;
        try{if(typeof ai.getAvailableModelsWithStatus==="function")rows=ai.getAvailableModelsWithStatus({specificModelField:"composer"});}catch(_){}
        if(!rows||!rows.length){try{if(typeof ai.getAvailableModelsReactiveWithStatus==="function")rows=ai.getAvailableModelsReactiveWithStatus({specificModelField:"composer"});}catch(_){}}
        if(rows&&rows.length){
          for(var i=0;i<rows.length;i++){
            var r=rows[i]||{};
            push(r.name,r.clientDisplayName||r.inputboxShortModelName||r.name,r.supportsMaxMode,__lingerCatalogRow(r,catalog));
          }
        }
        if(!out.length&&typeof ai.getAvailableModelsReactive==="function"){
          var names=ai.getAvailableModelsReactive({specificModelField:"composer"})||[];
          for(var j=0;j<names.length;j++)push(names[j],names[j],false,null);
        }
      }
    }catch(_){}
    if(out.length)return out;
    try{
      var all=(__lingerComposerDataService.allComposersData&&__lingerComposerDataService.allComposersData.allComposers)||[];
      for(var k=0;k<all.length;k++){
        var mc=all[k]&&all[k].modelConfig;
        if(mc&&mc.modelName)push(mc.modelName,mc.modelName,mc.maxMode,null);
      }
    }catch(_){}
    return out;
  },
  // Phase 0-B 实验专用：参数化 create+submit，隔离两个变量（skipSelect × submit 第三参 opts）。
  // 不带 P1b 兜底、不带 background→skipShowAndFocus 联动（skipShowAndFocus/skipFocus 恒 true=纯后台，
  // 对齐 linger createAgent），以测「本机后台 composer 到底哪个参数组合能生成」。仅被末尾 IIFE 的自跑
  // 探针在 collector 武装时调用；正常控制流不触及。
  phase0Create:async function(text,name,skipSelect,submitOpts){
    if(typeof __lingerComposerService.createComposer!=="function")
      throw new Error("createComposer not available");
    var partial={unifiedMode:"agent",text:"",name:name||"Linger Phase0"};
    var h=await __lingerComposerService.createComposer({
      partialState:partial,
      autoSubmit:false,
      skipShowAndFocus:true,
      skipFocus:true,
      skipSelect:!!skipSelect
    });
    if(!h)throw new Error("phase0_create_failed");
    var subErr=null;
    if(text){
      try{await __lingerComposerChatService.submitChatMaybeAbortCurrent(h.composerId,text,submitOpts||{});}
      catch(e){subErr=String(e&&e.message||e);}
    }
    return{composerId:h.composerId,submitError:subErr,skipSelect:!!skipSelect,submitOpts:submitOpts||{}};
  },
  deleteByComposerId:async function(composerId){
    // glass 下 createAgent 留下的引用先放掉，再删 composer（预热草稿 warm_path 走的就是这里）。
    try{var __ref=__lingerAgentRefs[composerId];if(__ref){delete __lingerAgentRefs[composerId];if(typeof __ref.dispose==="function")__ref.dispose();}}catch(_){}
    if(typeof __lingerComposerService.deleteComposer==="function")
      return await __lingerComposerService.deleteComposer(composerId);
    if(typeof __lingerComposerDataService.deleteComposer==="function")
      return await __lingerComposerDataService.deleteComposer(composerId);
    throw new Error("delete_composer_method_missing");
  },
  // P2b：重新激活（select）已存在的后台 composer——orchestrator 二级升级用。跨三 service 多候选 try 语义明确的
  // "设为活动"方法，全不命中则安全 no-op（返回 ok:false，主进程回退原 prompt 补发）。首跑后可据 probe 的
  // svcGenMethods 暴露的真实方法名精确化候选列表。
  selectByComposerId:async function(composerId){
    var svcs=[__lingerComposerService,__lingerComposerChatService,__lingerComposerDataService];
    var names=["setActiveComposer","selectComposer","setComposerAsActive","setSelectedComposer","setActiveComposerId"];
    for(var i=0;i<svcs.length;i++){for(var j=0;j<names.length;j++){
      try{if(typeof svcs[i][names[j]]==="function"){var r=svcs[i][names[j]](composerId);if(r&&typeof r.then==="function")await r;return{ok:true,method:names[j]};}}catch(_){}
    }}
    return{ok:false,method:"none"};
  },
  probe:function(composerId){
    function descObj(o){
      var out={};
      try{
        if(!o||typeof o!=="object")return out;
        var keys=Object.keys(o);
        for(var i=0;i<keys.length;i++){
          var k=keys[i],v;
          try{v=o[k];}catch(_){out[k]="<err>";continue;}
          var t=typeof v;
          if(v==null)out[k]="null";
          else if(t==="string")out[k]="string:"+v.slice(0,60);
          else if(t==="number"||t==="boolean")out[k]=t+":"+v;
          else if(Array.isArray(v))out[k]="array["+v.length+"]";
          else if(t==="function")out[k]="fn";
          else out[k]="object{"+Object.keys(v).slice(0,14).join(",")+"}";
        }
      }catch(_){}
      return out;
    }
    function methodsOf(o,filter){
      var out=[];
      try{
        var seen={},cur=o,depth=0;
        while(cur&&depth<4){
          Object.getOwnPropertyNames(cur).forEach(function(n){
            if(seen[n])return;seen[n]=1;
            try{if(typeof o[n]==="function"&&(!filter||filter.test(n)))out.push(n);}catch(_){}
          });
          cur=Object.getPrototypeOf(cur);depth++;
        }
      }catch(_){}
      return out.sort();
    }
    var mre=/model|context|token|window/i;
    var res={composerId:composerId||"",found:false,lingerVersion:"$LingerVersion"};
    try{
      var all=(__lingerComposerDataService.allComposersData&&__lingerComposerDataService.allComposersData.allComposers)||[];
      // 无 composerId 时挑「最近更新」的 composer（最可能是正在生成的那个），便于测 canComposerSubmit 等生成态信号
      var c=composerId?all.find(function(x){return x.composerId===composerId;}):all.slice().sort(function(a,b){return (b.lastUpdatedAt||0)-(a.lastUpdatedAt||0);})[0];
      if(c){
        res.found=true;
        res.composerKeys=descObj(c);
        res.modelRead=__lingerModelOf(c);
        res.ctxRead=__lingerCtxOf(c);
        if(c.modelConfig)res.modelConfigKeys=descObj(c.modelConfig);
        if(c.usage)res.usageKeys=descObj(c.usage);
      }
      res.composerServiceModelMethods=methodsOf(__lingerComposerService,mre);
      res.composerChatServiceModelMethods=methodsOf(__lingerComposerChatService,mre);
      res.composerDataServiceModelMethods=methodsOf(__lingerComposerDataService,mre);
      res.composerServiceAllMethods=methodsOf(__lingerComposerService,null).slice(0,250);
      // 生成态信号探测：跨三个 service dump「生成/流式/运行/取消/可提交/状态」相关方法名
      var gre=/generat|stream|running|busy|abort|cancel|loading|inflight|pending|isActive|isRunning|thinking|step|chatstate|status|cansubmit|iscomposer|isgenerating|isstreaming/i;
      res.svcGenMethods=methodsOf(__lingerComposerService,gre);
      res.chatGenMethods=methodsOf(__lingerComposerChatService,gre);
      res.dataGenMethods=methodsOf(__lingerComposerDataService,gre);
      res.chatAllMethods=methodsOf(__lingerComposerChatService,null).slice(0,250);
      // Phase 0-B：补 dataService 未过滤全方法表（0-A 只暴露了 composerService/chatService 两张），
      // 用于在 dataService 上锁定 isComposerRunning / load-into-memory 等方法的确切签名。
      res.composerDataServiceAllMethods=methodsOf(__lingerComposerDataService,null).slice(0,250);
      // 直接试调用 canComposerSubmit（只读谓词）看正在生成的 composer 返回什么——这是「是否在生成」的候选精确信号
      var probeCid=c?c.composerId:composerId;
      res.probeCid=probeCid||"";
      res.canComposerSubmit=(function(){try{return typeof __lingerComposerService.canComposerSubmit==="function"?__lingerComposerService.canComposerSubmit(probeCid):"no-fn";}catch(e){return "err:"+(e&&(e.message||e));}})();
      // 直接试调用 isGenerating（只读谓词）——跨三个 service 各试一次并记录实际返回值，与 canComposerSubmit 并列作为「是否正在生成」的候选精确信号
      res.isGenerating=(function(){var out={};[["composerService",__lingerComposerService],["chatService",__lingerComposerChatService],["dataService",__lingerComposerDataService]].forEach(function(p){try{out[p[0]]=typeof p[1].isGenerating==="function"?p[1].isGenerating(probeCid):"no-fn";}catch(e){out[p[0]]="err:"+(e&&(e.message||e));}});return out;})();
      // Phase 0-B：直接试调用 isComposerRunning / isComposerSettled（只读谓词）——跨三个 service 各试一次并记录
      // 实际返回值。确认它们对「卡死/未加载后台 composer」返回什么（比 P1c canSubmit 反推可靠），据此定 Phase 2
      // 把 getStatus 的 authGen 改写为依赖这两个权威谓词、消除假阳性。
      res.isComposerRunning=(function(){var out={};[["composerService",__lingerComposerService],["chatService",__lingerComposerChatService],["dataService",__lingerComposerDataService]].forEach(function(p){try{out[p[0]]=typeof p[1].isComposerRunning==="function"?p[1].isComposerRunning(probeCid):"no-fn";}catch(e){out[p[0]]="err:"+(e&&(e.message||e));}});return out;})();
      res.isComposerSettled=(function(){var out={};[["composerService",__lingerComposerService],["chatService",__lingerComposerChatService],["dataService",__lingerComposerDataService]].forEach(function(p){try{out[p[0]]=typeof p[1].isComposerSettled==="function"?p[1].isComposerSettled(probeCid):"no-fn";}catch(e){out[p[0]]="err:"+(e&&(e.message||e));}});return out;})();
      // Phase 0-B（B 项）：只读会话气泡概览——判「原文是否已成提交回合」(有 user 气泡) 与「是否其实已产出」
      // (有 assistant 气泡、load 前失明)。背景未加载 composer 取不到句柄 → loaded:false（本身即信息）。
      // P2-B2（2026-06-30 修假成功）：增 assistantContent = 含真实内容(text/thinking/codeBlocks/tool/toolResult)
      // 的 assistant 气泡数 = 回声免疫真产出信号（空 isResume 只新增空占位气泡、无内容 → 不计数；判据对齐
      // bridge isAssistantBubble）。total/types/nonEmptyText 保留作诊断。
      res.convBubbles=(function(){try{var __h=__lingerComposerDataService.getHandleIfLoaded_MIGRATED?.(probeCid)||__lingerComposerDataService.getHandleIfLoaded?.(probeCid)||null;if(!__h)return{loaded:false};var __conv=__lingerComposerDataService.getLoadedConversation?.(__h)||[];var types=[],txt=0,ac=0;for(var k=0;k<__conv.length;k++){var b=__conv[k];var ty=String((b&&(b.type??b.capabilityType))??"");types.push(ty);if(b&&typeof b.text==="string"&&b.text)txt++;try{var __tx=(b&&typeof b.text==="string")?b.text:"";var __th=__lingerExtractThinking(b)||"";var __cb=__lingerExtractCodeBlocks(b)||[];var __tl=__lingerExtractTool(b);var __tr=__lingerExtractToolResult(b)||"";var __has=(__tx&&__tx.trim().length>0)||(__th&&__th.trim().length>0)||(__cb&&__cb.length>0)||!!__tl||(__tr&&__tr.trim().length>0);if(__has&&(ty==="2"||(__th&&__th.trim().length>0)))ac++;}catch(_){}}return{loaded:true,total:__conv.length,types:types.slice(0,20),nonEmptyText:txt,assistantContent:ac};}catch(e){return{error:String(e&&e.message||e)};}})();
    }catch(e){res.error=String(e&&e.message||e);}
    return res;
  },
  getConversation:function(composerId){
    try{
      var m=__lingerComposerDataService.getHandleIfLoaded_MIGRATED?.(composerId)||__lingerComposerDataService.getHandleIfLoaded?.(composerId)||null;
      if(!m)return[];
      var conv=__lingerComposerDataService.getLoadedConversation?.(m)||[];
      return conv.map(function(b){
        var out={bubbleId:(b&&b.bubbleId)||"",type:(b&&(b.type??b.capabilityType))??"",text:typeof(b&&b.text)==="string"?b.text:"",thinking:__lingerExtractThinking(b),codeBlocks:__lingerExtractCodeBlocks(b),tool:__lingerExtractTool(b),toolResult:__lingerExtractToolResult(b),refs:__lingerExtractRefs(b),selectedImages:__lingerExtractImages(b)};
        try{__lingerDebugBubble(b,out);}catch(_){}
        return out;
      });
    }catch(_){return[];}
  }
};
try{console.info("[Linger] independent composer hook $LingerVersion installed");}catch(_){}
}catch(e){try{console.error("[Linger] hook init failed",e);}catch(_){}}})()$hookEnd
"@
  return $body
}

# ─── Build inline CallTool patch（additive，完全独立于 Linger） ─────────────────
# 在 CallTool 调用生效之前插入一个块（路径 1 插在 runCommand 语句前；路径 2 插在方法体开头）：
#   - 仅当 serverId 为 "linger" / "user-linger" 时生效；
#   - 两级取值解析 composerId（见下），就地把 lingerComposerId 写进出参对象（$ArgsVar）。
# 两级取值（按序，取到即止）：
#   ① 调用点现成的 composerId 形参——只当线索写进 args，桥接仍要过库认定才能落 UUID；
#   ② resolveComposerIdByToolCallId，且只留 getBubbleIdByToolCallId。
# 不再读 __lingerActiveComposerId / __cursorExtenActiveComposerId（180s 整窗一份）：
# 并行对话会把 B 的 wait 标成 A，图1 回车就会叫醒图2 的 agent。
# 关键点：
#   - additive ⇒ 卸载时按 stamp 边界删除即可，调用本身不被改写，零残留；
#   - 不读取、不依赖 Linger 的 __lingerComposerId / __lingerArgs：composerId 完全来自 Linger 自己的 hook；
#   - $ArgsVar 只是调用传给 provider/runCommand 的出参变量名，仅作「写 lingerComposerId
#     的目标对象」，且只在 linger 调用上写——对 Linger 及其它 server 的调用一律不进 if，零副作用。
function Build-CallToolPatch {
  param(
    [string]$ArgsVar,        # 出参对象变量名（纯净 Cursor=e/t；与 Linger 共存时=__lingerArgs）
    [string]$ToolCallIdVar,  # toolCallId 变量名（was: i）
    [string]$ComposerIdVar   # 调用里现成的 composerId 变量（正则捕获，最可靠的一级）
  )
  $a = $ArgsVar
  $i = $ToolCallIdVar
  $c = $ComposerIdVar
  # 正则保证捕获组非空；空时回退为合法且 falsy 的 JS，避免 typeof <空> 语法错误
  if (-not $c) { $c = 'void 0' }
  $body = @"
$ctStart;try{if(this.serverId==="linger"||this.serverId==="user-linger"){var __lingerCid="";try{if(typeof $c==="string"&&$c)__lingerCid=$c;}catch(_){}if(!__lingerCid){try{var __lac=globalThis.__lingerAutoChatComposer;if(__lac&&typeof __lac.resolveComposerIdByToolCallId==="function")__lingerCid=__lac.resolveComposerIdByToolCallId($i)||"";}catch(_){}}if(__lingerCid&&$a&&typeof $a==="object"&&!Array.isArray($a))$a.lingerComposerId=__lingerCid;}}catch(_){}$ctEnd
"@
  return $body.TrimEnd("`r","`n")
}

# ─── Build agent-exec 探针（additive） ─────────────────────────────────────
# 仍在 `async*createExecInstance` 方法头打 stamp，卸载才能按边界剥净。
# 不再把 composerId 写进窗口级全局：CallTool 只信形参和精确反查。
function Build-AgentCapPatch {
  param(
    [string]$CtxVar,     # createExecInstance 第 1 形参（上下文对象，有 .get）
    [string]$MetaKeyVar  # ctx.get(<key>) 的键标识符（本构建的模块级变量名）；抓不到给空
  )
  $lookup = '__lgc.get({symbol:Symbol.for("cursor.agentStreamMetadata"),defaultValue:void 0})||__lgc.get(Symbol.for("cursor.agentStreamMetadata"))'
  if ($MetaKeyVar) { $lookup = "__lgc.get($MetaKeyVar)||" + $lookup }
  $body = @"
$agentcapStart;try{(function(__lgc){try{if(__lgc&&typeof __lgc.get==="function"){void ($lookup);}}catch(_e){}})($CtxVar);}catch(_e){}$agentcapEnd
"@
  return $body.TrimEnd("`r","`n")
}

# 找全部 `async*createExecInstance(a,b){` 锚点。返回 @{ index(插入点=大括号后); ctxVar; metaKeyVar }。
# 元数据键的真名（如 `e.get(PBt)` 的 PBt）在方法体前段出现，模块级标识符注入块可直接引用；
# 抓不到就只留 Symbol.for 兜底两级。
function Find-ExecAnchors {
  param([string]$Text)
  $anchors = @()
  $rx = [System.Text.RegularExpressions.Regex]::new('async\s*\*\s*createExecInstance\((\w+),(\w+)\)\{')
  foreach ($m in $rx.Matches($Text)) {
    $ctx = $m.Groups[1].Value
    $window = $Text.Substring($m.Index, [Math]::Min(4000, $Text.Length - $m.Index))
    $keyVar = ''
    $km = [System.Text.RegularExpressions.Regex]::Match(
      $window,
      [System.Text.RegularExpressions.Regex]::Escape($ctx) + '\.get\((\w+)\)'
    )
    if ($km.Success) { $keyVar = $km.Groups[1].Value }
    $anchors += @{
      index      = $m.Index + $m.Length
      ctxVar     = $ctx
      metaKeyVar = $keyVar
    }
  }
  # 同 Find-CallToolAnchors：不带逗号，让 @() 在调用方收成平铺数组。
  return $anchors
}

# ─── 定位全部 CallTool 调用站点 ────────────────────────────────────────────
# 返回 @{ index; argsVar; toolCallIdVar; composerIdVar; anchor } 的数组（可能为空）。
# 新版 Cursor 有多条 MCP 调用路径，**每一处都要注入**——只盖一条时 agent 调用走另一条
# 路就等于没装（本机实测：会话身份从未注入成功，全部落在 mcp-<pid>-<n> 兜底号上）。
#
# 路径 1  runCommand IPC 客户端。两代方法签名并存：
#   6 参  `async callTool(t,e,n,i,r,s)`，composerId/toolCallId 是独立形参。
#   3 参  `async callTool(e,t,n)`，composerId/toolCallId 在 options 上（n.composerId）。
#   每一代内部又分 plain-args（`args:` 后是标识符）和 wrapped-args（cursor-exten 把
#   args 换成表达式）。6 参注入点在 runCommand 之前；3 参注入点在方法体 `{` 之后——
#   wrapper 约 2KB，从方法头改第 2 参，Object.assign 会把 lingerComposerId 带出去。
#
# 路径 2  provider-direct 直连客户端：
#   6 参  `async callTool(e,t,n,i,r,s){if(r?.throwIfAborted(),!this.provider)throw…`
#   3 参  `async callTool(e,t,n){const{abortSignal:i}=n;if(i?.throwIfAborted(),!this.provider)throw…`
#   注入点都在方法体开头。
#   （还有第三条 MCPService → client.callTool 的路径，它汇入路径 1/2 的客户端，
#   在那里已经被盖住，不必单独注入。）
#
# 注入语义不受包装影响：Linger 是在调用**之前**就地往 args 对象写 lingerComposerId，而包装
# 表达式最终仍从同一个变量派生（cursor-exten 走 Object.assign({}, e, ...)），先写后包不丢字段。
function Find-CallToolAnchors {
  param([string]$Text)
  $anchors = @()

  $rxPlain = [System.Text.RegularExpressions.Regex]::new(
    'const (\w+)=(\w+)\.runCommand\((\w+)\.CallTool,\{name:(\w+),args:(\w+),identifier:this\.serverId,toolCallId:(\w+),composerId:(\w+),useLeaseElicitation:(\w+)\}\);'
  )
  $plainHit = $false
  foreach ($m in $rxPlain.Matches($Text)) {
    $plainHit = $true
    $anchors += @{
      index         = $m.Index
      argsVar       = $m.Groups[5].Value
      toolCallIdVar = $m.Groups[6].Value
      composerIdVar = $m.Groups[7].Value
      anchor        = 'plain-args'
    }
  }

  if (-not $plainHit) {
    $rxWrapped = [System.Text.RegularExpressions.Regex]::new(
      'async callTool\((\w+),(\w+),(\w+),(\w+),(\w+),(\w+)\)\{[\s\S]{0,4000}?(const \w+=\w+\.runCommand\(\w+\.CallTool,\{name:\1,args:)'
    )
    foreach ($m in $rxWrapped.Matches($Text)) {
      $stmt = $m.Groups[7]
      $rxTail = [System.Text.RegularExpressions.Regex]::new(
        ',identifier:this\.serverId,toolCallId:' + [System.Text.RegularExpressions.Regex]::Escape($m.Groups[4].Value) +
        ',composerId:' + [System.Text.RegularExpressions.Regex]::Escape($m.Groups[6].Value) +
        ',useLeaseElicitation:' + [System.Text.RegularExpressions.Regex]::Escape($m.Groups[3].Value) + '\}\);'
      )
      # 只在这条语句往后的窗口里找尾部，别把隔壁调用的尾部认成自己的。
      $windowLength = [Math]::Min(20000, $Text.Length - $stmt.Index)
      if (-not $rxTail.IsMatch($Text.Substring($stmt.Index, $windowLength))) { continue }
      $anchors += @{
        index         = $stmt.Index
        argsVar       = $m.Groups[2].Value
        toolCallIdVar = $m.Groups[4].Value
        composerIdVar = $m.Groups[6].Value
        anchor        = 'wrapped-args'
      }
      break
    }
  }

  $rxProvider = [System.Text.RegularExpressions.Regex]::new(
    'async callTool\((\w+),(\w+),(\w+),(\w+),(\w+),(\w+)\)\{(?=if\(\5\?\.throwIfAborted\(\),!this\.provider\)throw new Error\(`MCP provider with id )'
  )
  foreach ($m in $rxProvider.Matches($Text)) {
    $anchors += @{
      index         = $m.Index + $m.Length
      argsVar       = $m.Groups[2].Value
      toolCallIdVar = $m.Groups[4].Value
      composerIdVar = $m.Groups[6].Value
      anchor        = 'provider-direct'
    }
  }

  # 3 参：按方法切片，避免 [\s\S]{0,4000} 跨进隔壁 callTool。6 参方法签名对不上，不会双注入。
  $rxSig3 = [System.Text.RegularExpressions.Regex]::new('async callTool\((\w+),(\w+),(\w+)\)\{')
  $sig3Matches = @($rxSig3.Matches($Text))
  for ($si = 0; $si -lt $sig3Matches.Count; $si++) {
    $m = $sig3Matches[$si]
    $nameVar = $m.Groups[1].Value
    $argsVar = $m.Groups[2].Value
    $optsVar = $m.Groups[3].Value
    $methodBodyStart = $m.Index + $m.Length
    $windowEnd = if (($si + 1) -lt $sig3Matches.Count) { $sig3Matches[$si + 1].Index } else { $Text.Length }
    $window = $Text.Substring($m.Index, $windowEnd - $m.Index)

    $covered = $false
    foreach ($existing in $anchors) {
      if ($existing.index -ge $methodBodyStart -and $existing.index -lt $windowEnd) {
        $covered = $true
        break
      }
    }
    if ($covered) { continue }

    $rxProv3 = [System.Text.RegularExpressions.Regex]::new(
      '^async callTool\(' +
      [System.Text.RegularExpressions.Regex]::Escape($nameVar) + ',' +
      [System.Text.RegularExpressions.Regex]::Escape($argsVar) + ',' +
      [System.Text.RegularExpressions.Regex]::Escape($optsVar) +
      '\)\{const\{abortSignal:(\w+)\}=' +
      [System.Text.RegularExpressions.Regex]::Escape($optsVar) +
      ';if\(\1\?\.throwIfAborted\(\),!this\.provider\)throw new Error\(`MCP provider with id'
    )
    if ($rxProv3.IsMatch($window)) {
      $anchors += @{
        index         = $methodBodyStart
        argsVar       = $argsVar
        toolCallIdVar = ($optsVar + '.toolCallId')
        composerIdVar = ($optsVar + '.composerId')
        anchor        = 'provider-direct-3'
      }
      continue
    }

    $plainNeedle = (
      'name:' + $nameVar + ',args:' + $argsVar +
      ',identifier:this.serverId,toolCallId:' + $optsVar + '.toolCallId,composerId:' +
      $optsVar + '.composerId,useLeaseElicitation:' + $optsVar + '.useLeaseElicitation'
    )
    $tailNeedle = (
      'identifier:this.serverId,toolCallId:' + $optsVar + '.toolCallId,composerId:' +
      $optsVar + '.composerId,useLeaseElicitation:' + $optsVar + '.useLeaseElicitation'
    )
    $runPrefix = '.runCommand('
    $nameArgsPrefix = 'name:' + $nameVar + ',args:'
    if ($window.Contains($runPrefix) -and $window.Contains($plainNeedle)) {
      $anchors += @{
        index         = $methodBodyStart
        argsVar       = $argsVar
        toolCallIdVar = ($optsVar + '.toolCallId')
        composerIdVar = ($optsVar + '.composerId')
        anchor        = 'plain-args-3'
      }
      continue
    }
    if ($window.Contains($runPrefix) -and $window.Contains($nameArgsPrefix) -and $window.Contains($tailNeedle)) {
      $anchors += @{
        index         = $methodBodyStart
        argsVar       = $argsVar
        toolCallIdVar = ($optsVar + '.toolCallId')
        composerIdVar = ($optsVar + '.composerId')
        anchor        = 'wrapped-args-3'
      }
    }
  }

  # 直接把数组写进管道（调用方用 @() 收集）。**不能** `return ,$anchors`：
  # 逗号包一层再被 @() 收集就成了「单元素嵌套数组」，管道把它当一个对象送进
  # Sort-Object——排序无事发生，foreach 再按原始升序展开，后一个块会用陈旧
  # index 注进前一个块的肚子里。
  return $anchors
}

# ─── action: install ─────────────────────────────────────────────────────
if ($Action -eq 'install') {
  # 写盘失败时回滚用的原始字节。不用 .linger.bak：那份快照可能早于别的工具（SandClaimer / Linger）后来
  # 的修改，整文件拷回去会把它们一起抹掉——回滚只该回到「这次动手之前」，也就是此刻读到的字节。
  $origBytes = [System.IO.File]::ReadAllBytes($WorkbenchPath)
  $orig = Read-WorkbenchText
  $patched = $orig
  $modified = $false

  # 0) 清理任何旧版本 Linger 的 additive stamp（末尾 IIFE / 独立 hook / CallTool 内联）。
  #    这些都是 additive 注入，按 stamp 边界删除可干净回退，便于在线升级到当前版本。
  #    注意：历史遗留的替换式 Path B（calltool-fallback）改写了整段 runCommand，删 stamp 会
  #    留下未定义变量，故此处**不**清它——下面单独检测到就要求先 uninstall（从 backup 还原）。
  # 末尾 IIFE 是以 "`n" + IIFE + "`n" 追加的，删除时要连同这两个换行一起吃掉，
  # 否则每装一次卸一次就在文件尾巴上多留两个 \n，卸载不再是原样还原。
  # 独立 hook 注入时在块后追加了一个 `,`（见下方 `$replacement`），清理必须连它一起吃：
  # 漏掉就是 `this.composerService=l,,this.next=…`——表达式列表里的空项是语法错误，Cursor 下次
  # 启动 workbench 直接挂。`uninstall` 那份同款正则一直带 `,?`，这里此前漏了（2026-09-07 模拟复现）。
  $regexes = @(
    '\r?\n?/\*linger@[\d\.]+-iife-start\*/[\s\S]*?/\*linger@[\d\.]+-iife-end\*/\r?\n?',
    '/\*linger@[\d\.]+-hook-start\*/[\s\S]*?/\*linger@[\d\.]+-hook-end\*/,?',
    '/\*linger@[\d\.]+-calltool-start\*/[\s\S]*?/\*linger@[\d\.]+-calltool-end\*/',
    '/\*linger@[\d\.]+-agentcap-start\*/[\s\S]*?/\*linger@[\d\.]+-agentcap-end\*/'
  )
  $beforeClean = $patched
  foreach ($rx in $regexes) {
    $patched = [System.Text.RegularExpressions.Regex]::Replace($patched, $rx, '')
  }
  if ($patched -ne $beforeClean) { $modified = $true }

  # 检测旧 Path B fallback：如果有旧版 Path B stamp，提示用户先 uninstall
  $oldFallbackRx = '/\*linger@[\d\.]+-calltool-fallback-start\*/'
  if ([System.Text.RegularExpressions.Regex]::IsMatch($patched, $oldFallbackRx)) {
    Fail "检测到旧版本 Linger Path B (fallback) CallTool patch。Path B 是替换式不可在线升级。请先点「卸载 Linger 补丁」从 .linger.bak 还原，再重装新版。"
  }

  # .linger.bak = 「去掉全部 Linger 注入之后的当前文件」，**每次安装都刷新**。以前只在首次安装时拍一张
  # 「最初状态」，别的工具在那之后改过的内容就不在快照里，谁拿它整文件还原都会把别人一起退掉。
  # 现在它只是参考副本（手工还原 = 只去掉 Linger）：写盘失败的回滚走上面的 $origBytes，不再拷它。
  # 文件里有 Path B 时上一步已经 Fail，走到这里的 $patched 一定不含任何 Linger stamp。
  try {
    [System.IO.File]::WriteAllBytes($backupPath, [System.Text.Encoding]::UTF8.GetBytes($patched))
  } catch {
    # 快照写不下（磁盘满 / 权限）不该拦住安装本身；状态里 hasBackup 会如实报 false。
  }

  # 1) 末尾 IIFE
  if (-not $patched.Contains($iifeStart)) {
    $iife = Build-IIFE
    $patched = $patched + "`n" + $iife + "`n"
    $modified = $true
  }

  # 2) 内联 hook IIFE：优先找旧 quickAgentService 三连赋值；新版 Cursor 再兜底
  #    composerService 自身 constructor / E2E service holder 的 service 赋值。
  #
  #    宿主必须是**正常运行时一定会被实例化**的类。2026-09-07 在 Cursor 3.18.9 上踩过：前两个锚点
  #    因 ComposerService 构造函数多插了一个字段而落空，`service-holder` 兜底命中的却是 smoke-test
  #    自动化 driver（只在 enableSmokeTestDriver 时创建），hook 装进去等于没装——心跳 composerCount
  #    恒 0、每条命令回「no linger composer hook available」，而 status 还报「已安装」。
  $hookInjected = $false
  $hookAnchorName = $null
  if (-not $patched.Contains($hookStart)) {
    $id = '[a-zA-Z_$][\w$]*'
    $hookAnchors = @(
      @{
        name = 'legacy-quick-agent'
        regex = ",this\.composerService=($id),this\.composerChatService=($id),this\.composerDataService=($id),"
        composerServiceGroup = 1
        composerChatServiceGroup = 2
        composerDataServiceGroup = 3
      },
      @{
        name = 'composer-service-constructor'
        regex = "this\.composerDataService=($id),this\.terminalService=$id,this\.cursorIgnoreService=$id,this\.modelService=$id,this\.languageService=$id,this\.labelService=$id,this\.composerUtilsService=$id,this\._codeEditorService=$id,this\.analyticsService=$id,this\.telemService=$id,this\.composerFileService=$id,this\.composerCodeBlockService=$id,this\.composerEventService=$id,this\.composerChatService=($id),"
        composerServiceLiteral = 'this'
        composerChatServiceGroup = 2
        composerDataServiceGroup = 1
      },
      @{
        # ComposerService 自身的构造函数，但不再写死 composerDataService 与 composerChatService 之间
        # 的整条字段链（3.18.9 在中间插了 applicationOpenRecentComposerModelSwitchService，上一条就是
        # 这么落空的）。判别力来自 composerFileService / composerCodeBlockService / composerEventService /
        # composerChatService 四个字段**紧挨着按此顺序**出现——全库其它含 composerChatService 的构造函数
        # 没有一个满足。`{0,20}?` 惰性吃中间的简单赋值；`this.x=y,` 跨不过 new/super/方法体，出不了这个构造函数。
        name = 'composer-service-constructor-v2'
        regex = "this\.composerDataService=($id),(?:this\.$id=$id,){0,20}?this\.composerFileService=$id,this\.composerCodeBlockService=$id,this\.composerEventService=$id,this\.composerChatService=($id),"
        composerServiceLiteral = 'this'
        composerChatServiceGroup = 2
        composerDataServiceGroup = 1
      },
      @{
        name = 'service-holder'
        regex = "this\.composerChatService=($id),this\.composerDataService=($id),(?:this\.$id=$id,){1,10}this\.composerService=($id),"
        composerServiceGroup = 3
        composerChatServiceGroup = 1
        composerDataServiceGroup = 2
      }
    )
    # 命中点附近出现这些字样 = smoke-test driver 之类只在测试模式下实例化的类，跳过继续找。
    $hostExcludeMarks = @('mockAgentStreamService', 'enableSmokeTestDriver')
    foreach ($anchor in $hookAnchors) {
      $regex = [System.Text.RegularExpressions.Regex]::new([string]$anchor.regex)
      $m = $null
      foreach ($candidate in $regex.Matches($patched)) {
        $from = [Math]::Max(0, $candidate.Index - 1500)
        $to = [Math]::Min($patched.Length, $candidate.Index + $candidate.Length + 1500)
        $around = $patched.Substring($from, $to - $from)
        $excluded = $false
        foreach ($mark in $hostExcludeMarks) {
          if ($around.Contains($mark)) { $excluded = $true; break }
        }
        if (-not $excluded) { $m = $candidate; break }
      }
      if ($null -eq $m) { continue }
      if ($anchor.ContainsKey('composerServiceLiteral')) {
        $t = [string]$anchor.composerServiceLiteral
      } else {
        $t = $m.Groups[[int]$anchor.composerServiceGroup].Value
      }
      $i = $m.Groups[[int]$anchor.composerChatServiceGroup].Value
      $r = $m.Groups[[int]$anchor.composerDataServiceGroup].Value
      $hookCode = Build-InlineHook -VarComposerService $t -VarComposerChatService $i -VarComposerDataService $r -AnchorName ([string]$anchor.name)
      # 替换：在 anchor 末尾的 `,` 之后插入 IIFE 表达式 + `,`（让它进入 constructor body 的 expression list）
      $replacement = $m.Value + $hookCode + ','
      $patched = $patched.Substring(0, $m.Index) + $replacement + $patched.Substring($m.Index + $m.Length)
      $hookInjected = $true
      $hookAnchorName = [string]$anchor.name
      $modified = $true
      break
    }
  }

  # 3) CallTool 内联拦截（统一 additive 注入，完全独立于 Linger）：
  #    定位**全部** CallTool 调用站点（runCommand IPC 路径 + provider-direct 路径），逐个在
  #    生效点之前插入 Linger 块。从文件尾往头注入，先算好的 index 不被前面的插入挪位。
  #    块本身只做四级取值、只对 linger 调用就地写 lingerComposerId，不改写调用本身
  #    ⇒ 卸载可按 stamp 边界安全删除。
  $ctAnchors = @()
  if (-not $patched.Contains($ctStart) -and -not $patched.Contains($ctFallbackStart)) {
    $ctAnchors = @(Find-CallToolAnchors -Text $patched)
    foreach ($anchor in ($ctAnchors | Sort-Object { $_.index } -Descending)) {
      $ctBlock = Build-CallToolPatch -ArgsVar $anchor.argsVar -ToolCallIdVar $anchor.toolCallIdVar -ComposerIdVar $anchor.composerIdVar
      $patched = $patched.Substring(0, $anchor.index) + $ctBlock + $patched.Substring($anchor.index)
    }
    if (@($ctAnchors).Count -gt 0) { $modified = $true }
  }

  # 4) agent-exec 探针：`async*createExecInstance` 方法头记「最近活跃 composer」全局。
  #    CallTool 的 composerId 形参在新版 agent 调用里经常为空，这个探针是四级取值里
  #    真正扛事的一级；锚不上时 CT 注入仍在（①③④ 还能用），状态里会报出来。
  if (-not $patched.Contains($agentcapStart)) {
    $execAnchors = @(Find-ExecAnchors -Text $patched)
    foreach ($anchor in ($execAnchors | Sort-Object { $_.index } -Descending)) {
      $capBlock = Build-AgentCapPatch -CtxVar $anchor.ctxVar -MetaKeyVar $anchor.metaKeyVar
      $patched = $patched.Substring(0, $anchor.index) + $capBlock + $patched.Substring($anchor.index)
    }
    if (@($execAnchors).Count -gt 0) { $modified = $true }
  }

  $checksumNote = $null
  if ($modified) {
    try {
      Write-WorkbenchText -Text $patched
    } catch {
      $writeError = $_.Exception.Message
      # Move-Item 在同卷上是原子替换，多数失败原文件本就没动；这一步只兜「目标已被破坏」的极端情况，
      # 且回到的是内存里这次动手之前的字节（含别的工具的修改），不是 .linger.bak。
      try {
        $rollbackTmp = "$WorkbenchPath.linger.rollback.tmp"
        [System.IO.File]::WriteAllBytes($rollbackTmp, $origBytes)
        Move-Item -LiteralPath $rollbackTmp -Destination $WorkbenchPath -Force
      } catch {}
      Fail "写 workbench 失败：$writeError"
    }
    $checksumNote = Sync-ProductChecksum -WorkbenchBytes ([System.Text.Encoding]::UTF8.GetBytes($patched))
  }

  $st = Patch-Status
  if (-not $modified) {
    $st.message = '已经安装过同版本 Linger 补丁，跳过。'
  } else {
    $bits = @()
    if ($st.hasLingerIifePatch)     { $bits += '末尾 IIFE' }
    if ($st.hasLingerHookPatch)     { $bits += '独立 hook' }
    if ($st.hasLingerCtPatch)       { $bits += ('CallTool 注入 x' + $st.lingerCtSites) }
    if ($st.hasLingerAgentcapPatch) { $bits += 'agent-exec 探针' }
    $st.message = ('Linger 补丁 ' + $LingerVersion + ' 已安装（' + ($bits -join ' + ') + '）；请重启 Cursor。')
    # 记下命中的锚点族：wrapped-args 说明 workbench 已被别的补丁改写过 args 表达式；
    # 不含 provider-direct 说明这一版 Cursor 没有（或改了）直连 provider 路径。
    if (@($ctAnchors).Count -gt 0) {
      $st.lingerCtAnchor = (@($ctAnchors) | ForEach-Object { $_.anchor }) -join '+'
    }
    if ($hookInjected -and $hookAnchorName) {
      $st.lingerHookAnchor = $hookAnchorName
      $st.message += (' hook 锚点：' + $hookAnchorName + '。')
    }
    if (-not $st.hasLingerHookPatch) {
      $st.message += ' ⚠ 独立 hook 未注入：quickAgentService 锚点未匹配（可能 Cursor 升级后 minify 改名）；末尾 IIFE 将无可用 composer hook。'
    }
    if (-not $st.hasLingerCtPatch) {
      $st.message += ' ⚠ CallTool 注入未生效：CallTool 锚点未匹配（可能 Cursor 升级后 minify 改名）。'
    }
    if (-not $st.hasLingerAgentcapPatch) {
      $st.message += ' ⚠ agent-exec 探针未注入：createExecInstance 锚点未匹配；composerId 形参为空的 agent 调用将绑不上会话身份。'
    }
    if ($checksumNote) { $st.message += (' ' + $checksumNote) }
  }
  Write-Output (To-Json $st)
  exit 0
}

# ─── action: uninstall ───────────────────────────────────────────────────
# 隔离红线：默认**只按 stamp 边界删除 Linger 自己注入的 additive 块**，绝不整文件从 .linger.bak
# 还原——后者在「先装 Linger 后装 Linger」时会把 Linger 的补丁一起抹掉。仅历史遗留的替换式 Path B
# 补丁（改写了整段 runCommand，无法按 stamp 安全删）才退回到 .linger.bak 整文件还原。
if ($Action -eq 'uninstall') {
  $orig = Read-WorkbenchText

  # 历史遗留：替换式 Path B fallback（重写了整段 runCommand 调用）。stamp 边界删除会留下
  # `__lingerArgs / __lingerComposerId` 等无定义变量破坏 Cursor，因此这类补丁仍需整文件还原。
  # 版本无关匹配（旧补丁带的是旧版本号）。
  $legacyFallbackRx = '/\*linger@[\d\.]+-calltool-fallback-start\*/'
  if ([System.Text.RegularExpressions.Regex]::IsMatch($orig, $legacyFallbackRx)) {
    if (Test-Path -LiteralPath $backupPath) {
      Copy-Item -LiteralPath $backupPath -Destination $WorkbenchPath -Force
      Remove-Item -LiteralPath $backupPath -Force
      $checksumNote = Sync-ProductChecksum -WorkbenchBytes ([System.IO.File]::ReadAllBytes($WorkbenchPath))
      $st = Patch-Status
      $st.message = ('检测到历史遗留的替换式 Path B 补丁：已从 .linger.bak 整文件还原并删除备份。 ' + $checksumNote)
      Write-Output (To-Json $st)
      exit 0
    }
    Fail "检测到历史遗留的替换式 Path B (fallback) CallTool 补丁，但找不到 .linger.bak 备份。安全起见拒绝卸载——按 stamp 删除会留下未定义变量破坏 Cursor。请重装 Cursor，或手动 git restore workbench。"
  }

  # 常规卸载：只删 Linger 自己的 additive stamp 块（末尾 IIFE + 独立 hook + CallTool），
  # workbench 其余内容（含 Linger 等其它补丁）原样保留。
  $cleaned = $orig
  $touched = $false

  $allStampRegexes = @(
    '\r?\n?/\*linger@[\d\.]+-iife-start\*/[\s\S]*?/\*linger@[\d\.]+-iife-end\*/\r?\n?',
    '/\*linger@[\d\.]+-hook-start\*/[\s\S]*?/\*linger@[\d\.]+-hook-end\*/,?',
    '/\*linger@[\d\.]+-calltool-start\*/[\s\S]*?/\*linger@[\d\.]+-calltool-end\*/',
    '/\*linger@[\d\.]+-agentcap-start\*/[\s\S]*?/\*linger@[\d\.]+-agentcap-end\*/'
  )
  foreach ($rx in $allStampRegexes) {
    $before = $cleaned
    $cleaned = [System.Text.RegularExpressions.Regex]::Replace($cleaned, $rx, '')
    if ($cleaned -ne $before) { $touched = $true }
  }

  if (-not $touched) {
    # 没有任何 Linger stamp：顺手清掉可能残留的备份，避免下次 install 误判「已备份」而跳过快照。
    if (Test-Path -LiteralPath $backupPath) { Remove-Item -LiteralPath $backupPath -Force }
    $st = Patch-Status
    $st.ok = $true
    $st.message = '未发现 Linger 补丁，无需卸载。'
    Write-Output (To-Json $st)
    exit 0
  }

  Write-WorkbenchText -Text $cleaned
  $checksumNote = Sync-ProductChecksum -WorkbenchBytes ([System.Text.Encoding]::UTF8.GetBytes($cleaned))
  # additive 卸载已彻底移除 Linger 注入；备份不再需要（下次 install 会重新快照）。
  if (Test-Path -LiteralPath $backupPath) { Remove-Item -LiteralPath $backupPath -Force }
  $st = Patch-Status
  $st.message = ('已按 stamp 边界移除 Linger 注入（末尾 IIFE + 独立 hook + CallTool + agent-exec 探针），workbench 其余内容（含 Linger 补丁）原样保留。 ' + $checksumNote)
  Write-Output (To-Json $st)
  exit 0
}

# ─── action: status ─────────────────────────────────────────────────────
if ($Action -eq 'status') {
  Write-Output (To-Json (Patch-Status))
  exit 0
}

Fail "未知 action: $Action"
