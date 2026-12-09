# AI project context

Verified: 2026-11-19. Project root: /Users/hiramdiazdiaz/Documents/63on-voice-server-v2.
Read this file before inspecting source. Search symbols and open only files related to the task. Do not scan node_modules.

## Owner-defined module architecture
In each socket/<module>/ folder:
- *.events.js registers Socket.IO events and delegates.
- *.service.js executes the event use case and sends its responses/broadcasts.
- *.state.js owns and stores that module's data.
- *.validation.js checks payload correctness, permissions, membership, ownership, and state-dependent eligibility.
Required flow: event -> service -> validation -> state mutation -> response. Services must enforce validation. Validation does not mutate state or emit events. Keep functions focused and avoid unnecessary layers. The owner permits Socket.IO responses from services.
Use the clean-code and clean-architecture skills for relevant work.

## Runtime
Node.js CommonJS and Socket.IO 4. npm start runs node server.js on PORT or 3000. server.js loads the project .env using Node's built-in loader when available. Express serves an authenticated internal Laravel-to-Node room-update route; the LiveKit Server SDK handles participant moderation. npm test runs focused Node integration regression tests with mocked Laravel/LiveKit; no production credentials are used.
The server permits all CORS origins. socket/index.js installs JWT verification and registers room, chat, gift, user and moderation handlers.
demo/ is legacy reference only. services/laravel.service.js is the internal Laravel HTTP adapter.

## Module map
- socket/auth/socket.auth.js: verifies HS256 JWT handshake.auth.token, including sub, exp, iss, aud, and optional nbf.
- socket/auth/auth.events.js, auth.service.js, auth.validation.js, auth.state.js: refreshSocketSession accepts a newer valid JWT for the same active user, replaces the expiry timer, and preserves room/mic/temporary-role state. Emits socketSessionRefreshed {userId, expiresAt, expiresIn} or socketSessionRefreshRejected {code, message}. Packet checks read the latest authenticatedClaims. Frontend requests a Laravel token about 60 seconds before expiry, updates socket.auth for future handshakes, and sends the refresh event on the active connection. Expired sessions still disconnect and require a fresh handshake and join.
- socket/rooms/: join authorization with Laravel, room membership and microphone seat allocation. Voice media is handled separately by LiveKit.
- socket/rooms/room-hearts/room-hearts.*: sendHeart adds one heart for the joined canonical numeric room. Node groups process-local counts every three seconds, serializes batches of up to 10,000 per room, and reuses the UUID and count after transient failures. The Laravel /hearts endpoint shares the /presence service token. roomStarsUpdated publishes the saved Laravel total.
- socket/rooms/room.state.js: liveRooms maps roomId -> Map(socketId,user); micSpots maps roomId -> spot-number object. These remain process-local.
- socket/users/: explicit leaveRoom and disconnect cleanup.
- socket/chat/: sendMessage with normal-user chat-lock enforcement.
- socket/gifts/: sendGift room broadcast; no payment validation.
- socket/moderation/: moderation events/use cases, validation and local mirror of persistent roles/mutes; effective ban facts are cached only in room-policy.state.js from Laravel snapshots.
- services/laravel.service.js: internal POST requests to Laravel join authorization, moderation commands, and the two-phase audit-events route. When the audit route is unavailable, durable actions fall back to Laravel's command route. It reads server environment variables only and never logs secrets.
- services/livekit.service.js: LiveKit Server SDK adapter for targeted permission updates and removal of every listed room participant; hidden identities are not filtered. API credentials are server-only.
- services/internal-http.service.js: authenticated Laravel-to-Node room metadata update endpoint; only validated public room fields are broadcast.

## Authentication and Laravel integration

