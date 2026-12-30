/**
 * @file replacement-conn-sync.test.js
 * @description Regression test for the stuck-orange header: a replacement
 * conn's syncStep2 must mark the peer synced even when the room still counts
 * as synced (the duplicate conn it supersedes hasn't been reaped yet). The
 * old code gated the callback on the room-level one-shot, so the
 * replacement's only syncStep2 was eaten and the room sat unsynced forever
 * once the duplicate dropped.
 */

import assert from "node:assert/strict";
import test from "node:test";
import * as encoding from "lib0/encoding.js";
import * as awarenessProtocol from "y-protocols/awareness.js";
import * as syncProtocol from "y-protocols/sync.js";
import * as Y from "yjs";
import { messageSync, readMessage } from "../src/messages.js";

/** Builds a y-sync syncStep2 payload carrying the remote doc's state. */
function syncStep2(remote, stateVector) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  syncProtocol.writeSyncStep2(encoder, remote, stateVector);
  return encoding.toUint8Array(encoder);
}

test("a syncStep2 marks the peer synced even while the room is synced", () => {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const remote = new Y.Doc();
  remote.getMap("doc").set("k", "v");

  // The room is already synced (a duplicate conn still holds it green) and
  // the replacement conn delivers its state vector diff.
  let fired = 0;
  const payload = syncStep2(remote, Y.encodeStateVector(doc));
  readMessage(doc, awareness, payload, {}, true, () => {
    fired += 1;
  });

  assert.equal(fired, 1, "the syncStep2 completes this peer's handshake");
  assert.equal(doc.getMap("doc").get("k"), "v", "the state applies");
});
