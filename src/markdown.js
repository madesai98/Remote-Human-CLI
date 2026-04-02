import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

marked.setOptions({
    gfm: true,
    breaks: true
});

const allowedTags = [
    ...sanitizeHtml.defaults.allowedTags,
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'img',
    'input',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td'
];

const allowedAttributes = {
    ...sanitizeHtml.defaults.allowedAttributes,
    a: ['href', 'name', 'target', 'rel'],
    code: ['class'],
    img: ['src', 'alt', 'title'],
    input: ['checked', 'disabled', 'type']
};

export function renderMarkdown(markdown) {
    const source = typeof markdown === 'string' ? markdown.trim() : '';
    const rendered = marked.parse(source || '_(empty message)_');

    return sanitizeHtml(rendered, {
        allowedTags,
        allowedAttributes,
        transformTags: {
            a: sanitizeHtml.simpleTransform('a', {
                target: '_blank',
                rel: 'noopener noreferrer'
            })
        }
    });
}
