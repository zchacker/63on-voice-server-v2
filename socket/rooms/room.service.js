const state = require('./room.state');
const validation = require('./room.validation');
const moderation = require('../moderation/moderation.service');
const laravel = require('../../services/laravel.service');
const policy = require('./room-policy/room-policy.service');
const camera = require('./room-camera.service');
const { errorMessage, roomAccessMessage } = require('../../services/error-messages');

function emitError(socket, event, result) {
    socket.emit(event, { code: result.code, message: result.message });
}

function rejectJoin(socket, result) {
    const roomId = socket.pendingRoomId || null;
    socket.pendingRoomId = null;
    socket.pendingCanonicalRoomId = null;
    socket.emit('joinRoomRejected', {
        roomId,
        userId: socket.authenticatedUserId || null,
        code: result.code,
        message: errorMessage(result.code, result.message)
    });
}

function joinRoom(io, socket, payload) {
    const attempt = (socket.roomJoinAttempt || 0) + 1;
    socket.roomJoinAttempt = attempt;
    const suspension = policy.getRoomSuspension(String(payload?.roomId ?? ''));
    if (suspension?.suspended) {
        socket.pendingRoomId = String(payload.roomId);
        rejectJoin(socket, {
            code: 'ROOM_SUSPENDED',
            message: 'This room is administratively suspended.'
        });
        return Promise.resolve();
    }

    const checked = validation.validateJoin(payload, socket.authenticatedUserId);
    socket.pendingRoomId = checked.roomId || null;
    if (!checked.valid) {
        rejectJoin(socket, checked);
        return Promise.resolve();
    }

    // sub الموثق هو مصدر الهوية؛ حقول user القادمة من الهاتف لا تدخل قرار الانضمام.
    const version = state.getOperationVersion();
    return completeJoin(io, socket, checked.roomId, attempt, version).catch((error) => {
        if (!isCurrentJoin(socket, attempt)) return;
        const result = error instanceof laravel.LaravelServiceError
            ? laravel.getPublicError(error)
            : { code: 'ROOM_JOIN_FAILED', message: 'The room could not be joined. Please try again.' };
        rejectJoin(socket, result);
    });
}

function isCurrentJoin(socket, attempt) {
    return socket.roomJoinAttempt === attempt && socket.connected !== false;
}

async function authorizeJoin(socket, requestedRoomId) {
    const result = await laravel.authorizeRoomJoin(
        requestedRoomId, socket.authenticatedUserId, socket.id
    );
    const checked = validation.validateJoinAuthorization(result, socket.authenticatedUserId);
    if (!checked.valid) {
        const error = new laravel.LaravelServiceError(checked.code, checked.message, 403);
        throw error;
    }
    return result;
}

// Authorize admission with Laravel; ordinary room actions use the admitted local snapshot.
async function completeJoin(io, socket, requestedRoomId, attempt, version) {
    let authorization = await authorizeJoin(socket, requestedRoomId);
    if (!isCurrentJoin(socket, attempt)) return;

    // قد يقبل Laravel الاسم أو ID؛ جميع الاتصالات والحالات تستخدم ID الموحد المعاد منه.
    const roomId = String(authorization.room.id);
    socket.pendingCanonicalRoomId = roomId;
    return state.runRoomOperation(roomId, async () => {
        if (!isCurrentJoin(socket, attempt)) return;
        // إن تغيّرت الغرفة أثناء طلب HTTP، نعيد التحقق داخل التسلسل قبل اعتماد الحالة.
        const reconciled = await moderation.reconcileRoom(roomId);
        if (reconciled || state.getRoomVersion(roomId) > version)
            authorization = await authorizeJoin(socket, requestedRoomId);
        if (!isCurrentJoin(socket, attempt)) return;
        if (String(authorization.room.id) !== roomId) {
            rejectJoin(socket, { code: 'ROOM_CHANGED', message: 'Room identity changed. Join again.' });
            return;
        }

        const userId = socket.authenticatedUserId;
        const identity = { user_id: userId };
        const moderationState = require('../moderation/moderation.state');
        if (moderationState.getCommandActorRole(roomId, userId) === 'temporary_moderator')
            identity.role = 'temporary_moderator';
        const roomPolicy = await policy.readPolicy(roomId, identity);
        if (!isCurrentJoin(socket, attempt)) return;
        policy.applyUpdate(io, roomId, roomPolicy.snapshot);
        if (!isCurrentJoin(socket, attempt)) return;
        const admissionError = policy.validateAdmission(roomId, roomPolicy.snapshot);
        if (admissionError) {
            throw new laravel.LaravelServiceError(admissionError, roomAccessMessage(admissionError), 403);
        }
        if (roomPolicy.permissions.entry_error) {
            throw new laravel.LaravelServiceError(roomPolicy.permissions.entry_error, roomAccessMessage(roomPolicy.permissions.entry_error), 403);
        }
        const user = {
            userId,
            name: authorization.user.name,
            avatar: authorization.user.avatar ?? authorization.user.img ?? null,
            socketId: socket.id
        };
        if (socket.roomId && socket.roomId !== roomId) leaveCurrentRoom(io, socket, 'room_changed');
        await socket.join(roomId);
        if (!isCurrentJoin(socket, attempt)) {
            // قد يبدأ طلب أحدث للغرفة نفسها؛ لا نسحب عضويته أثناء إلغاء الطلب القديم.
            if (socket.roomId !== roomId) socket.leave(roomId);
            return;
        }

        const latestAdmissionError = policy.validateAdmission(roomId, roomPolicy.snapshot);
        if (latestAdmissionError) {
            if (socket.roomId !== roomId) socket.leave(roomId);
            throw new laravel.LaravelServiceError(latestAdmissionError, roomAccessMessage(latestAdmissionError), 403);
        }

        socket.roomPolicy = roomPolicy;
        socket.roomId = roomId;
        socket.requestedRoomId = requestedRoomId;
        socket.liveKitRoomName = authorization.room.liveKitRoomName;
        socket.user = user;
        state.addRoomUser(roomId, socket.id, user);
        policy.syncJoinedParticipant(io, socket);
        socket.emit('roomCameraUpdated', camera.status(roomId));

        laravel.notifyRoomPresence(roomId, {
            event: 'joined',
            userId,
            connectionId: socket.id,
            eventVersion: state.nextPresenceEventVersion(socket)
        });
        io.to(roomId).emit('userList', state.getRoomUsers(roomId));
        io.to(roomId).emit('micUpdate', { ...(state.getMicSpots(roomId) || {}) });
        moderation.handleJoin(socket, roomId);
        socket.emit('messageLockUpdated', {
            roomId,
            locked: moderation.isMessagesLocked(roomId),
            normalUsersOnly: moderation.isMessagesLocked(roomId)
        });
        if (moderation.isMuted(roomId, userId)) socket.emit('micMuted', { roomId, userId });
        socket.pendingRoomId = null;
        socket.pendingCanonicalRoomId = null;
    });
}

