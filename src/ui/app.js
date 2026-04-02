const drafts = new Map();
let eventSource = null;
let knownExchangeIds = new Set();
let hasExchangeBaseline = false;

const connectionStatus = document.querySelector('#connection-status');
const notificationStatus = document.querySelector('#notification-status');
const notificationButton = document.querySelector('#notification-button');
const notificationHint = document.querySelector('#notification-hint');
const localUrl = document.querySelector('#local-url');
const lanUrls = document.querySelector('#lan-urls');
const messageCount = document.querySelector('#message-count');
const pendingCount = document.querySelector('#pending-count');
const messagesContainer = document.querySelector('#messages');
const pendingList = document.querySelector('#pending-list');
const resetButton = document.querySelector('#reset-button');

async function init() {
    bindEvents();
    syncNotificationControls();
    await refreshState();
    connectEvents();
}

function bindEvents() {
    notificationButton.addEventListener('click', async () => {
        const availability = getNotificationAvailability();
        const permission = getNotificationPermission();

        if (!availability.supported) {
            explainNotificationUnavailability(availability);
            syncNotificationControls(permission);
            return;
        }

        if (permission === 'denied') {
            explainBlockedNotifications();
            syncNotificationControls(permission);
            return;
        }

        try {
            setNotificationPromptingState();

            const nextPermission = await Notification.requestPermission();

            if (nextPermission === 'default') {
                setNotificationDismissedState();
                return;
            }

            syncNotificationControls(nextPermission);
        } catch (error) {
            console.error(error);
            notificationStatus.textContent = 'Error';
            notificationStatus.dataset.tone = 'error';
            notificationButton.textContent = 'Try again';
            notificationButton.disabled = false;
            notificationHint.textContent = 'The browser could not open the permission prompt. Check the console and browser site settings, then try again.';
        }
    });

    resetButton.addEventListener('click', async () => {
        const confirmed = window.confirm('Clear the transcript and all pending exchanges?');

        if (!confirmed) {
            return;
        }

        try {
            const response = await fetch('/api/reset', {
                method: 'POST'
            });

            if (!response.ok) {
                throw new Error('Failed to clear the transcript.');
            }
        } catch (error) {
            window.alert(error instanceof Error ? error.message : 'Failed to clear the transcript.');
        }
    });

    document.addEventListener('visibilitychange', () => {
        syncNotificationControls();
    });

    window.addEventListener('focus', () => {
        syncNotificationControls();
    });
}

async function refreshState() {
    setConnectionStatus('Refreshing', 'idle');
    const response = await fetch('/api/state');
    const payload = await response.json();

    render(payload);
    setConnectionStatus('Connected', 'ok');
}

function connectEvents() {
    if (eventSource) {
        eventSource.close();
    }

    eventSource = new EventSource('/events');
    eventSource.onopen = () => {
        setConnectionStatus('Connected', 'ok');
    };
    eventSource.onmessage = (event) => {
        render(JSON.parse(event.data));
        setConnectionStatus('Connected', 'ok');
    };
    eventSource.onerror = () => {
        setConnectionStatus('Reconnecting', 'warn');
        eventSource.close();
        window.setTimeout(connectEvents, 1500);
    };
}

