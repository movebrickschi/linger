# Cursor 安装环境检测脚本（Linger Phase B / P1）
#
# 输出 UTF-8 JSON（单行）到 stdout：
# {
#   "cursorExePath":            "C:\\Program Files\\cursor\\Cursor.exe" 或 null,
#   "cursorRoot":               "C:\\Program Files\\cursor"             或 null,
#   "workbenchMainJsPath":      ".../workbench.desktop.main.js"          或 null,
#   "workbenchMainJsSize":      <bytes>                                  或 0,
#   "workbenchMainJsSha256":    null（保留字段；无消费方，不再计算）,
#   "hasLegacyPeerStamp":            true / false,
#   "hasLingerStamp":           true / false,
#   "lingerStampVersion":       "0.3.0" 或 null,
#   "workbenchGlassJsPath":     ".../workbench.glass.main.js"（3.18.9+ glass 窗口加载的 bundle）或 null,
#   "workbenchGlassJsSize":     <bytes>                                  或 0,
#   "hasLingerStampGlass":      true / false,
#   "lingerStampVersionGlass":  "0.3.0" 或 null,
#   "mcpExtensionMainJsPath":   "" 或 null（新版 Cursor 已内嵌 MCP）,
#   "candidates":               [所有探测到的 Cursor.exe 路径列表]
# }
#
# 退出码：0 始终（即便没找到 Cursor 也以正常退出 + JSON 给出 null）

param()

$ErrorActionPreference = 'Stop'
$env:LIB = $null
$env:INCLUDE = $null

function Get-ExistingUnique {
  param([object[]]$Paths)
  $unique = @($Paths | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -Unique)
  if ($null -eq $unique) { return ,@() }
  return ,@($unique)
}

function Find-CursorExePaths {
  $paths = @()

  # 来源 0：正在运行的 Cursor 进程真实路径（最可靠，能覆盖任意非标准/嵌套布局）
  try {
    Get-Process -Name Cursor -ErrorAction SilentlyContinue |
      ForEach-Object { if ($_.Path) { $paths += $_.Path } }
  } catch { }

  $cmd = Get-Command Cursor.exe -ErrorAction SilentlyContinue
  if ($cmd) { $paths += $cmd.Source }

  $appPaths = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Cursor.exe',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\Cursor.exe'
  )
  foreach ($key in $appPaths) {
    $item = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
    if ($item) {
      $paths += $item.'(default)'
      $paths += $item.Path
    }
  }

  # 来源 4 提前：常见安装根便宜（几次 Test-Path），同时覆盖标准位置与 _ 嵌套布局
  $commonRoots = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\cursor'),
    (Join-Path $env:PROGRAMFILES 'cursor'),
    (Join-Path ${env:ProgramFiles(x86)} 'cursor')
  )
  foreach ($r in $commonRoots) {
    if (-not $r) { continue }
    foreach ($sub in @('Cursor.exe', '_\Cursor.exe')) {
      $p = Join-Path $r $sub
      if (Test-Path -LiteralPath $p -PathType Leaf) { $paths += $p }
    }
  }

  # 便宜来源已经命中就到此为止：下面三处卸载表的 `Get-ItemProperty *` 全扫本机实测 2.3 秒，
  # 而这段脚本是标题栏巡检的一部分，每多一秒芯片就多转一秒。卸载表只在别处都找不到时才扫。
  $cheap = Get-ExistingUnique -Paths $paths
  if ($cheap.Count -gt 0) { return ,@($cheap) }

  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $uninstallRoots) {
    Get-ItemProperty -Path $root -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like '*Cursor*' } |
      ForEach-Object {
        $candidates = @($_.DisplayIcon, $_.InstallLocation)
        foreach ($candidate in $candidates) {
          if (-not $candidate) { continue }
          $clean = $candidate -replace '^"', '' -replace '".*$', ''
          if (Test-Path -LiteralPath $clean -PathType Leaf) {
            $paths += $clean
          }
          elseif (Test-Path -LiteralPath (Join-Path $clean 'Cursor.exe')) {
            $paths += (Join-Path $clean 'Cursor.exe')
          }
          # 非标准嵌套布局：真身在 <dir>\_\Cursor.exe
          elseif (Test-Path -LiteralPath (Join-Path $clean '_\Cursor.exe')) {
            $paths += (Join-Path $clean '_\Cursor.exe')
          }
          else {
            # DisplayIcon 可能写成 <root>\Cursor.exe（不存在），真身在 <root>\_\Cursor.exe
            $parent = Split-Path -Path $clean -Parent
            if ($parent -and (Test-Path -LiteralPath (Join-Path $parent '_\Cursor.exe'))) {
              $paths += (Join-Path $parent '_\Cursor.exe')
            }
          }
        }
      }
  }

  return ,@(Get-ExistingUnique -Paths $paths)
}

