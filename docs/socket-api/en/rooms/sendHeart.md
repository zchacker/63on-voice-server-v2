# sendHeart

Emit `sendHeart` once per tap after joining. The server counts one heart per event in your current room, with no per-user limit.

Call `socket.emit("sendHeart")`. Listen for `roomStarsUpdated` with `{ roomId, stars }` to replace the displayed total after Laravel confirms it. A socket outside the room receives `heartRejected` with `{ code: "NOT_IN_ROOM", message }`.

Source: `socket/rooms/room.events.js`, `socket/rooms/room-hearts/room-hearts.service.js`.
