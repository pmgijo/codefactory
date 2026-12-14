import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GatewaySettings, gatewayStatusText } from "@/components/settings/gateway";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

describe("gateway status text", () => {
  it("says what is missing, and when it is on", () => {
    expect(gatewayStatusText({ enabled: false, url: "" }, false)).toMatch(/^Off/);
    expect(gatewayStatusText({ enabled: true, url: "" }, true)).toMatch(/address/);
    expect(gatewayStatusText({ enabled: true, url: "https://gw" }, false)).toMatch(/API key/);
    expect(gatewayStatusText({ enabled: true, url: "https://gw" }, true)).toMatch(/^On/);
  });
});

describe("Settings: model gateway", () => {
  it("is off by default and works without ever being filled in", async () => {
    renderWithClient(<GatewaySettings />, createMockClient());
    expect(await screen.findByText(/Off: every model call goes to its own service/)).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Use a model gateway" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("saves the address when you leave the field, not on every keystroke", async () => {
    const client = createMockClient();
    const update = vi.spyOn(client, "updateSettings");
    renderWithClient(<GatewaySettings />, client);
    const field = await screen.findByLabelText("Gateway address");
    fireEvent.change(field, { target: { value: "https://gw.corp.example" } });
    expect(update).not.toHaveBeenCalled();
    fireEvent.blur(field);
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ gateway: { url: "https://gw.corp.example" } }),
    );
  });

  it("turns the gateway on through settings, and keeps the key in the keychain field", async () => {
    const client = createMockClient();
    const update = vi.spyOn(client, "updateSettings");
    const setSecret = vi.spyOn(client.secrets, "set");
    renderWithClient(<GatewaySettings />, client);
    fireEvent.click(await screen.findByRole("switch", { name: "Use a model gateway" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ gateway: { enabled: true } }));
    // The key is a password field that goes to the keychain, never into the settings patch.
    const key = screen.getByLabelText("Gateway API key") as HTMLInputElement;
    expect(key.type).toBe("password");
    fireEvent.change(key, { target: { value: "pk-live-123" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(setSecret).toHaveBeenCalledWith("gateway.apiKey", "pk-live-123"));
    expect(JSON.stringify(update.mock.calls)).not.toContain("pk-live-123");
  });
});
