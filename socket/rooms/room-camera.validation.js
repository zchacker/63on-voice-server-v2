const { validateJoinedUser } = require('./room.validation');
const roomState = require('./room.state');

function validateConnection(socket) {
    return socket.connected !== false && validateJoinedUser(socket).valid
        && roomState.getRoomUsers(socket.roomId).some((user) => user.socketId === socket.id
            && user.userId === socket.authenticatedUserId);
}

function eligibility(policy) {
    if (!policy || policy.permissions.entry_error) return 'CAMERA_NOT_ALLOWED';
    if (policy.settings.camera_allowed !== true) return 'CAMERA_DISABLED';
    if (!policy.permissions.can_publish) return 'CAMERA_NOT_ALLOWED';
    return null;
}

function owns(reservation, socket) {
    return reservation?.socketId === socket.id && reservation.userId === socket.authenticatedUserId;
}

module.exports = { validateConnection, eligibility, owns };
