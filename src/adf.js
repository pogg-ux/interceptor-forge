// Minimal Atlassian Document Format builders (Jira REST v3 descriptions/comments).
export const doc = (...content) => ({ type: 'doc', version: 1, content: content.flat() });
export const p = (...parts) => ({
  type: 'paragraph',
  content: parts.map(x => (typeof x === 'string' ? text(x) : x))
});
export const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
export const strong = t => text(t, [{ type: 'strong' }]);
export const h = (level, t) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
export const code = (t, language = 'text') => ({ type: 'codeBlock', attrs: { language }, content: t ? [text(t)] : [] });
export const ul = items => ({
  type: 'bulletList',
  content: items.map(i => ({ type: 'listItem', content: [p(i)] }))
});
export const panel = (panelType, ...content) => ({ type: 'panel', attrs: { panelType }, content: content.flat() });
// Tables: rows is an array of arrays of strings; the first row is the header.
const cell = (type, t) => ({ type, content: [p(String(t))] });
export const table = rows => ({
  type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' },
  content: rows.map((r, i) => ({ type: 'tableRow', content: r.map(c => cell(i === 0 ? 'tableHeader' : 'tableCell', c)) }))
});
