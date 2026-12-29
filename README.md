# Reticulum connector for [Yjs](https://github.com/yjs/yjs)

This connector propagates document updates over a [Reticulum](https://reticulum.network/) mesh network.

* Public key encryption and authorization with [Reticulum Identities](https://reticulum.network/manual/zen.html#identity-and-nomadism)
* You can use a flexible network topology with many interface types, from TCP to LoRa and high frequency (HF) radio links
* Reticulum announces destinations and discovers peers by itself. This removes most of the setup
* Sync and awareness messages use the Link Channel. The channel is reliable. It re-sends messages that a lossy hop drops
* The provider transports larger conflict-free replicated data type (CRDT) updates as Resources. It compresses the Resources with bz2

The connector builds on [reticulum-js](https://reticulum.js.org/). The goal is support for browsers, Node.js, and Deno. For browsers, read the [browser connectivity](https://reticulum.js.org/documents/Browser_Connectivity.html) notes.

## Status

The connector is in early development. The API can change.

## Install

```sh
npm i y-reticulum
```

## Usage

Clients that use the same room name share document updates. In addition to a `Y.Doc`, you pass a configured [@reticulum/core](https://reticulum.js.org/) instance. The provider does not open network interfaces itself.

```js
import * as Y from "yjs"
import { Identity, Reticulum } from "@reticulum/core"
import { LocalClientInterface, TCPClientInterface } from "@reticulum/node"
import { ReticulumProvider } from "y-reticulum"

// 1. Connect to the Reticulum mesh. Prefer the local shared instance (an
//    `rnsd` on this machine). Fall back to a direct TCP interface.
const rns = new Reticulum()
const shared = await LocalClientInterface.connectToSharedInstance()
if (shared) {
  rns.addInterface(shared, true)
} else {
  const tcp = new TCPClientInterface({ host: "127.0.0.1", port: 42424 })
  await tcp.connect()
  rns.addInterface(tcp, true)
}

// 2. An identity for this peer (persist it between runs in real apps so your
//    Reticulum address stays stable).
const identity = await Identity.generate()

// 3. Create the Yjs document and the provider.
const ydoc = new Y.Doc()
const provider = new ReticulumProvider("your-room-name", ydoc, {
  reticulum: rns,
  identity,
})

provider.on("status", ({ connected }) => console.log("connected:", connected))
provider.on("synced", ({ synced }) => console.log("synced:", synced))
provider.on("peers", ({ added, removed, identities }) => {
  console.log("peers added:", added, "removed:", removed)
  for (const id of added) console.log("peer", id, "is", identities[id])
})

await provider.connect()

const yarray = ydoc.getArray("array")
```

## API

```js
new ReticulumProvider(roomName, ydoc[, opts])
```

`opts` accepts the following (all optional except `reticulum`):

```js
{
  // A configured Reticulum instance with at least one (default) interface
  // attached. Required: the provider does not open interfaces itself.
  reticulum,
  // Identity for this peer's room destination. The provider generates a
  // non-persistent identity when you omit it. Supply your own to keep a
  // stable address across restarts.
  identity,
  // Reuse an existing Awareness instance:
  // https://github.com/yjs/y-protocols
  awareness: new awarenessProtocol.Awareness(ydoc),
  // Upper bound on simultaneous peer Links. Mirrors y-webrtc's `maxConns`.
  maxConns: 20,
  // Cadence (ms) at which the room destination is re-announced for discovery.
  // Delegated to @reticulum/core's Destination.startAnnouncing, which clamps
  // to the 60s floor from the Reticulum spec (sub-minute intervals trigger
  // ingress rate limiting).
  announceIntervalMs: 60_000,
  // Optional access control. When set, peer links must prove their identity
  // (the initiator runs the signed identify handshake over the link) and pass
  // the policy before any room traffic flows. Refused links are torn down and
  // reported via the `refused` event. See "Access control" below.
  linkPolicy: ({ remoteIdentityHash, remoteDestinationHash, initiator }) =>
    allowed.has(remoteIdentityHash),
  // How long the responder waits for the initiator's identify handshake
  // before refusing the link. Only relevant with a `linkPolicy`.
  identifyTimeoutMs: 10_000,
  // Optional application-defined authorization phase. Runs on every peer link
  // after the identity is proven and before any room traffic flows: the
  // callback receives the live link plus a send/receive exchange bound to the
  // link's channel, so it can run its own protocol (for example a Dacar
  // assertion exchange) before Yjs sync is allowed to start. The verdict
  // resolves the peer's capability: `true` grants full sync and write, a
  // `{ sync, write }` object grants exactly the flags it set (a peer with
  // `{ sync: true }` can only read), and everything else refuses. See
  // "Access control" below.
  authorizeLink: async ({ link, remoteIdentityHash, initiator, exchange }) => {
    if (initiator) {
      await exchange.send(encodeAssertionRequest(remoteIdentityHash))
      return verifyAssertionReply(await exchange.receive())
    }
    return answerAssertionRequest(await exchange.receive(), exchange)
  },
  // How long the authorization phase may run before the link is refused.
  // Only relevant with an `authorizeLink`.
  authorizeTimeoutMs: 10_000,
  // Cap (bytes) on the uncompressed size of inbound Resource transfers.
  // Applied from link establishment. Defaults to the @reticulum/core cap
  // (32 MiB per resource).
  maxResourceSize: 8 * 1024 * 1024,
}
```

The provider extends `ObservableV2` and emits:

| Event | Payload | When |
| --- | --- | --- |
| `status` | `{ connected: boolean }` | The provider connects to the mesh or disconnects from it |
| `synced` | `{ synced: boolean }` | Sync state with the peer mesh changes |
| `peers` | `{ added: string[], removed: string[], identities: Record<string, string \| null> }` | The room discovers peers or peers drop off. See "Peer identity hashes" below |
| `discovered` | `{ remoteHex: string, publicKeyHex: string }` | An announce for this room arrives from the mesh. The room emits the event before any dial race or policy decision. This is evidence that the room propagates. The event includes the peer's public key for the application's peer cache |
| `announced` | `{}` | This peer's room destination broadcasts an announce. This covers the announce at connect, the early burst, and the periodic cadence |
| `announce-failed` | `{ error: string }` | An announce in the early burst threw before broadcast. The payload gives the reason |
| `refused` | `{ refusals: Array<{ destinationHash: string \| null, identityHash: string \| null, initiator: boolean, reason?: string }> }` | The link policy or the authorization phase refused a peer link |

### Peer identity hashes

The `identities` map in the `peers` event maps each added peer id to the identity hash of the peer. The peer id is the hex link id. The identity hash is the hex form of the 16-byte hash of the peer's long-term Reticulum identity. The identity hash is stable across reconnects, so it is what applications display. The value is `null` when the peer never proved its identity. A responder without a `linkPolicy` or an `authorizeLink` never demands an identify. An initiator that runs its own gates still identifies voluntarily. The room then reports the identity hash in a later `peers` event with the new `identities` map. When neither side runs gates, the map keeps `null`.

`@reticulum/core` logs failures of the periodic re-announce cadence and only skips that tick.

## Direct dialing

Discovery works through announces. Peers that already know each other through other channels do not need to wait for discovery. An application can dial a peer directly. The destination hash can come from the `discovered` event or from other state:

```js
provider.on("discovered", ({ remoteHex, publicKeyHex }) => {
  // persist { remoteHex, publicKeyHex } as your peer cache
})

// Dial from a persisted peer cache:
await provider.dialHash(remoteHex)
// Dial from a known Reticulum identity:
await provider.dialPeer(remoteIdentity)
```

Both methods run the same sequence as the initiation that discovery starts: policy, then signed identify, then authorization. The methods resolve to `true` when a link forms. If you dial a destination hash that the transport does not know, or cannot get an identity for, the call returns `false`. Later dial attempts still work. To calculate a peer's room destination hash, call `roomDestinationHash(roomName, peerIdentityHashHex)`. The function matches how the provider derives the destination.

## Access control

Pass a `linkPolicy` to control which peers can sync with your room. The callback can return a Promise. The callback receives three arguments. `remoteIdentityHash` is the hex form of the 16-byte hash of the peer's long-term Reticulum identity. `remoteDestinationHash` is the peer's room destination hash. The initiator knows it before the link. The responder learns it only after the identify handshake, so the responder gets `null`. `initiator` tells you which side of the link you are. Return `true` to allow the link. Return `false` to refuse it. The room tears the link down before any room traffic flows. The room reports it on the `refused` event.

The identity proof is strong on both sides. On the initiator side it comes from the signed announce of the peer. On the responder side it comes from the signed identify handshake over the link. The room refuses peers that never identify. This applies for example to peers that run older versions without access control list (ACL) support. The room refuses them after `identifyTimeoutMs` and reports them with a `null` identityHash. The identity hash also appears on the `peers` event's `identities` map, so applications can show who is in the room. Without a `linkPolicy` or an `authorizeLink`, the responder side never runs identify and reports `null` there.

Refusals carry a `reason` that says which gate declined: `"identify-timeout"` (the peer never proved its identity), `"link-policy"` (the policy declined), `"authorization"` (the authorizer declined or threw) or `"authorization-timeout"` (the authorization phase exceeded `authorizeTimeoutMs`).

You can use a refusal as an access request. Collect the refusals. When the user grants access, add the identity hash of the peer to your allow-list. The next announce cycle then connects the peers.

```js
const granted = new Set([myIdentityHash])
const provider = new ReticulumProvider("your-room-name", ydoc, {
  reticulum: rns,
  identity,
  linkPolicy: ({ remoteIdentityHash }) => granted.has(remoteIdentityHash),
})
provider.on("refused", ({ refusals }) => {
  for (const { identityHash } of refusals) {
    console.log("access request from", identityHash) // surface in your UI
  }
})
```

### Application-defined authorization (`authorizeLink`)

A `linkPolicy` only sees the identity hash of the peer. This is enough when you know the peer. Some authorization schemes need an exchange with the peer itself. For example, you can verify a Dacar assertion before any sync traffic flows. Pass an `authorizeLink` callback to run your own protocol on the link. The room runs it after the identity is proven and before any Yjs sync or awareness traffic.

The callback receives the live `link` and the identity hash that the peer proved (`remoteIdentityHash`). It also receives `remoteDestinationHash` when known (initiator side only), and `initiator`, which tells you which side of the link you are. The callback also receives an `exchange` with two methods bound to the link's channel:

- `exchange.send(payload)` delivers an application payload (`Uint8Array`) to the peer. The message arrives complete and in order.
- `exchange.receive()` resolves with the next application payload from the peer. Payloads that arrive before the call wait in a queue, so the two sides can start in either order.

Return `true` to allow the link with full sync and write capability. Yjs sync then starts. The room delivers anything that the peer sent meanwhile first, in protocol order. Typically that message is the initial `syncStep1`. Return a capability object to grant exactly the flags that it sets. A peer with `{ sync: true }` can only read. Awareness moves in both directions. The peer still receives our Doc updates. But the room drops the Doc updates of the peer, so they never reach our document. The transport enforces this role. A Dacar observer grant is an example. Return `false`, return `undefined`, throw, or exceed `authorizeTimeoutMs` to refuse the link. The room tears the link down and reports it on the `refused` event with reason `"authorization"` or `"authorization-timeout"`. The verdict is strict: only `true` or an object with at least one capability allows the link. An authorizer that returns without a verdict never gives access. The phase works with `linkPolicy`. The policy runs first. The phase runs on both sides of every link. Your protocol decides who speaks first through `initiator`.

```js
const provider = new ReticulumProvider("your-room-name", ydoc, {
  reticulum: rns,
  identity,
  authorizeLink: async ({ initiator, exchange }) => {
    if (initiator) {
      // Present our grant, then verify the peer's counter-grant
      await exchange.send(encodeAssertion(myGrant))
      return verifyAssertion(await exchange.receive())
    }
    // Responder: verify the initiator's grant, then present ours
    const remote = await exchange.receive()
    await exchange.send(encodeAssertion(myGrant))
    return verifyAssertion(remote)
  },
  authorizeTimeoutMs: 10_000,
})
```

### Revoking access on live links

The `linkPolicy` and `authorizeLink` verdicts apply when a link forms. If you change the authorization later, for example you revoke a grant or demote a role, the live link does not re-evaluate by itself. Two teardown methods let you enforce the change on live links now. You do not need to wait for the links to drop:

```js
// Drop one link by peer id (hex link id, from the `peers` event):
provider.dropPeer(peerId)

// Drop every live link whose remote proved this identity hash:
provider.revokePeer(remoteIdentityHash)
```

`revokePeer` matches the identity hash that the peer proved on both link sides. On the initiator side the proof is the announce or the identify proof. On the responder side it is the signed identify handshake. So it covers peers we initiated to and peers that dialed us. The room registers peers without identity proof when you configure no `linkPolicy` and no `authorizeLink`. `revokePeer` cannot match these peers by hash. Use `dropPeer` with their peer id. The `peers` event reports the peers as removed. Your gates run again on the next establishment attempt, and they decide if a peer can reconnect.

## License

Licensed under the [EUPL 1.2](https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12).
