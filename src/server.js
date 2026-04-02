import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import { DEFAULT_HOST, DEFAULT_PORT, getClientBaseUrl, getNetworkUrls } from './config.js';
import { enrichState, Store } from './store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_DIR = path.join(__dirname, 'ui');

export async function startServer(options = {}) {
    const host = options.host || DEFAULT_HOST;
    const requestedPort = Number.isInteger(options.port) ? options.port : DEFAULT_PORT;
    const silent = Boolean(options.silent);
    const store = new Store(options.stateFile);
    const app = express();
    const server = http.createServer(app);
    const sseClients = new Set();
    let shuttingDown = false;

    const getActivePort = () => {
        const address = server.address();

        if (address && typeof address === 'object') {
            return address.port;
        }

        return requestedPort;
    };

    const buildPayload = async () => {
        const port = getActivePort();
        const state = enrichState(await store.getState());

        return {
            server: {
                host,
                port,
                localUrl: getClientBaseUrl(port),
                networkUrls: getNetworkUrls(port)
            },
            state
        };
    };

    const broadcast = async () => {
        if (sseClients.size === 0) {
            return;
        }

        const payload = JSON.stringify(await buildPayload());

        for (const client of sseClients) {
            client.write(`data: ${payload}\n\n`);
        }
    };

    app.use(express.json({ limit: '1mb' }));

    app.get('/api/health', async (_request, response) => {
        const payload = await buildPayload();

        response.json({
            ok: true,
            ...payload.server,
            exchangeCount: payload.state.exchangeTimeline.length,
            messageCount: payload.state.messages.length,
            pendingCount: payload.state.pendingExchanges.length
        });
    });

    app.get('/api/state', async (_request, response) => {
        response.json(await buildPayload());
    });

    app.get('/api/exchanges/:exchangeId', async (request, response) => {
        const exchange = await store.getExchange(request.params.exchangeId);

        if (!exchange) {
            response.status(404).json({ error: 'Exchange not found.' });
            return;
        }

        response.json({ exchange });
    });

    app.post('/api/exchanges', async (request, response, next) => {
        try {
            const content = String(request.body?.content || '').trim();

            if (!content) {
                response.status(400).json({ error: 'content is required.' });
                return;
            }

            const result = await store.createExchange(content);

            await broadcast();
            response.status(201).json(result);
        } catch (error) {
            next(error);
        }
    });

    app.post('/api/exchanges/:exchangeId/reply', async (request, response, next) => {
        try {
            const content = String(request.body?.content || '').trim();

            if (!content) {
                response.status(400).json({ error: 'content is required.' });
                return;
            }

            const result = await store.replyToExchange(request.params.exchangeId, content);

            await broadcast();
            response.json(result);
        } catch (error) {
            next(error);
        }
    });

    app.post('/api/reset', async (_request, response, next) => {
        try {
            await store.reset();
            await broadcast();
            response.status(204).end();
        } catch (error) {
            next(error);
        }
    });

    const shutdown = () => {
        if (shuttingDown) {
            return;
        }

        shuttingDown = true;

        for (const client of sseClients) {
            client.end();
        }

        server.close(() => {
            process.exit(0);
        });
    };

    app.post('/api/shutdown', (_request, response) => {
        response.status(202).json({ ok: true });
        setTimeout(shutdown, 50);
    });

    app.get('/events', async (request, response) => {
        response.writeHead(200, {
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'Content-Type': 'text/event-stream'
        });

        sseClients.add(response);
        response.write(`data: ${JSON.stringify(await buildPayload())}\n\n`);

        const heartbeat = setInterval(() => {
            response.write(': heartbeat\n\n');
        }, 25000);

        request.on('close', () => {
            clearInterval(heartbeat);
            sseClients.delete(response);
        });
    });

    app.use(express.static(UI_DIR));

    app.use((error, _request, response, _next) => {
        const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
        const message = error instanceof Error ? error.message : 'Unexpected server error.';

        if (statusCode >= 500 && !silent) {
            console.error(error);
        }

        response.status(statusCode).json({ error: message });
    });

    await new Promise((resolve, reject) => {
        const onError = (error) => {
            server.off('listening', onListening);
            reject(error);
        };
        const onListening = () => {
            server.off('error', onError);
            resolve();
        };

        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(requestedPort, host);
    });

    const activePort = getActivePort();
    const localUrl = getClientBaseUrl(activePort);
    const networkUrls = getNetworkUrls(activePort);

    if (!silent) {
        console.error('Remote Human CLI dashboard is running.');
        console.error(`Local: ${localUrl}`);

        if (networkUrls.length > 0) {
            console.error('LAN:');
            for (const url of networkUrls) {
                console.error(`  ${url}`);
            }
        }
    }

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);

    return {
        app,
        server,
        store,
        host,
        port: activePort,
        localUrl,
        networkUrls
    };
}
