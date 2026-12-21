import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * `codefactory tray`: put CodeFactory in the Windows tray (status, pop-ups, Start and Stop) for
 * this home. The tray is `codefactory-tray.ps1`, shipped next to the bundle; in a source checkout
 * it is the copy that `pnpm tray` runs. It starts hidden and outlives this command.
 */
export function tray(home: string, cliEntry: string): number {
  if (process.platform !== "win32") {
    console.error("The tray icon is for Windows.");
    return 1;
  }
  const script = [
    join(import.meta.dirname, "codefactory-tray.ps1"),
    join(import.meta.dirname, "../../../scripts/windows/codefactory-tray.ps1"),
  ].find((path) => existsSync(path));
  if (!script) {
    console.error("This copy of CodeFactory has no tray script.");
    return 1;
  }
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File"];
  args.push(script, "-CodeFactoryHome", home, "-Node", process.execPath, "-Cli", cliEntry);
  const child = spawn("powershell.exe", args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", (error) => console.error(`Could not start the tray icon: ${error.message}`));
  child.unref();
  console.log("CodeFactory is in the tray. Right-click its icon for Start, Stop and more.");
  return 0;
}
