import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { badRequest } from "../errors";

const fold = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/** True when `a` is `b` or a folder inside it (Windows paths compare case-insensitively). */
function within(a: string, b: string): boolean {
  const rel = relative(b, a);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * A project's extra writable folders (`Project.writableFolders`), checked and normalised: each an
 * existing folder, listed once. Refused: the user's home folder or a folder above it (that would
 * open everything), and CodeFactory's own data folder, anything in it or above it (its
 * credentials and other sessions' worktrees stay guarded).
 */
export function checkWritableFolders(
  folders: readonly string[],
  codefactoryHome?: string,
): string[] {
  const home = resolve(homedir());
  const out: string[] = [];
  for (const raw of folders) {
    const folder = resolve(raw);
    let isDir = false;
    try {
      isDir = statSync(folder).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw badRequest(`Folder not found: ${folder}`, "folder_not_found");
    if (within(home, folder)) {
      throw badRequest(
        `${folder} holds your whole home folder; pick a folder inside it`,
        "folder_too_wide",
      );
    }
    if (codefactoryHome) {
      const cf = resolve(codefactoryHome);
      if (within(folder, cf) || within(cf, folder)) {
        throw badRequest(
          `${folder} is or holds CodeFactory's own data folder, which stays guarded`,
          "folder_guarded",
        );
      }
    }
    if (!out.some((f) => fold(f) === fold(folder))) out.push(folder);
  }
  return out;
}