Before opening its listener, Node persists the next presence generation and calls Laravel's `POST /api/internal/socket/v1/presence/reset` with the presence service token. Node retries transient failures with the same payload and requires HTTP 200 to start. Each room presence request carries the accepted `serverId` and `generation`. Set a stable, unique `SOCKET_SERVER_ID` per server (default `default`) and keep the generation directory across deploys using `SOCKET_PRESENCE_STATE_DIR` when the project directory is ephemeral.
Laravel issues the short-lived JWT through POST /api/socket/session after Sanctum authentication. Sanctum credentials are not accepted directly as Socket JWTs.
Node validates JWT HS256 signature using SOCKET_JWT_SECRET and checks typ=JWT, sub, exp, iss, aud, and optional nbf. Issuer/audience defaults are 63on-backend and 63on-socket; configure SOCKET_JWT_ISSUER and SOCKET_JWT_AUDIENCE in Node when Laravel overrides them.
Room joins require a verified JWT and a successful POST to Laravel /api/internal/socket/v1/rooms/{roomId}/authorize-join. Laravel supplies the trusted profile, persistent role, ban decision, mic mute, message-lock state, and `room.liveKitRoomName` equal to `rooms.username`; `room.id` remains the canonical Laravel ID used for Socket presence. Node requires these fields and a matching `user.id`/JWT `sub`. Node ignores client-supplied identity/profile/role fields and will not join if Laravel is unavailable or denies access.
SOCKET_JWT_SECRET and SOCKET_INTERNAL_SERVICE_TOKEN must each be at least 32 random characters, different from each other, and match Laravel's values. SOCKET_LARAVEL_API_BASE_URL is the Laravel origin without /api. The internal service token authenticates Node-to-Laravel and Laravel-to-Node calls; never expose either secret to a frontend.

## Moderation and state ownership
Laravel is the durable source of truth for bans, fixed moderator roles, mic mutes and message locks. Node sends ban, unban, promote_fixed, demote_fixed, mute_mic, unmute_mic, lock_messages and unlock_messages commands with UUID requestId before changing its local mirror or broadcasting success. Laravel returns the saved state and records success/business rejection in the command table. Node also records each moderation attempt through Laravel's `/api/internal/socket/v1/moderation/audit-events` started/completed contract. The audit table has its own unique requestId so audit writes do not collide with command idempotency.
`GET /api/rooms/{roomId}/moderation-events` merges command and audit records and includes live-only `removeUser` and `promoteTemporaryModerator` events. Temporary roles end when the target's last active room socket leaves. Live room membership, mic spots and temporary roles are process-local. Node reports joined/left room connections to Laravel; Laravel's database `rooms.online_count` is the source of truth for room-list counts. The presence endpoint is documented in LARAVEL_ROOM_PRESENCE_REQUEST.md. No Redis presence service or client-facing Socket count subscription is used. Ban state is not mirrored in a Node map; Laravel remains its source of truth.
Room metadata update ingress is implemented in Node, but Laravel does not yet call it after PATCH /api/rooms/{roomId}; roomUpdated therefore needs a Laravel post-commit callback contract before it is end-to-end.
Room roles sent to the frontend are owner, root, fixed, temporary, or normal. Laravel saved-command authorization remains authoritative; SOCKET_ROOT_MODERATOR_IDS does not bypass its database role rules.
Keep docs/socket-api/en and docs/socket-api/ar synchronized with the Socket event contract. FRONTEND_SOCKET_API.md and FRONTEND_SOCKET_API.en.md are entrypoints.

## Project skills
Fourteen skills are installed in .agents/skills and ~/.codex/skills. Load only the relevant SKILL.md and its required mini guide.


## Join and concurrency guarantees
Client calls POST /api/socket/session with Sanctum, sends socket_token in handshake.auth.token, then emits joinRoom {roomId}. roomId accepts a nonempty string or positive safe integer; Node normalizes all membership/state to String(authorization.room.id). Client profile/role fields are ignored.
socket/rooms/room.state.js owns a shared per-room operation queue and versions. Join snapshots are reauthorized if a room operation completed during their HTTP request. Moderation uses the same queue. Keep both paths synchronized.
Saved commands retry transient failures up to three times with the identical UUID and payload. An unresolved outcome is retained in moderation.state.js; current members are removed and future entry must reconcile that UUID before fresh authorization. Never treat a timeout as proof that Laravel rolled back.
Capture actor identity before network awaits: confirmed persistent changes must still apply if the initiating socket leaves.


