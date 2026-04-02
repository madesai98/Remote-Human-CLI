#!/usr/bin/env node

import process from 'node:process';

import { DEFAULT_HOST, DEFAULT_PORT, parsePort } from './config.js';
import { startServer } from './server.js';

const silent = process.env.REMOTE_HUMAN_SILENT === '1';
const host = process.env.REMOTE_HUMAN_HOST || DEFAULT_HOST;
const port = parsePort(process.env.REMOTE_HUMAN_PORT, DEFAULT_PORT);

startServer({
    host,
    port,
    silent
}).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
});
