import { describe, expect, it } from "vitest";
import { cluesIn } from "../src/services/studio/code-clues";

const says = (file: string, source: string) => cluesIn(file, source).map((c) => c.says);

describe("clues the code gives the brainstorm", () => {
  it("sees a page with only its title, and leaves a real or passing one alone", () => {
    const page = (body: string) =>
      `const Page = () => {\n  return ${body};\n};\nexport default Page;`;
    expect(says("app/admin/page.tsx", page("<div>Admin Dashboard</div>"))).toEqual([
      'the page /admin shows only the words "Admin Dashboard"',
    ]);
    expect(says("app/admin/page.tsx", page("<Dashboard />"))).toEqual([]);
    expect(says("app/admin/page.tsx", page("<div>{total} books</div>"))).toEqual([]);
    expect(says("app/go/page.tsx", page("<p>Redirecting…</p>"))).toEqual([]);
    // Only a page is expected to hold more than a few words.
    expect(says("components/Badge.tsx", page("<b>New</b>"))).toEqual([]);
  });

  it("sees empty places, stand-ins, sample data and parts switched off", () => {
    const source = [
      'import { sampleBooks } from "@/constants";',
      "<section>",
      "  <p>Table</p>",
      "  <BookList books={sampleBooks} />",
      "  {/*<p>Search</p>*/}",
      "  {/*  SIMILAR*/}",
      "</section>",
    ].join("\n");
    expect(cluesIn("components/List.tsx", source).map((c) => [c.at, c.says])).toEqual([
      ["components/List.tsx:3", 'the screen shows the word "Table" where the real one belongs'],
      ["components/List.tsx:4", "the screen shows made-up data (sampleBooks) instead of real data"],
      ["components/List.tsx:5", 'a part of the screen is switched off: "Search"'],
      ["components/List.tsx:6", 'an empty place in the screen is labelled "SIMILAR"'],
    ]);
  });

  it("doesn't take a label with something under it, or a note about the code, for a gap", () => {
    const source = [
      "<div>",
      "  {/* Header */}",
      "  <Header />",
      "  {/* TODO tidy */}",
      "</div>",
      "<div>",
      "  {/* The address form was here and has been removed */}",
      "</div>",
    ].join("\n");
    expect(says("components/Shell.tsx", source)).toEqual([]);
  });
});
