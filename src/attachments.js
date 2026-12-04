import { constants, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_ITEMS = 24;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const imageSuffixes = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const imagePath = (path) => imageExtensions.has(extname(path).toLowerCase());
const localPath = (value) => {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) return undefined;
  try {
    const path = value.startsWith('file://') ? fileURLToPath(value) : value;
    if (isAbsolute(path) && !/\p{Cc}/u.test(path)) return path;
  } catch { /* malformed URL */ }
};

export function imageMime(bytes) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(data.toString('ascii', 0, 6))) return 'image/gif';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
}

// Terminals may send an unquoted path, a file URL, or shell-escaped paths.
// Do not expand variables, globs, or substitutions.
export function pastedPaths(text) {
  const value = text.trim();
  if (!value || text.length > 16384 || /\p{Cc}/u.test(text.replaceAll('\n', ''))) return [];
  const candidates = [];
  const add = (parts) => {
    if (parts.length === 0 || parts.length > MAX_ITEMS) return;
    const paths = parts.map(localPath);
    if (paths.every(Boolean) && !candidates.some((existing) => existing.length === paths.length && existing.every((path, i) => path === paths[i]))) {
      candidates.push(paths);
    }
  };
  // Alacritty sends the raw path followed by one space. Do not strip spaces
  // that belong to the filename itself.
  if (text.endsWith(' ')) add([text.slice(0, -1)]);
  add([text]);
  add([value]);
  if (value.includes('\n')) add(value.split('\n'));
  const words = [];
  let word = '';
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '\\' && quote !== "'") {
      if (i + 1 === value.length) return candidates;
      word += value[++i];
    } else if (quote) {
      if (quote === c) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (word) words.push(word);
      word = '';
    } else {
      word += c;
    }
  }
  if (!quote) add(word ? [...words, word] : words);
  return candidates;
}

async function loadImage(path, limit) {
  if (!imagePath(path) || !limit) return;
  const fd = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size === 0 || info.size > limit) return;
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== info.size) return;
    const mimeType = imageMime(bytes.subarray(0, offset));
    if (mimeType) return { mimeType, data: bytes.toString('base64', 0, offset), size: offset };
  } finally {
    await fd.close();
  }
}

export async function readPaths(paths) {
  if (!paths.length || paths.length > MAX_ITEMS) return;
  let budget = MAX_IMAGE_BYTES;
  const files = [];
  for (const value of paths) {
    const path = localPath(value);
    if (!path) return;
    try {
      const info = await stat(path);
      if (info.isDirectory()) {
        files.push({ kind: 'folder', path });
        continue;
      }
      if (!info.isFile()) return;
      const image = await loadImage(path, budget);
      if (image) {
        budget -= image.size;
        files.push({ kind: 'image', ...image, path });
      } else {
        files.push({ kind: 'file', path });
      }
    } catch {
      return;
    }
  }
  return files;
}

export async function readClipboard(clipboard) {
  if (!clipboard) return {};
  const paths = (await Promise.resolve().then(() => clipboard.getFilePaths?.()).catch(() => null)) ?? [];
  const singlePath = paths.length === 1 ? localPath(paths[0]) : undefined;
  const mayHavePixels = singlePath && imagePath(singlePath) && !(await stat(singlePath).catch(() => undefined))?.isDirectory();
  if (paths.length === 0 || mayHavePixels) {
    const bytes = await Promise.resolve().then(() => clipboard.getImage()).catch(() => null);
    if (bytes?.length > MAX_IMAGE_BYTES) {
      if (paths.length === 0) throw new Error('Clipboard image exceeds 20 MiB');
    } else if (bytes?.length) {
      const mimeType = imageMime(bytes);
      if (mimeType) return { items: [{ kind: 'image', mimeType, data: Buffer.from(bytes).toString('base64'), size: bytes.length }] };
    }
  }
  if (paths.length) {
    const items = await readPaths(paths);
    if (items) return { items };
    throw new Error(`Clipboard must contain up to ${MAX_ITEMS} existing files or folders`);
  }
  return { text: await clipboard.getText() };
}

export class Draft {
  items = [];
  #next = 1;
  #directory;

  add(items) {
    if (this.items.length + items.length > MAX_ITEMS) throw new Error(`At most ${MAX_ITEMS} attachments per draft`);
    const total = [...this.items, ...items].reduce((sum, item) => sum + (item.size ?? 0), 0);
    if (total > MAX_IMAGE_BYTES) throw new Error('Draft images exceed 20 MiB combined');
    const added = [];
    try {
      for (const item of items) {
        const id = this.#next++;
        let path = item.path;
        const temporary = !path;
        if (temporary) {
          this.#directory ??= mkdtempSync(join(tmpdir(), 'pi-copypasta-'));
          path = join(this.#directory, `image-${id}.${imageSuffixes[item.mimeType]}`);
        }
        added.push({ ...item, id, path, temporary });
        if (temporary) writeFileSync(path, item.data, { encoding: 'base64', mode: 0o600, flag: 'wx' });
      }
      this.items.push(...added);
    } catch (error) {
      for (const item of added) this.#removeFile(item);
      this.#pruneDirectory();
      throw error;
    }
  }

  remove(id = this.items.at(-1)?.id) {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0) return false;
    this.#removeFile(this.items.splice(index, 1)[0]);
    this.#pruneDirectory();
    return true;
  }

  clear() {
    this.items = [];
    this.#pruneDirectory();
  }

  #removeFile(item) {
    if (!item.temporary) return;
    try { unlinkSync(item.path); } catch { /* directory cleanup retries */ }
  }

  #pruneDirectory() {
    if (!this.#directory || this.items.some((item) => item.temporary)) return;
    try {
      rmSync(this.#directory, { force: true, recursive: true });
      this.#directory = undefined;
    } catch { /* retry on next cleanup */ }
  }
}

export function payload(text, items, otherImages = []) {
  const paths = items.filter((item) => item.kind === 'file').map((item) => JSON.stringify(item.path));
  const folders = items.filter((item) => item.kind === 'folder').map((item) => JSON.stringify(item.path));
  const images = items.filter((item) => item.kind === 'image')
    .map(({ data, mimeType }) => ({ type: 'image', data, mimeType }));
  const fileText = paths.length ? `Attached local files (use the read tool if needed):\n${paths.join('\n')}` : '';
  const folderText = folders.length ? `Attached local folders (list their contents if needed):\n${folders.join('\n')}` : '';
  return { text: [text, fileText, folderText].filter(Boolean).join('\n\n'), images: [...otherImages, ...images] };
}

export function attachmentLabel(item) {
  if (item.kind === 'image' && (!item.path || item.temporary)) return '[Image]';
  const kind = { image: 'Image', file: 'File', folder: 'Folder' }[item.kind];
  const name = (basename(item.path) || item.path).replace(/[\p{Cc}\p{Cf}]/gu, '');
  return `[${kind}: ${name}]`;
}