## Voice architecture (owner clarification)
Audio uses the existing LiveKit server livekit.63on.com (secure SDK URL wss://livekit.63on.com). Laravel POST /api/room/join issues the separate LiveKit token in data.token using Sanctum auth. POST /api/socket/session issues socket_token for Node identity only.
Node requestMic/leaveMic manage seats and emit events; frontend uses LiveKit SDK to publish/unpublish. audioData/audioDataRejected remain registered legacy handlers but the current application does not use them. Do not recommend Socket.IO audio streaming in frontend guides.
Current Laravel join_room uses room_id verbatim as LiveKit room name and tests owner against rooms.username: use room.username for LiveKit and room.id for Node, preserving their mapping. Laravel's internal authorize-join response exposes trusted room.liveKitRoomName=room.username for server moderation.
After Laravel returns the trusted room name, Node removes active LiveKit participants on banUser/removeUser using the LiveKit Server SDK. The current Laravel controller rejects POST /api/room/join with USER_BANNED before issuing a token. Mic mute remains governed by its separate current enforcement boundary. Node still needs Laravel's authorize-join response to include the trusted LiveKit room name before Socket members can join and be moderated in LiveKit.
Node accepts authenticated room update notifications at `/internal/socket/v1/rooms/{roomId}/updates`, but Laravel does not yet call this route after PATCH /api/rooms/{roomId}; roomUpdated is not end-to-end yet.
Authoritative bilingual media guides: docs/socket-api/en/livekit.md and docs/socket-api/ar/livekit.md.

## Room controls: event-driven local policy — 2026-11-15

Registered admission still calls authorize-join and /policy; /policy now includes a consistent versioned data.snapshot containing room settings, messages_locked and persistent user facts/deadlines. Socket token refresh/expiry is unchanged. No anonymous admission or automatic single-device policy was added.

Node caches room settings once and per-user facts in room-policy.state.js. Ordinary message and microphone checks use local memory, bypassing the asynchronous room queue and Laravel HTTP. Chat validates locks/mutes, Unicode length, conventional links and slow mode; reservations are shared across sockets of a user in this one process and retained until expiry. No periodic participant scan exists. Existing visitors remain admitted when members_only changes. Temporary mute expiry updates only its user from local facts; disconnected bans need no unban timer. Bans notify before Socket disconnect and record presence. The required room snapshot also carries top-level `suspended`; `ROOM_SUSPENDED` denies every role, cancels pending joins, leaves all room sockets with Laravel presence transitions, and queues a LiveKit room-wide removal.

Laravel saves versioned room_policy_events inside the mutation transaction and sends the snapshot after commit. The authenticated policy-refresh route applies local state synchronously and acknowledges HTTP 200 with the same version; this does not confirm LiveKit completion. Decimal versions are compared as BigInt. Room revision watermarks survive the last Socket departure during one Node process, so duplicate/stale suspension events do not repeat the purge or restore access. Laravel scheduler runs socket:deliver-room-policy to retry pending events only. Configure SOCKET_NODE_BASE_URL and apply the new 000006 outbox migration before deployment. Saved moderation responses include the same policy event; there is no after-command per-participant HTTP refresh.

LiveKit permission changes are coalesced per participant with at most eight concurrent operations and retry timers, outside room message/command queues. Suspension uses `listParticipants` and attempts removal for every returned identity, including hidden `admin-listen:{uuid}` and LiveKit-only participants; this emits no Socket user/presence/visit event for those identities. Room sweeps and retry state are in memory; a Node restart loses pending work. New LiveKit tokens last 600 seconds, but older tokens are not revoked and can rejoin unless the deployed LiveKit admission path blocks them. The Node repository pins SDK 2.19.2 but does not identify the deployed LiveKit Server version or prove hidden participants appear in its list. Do not enable `LIVEKIT_ADMIN_LISTENING_VERIFIED` until the actual server build, hidden participant behavior, token expiry and real LiveKit tests are verified. Room ownership/shared state and event fanout are required before multi-process deployment; no million-user capacity guarantee is made. See the bilingual docs/socket-api/*/room-controls.md guides for the exact payload, scheduler setup and rollout boundaries.

Staff message exemptions: owner/fixed/verified temporary moderators bypass room-specific message length as well as slow mode, group message restrictions and visitor link filtering; the global 10,000 Unicode code-point input cap remains.

## Camera reservations

One process-local camera reservation per canonical room binds the authenticated user and Socket connection. `requestCamera` uses cached `settings.camera_allowed` (missing means disabled) and the existing publish eligibility, reserves before any LiveKit work, and acknowledges after the shared per-participant media queue grants `TrackSource.CAMERA`. `leaveCamera` takes the ACK's `reservationId`. Joined sockets receive `roomCameraUpdated {roomId,publisherUserId}`; the reservation stays visible during revocation and clears only after LiveKit confirms the permission and camera track are gone or the participant is absent. Departure/kick, ineligibility, policy disablement, and no track at the 15-second deadline trigger the same release. Revocation failures retry through the media queue. Before a new grant, LiveKit peers are checked for existing camera rights or tracks, including ones left behind by a Node restart.

Laravel supplies the effective camera setting (room override or global default) and saves dashboard changes to the existing policy outbox. Registered and guest LiveKit tokens start with microphone-only publishing sources where audio is permitted. Apply single-process room routing and drain legacy camera-enabled LiveKit sessions/tokens before enabling the feature. See the bilingual LiveKit guides for the Socket contract.
