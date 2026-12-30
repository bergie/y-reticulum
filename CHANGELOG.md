# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.2] - 2026-12-31

### Fixed

- Stuck-unsynced room after a replacement conn (the stuck-orange header): `readMessage` gated its `onSynced` callback on the room-level one-shot, matching y-webrtc — so when the room already counted as synced (a duplicate conn from the dial race still held it green, before the dedup reaped it), a replacement conn's only syncStep2 arrived to a suppressed callback. That conn's `peer.synced` stayed false, and once the duplicate dropped, the room-level recompute (`_checkSynced` requires every live conn synced) flipped the room to unsynced and it could never recover — the y-sync handshake was done, no second syncStep2 was coming. The callback now fires per conn on every syncStep2 (the peer's handshake completed); the room-level recompute stays the caller's job, and `_checkSynced` still emits only on change, so the extra fires change nothing observable

## [0.7.1] - 2026-12-30

### Fixed

- Responder-side link return path: when a room accepted an inbound LINKREQUEST, the receiving interface was not handed to `acceptLink`, so the responder's link had no `attachedInterface` — the LRPROOF and all subsequent responder→initiator traffic fell back to the transport's default interface. On a single-interface leaf that is the same interface, so the bug is invisible in the loopback smoketests and direct two-peer setups; on any multi-interface node (and behind an interface aggregator, where each client's return path is its own interface) it sent traffic out the wrong interface and lost the per-client return path. The room now captures `detail.receivingInterface` from the `linkrequest` event and passes it through, matching what `@reticulum/core`'s own WebRTC signaling layer does
- Identity-based dialing lacked the path stage `dialHash` has: `dial` / `dialPeer` opened the link immediately, so with no known path the LINKREQUEST degraded to the default-interface leaf broadcast — which multi-hop relays drop for unknown destinations — and the attempt hung until the link establishment timeout instead of failing fast. Both dial paths now share a path stage that requests a path and waits up to 10 s for one to materialize, reporting false cleanly when it does not; the failed attempt also can no longer leave the room's initiate de-bounce wedged (the de-bounce cleanup now covers the path wait too)

## [0.7.0] - 2026-12-29

### Changed

- Updated `@reticulum/core` and `@reticulum/node` from 0.10.0 to 0.11.0 (RNS 1.6.2 parity). Announce, path-request and link-request stamp enforcement is now on by default and link requests are always stamped — no source change was needed in y-reticulum since all stamping happens inside `@reticulum/core`, and y-reticulum's destinations now announce a required link-request stamp cost, matching upstream 1.6.2 peers on the wire
- The test suite switched from opting out of stamp emission to a cheap-stamps configuration: production stamping defaults stay on and stamps stay real (enforcement included), only the mining targets and required costs are lowered (transport statics plus a per-interface `destinationCost`/`prCost` pin — inbound announce enforcement reads the interface property, which otherwise falls back to the 23.5 production constant)

### Fixed

- Dial-race dedup: when both ends of a pair dial each other around announce-driven discovery, the room now keeps one live connection per proven remote identity instead of registering both links. The room-level synced heuristic requires every live conn to complete its y-sync exchange, so the stale duplicate previously held the room unsynced forever — applications saw the syncing state while the data had long converged. Dedup runs at registration (identity proven by the dial or the signed identify handshake) and again when a late identify proves a conn's identity. `revokePeer` now shares the underlying `_dropPeersByIdentity` helper.

## [0.6.0] - 2026-11-24

### Changed

- Updated `@reticulum/core` and `@reticulum/node` from 0.9.6 to 0.10.0. Brings link MTU discovery (links upgrade above the 500-byte protocol MTU on interfaces that can carry larger frames, raising the Channel MDU with it), RNS 1.6.1 announce/path-request stamp emission (on by default, enforcement still off), and several link/resource hardening fixes. `Room`'s inbound link-request path now handles 0.10.0's `acceptLink` returning `null` for rejected LINKREQUESTs
- Added `deno.json` with `minimumDependencyAge: 0` so the Deno smoketest runner accepts reticulum-js releases younger than Deno's default 24-hour supply-chain hold (this repo routinely bumps reticulum-js right after publishing it; Node, the primary test runner, has no such policy)

### Fixed

- The peer-conn smoketest's Resource-transfer fixture is now scaled to the negotiated channel MDU instead of a hardcoded 2000 bytes, so it keeps exercising the Resource path under 0.10.0's MTU-discovery-upgraded links. The test suite opts out of inline stamp mining (process-wide transport statics) since a single stamped announce otherwise takes minutes of proof-of-work
## [0.5.0] - 2026-10-10

### Added

- Capability verdicts from the authorization phase (work document #3): `authorizeLink` may now resolve a `{ sync, write }` object instead of a boolean — `{ sync: true }` makes the peer read-only, so its inbound Doc updates are dropped while awareness still flows both ways and it keeps receiving our updates; `true` remains full sync+write. The capability is carried on the `PeerConn` and enforced where inbound payloads are applied
- Live-link teardown APIs (work document #3): `provider.dropPeer(peerId)` tears down a peer link by peer id, and `provider.revokePeer(remoteIdentityHash)` tears down every live link whose remote proved the given identity hash — so applications can enforce authorization changes (e.g. a grant revocation) against established links instead of waiting for them to drop. `Room` exposes the same two methods
- `maxResourceSize` provider/room option bounding the uncompressed size of inbound Resource transfers, applied from link establishment so peers held in the pre-authorization window cannot make us buffer advertisements we would never deliver
- A voluntary identify from an ungated initiator is now recorded: when no `linkPolicy`/`authorizeLink` is configured the responder still accepts the signed identify handshake and refreshes the `peers` event's `identities` map with the proven hash

### Changed

- `authorizeLink` verdicts are fail-closed: only `true` or an object granting at least one capability allows the link. Previously any truthy verdict — including an async authorizer that fell off the end of its body (implicit `undefined`) — granted full access

### Fixed

- Inbound link handshakes are now capped while in flight (`maxConns × 2`): links held in the identify / policy / authorization phases are not yet registered peers, so an ungranted flood could previously hold unbounded concurrent handshakes

## [0.4.1] - 2026-10-08

### Added

- Peer identity hashes on the `peers` event: each peer's truncated identity hash, proven during link establishment, now rides into peer registration (`PeerConn.remoteIdentityHash`) and out on the `peers` event as a third payload field `identities` (a map from peer id to the hash, or `null` when the peer never proved its identity). On the initiator side the hash comes from the announce or the dial's identity recall; on the responder side from the signed identify handshake — so it is `null` there when no `linkPolicy` / `authorizeLink` is configured. Unlike peer ids (hex link ids, fresh per link), identity hashes are stable across reconnects and are what applications should display

## [0.4.0] - 2026-10-05

### Added

- Direct peer dialing (work document #34): `dialHash(remoteHex, remoteIdentityHashHex?)` and `dialPeer(remoteIdentity)` on the provider open a link to a peer whose room destination hash or identity the application knows through its own channels, without waiting for announce-driven discovery. Both run the same policy → signed identify → authorization sequence as the announce-driven initiate (the initiator-side policy evaluates once the transport recalls or solicits the peer's proven identity; an unknown peer reports `false` without wedging future attempts). `roomDestinationHash(roomName, peerIdentityHashHex)` mirrors the room destination derivation so apps can compute a peer's hash from their own state. Dialing by hash without an already-recalled identity falls back to `Destination.recalled` (from `@reticulum/core` 0.9.6), which hydrates the identity from the transport's cache — or solicits it — and verifies it hashes to the dialed hash under our app name
- The `discovered` provider event now carries the peer's full public key: payload is `{ remoteHex, publicKeyHex }`, so apps can persist a peer cache from announces and dial directly on reconnect

- `discovered` provider event, fired whenever an announce for the room arrives from the mesh — before any glare or link-policy decision, so apps can narrate room propagation even when no link forms (payload: `{ remoteHex }`)
- `announced` provider event, fired each time the room's destination actually broadcasts an announce — the connect-time, early-burst and periodic re-announce cadences alike. Reporting hooks the `announced` event `@reticulum/core` 0.9.5 dispatches on the destination after the packet is handed to the interface layer, so narration reflects real broadcasts (announces dropped before broadcast do not fire it)
- `announce-failed` provider event, fired when an early-burst announce attempt throws before broadcast, carrying the failure reason — previously such rejections were swallowed silently

### Changed

- Updated `@reticulum/core` and `@reticulum/node` to `^0.9.6`, adding the destination `announced` event used for truthful announce narration (0.9.5) and the `Destination.recalled` dial-by-hash factory (0.9.6)

### Fixed

- Stale peer links: when a peer died without tearing its link down (crash, reload, killed worker), its announce was ignored because the room still considered the destination linked, leaving both sides unsynced until the Reticulum link timeout expired. An announce from a linked peer now checks whether a live (`ACTIVE`) link actually exists; if not, the stale connection is destroyed — with the usual `peers removed` bookkeeping — and a fresh link is initiated, so recovery takes one announce instead of minutes. A re-announce while the link is live remains a no-op
- Slow first discovery after connect: the immediate first announce races interface readiness at the relay (a just-connected WebSocket client is not yet a viable repeater path), and when it is dropped, discovery stalls for a full announce interval — compounded by the glare rule, where only the larger destination hash initiates and thus needs to receive the peer's announce. The room now repeats the announce 1 s, 4 s and 10 s after connect, so a dropped first announce costs seconds instead of a minute; the periodic cadence takes over after. Note that a refused link is re-attempted on each new announce, so refusals can now repeat within seconds rather than at the announce interval
- Publishing from CI: the `publish-npm` workflow job ran `npm publish` without installing dependencies, so the `prepublishOnly` type-generation step (`tsc`) failed because npx fetched the wrong `tsc` stub package instead of the local TypeScript. The job now runs `npm ci` first, and the `types` script invokes `tsc` directly from `node_modules` instead of through `npx`

## [0.3.0] - 2026-10-04

### Added

- Optional `authorizeLink` provider option: an application-defined authorization phase on every peer link, run after the identity is proven and before any room traffic flows. The authorizer receives the live link plus a `send`/`receive` exchange bound to the link's channel (reliable, ordered, inbound payloads queued), so it can run its own protocol — e.g. noflo-ui's Dacar on-link assertion exchange (noflo-ui work document #25 §6.2) — before Yjs sync starts. A `false` verdict, a throw, or exceeding `authorizeTimeoutMs` tears the link down and reports it via `refused`; anything the peer sent meanwhile is stashed and only delivered once the phase passes
- Refusals reported via the `refused` event now carry a `reason`: `"identify-timeout"`, `"link-policy"`, `"authorization"`, or `"authorization-timeout"`
- The package now ships generated TypeScript declarations: the `tsc` output (`dist/*.d.ts`, emitted by `npm run types`) is published alongside the source and referenced through the `types` and `exports` fields, so consumers typecheck against real declarations instead of `allowJs` inference of the JSDoc source. Declarations are emitted by `prepublishOnly` on publish

## [0.2.1] - 2026-10-03

### Fixed

- Link-setup race that dropped the peer's initial sync traffic: with a `linkPolicy` set, the initiator could send its `syncStep1` + awareness while the responder was still awaiting the identify handshake / policy decision, before `YjsSyncMessage` was registered on the channel. Those messages were dropped by the channel (`Unable to find constructor for Channel MSGTYPE 0x1`), notably losing the initiator's initial awareness state. The room now primes each link's channel (registers the message type and stashes early inbound payloads) as soon as the link exists, and flushes the stash when the `PeerConn` takes over
## [0.2.0] - 2026-10-03

### Added

- Optional `linkPolicy` provider option: an application-supplied callback that decides whether a peer link may carry room traffic, evaluated on both the initiator and responder sides once the remote identity is cryptographically proven (via the signed announce on the initiator side, via the signed `LINKIDENTIFY` handshake on the responder side)
- Optional `identifyTimeoutMs` provider option: how long the responder waits for the initiator's identify handshake before refusing the link (default 10 s)
- `refused` provider event, fired when a peer link was refused by the link policy, so apps can surface access requests ("peer X wants to join")
- Browser demo build (`tsdown.config.js`, `demo-src/`)

## [0.1.3] - 2026-09-21

## [0.1.2] - 2026-09-21

### Changed

- Updated `@reticulum/core` and `@reticulum/node` to `^0.8.2`

## [0.1.1] - 2026-08-04

### Changed

- Updated `@reticulum/core` and `@reticulum/node` to `^0.6.0`

### Added

- Release automation

## [0.1.0] - 2026-08-01

### Added

- Initial release: Reticulum network transport connector for Yjs
- Document and awareness synchronization between peers over Reticulum Links
- Compressed resource support via `@digitaldefiance/bzip2-wasm`
- Reconnection handling with automatic re-establishment and re-syncing of dropped Links
- Periodic re-announces to ensure destination discoverability
- Tests running on Node, Deno, and Bun
