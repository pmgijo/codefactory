/** `::ffff:192.168.1.2` -> `192.168.1.2`; other addresses unchanged (lower case). */
export function normalizeAddress(address: string | undefined | null): string {
  const lower = (address ?? "").trim().toLowerCase();
  return lower.startsWith("::ffff:") && lower.includes(".") ? lower.slice(7) : lower;
}

function ipv4Octets(address: string): number[] | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : undefined;
}

/**
 * Is this peer on this machine? `127.0.0.0/8`, `::1` and their IPv4-mapped forms are; an empty
 * or unknown address is not (fail closed: it counts as remote).
 */
export function isLoopbackAddress(address: string | undefined | null): boolean {
  const normalized = normalizeAddress(address);
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;
  const octets = ipv4Octets(normalized);
  return octets?.[0] === 127;
}
