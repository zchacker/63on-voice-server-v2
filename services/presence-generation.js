const { createHash } = require('node:crypto');
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const path = require('node:path');

async function nextPresenceGeneration() {
    const serverId = process.env.SOCKET_SERVER_ID?.trim() || 'default';
    const directory = process.env.SOCKET_PRESENCE_STATE_DIR || path.join(__dirname, '..', '.presence');
    const filename = createHash('sha256').update(serverId).digest('hex');
    const file = path.join(directory, filename);
    const previous = await readFile(file, 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '0';
        throw error;
    });
    const generation = Number(previous) + 1;
    if (!/^(0|[1-9]\d*)$/.test(previous) || !Number.isSafeInteger(generation)) {
        throw Object.assign(new Error('Invalid persisted presence generation.'), {
            code: 'INVALID_PRESENCE_GENERATION'
        });
    }

    await mkdir(directory, { recursive: true });
    await writeFile(file + '.tmp', String(generation), { flush: true });
    await rename(file + '.tmp', file);
    return { serverId, generation };
}

module.exports = { nextPresenceGeneration };
