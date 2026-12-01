import { Hono } from "hono";
import type { AppServices } from "../services/container";

/**
 * `/api/jira/*`: the sign-in to Atlassian (`docs/jira-issue-source.md`). The browser comes back to
 * `/api/jira/callback`, which is reachable without the install token (the token's cookie is
 * SameSite=Strict, so a return from Atlassian carries none) and finishes only the sign-in this
 * server started, by its one-time `state`.
 */
export function jiraRoutes(s: AppServices) {
  return new Hono()
    .get("/", async (c) => c.json(await s.jira.status()))
    .post("/connect", async (c) => c.json(await s.jira.connect()))
    .post("/disconnect", async (c) => {
      await s.jira.disconnect();
      return c.json(await s.jira.status());
    })
    .get("/callback", async (c) => {
      const error = c.req.query("error_description") ?? c.req.query("error");
      let said = "Signed in to Atlassian. You can close this tab and go back to CodeFactory.";
      let ok = true;
      if (error) {
        ok = false;
        said = `Atlassian didn't sign you in: ${error}`;
      } else {
        try {
          await s.jira.callback(c.req.query("code"), c.req.query("state"));
        } catch (e) {
          ok = false;
          said = e instanceof Error ? e.message : String(e);
        }
      }
      return c.html(page(ok, said), ok ? 200 : 400);
    });
}

/** `/api/projects/:id/jira/*`: a linked project's tasks, and reading them now. */
export function projectJiraRoutes(s: AppServices) {
  return new Hono()
    .get("/:id/jira/tasks", (c) => c.json(s.jira.tasksResponse(c.req.param("id"))))
    .post("/:id/jira/refresh", async (c) => c.json(await s.jira.refresh(c.req.param("id"))));
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The page the browser shows after the sign-in: plain, with no script. */
function page(ok: boolean, text: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>CodeFactory · Jira</title>
<style>body{font:15px system-ui,sans-serif;margin:15vh auto;max-width:32rem;padding:0 1rem;color:#222}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style></head>
<body><h1 style="font-size:18px">${ok ? "Connected to Jira" : "Not connected"}</h1><p>${escapeHtml(text)}</p></body></html>`;
}
