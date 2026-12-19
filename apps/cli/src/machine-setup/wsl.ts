/**
 * The Windows side of `codefactory setup-machine` (`docs/windows-setup.md`): reading `wsl.exe`'s
 * output and merging `.wslconfig`. Pure, so it is tested anywhere.
 */

/** One WSL distribution, as `wsl -l -v` lists it. */
export interface WslDistro {
  name: string;
  state: string;
  version: number;
  isDefault: boolean;
}

/**
 * `wsl.exe` writes UTF-16LE (with NUL bytes when read as UTF-8); turn either into plain text.
 */
const NUL = String.fromCharCode(0);

export function wslText(raw: Buffer | string): string {
  if (typeof raw === "string") return raw.replaceAll(NUL, "");
  const utf16 = raw.length >= 2 && (raw[1] === 0 || (raw[0] === 0xff && raw[1] === 0xfe));
  return (utf16 ? raw.toString("utf16le") : raw.toString("utf8"))
    .replace(/^\uFEFF/, "")
    .replaceAll(NUL, "");
}

/** Parse `wsl -l -v`: `* Ubuntu  Running  2`. */
export function parseWslList(text: string): WslDistro[] {
  const distros: WslDistro[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const match = /^\s*(\*)?\s*(\S+)\s+(\S+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    distros.push({
      name: match[2] as string,
      state: match[3] as string,
      version: Number(match[4]),
      isDefault: match[1] === "*",
    });
  }
  return distros;
}

/** The distribution to set up: the default one that isn't Docker Desktop's own, on WSL 2. */
export function pickDistro(distros: readonly WslDistro[], wanted?: string): WslDistro | undefined {
  const usable = distros.filter((d) => d.version === 2 && !d.name.startsWith("docker-desktop"));
  if (wanted) return usable.find((d) => d.name.toLowerCase() === wanted.toLowerCase());
  return usable.find((d) => d.isDefault) ?? usable.find((d) => /ubuntu/i.test(d.name)) ?? usable[0];
}

/**
 * `.wslconfig` with `networkingMode=mirrored` under `[wsl2]`, so WSL shares Windows' network and
 * reaches a proxy on Windows' `localhost`. Every other line is kept; null when nothing changes.
 */
export function mergeWslConfig(current: string | null): string | null {
  const eol = current?.includes("\r\n") ? "\r\n" : "\n";
  const lines = current ? current.split(/\r?\n/) : [];
  const section = lines.findIndex((l) => /^\s*\[wsl2\]\s*$/i.test(l));
  if (section === -1) {
    const head = lines.length && lines.at(-1) !== "" ? [...lines, ""] : lines;
    return [...head, "[wsl2]", "networkingMode=mirrored", ""].join(eol);
  }
  let end = lines.findIndex((l, i) => i > section && /^\s*\[.+\]\s*$/.test(l));
  if (end === -1) end = lines.length;
  for (let i = section + 1; i < end; i++) {
    const match = /^\s*networkingMode\s*=\s*(\S+)/i.exec(lines[i] as string);
    if (!match) continue;
    if (match[1]?.toLowerCase() === "mirrored") return null;
    const next = [...lines];
    next[i] = "networkingMode=mirrored";
    return next.join(eol);
  }
  const next = [...lines];
  next.splice(section + 1, 0, "networkingMode=mirrored");
  return next.join(eol);
}

/** Windows' proxy setting, from `reg query …\Internet Settings` output; null when off or unset. */
export function proxyFromRegistry(text: string): string | null {
  const enabled = /ProxyEnable\s+REG_DWORD\s+0x(\d+)/i.exec(text);
  if (!enabled || Number.parseInt(enabled[1] as string, 16) === 0) return null;
  const server = /ProxyServer\s+REG_SZ\s+(\S+)/i.exec(text)?.[1];
  if (!server) return null;
  // `https=host:port;http=host:port` or a single `host:port`.
  const forHttps = /(?:^|;)https=([^;]+)/i.exec(server)?.[1];
  const forHttp = /(?:^|;)http=([^;]+)/i.exec(server)?.[1];
  const value = forHttps ?? forHttp ?? (server.includes("=") ? null : server);
  if (!value) return null;
  return value.includes("://") ? value : `http://${value}`;
}

/** Where Git for Windows keeps Git Credential Manager, as WSL sees the path. */
export const GCM_CANDIDATES = [
  "C:\\Program Files\\Git\\mingw64\\bin\\git-credential-manager.exe",
  "C:\\Program Files\\Git\\mingw64\\libexec\\git-core\\git-credential-manager.exe",
];

/** A Windows path as WSL sees it: `C:\Program Files\x` becomes `/mnt/c/Program Files/x`. */
export function wslPath(windowsPath: string): string {
  const match = /^([A-Za-z]):\\(.*)$/.exec(windowsPath);
  if (!match) return windowsPath.replace(/\\/g, "/");
  return `/mnt/${(match[1] as string).toLowerCase()}/${(match[2] as string).replace(/\\/g, "/")}`;
}

/** The registry an `.npmrc` names (only the address: never its sign-in lines). */
export function npmRegistry(npmrc: string): string | null {
  const match = /^\s*registry\s*=\s*(\S+)\s*$/m.exec(npmrc);
  if (!match?.[1]) return null;
  try {
    const url = new URL(match[1]);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return null;
  }
}

/** Whether a registry is npm's own public one. */
export function isPublicRegistry(registry: string): boolean {
  try {
    return new URL(registry).hostname === "registry.npmjs.org";
  } catch {
    return false;
  }
}