function render(payload) {
    const shouldStick = isNearBottom(messagesContainer);
    const nextExchangeIds = new Set(payload.state.exchangeTimeline.map((exchange) => exchange.id));
    const newExchanges = hasExchangeBaseline
        ? payload.state.exchangeTimeline.filter((exchange) => !knownExchangeIds.has(exchange.id))
        : [];

    renderHeader(payload.server);
    renderExchangeTimeline(payload.state.exchangeTimeline);
    renderPending(payload.state.pendingExchanges);

    messageCount.textContent = `${payload.state.exchangeTimeline.length} exchange${payload.state.exchangeTimeline.length === 1 ? '' : 's'}`;
    pendingCount.textContent = `${payload.state.pendingExchanges.length} waiting`;

    if (shouldStick) {
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    notifyAboutNewExchanges(newExchanges);
    knownExchangeIds = nextExchangeIds;
    hasExchangeBaseline = true;
}

function renderHeader(server) {
    localUrl.textContent = server.localUrl;
    localUrl.href = server.localUrl;
    lanUrls.replaceChildren();

    if (server.networkUrls.length === 0) {
        const fallback = document.createElement('span');
        fallback.className = 'muted-text';
        fallback.textContent = 'No external IPv4 address detected';
        lanUrls.appendChild(fallback);
        return;
    }

    for (const url of server.networkUrls) {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = url;
        lanUrls.appendChild(link);
    }
}

function renderExchangeTimeline(exchanges) {
    messagesContainer.replaceChildren();

    if (exchanges.length === 0) {
        messagesContainer.appendChild(document.querySelector('#empty-transcript-template').content.cloneNode(true));
        return;
    }

    for (const exchange of exchanges) {
        const article = document.createElement('article');
        article.className = `exchange-card${exchange.status === 'pending' ? ' exchange-card--pending' : ''}`;

        const header = document.createElement('div');
        header.className = 'exchange-header';
        header.innerHTML = `
      <span class="exchange-label">Exchange</span>
      <span class="exchange-status exchange-status--${exchange.status}">${exchange.status === 'pending' ? 'Waiting for reply' : 'Resolved'}</span>
    `;

        const pair = document.createElement('div');
        pair.className = 'message-pair';
        pair.append(
            createPairedMessage('Assistant', exchange.assistantMessage, 'assistant'),
            createPairDivider(exchange),
            exchange.replyMessage
                ? createPairedMessage('Human', exchange.replyMessage, 'user')
                : createPendingPlaceholder(exchange)
        );

        article.append(header, pair);
        messagesContainer.appendChild(article);
    }
}

function createPairedMessage(roleLabel, message, role) {
    const section = document.createElement('section');
    section.className = `pair-message pair-message--${role}`;

    const meta = document.createElement('div');
    meta.className = 'message-meta';
    meta.innerHTML = `
      <span class="message-role">${roleLabel}</span>
      <time>${formatDate(message.createdAt)}</time>
    `;

    const body = document.createElement('div');
    body.className = 'message-body markdown';
    body.innerHTML = message.html;

    section.append(meta, body);
    return section;
}

function createPairDivider(exchange) {
    const divider = document.createElement('div');
    divider.className = 'pair-divider';
    divider.textContent = exchange.status === 'pending' ? 'Awaiting paired reply' : 'Paired response';
    return divider;
}

function createPendingPlaceholder(exchange) {
    const placeholder = document.createElement('section');
    placeholder.className = 'pair-placeholder';
    placeholder.innerHTML = `
      <strong>Human reply pending</strong>
      <p>This prompt has been waiting since ${formatDate(exchange.createdAt)}.</p>
    `;

    return placeholder;
}

function renderPending(exchanges) {
    pendingList.replaceChildren();

    if (exchanges.length === 0) {
        pendingList.appendChild(document.querySelector('#empty-pending-template').content.cloneNode(true));
        return;
    }

    for (const exchange of exchanges) {
        const card = document.createElement('article');
        card.className = 'pending-card';

        const prompt = document.createElement('div');
        prompt.className = 'pending-prompt markdown';
        prompt.innerHTML = exchange.assistantMessage?.html || '<p class="muted-text">Missing assistant message.</p>';

        const meta = document.createElement('div');
        meta.className = 'pending-meta';
        meta.textContent = `Waiting since ${formatDate(exchange.createdAt)}`;

        const form = document.createElement('form');
        form.className = 'reply-form';

        const textarea = document.createElement('textarea');
        textarea.name = 'reply';
        textarea.rows = 5;
        textarea.placeholder = 'Write your reply in Markdown…';
        textarea.value = drafts.get(exchange.id) || '';
        textarea.addEventListener('input', () => {
            drafts.set(exchange.id, textarea.value);
        });

        const actionRow = document.createElement('div');
        actionRow.className = 'reply-actions';

        const hint = document.createElement('span');
        hint.className = 'muted-text';
        hint.textContent = 'This reply will be attached to the paired prompt card and returned to the waiting terminal command.';

        const button = document.createElement('button');
        button.type = 'submit';
        button.textContent = 'Send reply';

        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const content = textarea.value.trim();

            if (!content) {
                textarea.focus();
                return;
            }

            button.disabled = true;

            try {
                const response = await fetch(`/api/exchanges/${exchange.id}/reply`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ content })
                });

                if (!response.ok) {
                    const payload = await response.json().catch(() => null);
                    throw new Error(payload?.error || 'Failed to send the reply.');
                }

                drafts.delete(exchange.id);
            } catch (error) {
                window.alert(error instanceof Error ? error.message : 'Failed to send the reply.');
            } finally {
                button.disabled = false;
            }
        });

        actionRow.append(hint, button);
        form.append(textarea, actionRow);
        card.append(meta, prompt, form);
        pendingList.appendChild(card);
    }
}

function formatDate(value) {
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
    }).format(new Date(value));
}

function getNotificationAvailability() {
    if (!('Notification' in window)) {
        return {
            supported: false,
            reason: 'api-unavailable',
            statusLabel: 'Unavailable',
            tone: 'warn',
            buttonLabel: 'Why unavailable?',
            hint: 'This browser does not expose the Web Notifications API.'
        };
    }

    if (!window.isSecureContext) {
        return {
            supported: false,
            reason: 'secure-context-required',
            statusLabel: 'Needs HTTPS',
            tone: 'warn',
            buttonLabel: 'Why unavailable?',
            hint: 'Browser notifications usually require localhost or HTTPS. LAN IP addresses over plain HTTP typically cannot use them.'
        };
    }

    return {
        supported: true,
        reason: 'available',
        statusLabel: 'Available',
        tone: 'idle',
        buttonLabel: 'Enable notifications',
        hint: 'Grant permission to receive a browser notification when a new assistant message arrives and this tab is not focused.'
    };
}

