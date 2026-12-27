import {
  BookOpen,
  FolderOpen,
  Globe,
  History,
  type LucideIcon,
  Plus,
  Share2,
  StickyNote,
  Upload,
  Users,
} from "lucide-react";
import { useState } from "react";
import type { SourceMode } from "@/components/requirements/add-source-dialog";
import { isSignedSource, SignInTag } from "@/components/requirements/sign-in-status";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** A way to add a source: read by Requirements' readers, or a project path, or the legacy app. */
export type SourceOptionKey = SourceMode | "project" | "legacy";

export interface SourceOption {
  key: SourceOptionKey;
  label: string;
  hint: string;
  icon: LucideIcon;
  /** `add` needs nothing set up; `connected` reads through a sign-in or a repository. */
  group: "add" | "connected";
}

export const SOURCE_OPTIONS: SourceOption[] = [
  {
    key: "text",
    label: "Paste text",
    hint: "A transcript, chat, email or notes",
    icon: StickyNote,
    group: "add",
  },
  {
    key: "file",
    label: "Upload a file",
    hint: "Word, captions, HTML or text",
    icon: Upload,
    group: "add",
  },
  {
    key: "link",
    label: "Public link",
    hint: "A page on the public internet",
    icon: Globe,
    group: "add",
  },
  {
    key: "project",
    label: "Project file or folder",
    hint: "Policies, SOPs and docs in the repo",
    icon: FolderOpen,
    group: "add",
  },
  {
    key: "teams",
    label: "Teams",
    hint: "A meeting or chat, through your Microsoft sign-in",
    icon: Users,
    group: "connected",
  },
  {
    key: "confluence",
    label: "Confluence",
    hint: "A page, through your Atlassian sign-in",
    icon: BookOpen,
    group: "connected",
  },
  {
    key: "sharepoint",
    label: "SharePoint",
    hint: "A file or folder, through your Microsoft sign-in",
    icon: Share2,
    group: "connected",
  },
  {
    key: "legacy",
    label: "Legacy app",
    hint: "A folder or GitHub repository to map",
    icon: History,
    group: "connected",
  },
];

export const sourceOption = (key: SourceOptionKey) =>
  SOURCE_OPTIONS.find((o) => o.key === key) ?? (SOURCE_OPTIONS[0] as SourceOption);

/** One "Add source" button: a small searchable menu of the ways to add one. */
export function AddSourceMenu({ onPick }: { onPick: (key: SourceOptionKey) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (key: SourceOptionKey) => {
    setOpen(false);
    onPick(key);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus /> Add source
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" data-testid="studio-add-menu">
        <Command>
          <CommandInput placeholder="Add a source…" />
          <CommandList>
            <CommandEmpty>No such source.</CommandEmpty>
            {(["add", "connected"] as const).map((group) => (
              <CommandGroup key={group} heading={group === "add" ? "Add" : "Connected"}>
                {SOURCE_OPTIONS.filter((o) => o.group === group).map((o) => (
                  <CommandItem
                    key={o.key}
                    value={`${o.label} ${o.hint}`}
                    onSelect={() => pick(o.key)}
                  >
                    <o.icon />
                    <span className="flex-1">{o.label}</span>
                    {isSignedSource(o.key) ? (
                      <SignInTag kind={o.key} />
                    ) : (
                      <span className="truncate text-2xs text-muted-foreground">{o.hint}</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** With no sources yet: every way to add one, as cards. */
export function SourceCards({ onPick }: { onPick: (key: SourceOptionKey) => void }) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-6 py-8" data-testid="studio-source-cards">
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold tracking-tight">Add your first source</h3>
        <p className="text-xs text-muted-foreground">
          Studio always reads the code. Add the policies, SOPs and docs the product has to follow,
          and the meetings, chats and mail where people said what they need, so the backlog can
          point to them.
        </p>
      </div>
      {(["add", "connected"] as const).map((group) => (
        <section key={group} className="space-y-1.5">
          <h4 className="text-2xs font-medium text-muted-foreground">
            {group === "add" ? "Add" : "Connected"}
          </h4>
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(200px,1fr))]">
            {SOURCE_OPTIONS.filter((o) => o.group === group).map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => onPick(o.key)}
                className="flex items-start gap-2.5 rounded-md border border-border bg-card p-3 text-left transition-colors hover:border-input hover:bg-accent/50"
              >
                <o.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                    {o.label}
                    {isSignedSource(o.key) && <SignInTag kind={o.key} className="ml-auto" />}
                  </span>
                  <span className="block text-2xs text-muted-foreground">{o.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
