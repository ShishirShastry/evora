import { describe, expect, it } from 'vitest';
import { getLayer, repairDocument, type Document, type LayerNode } from '../core';
import { PluginApi, sniffImageType, type PluginApiEnvironment } from './api';
import { PluginFormatError, validateManifest, type Permission } from './manifest';
import { pluginCsp, sandboxDocument, SANDBOX_CSP, uiDocument } from './runtime';
import { add, editor } from './testing';

/** Plugin API additions: SVG and images, boolean operations and flatten, plugin data, network allowlist. */

const ALL: Permission[] = ['read', 'write', 'export', 'ui', 'storage'];

function apiFor(id = 'com.example.test', extra: Partial<PluginApiEnvironment> = {}) {
  const store = extra.store ?? editor();
  const api = new PluginApi({ store, manifest: { id, name: 'Test plugin', permissions: ALL }, ...extra });
  return { store, api };
}

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));

describe('creating from SVG and images', () => {
  it('makes layers from SVG text, and refuses what is not SVG', async () => {
    const { store, api } = apiFor();
    const made = (await api.call('createNodeFromSvg', ['<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#f00"/></svg>', { name: 'Logo', x: 5, y: 6 }])) as { id: string; name: string; width: number };
    expect(made.name).toBe('Logo');
    expect(made.width).toBe(20);
    expect(getLayer(store.getState().doc, made.id)).toMatchObject({ x: 5, y: 6 });
    await expect(api.call('createNodeFromSvg', ['not svg'])).rejects.toThrow();
  });

  it('keeps an image with the file and gives the paint to use', async () => {
    const added: Uint8Array[] = [];
    const { api } = apiFor('com.example.test', {
      addImage: async (bytes) => {
        added.push(bytes);
        return { hash: 'c'.repeat(64), width: 1, height: 1 };
      },
    });
    const image = (await api.call('createImage', [PNG])) as { hash: string; paint: { type: string; imageHash: string } };
    expect(image.hash).toBe('c'.repeat(64));
    expect(image.paint).toMatchObject({ type: 'IMAGE', imageHash: 'c'.repeat(64) });
    expect(added[0]).toEqual(PNG);
    await expect(api.call('createImage', [new Uint8Array([1, 2, 3])])).rejects.toThrow('PNG, JPEG, WebP or GIF');
  });

  it('knows image files by their first bytes', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('RIFF....WEBP'))).toBe('image/webp');
    expect(sniffImageType(new Uint8Array([0]))).toBeNull();
  });
});

describe('boolean operations and flatten', () => {
  it('combines and flattens layers in one step each', async () => {
    const { store, api } = apiFor();
    const a = add(store, 'RECTANGLE', { width: 40, height: 40 });
    const b = add(store, 'ELLIPSE', { x: 20, y: 20, width: 40, height: 40 });
    const union = (await api.call('booleanOperation', [[a, b], 'union'])) as { id: string; type: string };
    expect(union.type).toBe('BOOLEAN_OPERATION');
    const flat = (await api.call('flatten', [[union.id]])) as { type: string };
    expect(flat.type).toBe('VECTOR');
    const c = add(store, 'RECTANGLE');
    await expect(api.call('booleanOperation', [[c], 'MERGE'])).rejects.toThrow('UNION, SUBTRACT, INTERSECT and EXCLUDE');
  });
});

describe('plugin data', () => {
  it('keeps each plugin’s data apart, and shared data under a namespace', async () => {
    const store = editor();
    const id = add(store, 'RECTANGLE');
    const one = apiFor('com.example.one', { store }).api;
    const two = apiFor('com.example.two', { store }).api;
    await one.call('setPluginData', [id, 'state', '{"n":1}']);
    expect(await one.call('getPluginData', [id, 'state'])).toBe('{"n":1}');
    expect(await two.call('getPluginData', [id, 'state'])).toBe('');
    expect(await one.call('getPluginDataKeys', [id])).toEqual(['state']);
    await two.call('setSharedPluginData', [id, 'tokens', 'color', 'red']);
    expect(await one.call('getSharedPluginData', [id, 'tokens', 'color'])).toBe('red');
    await expect(one.call('setPluginData', [id, 'x', 5])).rejects.toThrow('Plugin data is text');
    // It is kept in the file and survives validation; clearing a value removes it.
    const node = getLayer(store.getState().doc, id) as LayerNode;
    expect(node.pluginData).toEqual({ 'com.example.one': { state: '{"n":1}' }, 'shared:tokens': { color: 'red' } });
    const repaired = repairDocument(JSON.parse(JSON.stringify(store.getState().doc))).doc as Document;
    expect((repaired.nodes[id] as LayerNode).pluginData).toEqual(node.pluginData);
    await one.call('setPluginData', [id, 'state', '']);
    expect((getLayer(store.getState().doc, id) as LayerNode).pluginData).toEqual({ 'shared:tokens': { color: 'red' } });
  });
});

describe('network access', () => {
  const base = { id: 'com.example.net', name: 'Net', version: '1.0.0', author: 'Me', kind: 'plugin', api: 1, permissions: ['ui'] };

  it('takes https origins only, and opens just those in the frames’ policy', () => {
    const manifest = validateManifest({ ...base, networkAccess: { allowedDomains: ['https://api.example.com', 'https://*.cdn.example.org/'] } });
    expect(manifest.networkAccess?.allowedDomains).toEqual(['https://api.example.com', 'https://*.cdn.example.org']);
    expect(() => validateManifest({ ...base, networkAccess: { allowedDomains: ['http://insecure.example.com'] } })).toThrow(PluginFormatError);
    expect(() => validateManifest({ ...base, networkAccess: { allowedDomains: ['https://example.com/path'] } })).toThrow(PluginFormatError);
    expect(() => validateManifest({ ...base, networkAccess: { allowedDomains: ['*'] } })).toThrow(PluginFormatError);
    expect(validateManifest(base).networkAccess).toBeUndefined();
    const csp = pluginCsp(manifest.networkAccess?.allowedDomains);
    expect(csp).toContain('connect-src https://api.example.com https://*.cdn.example.org;');
    expect(csp).toContain("default-src 'none'");
    expect(pluginCsp()).toBe(SANDBOX_CSP);
    expect(sandboxDocument({ format: 'evora-plugin', formatVersion: 1, manifest, code: 'evora.closePlugin()', ui: null }, null)).toContain('connect-src https://api.example.com');
    expect(uiDocument('<p>Hi</p>', 'dark', ['https://api.example.com'])).toContain('connect-src https://api.example.com');
  });
});
