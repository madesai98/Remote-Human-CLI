import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PORT = parsePort(process.env.REMOTE_HUMAN_PORT, 3217);
export const DEFAULT_HOST = process.env.REMOTE_HUMAN_HOST || '0.0.0.0';
export const DEFAULT_CLIENT_HOST = '127.0.0.1';
export const DEFAULT_POLL_INTERVAL_MS = 1000;
export const SERVER_START_TIMEOUT_MS = 12000;
export const APP_HOME = process.env.REMOTE_HUMAN_HOME || path.join(os.homedir(), '.remote-human-cli');
export const STATE_FILE = path.join(APP_HOME, 'state.json');

export function parsePort(value, fallback = DEFAULT_PORT) {
    const parsed = Number.parseInt(String(value ?? ''), 10);

    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        return fallback;
    }

    return parsed;
}

export function getClientBaseUrl(port) {
    return `http://${DEFAULT_CLIENT_HOST}:${port}`;
}

export function getNetworkUrls(port) {
    const interfaces = os.networkInterfaces();
    const discovered = new Set();

    for (const entries of Object.values(interfaces)) {
        for (const entry of entries || []) {
            if (!entry || entry.family !== 'IPv4' || entry.internal) {
                continue;
            }

            discovered.add(`http://${entry.address}:${port}`);
        }
    }

    return Array.from(discovered).sort();
}

export function nowIso() {
    return new Date().toISOString();
}