function syncNotificationControls(permission = getNotificationPermission()) {
    const availability = getNotificationAvailability();

    if (!availability.supported) {
        notificationStatus.textContent = availability.statusLabel;
        notificationStatus.dataset.tone = availability.tone;
        notificationButton.textContent = availability.buttonLabel;
        notificationButton.disabled = false;
        notificationHint.textContent = availability.hint;
        return;
    }

    if (permission === 'granted') {
        notificationStatus.textContent = 'Enabled';
        notificationStatus.dataset.tone = 'ok';
        notificationButton.textContent = 'Notifications enabled';
        notificationButton.disabled = true;
        notificationHint.textContent = 'New assistant messages will trigger a browser notification when the dashboard tab is not focused.';
        return;
    }

    if (permission === 'denied') {
        notificationStatus.textContent = 'Blocked';
        notificationStatus.dataset.tone = 'error';
        notificationButton.textContent = 'How to enable';
        notificationButton.disabled = false;
        notificationHint.textContent = 'Notifications are blocked for this site. Click for instructions on re-enabling them in the browser.';
        return;
    }

    if (permission === 'default') {
        notificationStatus.textContent = 'Not enabled';
        notificationStatus.dataset.tone = 'warn';
        notificationButton.textContent = availability.buttonLabel;
        notificationButton.disabled = false;
        notificationHint.textContent = availability.hint;
        return;
    }

    notificationStatus.textContent = availability.statusLabel;
    notificationStatus.dataset.tone = availability.tone;
    notificationButton.textContent = availability.buttonLabel;
    notificationButton.disabled = false;
    notificationHint.textContent = availability.hint;
}

function setNotificationPromptingState() {
    notificationStatus.textContent = 'Prompting';
    notificationStatus.dataset.tone = 'idle';
    notificationButton.textContent = 'Waiting for permission';
    notificationButton.disabled = true;
    notificationHint.textContent = 'Look for the browser permission prompt. Some browsers hide it behind the address-bar permissions icon.';
}

function setNotificationDismissedState() {
    notificationStatus.textContent = 'Not enabled';
    notificationStatus.dataset.tone = 'warn';
    notificationButton.textContent = 'Try again';
    notificationButton.disabled = false;
    notificationHint.textContent = 'Permission was not granted. If no prompt appeared, check the address bar or browser site settings for a suppressed notification prompt.';
}

function explainNotificationUnavailability(availability) {
    if (availability.reason === 'secure-context-required') {
        window.alert(
            `${availability.hint}\n\nIf this browser is on the same machine as the CLI, open the Local URL shown above instead. If you need notifications over the LAN URL, the dashboard must be served over HTTPS.`
        );
        return;
    }

    window.alert(availability.hint);
}

function explainBlockedNotifications() {
    window.alert(
        'Browser notifications are currently blocked for this site. Use your browser site settings or the permissions icon in the address bar to allow notifications, then try again.'
    );
}

function getNotificationPermission() {
    if (!('Notification' in window)) {
        return 'unavailable';
    }

    return Notification.permission;
}

function notifyAboutNewExchanges(exchanges) {
    if (exchanges.length === 0 || getNotificationPermission() !== 'granted') {
        return;
    }

    if (document.visibilityState === 'visible' && document.hasFocus()) {
        return;
    }

    if (exchanges.length === 1) {
        const exchange = exchanges[0];
        const notification = new Notification('Remote Human CLI', {
            body: summarizeAssistantMessage(exchange.assistantMessage?.markdown),
            tag: `remote-human-cli-${exchange.id}`
        });

        notification.onclick = () => {
            window.focus();
            notification.close();
        };
        return;
    }

    const notification = new Notification('Remote Human CLI', {
        body: `${exchanges.length} new assistant messages are waiting in the dashboard.`,
        tag: 'remote-human-cli-summary'
    });

    notification.onclick = () => {
        window.focus();
        notification.close();
    };
}

function summarizeAssistantMessage(markdown) {
    const source = String(markdown || '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' image ')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`#>*_~|-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!source) {
        return 'A new assistant message is waiting in the dashboard.';
    }

    return source.length > 160 ? `${source.slice(0, 157)}...` : source;
}

function isNearBottom(element) {
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    return remaining < 120;
}

function setConnectionStatus(label, tone) {
    connectionStatus.textContent = label;
    connectionStatus.dataset.tone = tone;
}

init().catch((error) => {
    console.error(error);
    setConnectionStatus('Error', 'error');
});
