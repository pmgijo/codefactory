# Internal npm distribution

The internal build disables CodeFactory's built-in npm updater and ignores side-by-side update
pins. Install later versions through the internal npm registry instead. Normal builds retain their
existing update behavior.

Build and prepare a package in a new, empty staging directory (do not put credentials in it):

```powershell
$env:CODEFACTORY_INTERNAL_BUILD = '1'
pnpm build
node scripts\pack-internal.mjs <new-staging-directory> 1.0.0
```

Pack or publish the staging directory using npm. Authenticate to the publishing registry using a
user npm configuration outside the package; never include credentials in the staging directory.
Use the internal dependency registry for installs. If the virtual registry does not expose the
published package, ask the registry administrator to add the local repository to it.

Install the published package from the local repository while dependencies come from the virtual
registry:

```powershell
.\scripts\install-internal.ps1
```

The script defaults to version `1.0.0` and `$HOME\.npmrc-codefactory`. Use
`.\scripts\install-internal.ps1 -Version 1.0.1 -UserConfig <path>` to select another version
or npm configuration. It does not modify the global npm configuration.

The configured user must be authorized to read the package and its dependencies. Use the same
user configuration and the virtual registry when starting CodeFactory if it needs to install Claude
Code support:

```powershell
$env:NPM_CONFIG_USERCONFIG = Join-Path $HOME '.npmrc-codefactory'
$env:NPM_CONFIG_REGISTRY = 'https://artifactory.internal.cba/api/npm/npm/'
codefactory
```

Node must trust the corporate certificate authority for HTTPS connections such as Jira. On
supported Node versions, set `NODE_OPTIONS=--use-system-ca` before starting CodeFactory when the
corporate CA is installed in the operating system trust store.
