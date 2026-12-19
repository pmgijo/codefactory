import { describe, expect, it } from "vitest";
import { PROXY_WITH_CREDENTIALS, sandboxUpstreamProxy } from "../src/execution/egress";

/**
 * A restricted sandbox's egress proxy chains through this machine's own proxy
 * (`docs/remote-runners.md` §5.2), never with credentials in a container's command.
 */
describe("the upstream proxy of restricted sandboxes", () => {
  it("is none when this machine uses no proxy", () => {
    expect(sandboxUpstreamProxy({})).toBeUndefined();
    expect(sandboxUpstreamProxy({ HTTPS_PROXY: "  " })).toBeUndefined();
  });

  it("takes HTTPS_PROXY first, then the others, as host and port", () => {
    expect(
      sandboxUpstreamProxy({
        HTTP_PROXY: "http://other.example:3128",
        HTTPS_PROXY: "http://proxy.corp.example:8080/",
      }),
    ).toBe("http://proxy.corp.example:8080");
    expect(sandboxUpstreamProxy({ http_proxy: "proxy.corp.example:3128" })).toBe(
      "http://proxy.corp.example:3128",
    );
    expect(sandboxUpstreamProxy({ HTTPS_PROXY: "http://proxy.corp.example" })).toBe(
      "http://proxy.corp.example:80",
    );
  });

  it("reaches a proxy on this machine's loopback through host.docker.internal", () => {
    expect(sandboxUpstreamProxy({ HTTPS_PROXY: "http://127.0.0.1:3128" })).toBe(
      "http://host.docker.internal:3128",
    );
    expect(sandboxUpstreamProxy({ HTTPS_PROXY: "http://localhost:9000" })).toBe(
      "http://host.docker.internal:9000",
    );
  });

  it("refuses a proxy with credentials, or one it can't chain through", () => {
    expect(() =>
      sandboxUpstreamProxy({ HTTPS_PROXY: "http://me:secret@proxy.corp.example:8080" }),
    ).toThrow(PROXY_WITH_CREDENTIALS);
    expect(() => sandboxUpstreamProxy({ HTTPS_PROXY: "https://proxy.corp.example:443" })).toThrow(
      /only chain through an http:\/\/ proxy/,
    );
    expect(() => sandboxUpstreamProxy({ HTTPS_PROXY: "http://[bad" })).toThrow(/isn't an address/);
  });
});
