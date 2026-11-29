const laravel = require('../../../services/laravel.service');
const state = require('./room-hearts.state');
const { validateHeart } = require('./room-hearts.validation');

const FLUSH_INTERVAL_MS = 3000;

function sendHeart(io, socket) {
    const { valid, roomId, code, message } = validateHeart(socket);
    if (!valid) {
        socket.emit('heartRejected', { code, message });
        return;
    }

    if (state.addHeart(roomId)) scheduleFlush(io, roomId);
}

function scheduleFlush(io, roomId) {
    setTimeout(() => flushRoom(io, roomId), FLUSH_INTERVAL_MS).unref();
}

async function flushRoom(io, roomId) {
    const batch = state.nextBatch(roomId);
    let result;
    try {
        result = await laravel.saveRoomHearts(roomId, batch);
    } catch (error) {
        const { status, code } = error;
        if (status >= 500 || status === 408 || status === 429
            || (code === 'INVALID_LARAVEL_RESPONSE' && status >= 200 && status < 300)) {
            scheduleFlush(io, roomId);
            return;
        }
        console.error('Laravel room hearts batch rejected.', { roomId, ...batch, code, status });
    }

    const hasPending = state.finishBatch(roomId);
    if (hasPending) scheduleFlush(io, roomId);
    if (result) io.to(roomId).emit('roomStarsUpdated', { roomId, stars: result.stars });
}

module.exports = { sendHeart };
