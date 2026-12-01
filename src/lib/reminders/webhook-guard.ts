import "server-only";

import dns from "node:dns";
import net from "node:net";
// Keep the major in step with the undici bundled in the Dockerfile's Node, which `fetch` uses with this `Agent`.
import { Agent } from "undici";

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7], ["fe80::", 10],
  ["ff00::", 8],
] as const) blocked.addSubnet(address, prefix, "ipv6");

/** Whether a webhook may be sent to this IP: not private, loopback, link-local (cloud metadata), multicast or reserved. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  const family = net.isIP(address);
  if (family === 0) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export class BlockedWebhookError extends Error {}

/** Resolves like `dns.lookup`, but fails when any address the host resolves to isn't public. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
      return callback(new BlockedWebhookError(`Webhook host ${hostname} resolves to a non-public address`), "", 0);
    }
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** Checks the address when each connection is made, so a host can't resolve to a public IP first and a private one later. */
const agent = new Agent({ connect: { lookup: publicLookup } });

/**
 * Fetch options for calling a webhook an admin entered: connections only to public addresses, no redirects, no proxy.
 * Throws for a URL whose host is a non-public IP, which the lookup never sees.
 */
export function webhookFetchOptions(url: string): RequestInit {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !isPublicAddress(host)) throw new BlockedWebhookError(`Webhook host ${host} is not a public address`);
  return { redirect: "error", dispatcher: agent } as RequestInit;
}
