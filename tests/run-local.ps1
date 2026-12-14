# 手元で CI（.github/workflows/test.yml）と同じテストを実行する。
#   powershell -ExecutionPolicy Bypass -File tests/run-local.ps1 [-Port 8000]
# 必要なもの: Python 3、Node.js、このフォルダの node_modules（ESLint・TypeScript・Playwright。版は package-lock.json）と Chromium。
#   npm ci
#   npx playwright install chromium
param([int]$Port = 8000)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Stop-Run([string]$msg) { Write-Host "エラー: $msg" -ForegroundColor Red; exit 1 }

foreach ($cmd in 'python', 'node') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Stop-Run "$cmd が見つかりません。" }
}

# 入っている版が package-lock.json と違えば npm ci を促す（CI と結果が変わりうるため）
$lock = Get-Content package-lock.json -Raw
foreach ($name in 'eslint', 'typescript', '@playwright/test', 'playwright', 'chart.js', 'chartjs-plugin-zoom') {
  $pkg = "node_modules/$name/package.json"
  $want = [regex]::Match($lock, "`"node_modules/$([regex]::Escape($name))`":\s*\{\s*`"version`":\s*`"([^`"]+)`"").Groups[1].Value
  if (-not (Test-Path $pkg)) { Stop-Run "$name がありません。次を実行してください:`n  npm ci`n  npx playwright install chromium" }
  $have = (Get-Content $pkg -Raw | ConvertFrom-Json).version
  if ($want -and $have -ne $want) { Stop-Run "$name $have が入っています（package-lock.json は $want）。npm ci を実行してください。" }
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
    @{ name = 'vendor/ の検査（package-lock.json の版と比較）'; exe = 'node'; args = @('tests/sync-vendor.mjs', '--check') },
    @{ name = 'Lint（ESLint）'; exe = 'npx'; args = @('--no-install', 'eslint', '.') },
    @{ name = '型チェック（tsc・画面）'; exe = 'npx'; args = @('--no-install', 'tsc', '-p', '.') },
    @{ name = '型チェック（tsc・SW）'; exe = 'npx'; args = @('--no-install', 'tsc', '-p', 'tsconfig.sw.json') },
    @{ name = '単体テスト'; exe = 'node'; args = @('tests/run-headless.mjs', "$base/tests/index.html") },
    @{ name = '画面の E2E テスト'; exe = 'npx'; args = @('--no-install', 'playwright', 'test') }
  )
  $env:PORT = $Port # playwright.config.mjs が、上で起動したサーバーを使うように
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