# 从 workbench 文本里解析 Linger 注入的版本号。优先 stamp 边界注释
# /*linger@X.Y.Z-...*/，兜底 hook/trail 对象里的 version:"X.Y.Z"。解析不到返回 $null。
function Get-LingerStampVersionFromText {
  param([string]$Text)
  $m = [regex]::Match($Text, 'linger@(\d+\.\d+\.\d+)-')
  if ($m.Success) { return $m.Groups[1].Value }
  $m2 = [regex]::Match($Text, '__lingerAutoChatComposer\s*=\s*\{[^}]*?version\s*:\s*"(\d+\.\d+\.\d+)"')
  if ($m2.Success) { return $m2.Groups[1].Value }
  $m3 = [regex]::Match($Text, '__lingerComposerTrail\s*=\s*\{[^}]*?version\s*:\s*"(\d+\.\d+\.\d+)"')
  if ($m3.Success) { return $m3.Groups[1].Value }
  return $null
}

# ── 主流程 ─────────────────────────────────────────────────────────────

$candidates = Find-CursorExePaths

$result = [ordered]@{
  cursorExePath          = $null
  cursorRoot             = $null
  workbenchMainJsPath    = $null
  workbenchMainJsSize    = 0
  workbenchMainJsSha256  = $null
  hasLegacyPeerStamp          = $false
  hasLingerStamp         = $false
  lingerStampVersion     = $null
  # Cursor 3.18.9 起 glass 模式（Cursor 3 新界面）的窗口加载的是 workbench.glass.main.js，
  # 与 desktop 那份各自一套；补丁两份都得装。老版本没有这个文件 → 四键保持 null / false。
  workbenchGlassJsPath   = $null
  workbenchGlassJsSize   = 0
  hasLingerStampGlass    = $false
  lingerStampVersionGlass = $null
  mcpExtensionMainJsPath = $null
  candidates             = @($candidates)
}

if ($candidates -and $candidates.Count -gt 0 -and $candidates[0]) {
  $exe = [string]$candidates[0]
  $result.cursorExePath = $exe
  $result.cursorRoot    = Split-Path -Path $exe -Parent

  # 探测 workbench.desktop.main.js（Cursor 33+ 的标准位置）
  $wb = Join-Path $result.cursorRoot 'resources\app\out\vs\workbench\workbench.desktop.main.js'
  if (Test-Path -LiteralPath $wb) {
    $info = Get-Item -LiteralPath $wb
    $result.workbenchMainJsPath = $wb
    $result.workbenchMainJsSize = [int64]$info.Length
    # 42 MB 的文件只读一遍（ReadAllText ≈ 0.4 s；此前 ReadAllBytes+GetString 读三遍各 ≈ 2 s），
    # 戳与版本号都从这一份字符串取。SHA256 没有任何消费方，不再算（字段保留为 null，形状不变）。
    $text = [System.IO.File]::ReadAllText($wb)
    $result.workbenchMainJsSha256 = $null
    $result.hasLegacyPeerStamp  = $text.IndexOf(('__' + ('p' + 'chat') + 'AutoChatComposer')) -ge 0
    $result.hasLingerStamp = $text.IndexOf('__lingerAutoChatComposer') -ge 0
    $result.lingerStampVersion = Get-LingerStampVersionFromText -Text $text
    $text = $null
  }

  # 探测 glass bundle（同目录，49 MB；读法同上，只取戳与版本号）
  $wbGlass = Join-Path $result.cursorRoot 'resources\app\out\vs\workbench\workbench.glass.main.js'
  if (Test-Path -LiteralPath $wbGlass) {
    $infoGlass = Get-Item -LiteralPath $wbGlass
    $result.workbenchGlassJsPath = $wbGlass
    $result.workbenchGlassJsSize = [int64]$infoGlass.Length
    $textGlass = [System.IO.File]::ReadAllText($wbGlass)
    $result.hasLingerStampGlass = $textGlass.IndexOf('__lingerAutoChatComposer') -ge 0
    $result.lingerStampVersionGlass = Get-LingerStampVersionFromText -Text $textGlass
    $textGlass = $null
  }

  # 探测旧版 Cursor 独立 MCP 扩展（< 33 的版本）
  $extCandidates = @(
    (Join-Path $result.cursorRoot 'resources\app\extensions\anysphere.cursor-mcp\dist\main.js'),
    (Join-Path $env:USERPROFILE '.cursor\extensions\anysphere.cursor-mcp\dist\main.js')
  )
  foreach ($p in $extCandidates) {
    if (Test-Path -LiteralPath $p) {
      $result.mcpExtensionMainJsPath = $p
      break
    }
  }
}

$json = $result | ConvertTo-Json -Depth 4 -Compress
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output $json
exit 0
