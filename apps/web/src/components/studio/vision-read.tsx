import { Markdown } from "@/components/thread/markdown";
import { cn } from "@/lib/utils";

/** One `##` section of the vision file: its heading and the markdown under it. */
interface Section {
  id: string;
  title: string;
  body: string;
}

/** The vision file cut at its `##` headings; text before the first one is the introduction. */
export function visionSections(markdown: string): {
  title: string;
  intro: string;
  sections: Section[];
} {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  const intro: string[] = [];
  const sections: Section[] = [];
  for (const line of lines) {
    const h1 = /^#\s+(.+)$/.exec(line);
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h1 && !title && sections.length === 0) title = h1[1]?.trim() ?? "";
    else if (h2) {
      const t = h2[1]?.trim() ?? "";
      sections.push({ id: `vision-${sections.length}`, title: t, body: "" });
    } else {
      const last = sections.at(-1);
      if (last) last.body += `${line}\n`;
      else intro.push(line);
    }
  }
  return {
    title,
    intro: intro.join("\n").trim(),
    sections: sections.map((s) => ({ ...s, body: s.body.trim() })),
  };
}

/** The bullets of a section, when the section is only a list. */
function bullets(body: string): string[] | null {
  const lines = body.split("\n").filter((l) => l.trim());
  if (lines.length === 0 || !lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) return null;
  return lines.map((l) => l.replace(/^\s*([-*]|\d+\.)\s+/, "").trim());
}

/** A bullet split into its lead (before a colon or dash) and the rest. */
function lead(item: string): { head: string; rest: string } {
  const plain = item.replace(/\*\*/g, "");
  const m = /^(.{2,80}?)\s*(?::|\s[-–]\s)\s*(.+)$/.exec(plain);
  return m ? { head: m[1] ?? plain, rest: m[2] ?? "" } : { head: plain, rest: "" };
}

/**
 * The vision file as a document to read: its sections down the page, an outline of them on the
 * left, and each list section (goals above all) as numbered rows rather than raw bullets.
 */
export function VisionRead({ contents, outline = true }: { contents: string; outline?: boolean }) {
  const doc = visionSections(contents);
  return (
    <div className="flex min-h-0 flex-1" data-testid="studio-vision-read">
      <nav
        aria-label="Vision sections"
        className={cn(
          "hidden w-48 shrink-0 flex-col gap-0.5 border-r border-border px-3 py-4",
          outline && "lg:flex",
        )}
      >
        <span className="px-2 pb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
          Sections
        </span>
        {doc.sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="truncate rounded-[5px] px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {s.title}
          </a>
        ))}
      </nav>
      <article className="min-w-0 flex-1 overflow-y-auto scroll-thin">
        <div className={cn("mx-auto max-w-3xl space-y-8 py-6", outline ? "px-8" : "px-5")}>
          {(doc.title || doc.intro) && (
            <header className="space-y-1.5">
              {doc.title && <h1 className="text-sm font-semibold">{doc.title}</h1>}
              {doc.intro && (
                <Markdown className="text-xs leading-relaxed text-muted-foreground">
                  {doc.intro}
                </Markdown>
              )}
            </header>
          )}
          {doc.sections.map((s) => {
            const items = bullets(s.body);
            return (
              <section key={s.id} id={s.id} className="scroll-mt-4 space-y-2">
                <h2 className="flex items-baseline gap-2 border-b border-border pb-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                  {s.title}
                  {items && (
                    <span className="font-normal normal-case tabular-nums">{items.length}</span>
                  )}
                </h2>
                {items ? (
                  <ol className="flex flex-col">
                    {items.map((item, i) => {
                      const { head, rest } = lead(item);
                      return (
                        <li
                          key={`${s.id}-${item}`}
                          className={cn("flex gap-3 py-1.5", i > 0 && "border-t border-border/60")}
                        >
                          <span className="w-4 shrink-0 text-right text-2xs text-muted-foreground tabular-nums leading-5">
                            {i + 1}
                          </span>
                          <span className="min-w-0 text-xs leading-5">
                            <span className="font-medium">{head}</span>
                            {rest && <span className="text-muted-foreground"> · {rest}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                ) : s.body ? (
                  <Markdown className="text-xs leading-relaxed">{s.body}</Markdown>
                ) : (
                  <p className="text-2xs text-muted-foreground">
                    Empty. Edit the vision to fill it in.
                  </p>
                )}
              </section>
            );
          })}
        </div>
      </article>
    </div>
  );
}
