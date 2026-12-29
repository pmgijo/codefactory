import type { ParsedVision, ProtectedAreas } from "./factory-api";

/**
 * Parsing of a project vision file (§10.1): `##` sections whose bullets are the entries.
 * Protected areas become path globs (anything in backticks, or that looks like a path) and
 * topics (plain words). Shared so the server's merge checks and the UI's live preview agree.
 */

type SectionKey = keyof Omit<ParsedVision, "protectedAreas"> | "protected";

const SECTIONS: Array<[RegExp, SectionKey]> = [
  [/^goals?\b/i, "goals"],
  [/^(target\s+)?users?\b|^audience/i, "users"],
  [/^principles?\b|^values?\b/i, "principles"],
  [/^out\s+of\s+scope|^non[-\s]?goals?/i, "outOfScope"],
  [/^quality(\s+bar)?\b/i, "qualityBar"],
  [/^protected(\s+areas?)?\b/i, "protected"],
];

/** Topics that also imply paths, so "payments" protects `src/payments/...` too. */
const TOPIC_GLOBS: Record<string, string[]> = {
  auth: ["**/auth/**", "**/*auth*.*"],
  authentication: ["**/auth/**", "**/*auth*.*"],
  payments: ["**/payment*/**", "**/billing/**", "**/*payment*.*", "**/*billing*.*"],
  billing: ["**/billing/**", "**/*billing*.*"],
  "data migrations": ["**/migrations/**", "**/*migration*.*"],
  migrations: ["**/migrations/**", "**/*migration*.*"],
  infrastructure: ["**/infra/**", "**/terraform/**", "**/*.tf", ".github/workflows/**"],
  infra: ["**/infra/**", "**/terraform/**", "**/*.tf", ".github/workflows/**"],
  licensing: ["LICENSE", "LICENSE.*", "COPYING"],
  license: ["LICENSE", "LICENSE.*", "COPYING"],
};

function cleanBullet(line: string): string | null {
  const m = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
  if (!m?.[1]) return null;
  const text = m[1].trim();
  if (!text || /^\[ \]$/.test(text)) return null;
  return text;
}

/** Parse a vision file. Unknown sections are ignored; missing ones are empty. */
export function parseVision(markdown: string): ParsedVision {
  const out: ParsedVision = {
    goals: [],
    users: [],
    principles: [],
    outOfScope: [],
    qualityBar: [],
    protectedAreas: { globs: [], topics: [] },
  };
  const protectedLines: string[] = [];
  let section: SectionKey | null = null;
  for (const raw of markdown.split(/\r?\n/)) {
    const heading = /^#{2,3}\s+(.+?)\s*#*\s*$/.exec(raw);
    if (heading?.[1]) {
      section = SECTIONS.find(([re]) => re.test(heading[1] ?? ""))?.[1] ?? null;
      continue;
    }
    if (!section) continue;
    const bullet = cleanBullet(raw);
    if (!bullet) continue;
    if (section === "protected") protectedLines.push(bullet);
    else out[section].push(bullet);
  }
  out.protectedAreas = parseProtectedAreas(protectedLines);
  return out;
}

/**
 * The Markdown with one goal's bullet replaced by `goals`, one bullet each. Unchanged when no
 * bullet under a Goals heading reads exactly `goal`.
 */
export function replaceGoal(markdown: string, goal: string, goals: string[]): string {
  const lines = markdown.split(/\r?\n/);
  let inGoals = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const heading = /^#{2,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading?.[1]) {
      inGoals = SECTIONS.find(([re]) => re.test(heading[1] ?? ""))?.[1] === "goals";
      continue;
    }
    if (!inGoals || cleanBullet(line) !== goal) continue;
    // A bullet wrapped over several lines goes whole, but not the bullets nested under it.
    let end = i + 1;
    while (/^\s+\S/.test(lines[end] ?? "") && cleanBullet(lines[end] ?? "") === null) end++;
    lines.splice(i, end - i, ...goals.map((g) => `- ${g}`));
    return lines.join("\n");
  }
  return markdown;
}

/** Split protected-area bullets into path globs and topics. */
export function parseProtectedAreas(lines: string[]): ProtectedAreas {
  const globs = new Set<string>();
  const topics = new Set<string>();
  for (const line of lines) {
    const ticks = [...line.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
    if (ticks.length > 0) {
      for (const t of ticks) globs.add(t);
      continue;
    }
    const first = line.split(/\s+[-:(]|\s+—\s+|,/)[0]?.trim() ?? "";
    if (/[/*]/.test(first) || /^[\w.-]+\.\w{1,6}$/.test(first) || /^[A-Z]+$/.test(first)) {
      globs.add(first);
      continue;
    }
    const topic = first.toLowerCase().replace(/[.:;]+$/, "");
    if (!topic) continue;
    topics.add(topic);
    for (const g of TOPIC_GLOBS[topic] ?? []) globs.add(g);
  }
  return { globs: [...globs], topics: [...topics] };
}

/** Sections Studio always reads whole: what the code is checked against and what it must not touch. */
const KEY_SECTION =
  /^(goals?|out\s+of\s+scope|non[-\s]?goals?|quality|protected|not\s+decided|open\s+questions?|principles?|(target\s+)?users?)\b/i;

/**
 * What Studio's agents read of a vision file. The key sections (goals, out of scope, quality bar,
 * protected areas, what isn't decided, principles, users) are always read whole; the rest is
 * background, read in order up to `backgroundMax` characters, and a background section that
 * doesn't fit is cut. `cut` names the sections left out or shortened, so the person is told
 * exactly what wasn't read; it is empty when the whole file was read.
 */
export function visionForReading(
  markdown: string,
  backgroundMax = 8_000,
  keyMax = 40_000,
): { text: string; cut: string[] } {
  const parts: { heading: string; text: string; key: boolean }[] = [];
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (h2 || parts.length === 0)
      parts.push({
        heading: h2?.[1] ?? "",
        text: "",
        key: h2 ? KEY_SECTION.test(h2[1] ?? "") : false,
      });
    const last = parts[parts.length - 1];
    if (last) last.text += `${line}\n`;
  }
  let background = backgroundMax;
  let key = keyMax;
  const cut: string[] = [];
  const kept = parts.map((p) => {
    const room = p.key ? key : background;
    const take = p.text.length <= room ? p.text : `${p.text.slice(0, Math.max(0, room))}…\n`;
    if (p.text.length > room) cut.push(p.heading || "Introduction");
    if (p.key) key -= Math.min(p.text.length, room);
    else background -= Math.min(p.text.length, room);
    return room > 0 ? take : "";
  });
  return { text: kept.join("").trimEnd(), cut };
}
