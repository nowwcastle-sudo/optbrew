# optbrew installer for Windows PowerShell 5.1 and PowerShell 7.
#   irm https://raw.githubusercontent.com/nowwcastle-sudo/optbrew/v1.2.3/install.ps1 | iex
# To choose agents, download this file and run it with parameters.
# Supported agents: codex,claude-code,antigravity,cursor,opencode,pi
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Agents codex,claude-code,cursor
# Managed -Scope project requires POSIX ownership checks and fails on Windows.
# Run npx from an empty temporary folder to avoid reading a site's .npmrc.
# Keep this file ASCII without a byte order mark for irm | iex.
param(
  [string[]]$Agents = @('codex', 'claude-code'),
  [ValidateSet('user', 'project')][string]$Scope = 'user',
  [string]$Project = '',
  [string]$Package = 'optbrew@1.2.3',
  [string]$Registry = 'https://registry.npmjs.org/'
)

& {
  $ErrorActionPreference = 'Stop'
  if ($Scope -eq 'project' -and [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
    throw 'Managed project scope is not supported on Windows. Use -Scope user or the native host installer.'
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 22.4 or later is required: https://nodejs.org'
  }
  $ver = node -p "process.versions.node"
  if ($LASTEXITCODE -ne 0 -or -not $ver -or [version]$ver -lt [version]'22.4.0') {
    throw "Node.js 22.4 or later is required (found $ver)."
  }
  if ($Registry -notmatch '^https://') { throw 'Pass -Registry as an https:// URL.' }

  # npx.ps1 can be blocked by the Windows execution policy.
  $npx = if (Get-Command npx.cmd -ErrorAction SilentlyContinue) { 'npx.cmd' } else { 'npx' }
  $npxArgs = @('--yes', '--registry', $Registry, '--package', $Package)
  $agentList = (($Agents -join ',') -split '[,\s]+' | Where-Object { $_ }) -join ','
  $target = @('--agents', $agentList, '--scope', $Scope)
  if ($Scope -eq 'project') {
    if (-not $Project) { throw 'Pass -Project with -Scope project.' }
    $projectPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Project)
    $target += @('--project', $projectPath)
  }

  function Invoke-Optbrew([string[]]$Arguments) {
    $out = & $npx @npxArgs optbrew @Arguments --json
    if ($LASTEXITCODE -ne 0 -and ($Arguments[0] -ne 'doctor' -or -not $out)) {
      throw "optbrew $($Arguments[0]) failed with exit code $LASTEXITCODE."
    }
    ($out -join [Environment]::NewLine) | ConvertFrom-Json
  }

  Write-Host "optbrew: $Package from $Registry, $Scope scope, agents $agentList"
  $work = Join-Path ([IO.Path]::GetTempPath()) ('optbrew-install-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  $encoding = [Console]::OutputEncoding
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  Push-Location -LiteralPath $work
  try {
    $plan = Invoke-Optbrew (@('install') + $target + @('--dry-run'))
    if ($plan.status -ne 'dry_run') { throw 'optbrew install did not return a dry-run plan.' }
    $plan.targets | ForEach-Object { Write-Host "  target: $($_.path)" }

    $installed = Invoke-Optbrew (@('install') + $target)
    Write-Host "install: $($installed.status)"

    $doctor = Invoke-Optbrew (@('doctor') + $target)
    $doctor.targets | ForEach-Object {
      Write-Host "  $($_.agent): file present $($_.file_present), registered $($_.registered), skill readable $($_.skill_readable), runtime $($_.runtime_mode)"
    }
    $bad = @($doctor.targets | Where-Object { -not $_.ok })
    if (-not $doctor.ok) {
      throw "optbrew doctor failed (Node OK: $($doctor.node_ok), failed targets: $($bad.Count))."
    }
    if ($doctor.runtime_ok -ne $true) { throw 'Managed runtime unavailable. Review the existing installation, then use the standalone CLI or reinstall explicitly.' }
  } finally {
    Pop-Location
    [Console]::OutputEncoding = $encoding
    Remove-Item -LiteralPath $work -Force -ErrorAction SilentlyContinue
  }
  Write-Host 'Done. Start a new agent session and ask it to run optbrew.'
}
