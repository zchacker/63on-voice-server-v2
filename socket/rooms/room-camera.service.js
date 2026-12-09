const state = require('./room-camera.state');
const validation = require('./room-camera.validation');

const START_TIMEOUT_MS = 15000;
const failure = (code) => ({ ok: false, code });

function status(roomId) {
    return { roomId, publisherUserId: state.get(roomId)?.userId ?? null };
}

function broadcast(reservation) {
    reservation.io.to(reservation.roomId).emit('roomCameraUpdated', status(reservation.roomId));
}

function queue(reservation) {
    require('./room-policy/room-policy.service').queueCameraSync(reservation);
}

function requestCamera(io, socket) {
    if (!validation.validateConnection(socket)) return failure('CAMERA_NOT_ALLOWED');
    const { roomId, authenticatedUserId: userId } = socket;
    const policy = require('./room-policy/room-policy.service').currentPolicy(roomId, userId);
    const code = validation.eligibility(policy);
    if (code) return failure(code);

    const existing = state.get(roomId);
    if (existing) {
        if (!validation.owns(existing, socket)) return failure('CAMERA_BUSY');
        return existing.revoking ? failure('CAMERA_UPDATE_FAILED') : existing.grant;
    }

    const reservation = state.reserve({ roomId, userId, socketId: socket.id, roomName: socket.liveKitRoomName, io });
    broadcast(reservation);
    queue(reservation);
    return reservation.grant;
}

function beginRevocation(reservation) {
    if (reservation.revoking || state.get(reservation.roomId) !== reservation) return;
    reservation.revoking = new Promise((resolve) => { reservation.resolveRevoke = resolve; });
    clearTimeout(reservation.timer);
    reservation.resolveGrant(failure('CAMERA_UPDATE_FAILED'));
    queue(reservation);
}

function leaveCamera(socket, reservationId) {
    if (!validation.validateConnection(socket)) return failure('CAMERA_NOT_ALLOWED');
    const reservation = state.get(socket.roomId);
    if (!reservation) return { ok: true };
    if (!validation.owns(reservation, socket) || reservation.id !== reservationId)
        return failure('CAMERA_NOT_ALLOWED');
    beginRevocation(reservation);
    return reservation.revoking;
}

function detach(roomId, userId, socketId) {
    const reservation = state.get(roomId);
    if (reservation?.userId === userId && reservation.socketId === socketId) beginRevocation(reservation);
}

function refresh(roomId, userId, policy) {
    const reservation = state.get(roomId);
    if (reservation?.userId === userId && validation.eligibility(policy)) beginRevocation(reservation);
}

// Called from the participant media queue, which serializes camera and microphone changes.
function mediaChange(roomId, userId) {
    const reservation = state.get(roomId);
    if (!reservation || reservation.userId !== userId) return null;
    return { reservation, grant: !reservation.revoking, checkStarted: reservation.checkStarted === true };
}

function mediaApplied(change, result) {
    const { reservation } = change;
    if (!change.grant || result?.found === false) {
        reservation.resolveGrant(failure('CAMERA_UPDATE_FAILED'));
        reservation.resolveRevoke?.({ ok: true });
        if (state.clear(reservation)) broadcast(reservation);
        return;
    }
    if (reservation.revoking) return;

    if (change.checkStarted && !result?.cameraPublished) {
        beginRevocation(reservation);
        return;
    }
    if (change.checkStarted) reservation.checkStarted = false;
    if (reservation.granted) return;

    reservation.granted = true;
    reservation.resolveGrant({ ok: true, ...status(reservation.roomId), reservationId: reservation.id });
    reservation.timer = setTimeout(() => {
        reservation.checkStarted = true;
        queue(reservation);
    }, START_TIMEOUT_MS);
    reservation.timer.unref();
}

function mediaFailed({ reservation }) {
    if (!reservation.revoking) beginRevocation(reservation);
    reservation.resolveRevoke(failure('CAMERA_UPDATE_FAILED'));
}

module.exports = { status, requestCamera, leaveCamera, detach, refresh, mediaChange, mediaApplied, mediaFailed };
