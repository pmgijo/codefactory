import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { StudioDoc } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { brokenRequests, endpointOf, sendersIn } from "../src/services/studio/requests";
import type { StudioService } from "../src/services/studio/studio-service";

const form = `async function send() {
  await fetch(\`\${API_URL}/contact\`, {
    method: 'POST',
    body: JSON.stringify({ name, message }),
  });
  await api.patch<Church>(\`/churches/\${id}/review?x=1\`, { status });
  await fetch(\`/churches/\${id}/publish\`, { method: 'PATCH' });
}`;

describe("the requests a screen sends", () => {
  it("finds each one with a body, and where it goes", () => {
    expect(sendersIn("web/form.tsx", form)).toEqual([
      { method: "POST", route: "/contact", file: "web/form.tsx", line: 3 },
      { method: "PATCH", route: "/churches/{}/review", file: "web/form.tsx", line: 6 },
    ]);
    // A server declaring its routes sends nothing.
    expect(sendersIn("api/routes.ts", 'router.post("/contact", create);')).toEqual([]);
  });

  it("finds the endpoint whatever its values are called, or its prefix is", () => {
    const [contact, review] = sendersIn("f", form);
    const endpoints = [
      { name: "GET /contact", at: "a.ts:1" },
      { name: "POST /api/v1/contact", at: "a.ts:2" },
      { name: "PATCH /churches/:churchId/review", at: "a.ts:3" },
    ];
    if (!contact || !review) throw new Error("not found");
    expect(endpointOf(contact, endpoints)?.at).toBe("a.ts:2");
    expect(endpointOf(review, endpoints)?.at).toBe("a.ts:3");
    expect(endpointOf({ ...contact, method: "PUT" }, endpoints)).toBeNull();
  });
});

describe("comparing a screen with its endpoint", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("shows the agent both sides, with the shape and the service, and keeps what fails", async () => {
    root = mkdtempSync(join(tmpdir(), "cf-requests-"));
    const files = {
      "web/form.tsx": form,
      "api/contact.controller.ts":
        "export class ContactController {\n  constructor(private readonly contacts: ContactService) {}\n  @Post()\n  create(@Body() dto: CreateContactDto) {\n    return this.contacts.create(dto);\n  }\n}",
      "api/contact.service.ts":
        "export class ContactService {\n  async create(dto) {\n    return this.db.save({ body: dto.body });\n  }\n}",
      "api/dto/create-contact.dto.ts": "export class CreateContactDto {\n  body!: string;\n}",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const part = (module: string, endpoints: { name: string; at: string }[]) => ({
      module,
      folders: [module],
      status: "done",
      endpoints,
    });
    const doc = {
      appProfiles: [
        part("web", []),
        part("api", [{ name: "POST /contact", at: "api/contact.controller.ts:3" }]),
      ],
      outline: null,
    } as unknown as StudioDoc;
    let asked = "";
    const studio = {
      deps: {
        project: () => ({ path: root }),
        store: { answer: () => null, keepAnswer: () => {} },
      },
      complete: async (_p: string, _job: string, _system: string, prompt: string) => {
        asked = prompt;
        const line = "Messages are refused: the form sends message, the server wants body.";
        return JSON.stringify({
          items: [{ id: "S1", result: "refused", doing: "Send a message", line }],
        });
      },
    } as unknown as StudioService;
    const got = await brokenRequests(studio, "p", doc, () => {});
    expect(got).toMatchObject([{ name: "Send a message", refused: true, at: "web/form.tsx:3" }]);
    for (const seen of ["body!: string", "this.db.save", "JSON.stringify({ name, message })"])
      expect(asked).toContain(seen);
    // One area at a time: the screen or the endpoint has to be in it.
    expect(await brokenRequests(studio, "p", doc, () => {}, ["api"])).toHaveLength(1);
    expect(await brokenRequests(studio, "p", doc, () => {}, ["other"])).toHaveLength(0);
  });
});
