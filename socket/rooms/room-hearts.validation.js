function validateHeart(socket) {
    const { roomId, authenticatedUserId, user } = socket;
    if (!socket.connected || !authenticatedUserId || user?.userId !== authenticatedUserId
        || typeof roomId !== 'string' || !/^[1-9][0-9]*$/.test(roomId)
        || !socket.rooms.has(roomId)) {
        return { valid: false, code: 'NOT_IN_ROOM', message: 'Join a room before sending a heart.' };
    }
    return { valid: true, roomId };
}

module.exports = { validateHeart };
