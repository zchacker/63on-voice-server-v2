const { installSocketAuth } = require('./auth/socket.auth');
const authEvents = require('./auth/auth.events');
const roomEvents = require('./rooms/room.events');
const chatEvents = require('./chat/chat.events');
const giftEvents = require('./gifts/gift.events');
const userEvents = require('./users/user.events');
const moderationEvents = require('./moderation/moderation.events');

module.exports = (io) => {
    installSocketAuth(io);
    io.engine?.once('close', () => require('./rooms/room-policy/room-policy.state').clearTimers());
    io.on('connection', (socket) => {
        console.log('New connection');
        authEvents(io, socket);
        roomEvents(io, socket);
        chatEvents(io, socket);
        giftEvents(io, socket);
        userEvents(io, socket);
        moderationEvents(io, socket);
    });
};
