#!/usr/bin/env node

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { formatReplyForAgent } from './agent-output.js';
import {
    DEFAULT_POLL_INTERVAL_MS,
    DEFAULT_PORT,
    getClientBaseUrl,
    parsePort,
    SERVER_START_TIMEOUT_MS
} from './config.js';

class UsageError extends Error {
    constructor(message, helpText = PUBLIC_HELP_TEXT) {
        super(message);
        this.name = 'UsageError';
        this.helpText = helpText;
    }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_RUNNER_PATH = path.join(__dirname, 'server-runner.js');

const PUBLIC_HELP_TEXT = `Remote Human CLI

Usage:
  remote-human-cli "assistant message"
  remote-human-cli --stdin
  remote-human-cli --file ./message.md
  remote-human-cli help
  remote-human-cli help --show-debug-tools

Behavior:
  - The CLI starts the dashboard server in the background if needed.
  - Your assistant message is posted to the LAN-accessible web dashboard.
  - The CLI always waits for one human reply before exiting.
  - Stdout returns the human reply plus a reminder telling the agent to use remote-human-cli again for its next assistant turn.

Options:
  --stdin             Read the assistant message from stdin.
  --file <path>       Read the assistant message from a file.
  --timeout <seconds> Stop waiting if no human reply arrives in time.
  -h, --help          Show this help text.

Examples:
  remote-human-cli "Please pick a deployment target."
    Get-Content .\\assistant-message.md -Raw | remote-human-cli --stdin
  remote-human-cli --file ./assistant-message.md
  remote-human-cli help --show-debug-tools

Notes:
  - Incorrect usage prints this help text automatically.
  - Server-management commands are intentionally hidden from the default help output.
`;

const DEBUG_HELP_TEXT = `${PUBLIC_HELP_TEXT}

Debug tools:
  remote-human-cli status [--json] [--port <number>]
  remote-human-cli stop [--port <number>]

Notes:
  - These commands are mainly for humans debugging the local dashboard process.
  - The server binds to 0.0.0.0 by default so the dashboard is reachable on your local network.
  - Use REMOTE_HUMAN_PORT, REMOTE_HUMAN_HOST, and REMOTE_HUMAN_HOME to override defaults.
`;

const DEBUG_COMMANDS = new Set(['status', 'stop']);
const LEGACY_COMMANDS = new Map([
    ['exchange', 'Use remote-human-cli "message" instead of a dedicated exchange command.'],
    ['send', 'Sending without waiting is intentionally not supported. Use remote-human-cli "message" and wait for the paired reply.'],
    ['serve', 'Foreground server startup is not a public command. Use remote-human-cli help --show-debug-tools if you need the debug tools.'],
    ['reset', 'Reset is not a public CLI command. Clear history from the web dashboard if needed.']
]);

main().catch((error) => {
    if (error instanceof UsageError) {
        process.stderr.write(`${error.message}\n\n${error.helpText}`);
        process.exitCode = 1;
        return;
    }

    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
});

async function main() {
    const argv = process.argv.slice(2);

    if (argv.length === 0) {
        if (!process.stdin.isTTY) {
            await handleExchange([]);
            return;
        }

        throw new UsageError('A message is required.');
    }

    if (argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') {
        await handleHelp(argv[0] === 'help' ? argv.slice(1) : argv.slice(1));
        return;
    }

    if (DEBUG_COMMANDS.has(argv[0])) {
        if (argv[0] === 'status') {
            await handleStatus(argv.slice(1));
            return;
        }

        await handleStop(argv.slice(1));
        return;
    }

    if (LEGACY_COMMANDS.has(argv[0])) {
        throw new UsageError(LEGACY_COMMANDS.get(argv[0]));
    }

    await handleExchange(argv);
}

function parseSharedMessageArgs(args) {
    return safeParseArgs({
        args,
        allowPositionals: true,
        strict: true,
        options: {
            file: {
                type: 'string'
            },
            help: {
                type: 'boolean',
                short: 'h'
            },
            stdin: {
                type: 'boolean'
            },
            timeout: {
                type: 'string'
            }
        }
    }, PUBLIC_HELP_TEXT);
}

function safeParseArgs(config, helpText = PUBLIC_HELP_TEXT) {
    try {
        return parseArgs(config);
    } catch (error) {
        if (error && typeof error === 'object' && String(error.code || '').startsWith('ERR_PARSE_ARGS')) {
            throw new UsageError(error.message, helpText);
        }

        throw error;
    }
}

function parsePortOption(rawPort) {
    return parsePort(rawPort, DEFAULT_PORT);
}

function parseTimeoutMs(rawSeconds) {
    if (rawSeconds == null) {
        return null;
    }

    const seconds = Number(rawSeconds);

    if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new UsageError('The timeout must be a positive number of seconds.');
    }

