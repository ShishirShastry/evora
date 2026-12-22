// Find and replace text: shows every match as you type, and replaces them all
// as one undo step.

evora.showUI({ width: 340, height: 420, title: 'Find and replace text' });

let query = { find: '', replace: '', scope: 'page', matchCase: false, wholeWord: false };

/** Where the words are in a text, as [start, end] pairs. */
function matches(text, { find, matchCase, wholeWord }) {
  if (!find) return [];
  const word = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Letters and digits of any script are parts of words.
  const pattern = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])` : word, matchCase ? 'gu' : 'giu');
  return [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
}

/** The texts to search, leaving out those a widget draws (it would draw them again). */
async function texts() {
  const pages = query.scope === 'file' ? await evora.getPages() : [await evora.getCurrentPage()];
  const out = [];
  for (const page of pages) {
    const layers = new Map((await evora.findAll({ within: page.id })).map((layer) => [layer.id, layer]));
    const selected = query.scope === 'selection' ? new Set((await evora.getSelection()).map((layer) => layer.id)) : null;
    for (const layer of layers.values()) {
      if (layer.type !== 'TEXT') continue;
      let chosen = !selected;
      let drawn = false;
      for (let at = layer; at; at = layers.get(at.parentId)) {
        if (selected && selected.has(at.id)) chosen = true;
        if (at.widget) drawn = true;
      }
      if (chosen && !drawn) out.push({ ...layer, page: page.name });
    }
  }
  return out;
}

async function search() {
  const items = [];
  let total = 0;
  for (const layer of await texts()) {
    const found = matches(layer.characters, query);
    total += found.length;
    if (found.length === 0) continue;
    const [start, end] = found[0];
    const from = Math.max(0, start - 18);
    items.push({
      id: layer.id,
      pageId: layer.pageId,
      count: found.length,
      name: query.scope === 'file' ? `${layer.page} / ${layer.name}` : layer.name,
      before: (from > 0 ? '…' : '') + layer.characters.slice(from, start),
      match: layer.characters.slice(start, end),
      after: layer.characters.slice(end, end + 60),
    });
  }
  evora.ui.postMessage({ type: 'results', items: items.slice(0, 200), layers: items.length, total, query: query.find });
}

async function replaceAll() {
  let count = 0;
  let changed = 0;
  const found = await texts();
  await evora.batch(async () => {
    for (const layer of found) {
      const places = matches(layer.characters, query);
      if (places.length === 0) continue;
      let characters = layer.characters;
      // One at a time and from the end, so that each part of the text keeps its own style.
      for (const [start, end] of places.reverse()) {
        characters = characters.slice(0, start) + query.replace + characters.slice(end);
        await evora.setProperties(layer.id, { characters });
      }
      count += places.length;
      changed++;
    }
  });
  evora.notify(count === 0 ? 'Nothing to replace.' : `Replaced ${count} in ${changed} text${changed === 1 ? '' : 's'}.`);
  await search();
}

let waiting = null;
const later = () => {
  clearTimeout(waiting);
  waiting = setTimeout(search, 200);
};
evora.on('documentchange', later);
evora.on('currentpagechange', later);
evora.on('selectionchange', () => query.scope === 'selection' && later());
evora.on('message', async (message) => {
  if (message.query) query = message.query;
  if (message.type === 'search') await search();
  if (message.type === 'replace') await replaceAll();
  if (message.type === 'show') {
    await evora.setCurrentPage(message.pageId);
    await evora.setSelection([message.id]);
  }
});
