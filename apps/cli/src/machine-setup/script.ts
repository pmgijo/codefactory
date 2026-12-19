/**
 * The WSL side of `codefactory setup-machine` (`docs/windows-setup.md`): a bash script, run in
 * the chosen distribution, that repeats the manual setup safely. Every change is printed before
 * it is made, nothing is changed that is already right (so it can run again), each file it edits
 * is backed up before its first edit, and `--dry-run` only prints. Only the system trust store
 * needs `sudo`, and the script says why before asking.
 */

export interface WslScriptOptions {
  /** The proxy as WSL reaches it (`http://localhost:3128` with mirrored networking). */
  proxy: string | null;
  /** WSL paths of the confirmed certificates, one per file. */
  certificates: string[];
  /** Git Credential Manager as WSL sees it. */
  credentialManager: string | null;
  /** Repositories to clone into `~/code`. */
  clone: string[];
  /** The Windows user's `.npmrc` as WSL sees it, copied when WSL has none. */
  npmrc: string | null;
  /** That `.npmrc` points npm at a private registry (a mirror), which corepack doesn't use. */
  privateRegistry: boolean;
  dryRun: boolean;
}

/** A value in single quotes for bash. */
export function sq(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A path as a git `credential.helper` value: spaces escaped, as git runs it through a shell. */
export function helperValue(path: string): string {
  return path.replace(/ /g, "\\ ");
}

/** The helpers every run defines. Written without `${…}`, so it reads the same in JS and bash. */
const PRELUDE = String.raw`#!/usr/bin/env bash
# Written by "codefactory setup-machine". Safe to run again: it changes only what isn't set yet.
set -uo pipefail
FAILED=0
BACKED=" "
step() { printf '\n==> %s\n' "$1"; }
run() {
  printf '    $ %s\n' "$*"
  if [ "$DRY_RUN" = 1 ]; then return 0; fi
  "$@" || { echo "    That step failed."; FAILED=1; return 1; }
}
backup() {
  case "$BACKED" in *" $1 "*) return 0 ;; esac
  BACKED="$BACKED$1 "
  if [ -f "$1" ]; then run cp "$1" "$1.codefactory-backup-$(date +%Y%m%d%H%M%S)"; fi
}
set_git() {
  local key="$1" value="$2" current
  current="$(git config --global --get "$key" 2>/dev/null || true)"
  if [ "$current" = "$value" ]; then echo "    git $key is already set."; return 0; fi
  echo "    git $key: \"$current\" -> \"$value\" (empty: not set before)"
  backup "$HOME/.gitconfig"
  run git config --global "$key" "$value"
}
set_npm() {
  local key="$1" value="$2" current
  current="$(npm config get "$key" 2>/dev/null || true)"
  if [ "$current" = "$value" ]; then echo "    npm $key is already set."; return 0; fi
  echo "    npm $key: \"$current\" -> \"$value\""
  backup "$HOME/.npmrc"
  run npm config set "$key" "$value"
}
windows_path() {
  case "$1" in [A-Za-z]:*|*\\*) return 0 ;; *) return 1 ;; esac
}
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "    OK    $name"; else echo "    FAIL  $name"; FAILED=1; fi
}
`;

function certificateSteps(opts: WslScriptOptions): string[] {
  if (opts.certificates.length === 0) {
    return ["echo \"    None to add: HTTPS isn't inspected, or you didn't confirm them.\""];
  }
  return [
    "STORE=/usr/local/share/ca-certificates",
    "CHANGED=0",
    "N=0",
    `for src in ${opts.certificates.map(sq).join(" ")}; do`,
    "  N=$((N + 1))",
    '  dest="$STORE/codefactory-corporate-$N.crt"',
    '  if [ -f "$dest" ] && cmp -s "$src" "$dest"; then continue; fi',
    '  if [ "$CHANGED" = 0 ]; then',
    '    echo "    Adding the certificates you confirmed to Linux\'s trust store, so git, curl and"',
    '    echo "    other tools accept your proxy\'s HTTPS. The store belongs to root, so this needs sudo,"',
    '    echo "    which may ask for your Linux password (not your Windows one)."',
    '    run sudo mkdir -p "$STORE"',
    "  fi",
    "  CHANGED=1",
    '  run sudo cp "$src" "$dest"',
    "done",
    'if [ "$CHANGED" = 1 ]; then run sudo update-ca-certificates; else echo "    Already trusted."; fi',
  ];
}

/**
 * Node and npm in WSL, when npm is there: the Windows `.npmrc` (registry and its sign-in, never
 * shown) when WSL has none, a Windows-style prefix or CA file it brought along fixed, npm's proxy,
 * Node trusting the system's certificates, and corepack turned off when the registry is a private
 * mirror (corepack fetches pnpm from the public registry and ignores `.npmrc`).
 */
function npmSteps(opts: WslScriptOptions): string[] {
  const lines = [
    'if ! command -v npm >/dev/null 2>&1; then echo "    npm isn\'t installed in WSL; skipped."; else',
  ];
  if (opts.npmrc) {
    lines.push(
      '  if [ -f "$HOME/.npmrc" ]; then echo "    ~/.npmrc already exists; left as it is."',
      `  elif [ -f ${sq(opts.npmrc)} ]; then`,
      '    echo "    Copying your Windows .npmrc (registry and its sign-in) to ~/.npmrc. Its contents aren\'t shown."',
      `    run cp ${sq(opts.npmrc)} "$HOME/.npmrc" && run chmod 600 "$HOME/.npmrc"`,
      "  fi",
    );
  }
  lines.push(
    '  if windows_path "$(npm config get prefix 2>/dev/null || true)"; then',
    '    echo "    npm\'s prefix is a Windows path, which breaks npx in WSL."',
    '    set_npm prefix "$HOME/.local"',
    "  fi",
    '  if windows_path "$(npm config get cafile 2>/dev/null || true)"; then',
    "    echo \"    npm's cafile is a Windows path; removing it (Node uses the system's certificates).\"",
    '    backup "$HOME/.npmrc"',
    "    run npm config delete cafile",
    "  fi",
  );
  if (opts.proxy) {
    lines.push(`  set_npm proxy ${sq(opts.proxy)}`, `  set_npm https-proxy ${sq(opts.proxy)}`);
  }
  if (opts.certificates.length > 0) {
    const line = "export NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt";
    lines.push(
      `  if grep -qxF ${sq(line)} "$HOME/.bashrc" 2>/dev/null; then echo "    Node already trusts the system's certificates."; else`,
      '    echo "    ~/.bashrc: let Node trust the system\'s certificates (NODE_EXTRA_CA_CERTS)."',
      '    backup "$HOME/.bashrc"',
      `    printf '    $ %s\\n' ${sq(`echo '${line}' >> ~/.bashrc`)}`,
      `    if [ "$DRY_RUN" = 0 ]; then echo ${sq(line)} >> "$HOME/.bashrc"; fi`,
      "  fi",
    );
  }
  if (opts.privateRegistry) {
    lines.push(
      '  if command -v corepack >/dev/null 2>&1 && command -v pnpm >/dev/null 2>&1 && readlink -f "$(command -v pnpm)" | grep -q corepack; then',
      '    echo "    Your registry is a private mirror, and corepack fetches pnpm from the public one: turning corepack off. Use npx pnpm instead."',
      "    run corepack disable",
      "  else",
      '    echo "    With your private registry, use npx pnpm (corepack would fetch pnpm from the public registry)."',
      "  fi",
    );
  }
  lines.push("fi");
  return lines;
}

/** The whole script. */
export function wslSetupScript(opts: WslScriptOptions): string {
  const lines = [PRELUDE, `DRY_RUN=${opts.dryRun ? 1 : 0}`];

  lines.push('step "Git proxy"');
  lines.push(
    opts.proxy
      ? `set_git http.proxy ${sq(opts.proxy)}`
      : 'echo "    No proxy found on Windows: git connects directly."',
  );

  lines.push('step "Corporate certificates"', ...certificateSteps(opts));

  lines.push('step "Git sign-in through Windows"');
  if (opts.credentialManager) {
    lines.push(
      `if [ -f ${sq(opts.credentialManager)} ]; then`,
      `  set_git credential.helper ${sq(helperValue(opts.credentialManager))}`,
      "else",
      '  echo "    Git Credential Manager isn\'t at the path found on Windows; skipped."',
      "fi",
    );
  } else {
    lines.push(
      'echo "    Git Credential Manager wasn\'t found on Windows (it comes with Git for Windows); skipped."',
    );
  }

  lines.push('step "Node and npm"', ...npmSteps(opts));

  if (opts.clone.length > 0) {
    lines.push('step "Repositories in ~/code"', 'run mkdir -p "$HOME/code"');
    for (const url of opts.clone) {
      lines.push(
        `URL=${sq(url)}`,
        'NAME="$(basename "$URL" .git)"',
        'if [ -d "$HOME/code/$NAME/.git" ]; then echo "    $NAME is already cloned."; else run git clone "$URL" "$HOME/code/$NAME"; fi',
      );
    }
  }

  lines.push(
    'step "Checks"',
    opts.proxy
      ? `check "HTTPS to github.com with curl" curl -fsS -x ${sq(opts.proxy)} -o /dev/null https://github.com`
      : 'check "HTTPS to github.com with curl" curl -fsS -o /dev/null https://github.com',
    'check "git reaches github.com" git ls-remote https://github.com/git/git HEAD',
    'if command -v npm >/dev/null 2>&1; then check "npm reaches its registry" npm ping; fi',
    'if [ "$DRY_RUN" = 1 ]; then echo; echo "Dry run: nothing was changed."; fi',
    'exit "$FAILED"',
    "",
  );
  return lines.join("\n");
}
