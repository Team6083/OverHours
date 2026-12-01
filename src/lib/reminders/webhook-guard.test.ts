import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BlockedWebhookError, isPublicAddress, webhookFetchOptions } from "./webhook-guard";

describe("isPublicAddress", () => {
  it.each(["93.184.215.14", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", address => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "nope",
    "64:ff9b::a00:1", "64:ff9b:1::1", "2002:a00:1::1", "192.0.2.1", "198.51.100.1", "203.0.113.1",
  ])("blocks %s", address => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("webhookFetchOptions", () => {
  it("refuses redirects for a host name", () => {
    expect(webhookFetchOptions("https://hooks.example.com/x")).toMatchObject({ redirect: "error" });
  });

  it.each(["https://127.0.0.1/x", "https://169.254.169.254/latest", "https://[::1]/x", "https://10.0.0.5:8443/x"])(
    "refuses %s before connecting", url => {
      expect(() => webhookFetchOptions(url)).toThrow(BlockedWebhookError);
    });
});
