# sendHeart

أرسل `sendHeart` مرة لكل ضغطة بعد الانضمام. يحسب الخادم قلبًا واحدًا لكل حدث في غرفتك الحالية بلا حد فردي.

استخدم `socket.emit("sendHeart")`. استمع إلى `roomStarsUpdated` مع `{ roomId, stars }` لتحديث الإجمالي المعروض بعد تأكيد Laravel. يتلقى الاتصال خارج الغرفة `heartRejected` مع `{ code: "NOT_IN_ROOM", message }`.

Source: `socket/rooms/room.events.js`, `socket/rooms/room-hearts/room-hearts.service.js`.
