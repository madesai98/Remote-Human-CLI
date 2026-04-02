import assert from 'node:assert/strict';
import test from 'node:test';

import { AGENT_RESPONSE_SUFFIX, formatReplyForAgent } from '../src/agent-output.js';

test('formatReplyForAgent appends the remote-human reminder after the reply', () => {
    const result = formatReplyForAgent('Use the staging environment.');

    assert.match(result, /^Use the staging environment\./);
    assert.match(result, /\[Remote Human CLI reminder\]/);
    assert.ok(result.endsWith(AGENT_RESPONSE_SUFFIX));
});
