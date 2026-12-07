<#
.SYNOPSIS
  Keep the Amazon MCP server registered in Claude Desktop and its login cookies fresh.

.DESCRIPTION
  Run this after moving the project, or whenever Amazon tools start failing with a
  login error. It does two things:

  1. Points Claude Desktop's "amazon" MCP server entry at this project's
     build\index.js and the Node.js on PATH, no matter where the project lives.
  2. Checks amazonCookies.json for Amazon's main auth cookie ("at-main") and,
     if it is missing or expired, runs login_and_save_cookies.cjs: a visible
     browser window opens, you log in (and clear any CAPTCHA/OTP yourself),
     and it saves the resulting cookies to amazonCookies.json automatically.
     No browser extension is needed for this - the helper reads the cookies
     straight from the browser session.

.PARAMETER Refresh
  Force a cookie refresh even if the current cookies have not expired yet.

.PARAMETER SkipConfig
  Do not touch the Claude Desktop config.

.PARAMETER SkipCookies
  Do not check or refresh cookies.

.PARAMETER Domain
  Amazon marketplace domain to log into when refreshing cookies, e.g. amazon.com.br,
  amazon.com, amazon.de. Defaults to amazon.com.br.

.PARAMETER WhatIf
  Show what would change without writing anything.

.EXAMPLE
  .\update-amazon-mcp.ps1
  Re-points the Claude Desktop config at this folder, and refreshes cookies only if
  the saved ones have already expired.

.EXAMPLE
  .\update-amazon-mcp.ps1 -Refresh
  Also forces a fresh login even if the saved cookies look valid.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [switch]$Refresh,
  [switch]$SkipConfig,
  [switch]$SkipCookies,
  [string]$Domain = "amazon.com.br"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = $PSScriptRoot
$ConfigPath = Join-Path $env:APPDATA "Claude\claude_desktop_config.json"
$IndexPath = Join-Path $ProjectRoot "build\index.js"
$CookiesPath = Join-Path $ProjectRoot "amazonCookies.json"
$LoginScriptPath = Join-Path $ProjectRoot "login_and_save_cookies.cjs"

