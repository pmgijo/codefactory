import { fileToText } from "../requirements/text";
import type { Graph } from "./graph";
import type { FetchLike } from "./oauth";

/**
 * Reading a SharePoint or OneDrive link through Microsoft Graph: the shared item behind the link
 * (`/shares/u!…`), a file's text, or a folder's first text files. A file's bytes come from the
 * short-lived download address Graph gives, which needs no token, so the token is never sent
 * anywhere but Graph.
 */

interface DriveItem {
  name?: string;
  size?: number;
  file?: object;
  folder?: { childCount?: number };
  "@microsoft.graph.downloadUrl"?: string;
}

const FILE_BYTES_MAX = 15_000_000;
const FOLDER_FILES_MAX = 15;

/** Graph's id for a sharing link: `u!` and the link in unpadded base64url. */
export function shareId(link: string): string {
  return `u!${Buffer.from(link.trim()).toString("base64url")}`;
}

async function fileText(fetch: FetchLike, item: DriveItem): Promise<string> {
  const url = item["@microsoft.graph.downloadUrl"];
  if (!url?.startsWith("https://")) throw new Error(`Couldn't download ${item.name ?? "the file"}`);
  if ((item.size ?? 0) > FILE_BYTES_MAX) throw new Error(`${item.name} is larger than 15 MB`);
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Couldn't download ${item.name ?? "the file"} (HTTP ${res.status})`);
  return fileToText(item.name ?? "file.txt", new Uint8Array(await res.arrayBuffer()));
}

export async function sharePointText(
  graph: Graph,
  fetch: FetchLike,
  link: string,
): Promise<{ title: string; text: string }> {
  if (
    !/^https:\/\/[^/]+\.(sharepoint\.com|sharepoint\.us|onedrive\.live\.com|1drv\.ms)\//i.test(
      link.trim(),
    )
  ) {
    throw new Error("That isn't a SharePoint or OneDrive link");
  }
  const id = shareId(link);
  const item = await graph.json<DriveItem>(`/shares/${id}/driveItem`);
  const title = item.name ?? "SharePoint";
  if (!item.folder) return { title, text: await fileText(fetch, item) };
  const children = await graph.all<DriveItem>(`/shares/${id}/driveItem/children`, 200);
  const parts: string[] = [];
  const skipped: string[] = [];
  for (const child of children.filter((c) => c.file)) {
    if (parts.length >= FOLDER_FILES_MAX) break;
    try {
      parts.push(`--- ${child.name}\n${await fileText(fetch, child)}`);
    } catch (error) {
      skipped.push(`${child.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (parts.length === 0)
    throw new Error(`No readable files in ${title}${skipped.length ? ` (${skipped[0]})` : ""}`);
  return {
    title,
    text: `${parts.join("\n\n")}${skipped.length ? `\n\nNot read: ${skipped.join("; ")}` : ""}`,
  };
}
