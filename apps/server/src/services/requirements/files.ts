import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { replaceFileSync } from "../../replace-file";

const BRIEF_ID = /^[A-Za-z0-9-]{1,64}$/;
const SOURCE_ID = /^s\d{1,3}$/;

/**
 * The text of a brief's sources (§12.9), under `<data folder>/requirements/<briefId>/<sourceId>.txt`.
 * Meeting talk, chat and pages nobody vetted: kept in CodeFactory's data folder, never in the
 * project. Ids are checked against their pattern before they become part of a path.
 */
export class BriefFiles {
  /** `root` is `<data folder>/requirements`. */
  constructor(private readonly root: string) {}

  private file(briefId: string, sourceId: string): string {
    if (!BRIEF_ID.test(briefId)) throw new Error(`Not a brief id: ${briefId}`);
    if (!SOURCE_ID.test(sourceId)) throw new Error(`Not a source id: ${sourceId}`);
    return join(this.root, briefId, `${sourceId}.txt`);
  }

  write(briefId: string, sourceId: string, text: string): void {
    const file = this.file(briefId, sourceId);
    mkdirSync(join(this.root, briefId), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
    replaceFileSync(tmp, file);
  }

  /** A source's text, or null when its file is gone. */
  read(briefId: string, sourceId: string): string | null {
    const file = this.file(briefId, sourceId);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }

  remove(briefId: string, sourceId: string): void {
    rmSync(this.file(briefId, sourceId), { force: true });
  }

  /** Bytes of a brief's source text on disk. */
  bytes(briefId: string): number {
    if (!BRIEF_ID.test(briefId)) return 0;
    const dir = join(this.root, briefId);
    if (!existsSync(dir)) return 0;
    let total = 0;
    for (const name of readdirSync(dir)) {
      try {
        total += statSync(join(dir, name)).size;
      } catch {
        // gone meanwhile
      }
    }
    return total;
  }

  removeAll(briefId: string): void {
    if (!BRIEF_ID.test(briefId)) return;
    rmSync(join(this.root, briefId), { recursive: true, force: true });
  }
}
