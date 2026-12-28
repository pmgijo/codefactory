import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ClientProvider, type CodeFactoryClient } from "@/lib/api";
import { createMockClient } from "@/lib/api/mock";

/**
 * Render with the client, query and tooltip providers the app uses. `withRouter` mounts the
 * element inside a memory router for components that render links (use `findBy*` queries).
 */
export function renderWithClient(
  ui: ReactElement,
  client: CodeFactoryClient = createMockClient(),
  opts: { withRouter?: boolean } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const content = opts.withRouter ? (
    <RouterProvider
      router={createRouter({
        routeTree: createRootRoute({ component: () => ui }),
        history: createMemoryHistory({ initialEntries: ["/"] }),
      })}
    />
  ) : (
    ui
  );
  const result = render(
    <ClientProvider client={client}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>{content}</TooltipProvider>
      </QueryClientProvider>
    </ClientProvider>,
  );
  return { ...result, client, queryClient };
}

/** Open an Inbox row, so its answer card shows under it; answers the row. */
export async function openInboxRow(id: string): Promise<HTMLElement> {
  const row = await waitFor(() => {
    const el = document.getElementById(`inbox-item-${id}`);
    if (!el) throw new Error(`no row ${id}`);
    return el;
  });
  const closed = row.querySelector<HTMLElement>("button[aria-expanded=false]");
  if (closed) fireEvent.click(closed);
  return row;
}
