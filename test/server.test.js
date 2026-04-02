import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startServer } from '../src/server.js';

test('server supports exchange, reply, and reset', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'remote-human-cli-'));
    const stateFile = path.join(tempDir, 'state.json');
    const instance = await startServer({
        host: '127.0.0.1',
        port: 0,
        silent: true,
        stateFile
    });

    try {
        const baseUrl = `http://127.0.0.1:${instance.port}`;

        const healthResponse = await fetch(`${baseUrl}/api/health`);
        const health = await healthResponse.json();
        assert.equal(health.ok, true);
        assert.equal(health.exchangeCount, 0);
        assert.equal(health.pendingCount, 0);

        const createResponse = await fetch(`${baseUrl}/api/exchanges`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ content: '# Hello\n\n- item' })
        });
        const created = await createResponse.json();

        assert.equal(createResponse.status, 201);
        assert.equal(created.exchange.status, 'pending');
        assert.match(created.message.html, /<h1>Hello<\/h1>/);

        const replyResponse = await fetch(`${baseUrl}/api/exchanges/${created.exchange.id}/reply`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ content: '**Approved**' })
        });
        const replied = await replyResponse.json();

        assert.equal(replyResponse.status, 200);
        assert.equal(replied.exchange.status, 'resolved');

        const exchangeResponse = await fetch(`${baseUrl}/api/exchanges/${created.exchange.id}`);
        const exchange = await exchangeResponse.json();
        assert.equal(exchange.exchange.replyMessage.markdown, '**Approved**');

        const timelineResponse = await fetch(`${baseUrl}/api/state`);
        const timelineState = await timelineResponse.json();
        assert.equal(timelineState.state.exchangeTimeline.length, 1);
        assert.equal(timelineState.state.exchangeTimeline[0].assistantMessage.markdown, '# Hello\n\n- item');
        assert.equal(timelineState.state.exchangeTimeline[0].replyMessage.markdown, '**Approved**');

        const resetResponse = await fetch(`${baseUrl}/api/reset`, {
            method: 'POST'
        });
        assert.equal(resetResponse.status, 204);

        const stateResponse = await fetch(`${baseUrl}/api/state`);
        const state = await stateResponse.json();
        assert.equal(state.state.messages.length, 0);
        assert.equal(state.state.exchangeTimeline.length, 0);
        assert.equal(state.state.pendingExchanges.length, 0);
    } finally {
        await new Promise((resolve, reject) => {
            instance.server.close((error) => {
                if (error) {
                    reject(error);
                    return;
                }

                resolve();
            });
        });
    }
});
