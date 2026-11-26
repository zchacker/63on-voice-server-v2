const test = require('node:test');
const assert = require('node:assert/strict');
const registerRoomEvents = require('../socket/rooms/room.events');

test('room hearts aggregate every tap, split large batches and retry without double counting', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const token = 'test-service-token-'.repeat(3);
    const env = { ...process.env };
    t.after(() => { process.env = env; });
    process.env.SOCKET_LARAVEL_API_BASE_URL = 'http://localhost';
    process.env.SOCKET_INTERNAL_SERVICE_TOKEN = token;
    process.env.SOCKET_JWT_SECRET = 'test-jwt-secret-'.repeat(3);

    const calls = [];
    const saved = new Set();
    let stars = 300;
    let failConnection;
    t.mock.method(global, 'fetch', async (url, options) => {
        const batch = JSON.parse(options.body);
        calls.push({ url: url.pathname, method: options.method, headers: options.headers, batch });

        if (calls.length === 2) return new Response('Service unavailable', { status: 503 });

        const applied = !saved.has(batch.batchId);
        if (applied) {
            saved.add(batch.batchId);
            stars += batch.count;
        }
        if (calls.length === 1) {
            return new Promise((_resolve, reject) => { failConnection = reject; });
        }
        return Response.json({ applied, stars });
    });

    const broadcasts = [];
    const io = {
        to: (roomId) => ({ emit: (event, payload) => broadcasts.push({ roomId, event, payload }) })
    };
    const rejections = [];
    function connect(userId, rooms) {
        const handlers = new Map();
        registerRoomEvents(io, {
            authenticatedUserId: userId,
            user: { userId },
            connected: true,
            requestedRoomId: 'room-alias',
            roomId: '42',
            rooms: new Set(rooms),
            on: (event, handler) => handlers.set(event, handler),
            emit: (event, payload) => rejections.push({ event, code: payload.code })
        });
        return handlers.get('sendHeart');
    }

    const first = connect('1', ['42']);
    const second = connect('2', ['42']);
    const outsider = connect('3', []);
    for (let tap = 0; tap < 9999; tap++) first();
    second({ roomId: '99', count: 700 });
    second();
    outsider();
    assert.deepEqual(rejections, [{ event: 'heartRejected', code: 'NOT_IN_ROOM' }]);

    const settle = () => new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(2999);
    assert.equal(calls.length, 0);
    t.mock.timers.tick(1);
    const original = calls[0];
    assert.equal(original.url, '/api/internal/socket/v1/rooms/42/hearts');
    assert.equal(original.method, 'POST');
    assert.deepEqual(original.headers, {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
    });
    assert.equal(original.batch.count, 10000);
    assert.match(original.batch.batchId, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);

    first();
    t.mock.timers.tick(3000);
    assert.equal(calls.length, 1);
    failConnection(new TypeError('Connection closed after saving'));
    await settle();

    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual(calls[1], original);
    assert.deepEqual(broadcasts, []);

    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual(calls[2], original);
    assert.deepEqual(broadcasts, [{
        roomId: '42', event: 'roomStarsUpdated', payload: { roomId: '42', stars: 10300 }
    }]);

    t.mock.timers.tick(3000);
    await settle();
    assert.equal(calls.length, 4);
    assert.equal(calls[3].batch.count, 2);
    assert.notEqual(calls[3].batch.batchId, original.batch.batchId);
    assert.deepEqual(broadcasts[1].payload, { roomId: '42', stars: 10302 });

    t.mock.timers.tick(3000);
    assert.equal(calls.length, 4);
});
