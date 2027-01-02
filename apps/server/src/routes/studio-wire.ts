import type { StudioView } from "@codefactory/contracts";

/**
 * The view as it goes over HTTP: without the old app's inventory, which is most of its size on a
 * large old app (tens of megabytes) and changes far less often than the rest. `inventoryVersion`
 * says which inventory it is; the browser reads that from `legacy/inventory` once per version.
 */
export function wire(view: StudioView): StudioView {
  if (view.legacy.inventory.length === 0) return view;
  return { ...view, legacy: { ...view.legacy, inventory: [] } };
}
