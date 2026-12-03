param(
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version = '1.0.0',
    [string]$UserConfig = (Join-Path $HOME '.npmrc-codefactory')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $UserConfig -PathType Leaf)) {
    throw "npm user configuration not found at '$UserConfig'. Log in to the internal registries first or specify -UserConfig."
}

$registry = 'https://artifactory.internal.cba/api/npm/npm/'
$packageUrl = "https://artifactory.internal.cba:443/artifactory/api/npm/bwa-lendingcustomeroffer-npm-dev-local/codefactory/-/codefactory-$Version.tgz"

Write-Host "Installing codefactory@$Version from the internal repository..."
& npm install -g $packageUrl "--registry=$registry" "--userconfig=$UserConfig"
if ($LASTEXITCODE -ne 0) {
    throw "npm install failed with exit code $LASTEXITCODE."
}
Write-Host "Installed codefactory@$Version."
