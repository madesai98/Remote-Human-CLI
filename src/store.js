import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { nowIso, STATE_FILE } from './config.js';
import { renderMarkdown } from './markdown.js';

function createEmptyState() {
    return {
        version: 1,
        messages: [],
        exchanges: []
    };
}

export class Store {
    constructor(filePath = STATE_FILE) {
        this.filePath = filePath;
        this.readyPromise = null;
        this.writeQueue = Promise.resolve();
    }

    async ensureReady() {
        if (!this.readyPromise) {
            this.readyPromise = (async () => {
                await fs.mkdir(path.dirname(this.filePath), { recursive: true });

                try {
                    await fs.access(this.filePath);
                } catch {
                    await this.write(createEmptyState());
                }
            })();
        }

        await this.readyPromise;
    }

    async read() {
        await this.ensureReady();

        const raw = await fs.readFile(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);

        return {
            ...createEmptyState(),
            ...parsed,
            messages: Array.isArray(parsed.messages) ? parsed.messages : [],
            exchanges: Array.isArray(parsed.exchanges) ? parsed.exchanges : []
        };
    }

    async write(state) {
        const nextState = {
            ...createEmptyState(),
            ...state,
            messages: Array.isArray(state.messages) ? state.messages : [],
            exchanges: Array.isArray(state.exchanges) ? state.exchanges : []
        };
        const tempFile = `${this.filePath}.tmp`;

        await fs.writeFile(tempFile, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
        await fs.rename(tempFile, this.filePath);

        return nextState;
    }

    async getState() {
        return this.read();
    }

    async mutate(mutator) {
        const operation = this.writeQueue.then(async () => {
            const state = await this.read();
            const result = await mutator(state);

            await this.write(state);

            return result;
        });

        this.writeQueue = operation.then(() => undefined, () => undefined);

        return operation;
    }

    async createExchange(markdown) {
        return this.mutate((state) => {
            const exchangeId = crypto.randomUUID();
            const message = {
                id: crypto.randomUUID(),
                role: 'assistant',
                exchangeId,
                markdown,
                html: renderMarkdown(markdown),
                createdAt: nowIso()
            };

            state.messages.push(message);
            state.exchanges.push({
                id: exchangeId,
                assistantMessageId: message.id,
                replyMessageId: null,
                status: 'pending',
                createdAt: message.createdAt,
                resolvedAt: null
            });

            return {
                exchange: state.exchanges[state.exchanges.length - 1],
                message
            };
        });
    }

    async replyToExchange(exchangeId, markdown) {
        return this.mutate((state) => {
            const exchange = state.exchanges.find((entry) => entry.id === exchangeId);

            if (!exchange) {
                const error = new Error('Exchange not found.');
                error.statusCode = 404;
                throw error;
            }

            if (exchange.status !== 'pending') {
                const error = new Error('Exchange already resolved.');
                error.statusCode = 409;
                throw error;
            }

            const message = {
                id: crypto.randomUUID(),
                role: 'user',
                exchangeId,
                markdown,
                html: renderMarkdown(markdown),
                createdAt: nowIso()
            };

            state.messages.push(message);
            exchange.replyMessageId = message.id;
            exchange.status = 'resolved';
            exchange.resolvedAt = message.createdAt;

            return { exchange, message };
        });
    }

    async getExchange(exchangeId) {
        const state = await this.read();
        const exchange = state.exchanges.find((entry) => entry.id === exchangeId);

        if (!exchange) {
            return null;
        }

        return enrichExchange(state, exchange);
    }

    async reset() {
        await this.ensureReady();

        const operation = this.writeQueue.then(() => this.write(createEmptyState()));

        this.writeQueue = operation.then(() => undefined, () => undefined);

        return operation;
    }
}

function enrichExchange(state, exchange) {
    const messagesById = new Map(state.messages.map((message) => [message.id, message]));

    return {
        ...exchange,
        assistantMessage: messagesById.get(exchange.assistantMessageId) || null,
        replyMessage: exchange.replyMessageId ? messagesById.get(exchange.replyMessageId) || null : null
    };
}

export function enrichState(state) {
    const exchangeTimeline = state.exchanges.map((exchange) => enrichExchange(state, exchange));

    return {
        ...state,
        exchangeTimeline,
        pendingExchanges: exchangeTimeline.filter((exchange) => exchange.status === 'pending')
    };
}
