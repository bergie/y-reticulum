/**
 * @file dial-race-sync.test.js
 * @description Smoketest for the dial race: both sides dial each other at the
 * same time (as announce-driven discovery invites), the dedup keeps one link
 * per identity on each side, and BOTH rooms must still end up `synced`. The
 * room-level synced flag gates the app's connection header — a conn that
 * never completes its y-sync handshake holds the room (and the header) at
 * "syncing" forever, which is exactly the stuck-orange bug.
 */

import test from "node:test";

import { Identity } from "@reticulum/core";
import * as Y from "yjs";
import { ReticulumProvider } from "../src/index.js";
import { makeLoopback, nudgeAnnounce, waitFor } from "./loopback.js";

const ROOM = "y-reticulum-dial-race-sync";

test("a simultaneous dial race still converges both rooms to synced", {
  timeout: 60000,
}, async () => {
  const { rnsA, rnsB, close } = await makeLoopback();
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const providerA = new ReticulumProvider(ROOM, docA, {
    reticulum: rnsA,
    identity: await Identity.generate(),
  });
  const providerB = new ReticulumProvider(ROOM, docB, {
    reticulum: rnsB,
    identity: await Identity.generate(),
  });

  await providerA.connect();
  await providerB.connect();
  // Both rooms learn both announces, so each side sees the other's
  // destination and — absent glare — dials it.
  await nudgeAnnounce(providerA, providerB);

  // Force the race: each side dials the other's destination as soon as its
  // announce lands, with no delay for the glare rule to sort out.
  await Promise.all([
    providerA.room.dial(providerB.identity),
    providerB.room.dial(providerA.identity),
  ]);

  // Data flows regardless of which link wins.
  docA.getMap("doc").set("from", "A");
  await waitFor(() => docB.getMap("doc").get("from") === "A", 15000);

  // Both rooms must reach the synced state — the header gate.
  await waitFor(() => providerA.room.synced && providerB.room.synced, 20000);

  await providerA.destroy();
  await providerB.destroy();
  await close();
});
