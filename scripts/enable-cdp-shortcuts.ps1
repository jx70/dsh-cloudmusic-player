# enable-cdp-shortcuts.ps1 —— 只给「网易云音乐」快捷方式加 --remote-debugging-port=9222
# 安全约束（针对上一版误改全系统 .lnk 的事故）：
#   1) 只处理下面 $targets 白名单里明确列出的路径，绝不 -Recurse 遍历
#   2) 每个路径读回 TargetPath，必须精确等于 cloudmusic.exe 本体才改
#   3) 改前留 .bak-cdp 备份，改后立即读回验证
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File enable-cdp-shortcuts.ps1 [port]

param([int]$Port = 9222)

$ErrorActionPreference = 'Stop'
$flag = "--remote-debugging-port=$Port"

# 只认这两个明确的网易云快捷方式（来自本机实际清单）
$targets = @(
  'C:\ProgramData\Microsoft\Windows\Start Menu\Programs\网易云音乐.lnk',
  'C:\ProgramData\Microsoft\Windows\Start Menu\Programs\网易云音乐\网易云音乐.lnk',
  "$env:USERPROFILE\Desktop\网易云音乐.lnk"
)

$shell = New-Object -ComObject WScript.Shell
$changed = 0
$skipped = 0
$failed = 0

foreach ($path in $targets) {
  if (-not (Test-Path -LiteralPath $path)) {
    "SKIP (not found): $path"
    $skipped++
    continue
  }
  try {
    $sc = $shell.CreateShortcut($path)
    $exe = $sc.TargetPath
    # 双重保险：必须是 cloudmusic.exe 本体，且路径确实指向网易云
    if ($exe -notmatch 'cloudmusic\.exe$' -or $exe -notmatch 'CloudMusic') {
      "SKIP (target is not cloudmusic.exe): [$exe]  <- $path"
      $skipped++
      continue
    }
    if ($sc.Arguments -match '--remote-debugging-port') {
      "SKIP (already has flag): [$($sc.Arguments)]  <- $path"
      $skipped++
      continue
    }
    $bak = "$path.bak-cdp"
    if (-not (Test-Path -LiteralPath $bak)) { Copy-Item -LiteralPath $path -Destination $bak -Force }
    $newArgs = ($sc.Arguments.Trim() + " $flag").Trim()
    $sc.Arguments = $newArgs
    $sc.Save()
    # 读回验证
    $verify = $shell.CreateShortcut($path).Arguments
    if ($verify -notmatch [regex]::Escape($flag)) {
      throw "verify failed: args=[$verify]"
    }
    "CHANGED & VERIFIED: [$verify]  <- $path"
    $changed++
  } catch {
    "FAILED: $path -- $($_.Exception.Message)"
    $failed++
  }
}

"`nDONE: changed=$changed skipped=$skipped failed=$failed flag=$flag"