// Reserve a seat from cached permissions without waiting on Laravel or the room queue.
function requestMic(io, socket, payload = {}) {
    if (!payload || typeof payload !== 'object') payload = {};
    const joined = validation.validateJoinedUser(socket);
    if (!joined.valid) return emitError(socket, 'micRequestRejected', joined);

    const checked = validation.validateMicSpot(payload.spotNumber);
    if (!checked.valid) return emitError(socket, 'micRequestRejected', checked);

    const data = policy.currentPolicy(socket.roomId, socket.authenticatedUserId);
    if (!data?.permissions.can_publish) {
        return emitError(socket, 'micRequestRejected', {
            code: data ? 'MIC_MUTED' : 'POLICY_UNAVAILABLE',
            message: 'Room policy does not allow microphone publishing.'
        });
    }

    const spots = state.getMicSpots(socket.roomId) || {};
    if (spots[payload.spotNumber]) {
        return emitError(socket, 'micRejected', { code: 'MIC_SPOT_TAKEN', message: 'تم أخذ المكان بالفعل' });
    }

    spots[payload.spotNumber] = socket.user;
    state.setMicSpots(socket.roomId, spots);
    socket.emit('takeMic', { spotNumber: payload.spotNumber });
    io.to(socket.roomId).emit('micUpdate', { ...spots });
}

function leaveMic(io, socket, payload = {}) {
    if (!payload || typeof payload !== 'object') payload = {};
    const joined = validation.validateJoinedUser(socket);
    if (!joined.valid) return emitError(socket, 'micLeaveRejected', joined);
    const checked = validation.validateMicSpot(payload.spotNumber);
    if (!checked.valid) return emitError(socket, 'micLeaveRejected', checked);
    const spots = state.getMicSpots(socket.roomId) || {};
    if (spots[payload.spotNumber]?.userId !== socket.user.userId) {
        return emitError(socket, 'micLeaveRejected', {
            code: 'MIC_SPOT_NOT_OWNED', message: 'You do not own this microphone spot.'
        });
    }
    delete spots[payload.spotNumber];
    socket.emit('leaveMic', { spotNumber: payload.spotNumber });
    io.to(socket.roomId).emit('micUpdate', { ...spots });
}

// Preserve the legacy audio event while enforcing the same cached publishing permission.
function audioData(io, socket, data) {
    const joined = validation.validateJoinedUser(socket);
    if (!joined.valid) return emitError(socket, 'audioDataRejected', joined);

    if (!policy.currentPolicy(socket.roomId, socket.authenticatedUserId)?.permissions.can_publish) {
        return emitError(socket, 'audioDataRejected', { code: 'MIC_MUTED', message: 'Microphone publishing is disabled.' });
    }

    socket.to(socket.roomId).emit('audioData', { userId: socket.user.userId, audio: data });
}

function leaveCurrentRoom(io, socket, leaveReason = 'left') {
    const roomId = socket.roomId;
    const userId = socket.user?.userId;
    const liveKitRoomName = socket.liveKitRoomName;
    if (!roomId) return;

    const micChanged = state.clearUserMic(roomId, userId);
    state.removeRoomUser(roomId, socket.id);
    socket.leave(roomId);
    socket.roomId = null;
    socket.requestedRoomId = null;
    socket.liveKitRoomName = null;
    socket.user = null;
    moderation.handleLeave(io, socket, roomId, userId, liveKitRoomName);
    policy.releaseConnection(roomId, userId, socket.id);
    io.to(roomId).emit('userList', state.getRoomUsers(roomId));
    if (micChanged) io.to(roomId).emit('micUpdate', { ...(state.getMicSpots(roomId) || {}) });
    state.clearRoomState(roomId);
    laravel.notifyRoomPresence(roomId, {
        event: 'left',
        leaveReason: leaveReason === 'room_changed' ? 'left' : leaveReason,
        userId,
        connectionId: socket.id,
        eventVersion: state.nextPresenceEventVersion(socket)
    });
}

function broadcastRoomUpdated(io, roomId, fields) {
    io.to(roomId).emit('roomUpdated', { roomId, ...fields });
}

function leaveRoom(io, socket, leaveReason = 'left') {
    socket.roomJoinAttempt = (socket.roomJoinAttempt || 0) + 1;
    socket.pendingRoomId = null;
    socket.pendingCanonicalRoomId = null;
    leaveCurrentRoom(io, socket, leaveReason);
}

module.exports = { joinRoom, requestMic, leaveMic, audioData, leaveRoom, broadcastRoomUpdated };