function Update-ClaudeConfig {
  if (-not (Test-Path $ConfigPath)) {
    Write-Warning "Claude Desktop config not found at `"$ConfigPath`". Skipping config update - add the server by hand first, or open Claude Desktop once so it creates the file."
    return
  }

  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-Warning "node was not found on PATH. Install Node.js (22.12+) and re-run this script, or point the config at node.exe yourself."
    return
  }
  $nodePath = $nodeCmd.Source

  if (-not (Test-Path $IndexPath)) {
    Write-Warning "build\index.js was not found at `"$IndexPath`". Run `"npm run build`" in this folder first, then re-run this script."
  }

  $raw = Get-Content $ConfigPath -Raw
  $config = $raw | ConvertFrom-Json

  if (-not $config.mcpServers) {
    $config | Add-Member -MemberType NoteProperty -Name mcpServers -Value ([PSCustomObject]@{})
  }

  $existing = $config.mcpServers.amazon
  $unchanged = $existing -and $existing.command -eq $nodePath -and
    $existing.args.Count -eq 1 -and $existing.args[0] -eq $IndexPath

  if ($unchanged) {
    Write-Host "Claude Desktop config already points at this project. Nothing to change."
    return
  }

  $newEntry = [PSCustomObject]@{
    command = $nodePath
    args    = @($IndexPath)
  }

  if ($PSCmdlet.ShouldProcess($ConfigPath, "Update amazon MCP server entry")) {
    $backupPath = "$ConfigPath.bak-amazon-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item $ConfigPath $backupPath
    Write-Host "Backed up current config to `"$backupPath`"."

    if ($config.mcpServers -is [PSCustomObject]) {
      if ($config.mcpServers.PSObject.Properties.Name -contains "amazon") {
        $config.mcpServers.amazon = $newEntry
      } else {
        $config.mcpServers | Add-Member -MemberType NoteProperty -Name amazon -Value $newEntry
      }
    } else {
      $config.mcpServers = @{ amazon = $newEntry }
    }

    ($config | ConvertTo-Json -Depth 10) | Set-Content $ConfigPath
    Write-Host "Updated the amazon MCP server entry:"
    Write-Host "  command: $nodePath"
    Write-Host "  args:    $IndexPath"
    Write-Host "Quit and reopen Claude Desktop (not just close the window) for this to take effect."
  }
}

function Test-CookiesValid {
  if (-not (Test-Path $CookiesPath)) {
    return $false
  }
  try {
    $cookies = Get-Content $CookiesPath -Raw | ConvertFrom-Json
  } catch {
    Write-Warning "amazonCookies.json could not be parsed: $($_.Exception.Message)"
    return $false
  }
  if (-not $cookies -or $cookies.Count -eq 0) {
    return $false
  }

  # "at-main" is Amazon's main sign-in token; without a current one, every
  # tool call will fail with a login error regardless of the other cookies.
  $authCookie = $cookies | Where-Object { $_.name -eq "at-main" } | Select-Object -First 1
  if (-not $authCookie) {
    Write-Host "No 'at-main' auth cookie found in amazonCookies.json."
    return $false
  }

  if ($authCookie.expirationDate) {
    $expires = [DateTimeOffset]::FromUnixTimeSeconds([math]::Floor([double]$authCookie.expirationDate))
    if ($expires -le [DateTimeOffset]::UtcNow) {
      Write-Host "The saved 'at-main' cookie expired on $($expires.ToLocalTime())."
      return $false
    }
    Write-Host "Saved cookies look valid until $($expires.ToLocalTime())."
  }
  return $true
}

function Invoke-CookieRefresh {
  if (-not (Test-Path $LoginScriptPath)) {
    Write-Warning "login_and_save_cookies.cjs not found at `"$LoginScriptPath`". Cannot refresh cookies automatically - export them by hand instead (see README.md)."
    return
  }
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-Warning "node was not found on PATH. Install Node.js and re-run this script."
    return
  }

  if (-not $PSCmdlet.ShouldProcess($CookiesPath, "Log in and refresh Amazon cookies")) {
    return
  }

  Write-Host ""
  Write-Host "Amazon cookies need to be refreshed for $Domain."
  Write-Host "A visible browser window will open for you to log in. Finish any CAPTCHA, OTP," -ForegroundColor Cyan
  Write-Host "or 'verify this device' step yourself in that window - the script waits for it." -ForegroundColor Cyan
  Write-Host ""

  $email = Read-Host "Amazon email for $Domain"
  $securePassword = Read-Host "Amazon password" -AsSecureString
  $password = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($securePassword)
  )

  try {
    $env:AMAZON_EMAIL = $email
    $env:AMAZON_PASSWORD = $password
    $env:AMAZON_DOMAIN = $Domain

    Push-Location $ProjectRoot
    & node $LoginScriptPath
    $exitCode = $LASTEXITCODE
    Pop-Location

    if ($exitCode -eq 0) {
      Write-Host "Cookies refreshed and saved to `"$CookiesPath`"."
    } else {
      Write-Warning "login_and_save_cookies.cjs exited with code $exitCode. Cookies were not updated."
    }
  } finally {
    $password = $null
    $securePassword = $null
    Remove-Item Env:AMAZON_EMAIL -ErrorAction SilentlyContinue
    Remove-Item Env:AMAZON_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:AMAZON_DOMAIN -ErrorAction SilentlyContinue
    [GC]::Collect()
  }
}

if (-not $SkipConfig) {
  Update-ClaudeConfig
}

if (-not $SkipCookies) {
  $valid = Test-CookiesValid
  if ($Refresh -or -not $valid) {
    Invoke-CookieRefresh
  } else {
    Write-Host "Cookies are still valid. Pass -Refresh to log in again anyway."
  }
}