    return Math.round(seconds * 1000);
}

async function handleExchange(args) {
    const parsed = parseSharedMessageArgs(args);

    if (parsed.values.help) {
        process.stdout.write(PUBLIC_HELP_TEXT);
        return;
    }

    const message = await readMessageInput(parsed.positionals, parsed.values);
    const port = DEFAULT_PORT;
    const timeoutMs = parseTimeoutMs(parsed.values.timeout);

    await ensureServerRunning(port);

    const result = await requestJson(`${getClientBaseUrl(port)}/api/exchanges`, {
        method: 'POST',
        body: { content: message }
    });

    const exchangeId = result.exchange.id;
    const reply = await waitForReply({ exchangeId, port, timeoutMs });

    process.stdout.write(`${formatReplyForAgent(reply)}\n`);
}

async function handleStatus(args) {
    const parsed = safeParseArgs({
        args,
        allowPositionals: false,
        strict: true,
        options: {
            help: {
                type: 'boolean',
                short: 'h'
            },
            json: {
                type: 'boolean'
            },
            port: {
                type: 'string'
            }
        }
    }, DEBUG_HELP_TEXT);

    if (parsed.values.help) {
        process.stdout.write(DEBUG_HELP_TEXT);
        return;
    }

    const port = parsePortOption(parsed.values.port);
    const health = await getHealth(port);

    if (parsed.values.json) {
        process.stdout.write(`${JSON.stringify(health || { ok: false, running: false, port }, null, 2)}\n`);
        return;
    }

    if (!health) {
        process.stdout.write(`stopped\nport: ${port}\n`);
        return;
    }

    const exchangeCount = Number.isInteger(health.exchangeCount)
        ? health.exchangeCount
        : Number.isInteger(health.messageCount)
            ? Math.ceil(health.messageCount / 2)
            : 0;

    process.stdout.write('running\n');
    process.stdout.write(`local: ${health.localUrl}\n`);
    if (Array.isArray(health.networkUrls) && health.networkUrls.length > 0) {
        process.stdout.write(`lan: ${health.networkUrls.join(', ')}\n`);
    }
    process.stdout.write(`exchanges: ${exchangeCount}\n`);
    process.stdout.write(`pending: ${health.pendingCount}\n`);
}

async function handleStop(args) {
    const parsed = safeParseArgs({
        args,
        allowPositionals: false,
        strict: true,
        options: {
            help: {
                type: 'boolean',
                short: 'h'
            },
            port: {
                type: 'string'
            }
        }
    }, DEBUG_HELP_TEXT);

    if (parsed.values.help) {
        process.stdout.write(DEBUG_HELP_TEXT);
        return;
    }

    const port = parsePortOption(parsed.values.port);
    const health = await getHealth(port);

    if (!health) {
        process.stdout.write('stopped\n');
        return;
    }

    await requestJson(`${getClientBaseUrl(port)}/api/shutdown`, {
        method: 'POST'
    });
    process.stdout.write('stopping\n');
}

