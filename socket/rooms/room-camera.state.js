const { randomUUID } = require('node:crypto');

// shortcut: reservations are process-local, add shared atomic ownership before distributing a room.
const reservations = new Map();

function reserve({ roomId, userId, socketId, roomName, io }) {
    const reservation = { id: randomUUID(), roomId, userId, socketId, roomName, io };
    reservation.grant = new Promise((resolve) => { reservation.resolveGrant = resolve; });
    reservations.set(roomId, reservation);
    return reservation;
}

function get(roomId) { return reservations.get(roomId); }

function clear(reservation) {
    if (get(reservation.roomId) !== reservation) return false;
    clearTimeout(reservation.timer);
    return reservations.delete(reservation.roomId);
}

module.exports = { reserve, get, clear };
