/**
 * @file return-path.test.js
 * @description Smoketests for the link return path: when a room accepts an
 * inbound LINKREQUEST it must capture the receiving interface as the link's
 * `attachedInterface`, because the responder's LRPROOF and all subsequent
 * responder→initiator traffic ride that interface. Dropping it left the
 * proof to the default interface — same interface on a single-interface
 * leaf, wrong on any multi-interface node or behind an interface
 * aggregator.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Identity } from "@reticulum/core";
import * as Y from "yjs";
import { ReticulumProvider } from "../src/index.js";
import { nudgeAnnounce, waitFor } from "./loopback.js";

const ROOM = "y-reticulum-return-path-smoke";

test("accepted links capture the receiving interface as their return path", {
  timeout: 45000,
}, async () => {
  const { makeLoopback } = await import("./loopback.js");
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
  await nudgeAnnounce(providerA, providerB);
  await waitFor(() => providerA.room?.peerConns.size === 1, 15000);
  await waitFor(() => providerB.room?.peerConns.size === 1, 15000);

  // The glare rule (lexicographically smaller destination hash initiates)
  // assigns roles by hash order, which is random across runs since identities
  // are generated per test. The receiving-interface capture matters on the
  // responder side — an initiator's link gets its return path from the
  // arriving LRPROOF regardless — so assert on whichever side accepted.
  const myHexA = providerA.room.myHex;
  const myHexB = providerB.room.myHex;
  const responder = myHexA > myHexB ? providerA : providerB;
  const responderLink = [...responder.room.peerConns.values()][0]?.link;
  assert.ok(responderLink, "the pair established one link");
  assert.ok(
    responderLink.attachedInterface,
    "the responder's link carries its return path",
  );
  assert.equal(
    responderLink.attachedInterface.name,
    responder.room.rns.transport.interfaces.values().next().value?.name,
    "the return path is the interface the LINKREQUEST arrived on",
  );

  // The link still works end to end.
  docA.getMap("doc").set("from", "A");
  await waitFor(() => docB.getMap("doc").get("from") === "A", 15000);

  await providerA.destroy();
  await providerB.destroy();
  await close();
});
