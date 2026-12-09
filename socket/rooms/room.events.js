const roomHearts = require('./room-hearts/room-hearts.service');
const roomService = require('./room.service');
const camera = require('./room-camera.service');

module.exports = (io, socket) => {
    socket.on('sendHeart', () => roomHearts.sendHeart(io, socket));
    socket.on('joinRoom', (data) => roomService.joinRoom(io, socket, data));
    socket.on('requestMic', (data) => roomService.requestMic(io, socket, data));
    socket.on('leaveMic', (data) => roomService.leaveMic(io, socket, data));
    socket.on('requestCamera', async (payload, ack) => {
        if (typeof payload === 'function') ack = payload;
        if (typeof ack === 'function') ack(await camera.requestCamera(io, socket));
    });
    socket.on('leaveCamera', async (payload, ack) => {
        if (typeof ack === 'function') ack(await camera.leaveCamera(socket, payload?.reservationId));
    });
    socket.on('audioData', (data) => roomService.audioData(io, socket, data));
};
