const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { notifyRoomPresence } = require('../services/laravel.service');
const { nextPresenceGeneration } = require('../services/presence-generation');

test('startup waits for presence reset and reports events with the persisted generation', { timeout: 5000 }, async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'socket-presence-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const token = 'internal-test-token-'.repeat(2);
    Object.assign(process.env, {
        SOCKET_PRESENCE_STATE_DIR: directory,
        SOCKET_SERVER_ID: '',
        SOCKET_INTERNAL_SERVICE_TOKEN: token,
        SOCKET_JWT_SECRET: 'jwt-test-secret-value-'.repeat(2),
        SOCKET_LARAVEL_API_BASE_URL: 'http://localhost',
        SOCKET_LARAVEL_REQUEST_TIMEOUT_MS: '1000'
    });

    const requests = [];
    let listening;
    const started = new Promise((resolve) => { listening = resolve; });
    const listen = t.mock.method(http.Server.prototype, 'listen', () => listening());
    t.mock.method(global, 'fetch', async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push({ path: url.pathname, body, authorization: options.headers.Authorization });
        if (url.pathname.endsWith('/presence/reset')) {
            assert.equal(listen.mock.callCount(), 0);
            return requests.length === 1
                ? new Response('{}', { status: 503 })
                : new Response('', { status: 200 });
        }
        return Response.json({ ...body, success: true, roomId: '10', applied: true, onlineCount: 1 });
    });

    require('../server');
    await started;
    const identity = { serverId: 'default', generation: 1 };
    const reset = {
        path: '/api/internal/socket/v1/presence/reset',
        body: identity,
        authorization: 'Bearer ' + token
    };
    assert.deepEqual(requests, [reset, reset]);

    const event = { event: 'joined', userId: '42', connectionId: 'new-socket', eventVersion: 1 };
    assert.equal(await notifyRoomPresence('10', event), true);
    assert.deepEqual(requests.at(-1), {
        path: '/api/internal/socket/v1/rooms/10/presence',
        body: { ...identity, ...event },
        authorization: 'Bearer ' + token
    });
    assert.deepEqual(await nextPresenceGeneration(), { serverId: 'default', generation: 2 });
});