async function handleHelp(args) {
    const parsed = safeParseArgs({
        args,
        allowPositionals: false,
        strict: true,
        options: {
            help: {
                type: 'boolean',
                short: 'h'
            },
            'show-debug-tools': {
                type: 'boolean'
            }
        }
    }, PUBLIC_HELP_TEXT);

    process.stdout.write(parsed.values['show-debug-tools'] ? DEBUG_HELP_TEXT : PUBLIC_HELP_TEXT);
}

async function readMessageInput(positionals, values) {
    const positionText = positionals.join(' ').trim();

    if (values.file && positionText) {
        throw new UsageError('Provide a message either as arguments or with --file, not both.');
    }

    if (values.file && values.stdin) {
        throw new UsageError('Choose either --file or --stdin.');
    }

    if (values.file) {
        const content = await fs.readFile(values.file, 'utf8');

        if (!content.trim()) {
            throw new UsageError('The file provided to --file is empty.');
        }

        return content;
    }

    if (values.stdin || (!positionText && !process.stdin.isTTY)) {
        const stdinContent = await readStdin();

        if (!stdinContent.trim()) {
            throw new UsageError('No message was received from stdin.');
        }

        return stdinContent;
    }

    if (!positionText) {
        throw new UsageError('A message is required.');
    }

    return positionText;
}

async function readStdin() {
    const chunks = [];

    for await (const chunk of process.stdin) {
        chunks.push(Buffer.from(chunk));
    }

    return Buffer.concat(chunks).toString('utf8');
}

async function ensureServerRunning(port) {
    const health = await getHealth(port);

    if (health?.ok) {
        return;
    }

    process.stderr.write(`Starting Remote Human CLI dashboard on port ${port}...\n`);

    const child = spawn(process.execPath, [SERVER_RUNNER_PATH], {
        detached: true,
        env: {
            ...process.env,
            REMOTE_HUMAN_PORT: String(port),
            REMOTE_HUMAN_SILENT: '1'
        },
        stdio: 'ignore',
        windowsHide: true
    });

    child.unref();

    const started = await waitForServer(port, SERVER_START_TIMEOUT_MS);

    if (!started) {
        throw new Error(`The dashboard server did not start on port ${port}.`);
    }
}

async function waitForServer(port, timeoutMs) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
        const health = await getHealth(port);

        if (health?.ok) {
            return true;
        }

        await delay(500);
    }

    return false;
}

async function waitForReply({ exchangeId, port, timeoutMs }) {
    const startedAt = Date.now();

    while (true) {
        const response = await requestJson(`${getClientBaseUrl(port)}/api/exchanges/${exchangeId}`, {
            method: 'GET'
        });
        const reply = response.exchange?.replyMessage?.markdown;

        if (reply) {
            return reply;
        }

        if (timeoutMs != null && Date.now() - startedAt >= timeoutMs) {
            throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)} seconds waiting for a reply.`);
        }

        await delay(DEFAULT_POLL_INTERVAL_MS);
    }
}

async function getHealth(port) {
    try {
        return await requestJson(`${getClientBaseUrl(port)}/api/health`, {
            method: 'GET',
            timeoutMs: 1500
        });
    } catch {
        return null;
    }
}

async function requestJson(url, options = {}) {
    const controller = new AbortController();
    const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : 5000;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: options.method || 'GET',
            headers: {
                'Content-Type': 'application/json'
            },
            body: options.body ? JSON.stringify(options.body) : undefined,
            signal: controller.signal
        });

        if (response.status === 204) {
            return null;
        }

        const text = await response.text();
        let payload = null;

        if (text) {
            try {
                payload = JSON.parse(text);
            } catch {
                payload = null;
            }
        }

        if (!response.ok) {
            throw new Error(payload?.error || text || `Request failed with status ${response.status}.`);
        }

        if (text && payload == null) {
            throw new Error('Received an unexpected non-JSON response from the dashboard server.');
        }

        return payload;
    } finally {
        clearTimeout(timeout);
    }
}

function delay(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
