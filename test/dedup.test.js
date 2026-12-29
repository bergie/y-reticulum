/**
 * @file dedup.test.js
 * @description Smoketests for the dial-race dedup: when both ends of a pair
 * dial each other around announce-driven discovery, the room must keep one
 * live connection per proven remote identity. The room-level synced
 * heuristic requires every live conn to complete its y-sync exchange, so a
 * stale duplicate would otherwise hold the room unsynced forever — the app
 * header stays on the syncing state while data converges.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Identity, toHex } from "@reticulum/core";
import * as Y from "yjs";
import { ReticulumProvider } from "../src/index.js";
import { nudgeAnnounce, waitFor } from "./loopback.js";

const ROOM = "y-reticulum-dedup-smoke";

test("opposite dials converge to one live connection per identity", {
  timeout: 45000,
}, async () => {
  const { makeLoopback } = await import("./loopback.js");
  const { rnsA, rnsB, close } = await makeLoopback();
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const idA = await Identity.generate();
  const idB = await Identity.generate();
  const hashA = toHex(await Identity.truncatedHash(await idA.getPublicKey()));
  const hashB = toHex(await Identity.truncatedHash(await idB.getPublicKey()));
  // Policies on both sides so identities are proven at register time on
  // both ends (the configuration real applications run).
  const providerA = new ReticulumProvider(ROOM, docA, {
    reticulum: rnsA,
    identity: idA,
    linkPolicy: () => true,
  });
  const providerB = new ReticulumProvider(ROOM, docB, {
    reticulum: rnsB,
    identity: idB,
    linkPolicy: () => true,
  });

  await providerA.connect();
  await providerB.connect();
  await nudgeAnnounce(providerA, providerB);

  // The race: both ends dial before hearing the other's link.
  const [a, b] = await Promise.all([
    providerA.dialPeer(idB),
    providerB.dialPeer(idA),
  ]);
  assert.equal(a, true, "A's dial establishes");
  assert.equal(b, true, "B's dial establishes");

  // Exactly one live connection per side once the race settles.
  await waitFor(
    () =>
      providerA.room?.peerConns.size === 1 &&
      providerB.room?.peerConns.size === 1,
    15000,
  );
  assert.equal(providerA.room?.peerConns.size, 1, "A keeps one conn");
  assert.equal(providerB.room?.peerConns.size, 1, "B keeps one conn");
  assert.equal(
    [...providerA.room.peerConns.values()][0].remoteIdentityHash,
    hashB,
    "A's surviving conn is the link to B",
  );
  assert.equal(
    [...providerB.room.peerConns.values()][0].remoteIdentityHash,
    hashA,
    "B's surviving conn is the link to A",
  );

  // Data still flows over the surviving link, and the room reaches the
  // synced state on both ends.
  docA.getMap("doc").set("from", "A");
  docB.getMap("doc").set("reply", "B");
  await waitFor(() => docA.getMap("doc").get("reply") === "B", 15000);
  await waitFor(() => docB.getMap("doc").get("from") === "A", 15000);
  await waitFor(
    () => providerA.room?.synced === true && providerB.room?.synced === true,
    15000,
  );

  await providerA.destroy();
  await providerB.destroy();
  await close();
});
