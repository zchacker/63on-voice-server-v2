const { randomUUID } = require('node:crypto');

const MAX_BATCH_COUNT = 10_000;
// shortcut: queued hearts are process-local, use a durable queue if they must survive restarts.
const rooms = new Map();

function addHeart(roomId) {
    const room = rooms.get(roomId);
    if (room) {
        room.pending++;
        return false;
    }
    rooms.set(roomId, { pending: 1, batch: null });
    return true;
}

function nextBatch(roomId) {
    const room = rooms.get(roomId);
    if (!room.batch) {
        const count = Math.min(room.pending, MAX_BATCH_COUNT);
        room.batch = { batchId: randomUUID(), count };
        room.pending -= count;
    }
    return room.batch;
}

function finishBatch(roomId) {
    const room = rooms.get(roomId);
    room.batch = null;
    if (room.pending > 0) return true;
    rooms.delete(roomId);
    return false;
}

module.exports = { addHeart, nextBatch, finishBatch };
