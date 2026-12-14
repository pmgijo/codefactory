import { Link, type LinkProps } from "@tanstack/react-router";
import { Keyboard, Moon, RotateCw, Settings, SlidersHorizontal, Sun } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import { RunnerRestartDialog, useRunnerRestart } from "@/components/settings/runner-restart";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isMockMode } from "@/lib/api";
import { runnerStatusText } from "@/lib/runner-status";
import { useConnectionStore } from "@/stores/connection";
import { resolveTheme, useThemeStore } from "@/stores/theme";
import { useUiStore } from "@/stores/ui";
import { IconButton } from "../sidebar/sidebar-footer";

/** A link shown as an icon button with a tooltip. */
function LinkButton({
  label,
  link,
  children,
}: {
  label: string;
  link: LinkProps;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground pointer-coarse:size-10"
          aria-label={label}
          asChild
        >
          <Link {...link}>{children}</Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The right end of the top bar: the runner's state as a dot (its words are in the tooltip, and
 * in full while it is not ready), then shortcuts, theme, agent configuration and settings.
 */
export function BarActions() {
  const runner = useConnectionStore((s) => s.runner);
  const socket = useConnectionStore((s) => s.socket);
  const preference = useThemeStore((s) => s.preference);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const openShortcuts = useUiStore((s) => s.setShortcutsOpen);
  const dark = resolveTheme(preference) === "dark";
  const { tone, label, detail } = runnerStatusText(socket, runner);
  const { canRestart, confirming, setConfirming, restart } = useRunnerRestart();

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {/* The dot opens a menu: a runner that is hung or stale is restarted where it shows. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded px-1.5 text-2xs text-muted-foreground hover:text-foreground"
            title={detail}
            aria-label={`Runner: ${label}`}
            data-testid="runner-status"
          >
            <StatusDot tone={tone} />
            {/* "Ready" is the usual state: say something only when it is not. */}
            {label !== "Ready" && (
              <span className="hidden whitespace-nowrap xl:inline">{label}</span>
            )}
            {isMockMode && (
              <span className="rounded border border-border px-1 text-3xs tracking-wide text-muted-foreground/80 uppercase">
                mock
              </span>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem disabled={!canRestart} onSelect={() => setConfirming(true)}>
            <RotateCw /> Restart runner
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RunnerRestartDialog open={confirming} onOpenChange={setConfirming} onConfirm={restart} />
      <span className="hidden sm:contents">
        <IconButton label="Keyboard shortcuts" onClick={() => openShortcuts(true)}>
          <Keyboard />
        </IconButton>
      </span>
      <IconButton label={dark ? "Light theme" : "Dark theme"} onClick={toggleTheme}>
        {dark ? <Sun /> : <Moon />}
      </IconButton>
      <LinkButton label="Agent configuration" link={{ to: "/agents" }}>
        <SlidersHorizontal />
      </LinkButton>
      <LinkButton
        label="Settings"
        link={{ to: "/settings/$section", params: { section: "general" } }}
      >
        <Settings />
      </LinkButton>
    </div>
  );
}
