import type { AddStudioSourceRequest } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { StudioPage } from "@/routes/studio";
import { renderWithClient } from "./utils";

it("keeps the live app's website when its code is added, and removes either alone", async () => {
  const client = createMockClient();
  const projectId = "p-storefront";
  const sources = async () => (await client.studio.view(projectId)).doc.sources.map((s) => s.kind);
  // The server makes a website's source from its address; the mock takes the kind as given.
  await client.studio.addSource(projectId, {
    kind: "site",
    title: "www.example.org",
    path: "",
    text: "",
  } as unknown as AddStudioSourceRequest);
  renderWithClient(<StudioPage projectId={projectId} page="current" />, client, {
    withRouter: true,
  });

  fireEvent.click(await screen.findByRole("button", { name: "Add the old code" }));
  const form = within(screen.getByTestId("studio-add-live-part"));
  // A folder is picked by clicking it; it fills the same box a link goes in.
  fireEvent.click(form.getByRole("button", { name: "Choose folder" }));
  const folders = await screen.findByTestId("studio-choose-folder");
  const open = await within(folders).findAllByRole("button", { name: /^Open / });
  fireEvent.click(open[0]?.previousElementSibling as HTMLElement);
  const box = form.getByLabelText<HTMLInputElement>(/^Old app's code/);
  expect(box.value).toContain("storefront");
  fireEvent.change(box, {
    target: { value: "https://github.com/owner/old-app" },
  });
  fireEvent.click(form.getByRole("button", { name: "Add the old code" }));

  // Both are there, and the page moves to the code just added.
  const code = await screen.findByRole("button", { name: "Old code" });
  expect(code.getAttribute("aria-pressed")).toBe("true");
  expect(await screen.findByTestId("studio-legacy-tab")).toBeTruthy();
  expect(await sources()).toEqual(expect.arrayContaining(["site", "legacy"]));
  fireEvent.click(screen.getByRole("button", { name: "Website" }));
  expect(screen.queryByTestId("studio-legacy-tab")).toBeNull();

  // Removing the code leaves the website.
  const menu = screen.getByRole("button", { name: /Project type/ });
  menu.focus();
  fireEvent.keyDown(menu, { key: "Enter" });
  expect(await screen.findByRole("menuitem", { name: /Remove its website/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem", { name: /Remove the old code/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  await waitFor(async () => expect(await sources()).not.toContain("legacy"));
  expect(await sources()).toContain("site");
  expect(await screen.findByRole("button", { name: "Add the old code" })).toBeTruthy();
});
