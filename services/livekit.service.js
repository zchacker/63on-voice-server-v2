let cachedConfiguration;
let cachedClient;

function getConfiguration() {
    const hostValue = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const secret = process.env.LIVEKIT_API_SECRET;
    if (!hostValue || !apiKey || !secret) {
        const error = new Error('LiveKit server credentials are not configured.');
        error.code = 'LIVEKIT_CONFIGURATION_MISSING';
        throw error;
    }

    let host;
    try {
        host = new URL(hostValue);
    } catch {
        const error = new Error('LIVEKIT_URL must be an absolute HTTPS or WSS URL.');
        error.code = 'LIVEKIT_CONFIGURATION_INVALID';
        throw error;
    }
    if (!['https:', 'wss:'].includes(host.protocol)
        || host.pathname !== '/'
        || host.username || host.password || host.search || host.hash) {
        const error = new Error('LIVEKIT_URL must be an HTTPS or WSS origin without a path or credentials.');
        error.code = 'LIVEKIT_CONFIGURATION_INVALID';
        throw error;
    }

    // The server SDK calls LiveKit's HTTPS management API, even when clients use WSS.
    const origin = new URL(host.origin);
    if (origin.protocol === 'wss:') origin.protocol = 'https:';
    return { host: origin.origin, apiKey, secret };
}

function getClient() {
    const config = getConfiguration();
    if (!cachedClient || !cachedConfiguration
        || cachedConfiguration.host !== config.host
        || cachedConfiguration.apiKey !== config.apiKey
        || cachedConfiguration.secret !== config.secret) {
        const { RoomServiceClient } = require('livekit-server-sdk');
        cachedClient = new RoomServiceClient(config.host, config.apiKey, config.secret);
        cachedConfiguration = config;
    }
    return cachedClient;
}

// Remove one identity directly; an absent participant already satisfies removal.
async function removeActiveParticipant(roomName, identity) {
    if (typeof roomName !== 'string' || !roomName.trim() || typeof identity !== 'string' || !identity.trim()) {
        throw new Error('A trusted LiveKit room and participant identity are required.');
    }

    try {
        await getClient().removeParticipant(roomName, identity);
        return { removed: true };
    } catch (error) {
        if (error.code === 'not_found') return { removed: false };
        throw error;
    }
}

// Remove every identity returned by LiveKit, including participants marked hidden.
async function removeAllParticipants(roomName) {
    if (typeof roomName !== 'string' || !roomName.trim()) {
        throw new Error('A trusted LiveKit room is required.');
    }

    const client = getClient();
    let participants;
    try {
        participants = await client.listParticipants(roomName);
    } catch (error) {
        if (error.code === 'not_found') return { removed: 0 };
        throw error;
    }
    if (!Array.isArray(participants)) {
        throw new Error('LiveKit returned an invalid participant list.');
    }

    let removed = 0;
    const failures = [];
    for (const participant of participants) {
        if (typeof participant?.identity !== 'string' || !participant.identity.trim()) {
            failures.push(new Error('LiveKit returned a participant without an identity.'));
            continue;
        }

        try {
            await client.removeParticipant(roomName, participant.identity);
            removed++;
        } catch (error) {
            if (error.code === 'not_found') continue;
            failures.push(error);
        }
    }

    if (failures.length) {
        const error = new AggregateError(failures, 'LiveKit could not remove every room participant.');
        error.code = failures[0].code || 'LIVEKIT_REMOVE_ALL_FAILED';
        throw error;
    }

    return { removed };
}

// Read one participant instead of repeatedly downloading the entire room participant list.
async function updateParticipantPermissions(roomName, identity, permissions, {
    cameraAllowed = false, checkRoomCamera = false, confirmCameraStopped = false, latest
} = {}) {
    if (typeof roomName !== 'string' || !roomName.trim() || typeof identity !== 'string' || !identity.trim())
        throw new Error('A trusted LiveKit room and identity are required.');
    const client = getClient();
    const { TrackSource } = require('livekit-server-sdk');
    const participant = await readParticipant(client, roomName, identity);
    if (!participant) return { found: false, updated: false };
    if (checkRoomCamera) {
        const peers = await client.listParticipants(roomName);
        if (peers.some((peer) => peer.identity !== identity
            && (allowsCamera(peer.permission, TrackSource.CAMERA) || hasCameraTrack(peer, TrackSource.CAMERA)))) {
            throw new Error('Another LiveKit identity still has camera access.');
        }
    }

    const desired = latest?.() || { permissions, cameraAllowed };
    const canPublish = desired.permissions?.can_publish ?? participant.permission?.canPublish ?? false;
    const sources = canPublish ? [TrackSource.MICROPHONE] : [];
    if (canPublish && desired.cameraAllowed) sources.push(TrackSource.CAMERA);
    const permission = {
        ...participant.permission,
        canSubscribe: participant.permission?.canSubscribe ?? true,
        canPublish,
        canPublishData: desired.permissions?.direct_data_allowed ?? participant.permission?.canPublishData ?? false,
        canPublishSources: sources
    };
    const previousSources = participant.permission?.canPublishSources ?? [];
    const updated = participant.permission?.canPublish !== permission.canPublish
        || participant.permission?.canPublishData !== permission.canPublishData
        || previousSources.length !== sources.length || sources.some((source) => !previousSources.includes(source));
    if (updated) {
        try {
            await client.updateParticipant(roomName, identity, { permission });
        } catch (error) {
            if (error.code === 'not_found' && !await readParticipant(client, roomName, identity))
                return { found: false, updated: false };
            throw error;
        }
    }

    const confirmed = confirmCameraStopped && updated ? await readParticipant(client, roomName, identity) : participant;
    if (!confirmed) return { found: false, updated };
    const cameraPublished = hasCameraTrack(confirmed, TrackSource.CAMERA);
    if (confirmCameraStopped && (cameraPublished || allowsCamera(confirmed.permission, TrackSource.CAMERA))) {
        throw new Error('LiveKit has not confirmed that camera publishing stopped.');
    }
    return { found: true, updated, cameraPublished };
}

function allowsCamera(permission, cameraSource) {
    const sources = permission?.canPublishSources ?? [];
    return sources.length ? sources.includes(cameraSource) : permission?.canPublish === true;
}

function hasCameraTrack(participant, cameraSource) {
    return participant.tracks?.some((track) => track.source === cameraSource) === true;
}

async function readParticipant(client, roomName, identity) {
    try {
        return await client.getParticipant(roomName, identity);
    } catch (error) {
        if (error.code === 'not_found') return null;
        throw error;
    }
}

module.exports = { removeActiveParticipant, removeAllParticipants, updateParticipantPermissions };
