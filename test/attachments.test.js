import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { attachmentLabel, Draft, MAX_IMAGE_BYTES, MAX_ITEMS, pastedPaths, payload, readClipboard, readPaths } from '../src/attachments.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR1sAAAAASUVORK5CYII=', 'base64');
const image = { kind: 'image', mimeType: 'image/png', data: png.toString('base64'), size: png.length };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'copypasta-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "Notes and quotes'.txt");
  const picture = join(root, 'shot.png');
  await writeFile(file, 'notes');
  await writeFile(picture, png);
  return { root, file, picture };
}

function clipboard({ paths = [], bytes = null, text = null }) {
  return { getFilePaths: async () => paths, getImage: async () => bytes, getText: async () => text };
}

test('terminal paste recognizes file URLs, raw paths, and escaped paths without evaluating shell syntax', () => {
  assert.deepEqual(pastedPaths('/tmp/one'), [['/tmp/one']]);
  assert.deepEqual(pastedPaths('file:///tmp/with%20space'), [['/tmp/with space']]);
  assert.deepEqual(pastedPaths("'/tmp/file one' /tmp/file\\ two"), [['/tmp/file one', '/tmp/file two']]);
  assert.deepEqual(pastedPaths('/tmp/a\n/tmp/b'), [['/tmp/a', '/tmp/b']]);
  assert.deepEqual(pastedPaths('hello there'), []);
  assert.deepEqual(pastedPaths('file://remote.example/tmp/file'), []);
  assert.deepEqual(pastedPaths('file:///tmp/ab%0acd'), []);
  assert.deepEqual(pastedPaths('$(printf /tmp/file)'), []);
});

test('Alacritty drop keeps spaces belonging to a filename', async (t) => {
  const { root } = await fixture(t);
  const plain = join(root, 'notes.txt');
  const spaced = `${plain} `;
  await writeFile(plain, 'first');
  await writeFile(spaced, 'second');
  const [candidate] = pastedPaths(`${spaced} `);
  assert.deepEqual(await readPaths(candidate), [{ kind: 'file', path: spaced }]);
});

test('dragged paths accept folders without expanding them and preserve original image bytes', async (t) => {
  const { root, file, picture } = await fixture(t);
  const folder = join(root, 'directory');
  await mkdir(folder);
  await writeFile(join(folder, 'nested.txt'), 'not attached');
  assert.deepEqual(await readPaths([pathToFileURL(file).href, picture, pathToFileURL(folder).href]), [
    { kind: 'file', path: file }, { ...image, path: picture }, { kind: 'folder', path: folder },
  ]);
  assert.equal(await readPaths([join(root, 'missing')]), undefined);
});

test('clipboard keeps a folder with an image-like name as a folder even if pixels are available', async (t) => {
  const { root } = await fixture(t);
  const folder = join(root, 'folder.png');
  await mkdir(folder);
  const items = [{ kind: 'folder', path: folder }];
  assert.deepEqual(await readClipboard(clipboard({ paths: [folder], bytes: png })), { items });
  assert.equal(attachmentLabel({ ...items[0], id: 2 }), '[Folder: folder.png]');
});

test('clipboard keeps multiple files and non-image originals, and prefers pixels for a single image', async (t) => {
  const { file, picture } = await fixture(t);
  const clip = (paths, bytes = png) => clipboard({ paths, bytes });
  assert.deepEqual(await readClipboard(clip([file, picture])), { items: [{ kind: 'file', path: file }, { ...image, path: picture }] });
  assert.deepEqual(await readClipboard(clip([file])), { items: [{ kind: 'file', path: file }] });
  assert.deepEqual(await readClipboard(clip([picture])), { items: [image] });
  assert.deepEqual(await readClipboard(clip([picture], null)), { items: [{ ...image, path: picture }] });
  assert.deepEqual(await readClipboard(clip([])), { items: [image] });
});

test('clipboard passes text unchanged and bounds image data', async () => {
  const text = 'ordinary\n  text ';
  assert.deepEqual(await readClipboard(clipboard({ text })), { text });
  await assert.rejects(readClipboard(clipboard({ bytes: Buffer.alloc(MAX_IMAGE_BYTES + 1) })), /20 MiB/);
});

test('draft removal and clear discard temporary images, never the originals', async (t) => {
  const { root, file, picture } = await fixture(t);
  const draft = new Draft();
  t.after(() => draft.clear());
  draft.add([image, { ...image, path: picture }, { kind: 'file', path: file }, { kind: 'folder', path: root }]);
  const [preview] = draft.items;
  assert.deepEqual(await readFile(preview.path), png);
  assert.equal(attachmentLabel(preview), '[Image]');
  assert.equal(attachmentLabel(draft.items[1]), '[Image: shot.png]');
  assert.equal(attachmentLabel(draft.items[2]), "[File: Notes and quotes'.txt]");
  assert.equal(draft.remove(1), true);
  assert.equal(draft.remove(1), false);
  assert.equal(existsSync(preview.path), false);
  draft.add([image]);
  const latest = draft.items.at(-1).path;
  draft.clear();
  assert.equal(existsSync(latest), false);
  assert.equal(existsSync(file), true);
  assert.equal(existsSync(picture), true);
  assert.equal(existsSync(root), true);
});

test('draft rejects oversized batches without changing existing attachments', () => {
  const draft = new Draft();
  draft.add([{ kind: 'file', path: '/tmp/notes.txt' }]);
  assert.throws(() => draft.add(Array(MAX_ITEMS).fill(image)), /At most/);
  assert.throws(() => draft.add([{ ...image, size: MAX_IMAGE_BYTES + 1 }]), /20 MiB/);
  assert.equal(draft.items.length, 1);
});

test('sending leaves image-only text alone and distinguishes file and folder references', () => {
  const original = { ...image, path: '/tmp/original.png' };
  const block = { type: 'image', mimeType: image.mimeType, data: image.data };
  assert.deepEqual(payload('', [original]), { text: '', images: [block] });
  assert.deepEqual(payload('question', [original], [block]), { text: 'question', images: [block, block] });
  assert.deepEqual(payload('question', [original, { kind: 'file', path: '/tmp/my "notes".txt' }, { kind: 'folder', path: '/tmp/my project' }]), {
    text: 'question\n\nAttached local files (use the read tool if needed):\n"/tmp/my \\"notes\\".txt"\n\nAttached local folders (list their contents if needed):\n"/tmp/my project"',
    images: [block],
  });
});
