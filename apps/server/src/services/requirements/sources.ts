import type { AddBriefSourceRequest, BriefSourceKind, JiraTask } from "@codefactory/contracts";
import { isPrivateAddressError, publicFetch } from "../../public-fetch";
import { badRequest } from "../errors";
import { fileToText, htmlToText } from "./text";

/**
 * Reading a brief's source (§12.9) from what the person added. Links are read by the server over
 * the public internet only (`publicFetch` refuses this computer, the LAN and internal names), so
 * an intranet page is never reached from here: the person pastes its text with the link instead.
 * A Jira issue is read through the project's Jira connection.
 */

/** What a source reads as, before it is tidied and stored. */
export interface ReadSource {
  kind: BriefSourceKind;
  title: string;
  url: string | null;
  origin: "pasted" | "fetched" | "jira";
  text: string;
}

const MAX_BYTES = 5_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 20_000;

export interface SourceReaders {
  /** Downloads a public page; `publicFetch` unless a test scripts it. */
  fetch?: typeof fetch;
  /** Reads a Jira issue of the project's linked Jira project. */
  jiraIssue: (key: string) => Promise<JiraTask>;
}

export async function readSource(
  req: AddBriefSourceRequest,
  readers: SourceReaders,
): Promise<ReadSource> {
  if (req.from === "text") {
    return {
      kind: req.kind,
      title: req.title,
      url: req.url || null,
      origin: "pasted",
      text: req.text,
    };
  }
  if (req.from === "file") {
    let text: string;
    try {
      text = fileToText(req.name, Buffer.from(req.base64, "base64"));
    } catch (error) {
      throw badRequest(
        error instanceof Error ? error.message : String(error),
        "brief_source_unreadable",
      );
    }
    return { kind: req.kind, title: req.title, url: null, origin: "pasted", text };
  }
  if (req.from === "jira") {
    const task = await readers.jiraIssue(req.key);
    const lines = [
      `${task.key}: ${task.summary}`,
      `Type: ${task.type ?? "unknown"}. Status: ${task.status}. Priority: ${task.priority ?? "none"}.`,
      ...(task.reporter ? [`Reporter: ${task.reporter}.`] : []),
      ...(task.labels.length ? [`Labels: ${task.labels.join(", ")}.`] : []),
      "",
      task.description ?? "(No description.)",
    ];
    return {
      kind: "jira",
      title: `${task.key} ${task.summary}`.slice(0, 300),
      url: task.url,
      origin: "jira",
      text: lines.join("\n"),
    };
  }
  const page = await fetchPage(req.url, readers.fetch ?? publicFetch);
  return {
    kind: "link",
    title: (req.title || page.title || new URL(req.url).host).slice(0, 300),
    url: req.url,
    origin: "fetched",
    text: page.text,
  };
}

/** A public page's text, following a few redirects (each checked again). */
export async function fetchPage(
  link: string,
  doFetch: typeof fetch,
): Promise<{ title: string; text: string }> {
  let url = new URL(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "https:") {
      throw badRequest("Only https links can be read", "brief_link_not_https");
    }
    let res: Response;
    try {
      res = await doFetch(url, {
        headers: { accept: "text/html,text/plain;q=0.9,*/*;q=0.1", "user-agent": "CodeFactory" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (isPrivateAddressError(error)) {
        throw badRequest(
          `${url.host} is an internal address, which CodeFactory doesn't read. Open it yourself and paste its text with the link.`,
          "brief_link_internal",
        );
      }
      throw badRequest(`Couldn't read ${url.host}: ${message(error)}`, "brief_link_failed");
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) break;
      url = new URL(next, url);
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw badRequest(
        `${url.host} needs a sign-in. Open it yourself and paste its text with the link.`,
        "brief_link_signin",
      );
    }
    if (!res.ok) throw badRequest(`${url.host} answered ${res.status}`, "brief_link_failed");
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/(html|plain|markdown)|application\/xhtml/.test(type)) {
      throw badRequest(
        `That link is ${type || "not a page"}: download it and add it as a file`,
        "brief_link_not_text",
      );
    }
    const body = await readCapped(res);
    if (/html/.test(type)) return htmlToText(body);
    return { title: "", text: body };
  }
  throw badRequest("Too many redirects", "brief_link_failed");
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
