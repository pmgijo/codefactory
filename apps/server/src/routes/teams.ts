import { Hono } from "hono";
import type { AppServices } from "../services/container";

/**
 * `/api/teams/*`: the sign-in to Microsoft for Teams and the person's recent meetings
 * (`docs/teams-meeting-source.md`). The browser comes back to `/api/teams/callback`, which is
 * reachable without the install token (a return from Microsoft carries no cookie) and finishes
 * only the sign-in this server started, by its one-time `state`.
 */
export function teamsRoutes(s: AppServices) {
  return new Hono()
    .get("/", async (c) => c.json(await s.teams.status()))
    .post("/connect", (c) => c.json(s.teams.connect()))
    .post("/disconnect", async (c) => {
      await s.teams.disconnect();
      return c.json(await s.teams.status());
    })
    .get("/meetings", async (c) => c.json(await s.teams.meetings(query(c.req.query("q")))))
    .get("/chats", async (c) => c.json(await s.teams.chats(query(c.req.query("q")))))
    .get("/callback", async (c) => {
      const error = c.req.query("error_description") ?? c.req.query("error");
      let said = "Signed in to Microsoft Teams. You can close this tab and go back to CodeFactory.";
      let ok = true;
      if (error) {
        ok = false;
        said = `Microsoft didn't sign you in: ${error.split("\r\n")[0]}`;
      } else {
        try {
          await s.teams.callback(c.req.query("code"), c.req.query("state"));
        } catch (e) {
          ok = false;
          said = e instanceof Error ? e.message : String(e);
        }
      }
      return c.html(page(ok, said), ok ? 200 : 400);
    });
}

/** A search's words, trimmed and capped. */
const query = (q: string | undefined) => (q ?? "").trim().slice(0, 200);

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The page the browser shows after the sign-in: plain, with no script. */
function page(ok: boolean, text: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>CodeFactory · Teams</title>
<style>body{font:15px system-ui,sans-serif;margin:15vh auto;max-width:32rem;padding:0 1rem;color:#222}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style></head>
<body><h1 style="font-size:18px">${ok ? "Connected to Teams" : "Not connected"}</h1><p>${escapeHtml(text)}</p></body></html>`;
}
