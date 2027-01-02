import type { StudioFolder } from "@codefactory/contracts";
import { filesUnder, readable, splitFolders } from "./folders";
import { readInventoryOf } from "./inventory";
import { productFiles } from "./reading-parts";
import { detectUnits } from "./units";

/**
 * A quick outline of a codebase of any size, made from its files alone: its folders, each with
 * how much code it holds and the pages, endpoints and data its files define. No agent reads
 * anything, so millions of lines take seconds, not hours. It is what areas are chosen from, and
 * what tells "not read yet" from "not there" while only some areas are read.
 */

/** Folders an outline lists at most: enough to choose from, few enough for one agent to see. */
const FOLDERS_MAX = 450;
const SMALLEST = 12;

/** The folders to list: as fine as the limit allows. */
export function outlineFolders(files: string[], max = FOLDERS_MAX) {
  let most = SMALLEST;
  let folders = splitFolders(files, most);
  while (folders.length > max && most < files.length) {
    most *= 2;
    folders = splitFolders(files, most);
  }
  return folders;
}

export async function outlineOf(
  root: string,
  onProgress: (done: number, of: number) => void = () => {},
): Promise<{ apps: string[]; folders: StudioFolder[] }> {
  const { units } = detectUnits(root);
  const files = productFiles(readable(filesUnder(root)), units);
  const folders = outlineFolders(files);
  const out: StudioFolder[] = [];
  let done = 0;
  for (const f of folders) {
    const found = await readInventoryOf(root, f.files);
    done += f.files.length;
    onProgress(done, files.length);
    out.push({
      path: f.path,
      files: f.files.length,
      lines: found.lines,
      screens: found.screens,
      endpoints: found.endpoints,
      entities: found.entities,
    });
  }
  return { apps: units, folders: out };
}
