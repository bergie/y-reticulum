/**
 * @file pending-join.test.js
 * @description Smoketests for the reusable-invite authorization flow: a
 * pending joiner admits only the proven inviter (identity hash carried in
 * the invite link) and presents the code; the inviter verifies the code
 * and admits the device at once. Direct dialing by room destination hash
 * makes convergence independent of announce discovery.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Identity, toHex } from "@reticulum/core";
import * as Y from "yjs";
import { roomDestinationHash } from "../src/destination.js";
import { ReticulumProvider } from "../src/index.js";
import { nudgeAnnounce, waitFor } from "./loopback.js";

const ROOM = "y-reticulum-pending-join-smoke";
const CODE = "AAAA-AAAA-AAAA-AAAA";

/** The application's authorization gate, verbatim from tripper's sync.js. */
function makeGate(inviterHash, admitted) {
  return async (context) => {
    if (admitted.includes(context.remoteIdentityHash)) return true;
    if (context.remoteIdentityHash === inviterHash) {
      // Joiner side: admit only the proven inviter, present the code.
      await context.exchange.send(
        new TextEncoder().encode(`${CODE}|Member abcd`),
      );
      return { sync: true, write: true };
    }
    // Inviter side: verify the presented code, admit at once.
    const payload = await context.exchange.receive();
    const text = new TextDecoder().decode(payload).trim();
    const presented = text.includes("|")
      ? text.slice(0, text.indexOf("|"))
      : text;
    assert.equal(presented, CODE, "the joiner presents the code");
    admitted.push(context.remoteIdentityHash);
    return { sync: true, write: true };
  };
}

test("pending joiner dials the inviter by hash and is admitted", {
  timeout: 45000,
}, async () => {
  const { makeLoopback } = await import("./loopback.js");
  const { rnsA, rnsB, close } = await makeLoopback();
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const idA = await Identity.generate();
  const idB = await Identity.generate();
  const hashA = toHex(await Identity.truncatedHash(await idA.getPublicKey()));
  const admitted = [];

  const providerA = new ReticulumProvider(ROOM, docA, {
    reticulum: rnsA,
    identity: idA,
    linkPolicy: () => true,
    authorizeLink: makeGate("pending-joiner-side-only", admitted),
  });
  const providerB = new ReticulumProvider(ROOM, docB, {
    reticulum: rnsB,
    identity: idB,
    linkPolicy: () => true,
    authorizeLink: makeGate(hashA, admitted),
  });
  providerA.on("refused", (/** @type {any} */ e) =>
    console.log("[refused A]", JSON.stringify(e)),
  );
  providerB.on("refused", (/** @type {any} */ e) =>
    console.log("[refused B]", JSON.stringify(e)),
  );

  await providerA.connect();
  await providerB.connect();
  await nudgeAnnounce(providerA, providerB);

  // The pending joiner dials the inviter's room destination directly.
  const target = await roomDestinationHash(ROOM, hashA);
  const dialed = await providerB.dialHash(target, hashA);
  assert.equal(dialed, true, "dialHash reaches the inviter");

  await waitFor(
    () =>
      providerB.room?.peerConns.size === 1 &&
      providerA.room?.peerConns.size === 1,
    15000,
  );
  assert.ok(admitted.length >= 1, "the inviter admitted the presented code");

  docA.getMap("doc").set("from", "A");
  await waitFor(() => docB.getMap("doc").get("from") === "A", 15000);
  await waitFor(() => providerB.room?.synced === true, 15000);

  await providerA.destroy();
  await providerB.destroy();
  await close();
});
