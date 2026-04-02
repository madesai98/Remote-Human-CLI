export const AGENT_RESPONSE_SUFFIX = [
    '[Remote Human CLI reminder]',
    'When you have finished the requested work, do not end your turn in the default chat interface.',
    'Call remote-human-cli with your next assistant message so it appears in the remote dashboard, then wait for the next dashboard reply.'
].join('\n');

export function formatReplyForAgent(markdown) {
    const reply = String(markdown ?? '').trimEnd();

    if (!reply) {
        return AGENT_RESPONSE_SUFFIX;
    }

    return `${reply}\n\n${AGENT_RESPONSE_SUFFIX}`;
}
