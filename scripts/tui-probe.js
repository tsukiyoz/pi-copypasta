import copypasta from '../index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR1sAAAAASUVORK5CYII=';
const secondPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

export default function testExtension(pi) {
  let pasteCount = 0;
  copypasta(pi, () => ({ getImage: async () => Buffer.from(++pasteCount % 2 ? png : secondPng, 'base64') }));
  pi.on('input', (event, ctx) => {
    const images = event.images ?? [];
    const original = images.length === 1 && images[0].mimeType === 'image/png' && images[0].data === png;
    let result = 'unexpected';
    if (original && event.text === '') result = 'original-image';
    if (images.length === 0 && event.text.startsWith('Attached local files') && event.text.includes('drop example.txt ')) result = 'local-file';
    if (images.length === 0 && event.text.startsWith('Attached local folders') && event.text.endsWith(`/drop folder ${'a'.repeat(96)}"`)) result = 'local-folder';
    if (images.length === 0 && event.text === 'ordinary text') result = 'ordinary-text';
    ctx.ui.notify(`copypasta-test:${result}`, 'info');
    return { action: 'handled' }; // The test never sends a model request.
  });
}
