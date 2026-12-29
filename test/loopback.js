/**
 * @file loopback.js
 * @description Shared TCP-loopback harness for smoketests: wires two
 *   in-process Reticulum instances together (one listens, one dials) so a test
 *   can build providers on them. Not a test file — just helpers.
 */
import net from "node:net";
import { Reticulum } from "@reticulum/core";
import { TransportCore } from "@reticulum/core/src/transport/transport.js";
import { TCPClientInterface, TCPServerInterface } from "@reticulum/node";

// Cheap stamps (same approach as @reticulum/core's own suite): 0.11.0 is
// RNS 1.6.2 parity — announce/path-request/link-request stamp emission AND
// enforcement are on by default, so disabling emission would get our
// stamp-less traffic dropped by the peer. Instead, keep the production
// defaults and lower only the costs/values: the stamps stay real and pass
// enforcement (required cost ≤ achieved value), but mine instantly instead
// of minutes of proof-of-work.
TransportCore.DESTINATION_COST = 8;
TransportCore.DESTINATION_VALUE = 8;
TransportCore.PR_COST = 8;
TransportCore.PR_VALUE = 8;
TransportCore.LR_COST = 8;

/**
 * Pins an interface's required announce stamp cost to the cheap-stamps
 * target. Inbound announce enforcement reads the per-interface
 * `destinationCost` (which interfaces leave unset, falling back to the
 * 23.5 production constant) — the transport-level statics alone don't
 * lower what an inbound announce stamp must achieve. Path-request
 * enforcement does read the live `TransportCore.PR_COST` static, but pin
 * `prCost` too for symmetry.
 * @param {import("@reticulum/node").TCPServerInterface | import("@reticulum/node").TCPClientInterface} iface
 * @returns {typeof iface}
 */
export function cheapStampInterface(iface) {
  iface.destinationCost = 8;
  iface.prCost = 8;
  return iface;
}

export const HOST = "127.0.0.1";

/** Resolves with a free localhost TCP port (ephemeral, immediately released). */
export function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen({ host: HOST, port: 0 }, () => {
      const { port } = /** @type {net.AddressInfo} */ (probe.address());
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Wires two in-process Reticulum instances over a TCP loopback (A listens, B
 * dials) and returns them plus a `close()` that tears the link down.
 *
 * @returns {Promise<{
 *   rnsA: Reticulum,
 *   rnsB: Reticulum,
 *   close: () => Promise<void>,
 * }>}
 */
export async function makeLoopback() {
  const port = await getFreePort();
  const rnsA = new Reticulum();
  const rnsB = new Reticulum();
  // A listens. The TCPServerInterface has no writable stream itself, so do not
  // addInterface() it — only its spawned children get wired in, marked default
  // so the leaf can emit handshake packets via the default-interface fallback.
  const server = new TCPServerInterface({ port });
  await server.connect();
  const spawned = new Promise((resolve) => {
    server.addEventListener(
      "connection",
      (/** @type {any} */ event) => {
        rnsA.addInterface(cheapStampInterface(event.detail), true);
        resolve();
      },
      { once: true },
    );
  });
  const client = new TCPClientInterface({ host: HOST, port });
  await client.connect();
  rnsB.addInterface(cheapStampInterface(client), true);
  await spawned;
  return {
    rnsA,
    rnsB,
    async close() {
      await client.disconnect().catch(() => {});
      await server.disconnect().catch(() => {});
    },
  };
}

/** Polls `cond()` every 50ms until true, rejecting after `timeoutMs`. */
export function waitFor(cond, timeoutMs) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      if (cond()) return resolve(undefined);
      if (Date.now() >= deadline) return reject(new Error("waitFor timed out"));
      setTimeout(tick, 50);
    };
    tick();
  });
}

/**
 * Triggers one immediate re-announce from each provider's room destination.
 *
 * The periodic re-announce cadence is owned by @reticulum/core and clamped to
 * the §9.7 60 s floor, so smoketests can't lean on a sub-minute tick for
 * mutual discovery. Firing one explicit announce from each side once everyone
 * is connected makes mesh-up fast and deterministic — covering the
 * hash-ordering case where the second-connecting peer missed the first's
 * immediate announce (its listener wasn't registered yet) and would otherwise
 * have to wait for the next periodic tick.
 *
 * @param {...import("../src/provider.js").ReticulumProvider} providers
 * @returns {Promise<void>}
 */
export async function nudgeAnnounce(...providers) {
  for (const p of providers) {
    await p.room?.dest?.announce();
  }
}
