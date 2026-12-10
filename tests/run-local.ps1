# 手元で CI（.github/workflows/test.yml）と同じテストを実行する。
#   powershell -ExecutionPolicy Bypass -File tests/run-local.ps1 [-Port 8000]
# 必要なもの: Python 3、Node.js、このフォルダの node_modules に ESLint・Playwright（バージョンは CI と同じ）と Chromium。
#   npm install --no-save --no-package-lock <test.yml の npm install と同じもの>
#   npx playwright install chromium
param([int]$Port = 8000)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Stop-Run([string]$msg) { Write-Host "エラー: $msg" -ForegroundColor Red; exit 1 }

foreach ($cmd in 'python', 'node') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Stop-Run "$cmd が見つかりません。" }
}

# Playwright の版は CI の設定から読む（ずれると結果が変わりうるため）
$yml = Get-Content .github/workflows/test.yml -Raw
$install = [regex]::Match($yml, 'npm install [^\r\n]+').Value
$want = [regex]::Match($yml, 'playwright@([\d.]+)').Groups[1].Value
$pkg = 'node_modules/playwright/package.json'
if (-not (Test-Path $pkg) -or -not (Test-Path 'node_modules/eslint/package.json')) {
  Stop-Run "ESLint か Playwright がありません。次を実行してください:`n  $install`n  npx playwright install chromium"
}
$have = (Get-Content $pkg -Raw | ConvertFrom-Json).version
if ($want -and $have -ne $want) {
  Write-Host "注意: Playwright $have が入っています（CI は $want）。" -ForegroundColor Yellow
}

# localhost だと IPv6 を先に試して遅くなるため、サーバーの待ち受けと同じ 127.0.0.1 を使う
$base = "http://127.0.0.1:$Port"
try { Invoke-WebRequest "$base/" -UseBasicParsing -TimeoutSec 2 | Out-Null; Stop-Run "ポート $Port は使用中です。-Port で別の番号を指定してください。" } catch {}

$failed = @()
$server = Start-Process python -ArgumentList '-m', 'http.server', $Port, '--bind', '127.0.0.1' -WorkingDirectory $root -WindowStyle Hidden -PassThru
try {
  $up = $false
  for ($i = 0; $i -lt 20 -and -not $up; $i++) {
    try { Invoke-WebRequest "$base/tests/index.html" -UseBasicParsing -TimeoutSec 2 | Out-Null; $up = $true } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $up) { Stop-Run 'サーバーが起動しませんでした。' }

  $steps = @(
    @{ name = 'SW の検査（直前の commit と比較）'; exe = 'python'; args = @('tests/check-sw.py', 'HEAD') },
    @{ name = 'Lint（ESLint）'; exe = 'npx'; args = @('--no-install', 'eslint', '.') },
    @{ name = '単体テスト'; exe = 'node'; args = @('tests/run-headless.mjs', "$base/tests/index.html") },
    @{ name = '画面の E2E テスト'; exe = 'node'; args = @('tests/e2e.mjs', "$base/fx-dashboard.html") }
  )
  foreach ($s in $steps) {
    Write-Host "`n== $($s.name) ==" -ForegroundColor Cyan
    & $s.exe @($s.args)
    if ($LASTEXITCODE -ne 0) { $failed += $s.name }
  }
} finally {
  Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
}

if ($failed.Count) { Write-Host "`n失敗: $($failed -join '、')" -ForegroundColor Red; exit 1 }
Write-Host "`nすべて成功" -ForegroundColor Green
