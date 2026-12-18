$ErrorActionPreference = 'Continue'
$dirs = @(
  "$env:USERPROFILE\Desktop",
  "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
  "C:\ProgramData\Microsoft\Windows\Start Menu\Programs"
)
$restored = 0
$failed = 0
foreach ($d in $dirs) {
  if (-not (Test-Path $d)) { continue }
  Get-ChildItem $d -Recurse -Filter '*.lnk.bak-cdp' -ErrorAction SilentlyContinue | ForEach-Object {
    $bak = $_.FullName
    $orig = $bak -replace '\.bak-cdp$', ''
    try {
      Copy-Item -LiteralPath $bak -Destination $orig -Force -ErrorAction Stop
      Remove-Item -LiteralPath $bak -Force -ErrorAction Stop
      $script:restored++
    } catch {
      Write-Warning "ROLLBACK FAILED: $orig -- $($_.Exception.Message)"
      $script:failed++
    }
  }
}
"RESTORED=$restored FAILED=$failed"
