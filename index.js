import { Container, getKeybindings, getNativeClipboard, hyperlink, isKeyRelease, matchesKey, SelectList, Text } from '@earendil-works/pi-tui';
import { pathToFileURL } from 'node:url';
import { attachmentLabel, Draft, pastedPaths, payload, readClipboard, readPaths } from './src/attachments.js';

const widget = 'pi-copypasta';
const pasteBegin = '\x1b[200~';
const pasteEnd = '\x1b[201~';
const hasCopypastaArgs = (lines, line, col) =>
  /^\s*\/copypasta(?::\d+)? /.test((lines[line] ?? '').slice(0, col));
const subcommands = [
  { value: 'paste', label: 'paste', description: 'Paste from the clipboard' },
  { value: 'remove', label: 'remove', description: 'Choose an attachment to remove' },
  { value: 'clear', label: 'clear', description: 'Remove all pending attachments' },
];

function selectAttachment(ctx, attachments) {
  const items = attachments.map((item) => ({ value: String(item.id), label: attachmentLabel(item) }));
  return ctx.ui.custom((tui, theme, _keys, done) => {
    const list = new SelectList(items, Math.min(items.length, 8), {
      selectedPrefix: (text) => theme.fg('accent', text),
      selectedText: (text) => theme.fg('accent', text),
      description: (text) => theme.fg('muted', text),
      scrollInfo: (text) => theme.fg('dim', text),
      noMatch: (text) => theme.fg('muted', text),
    });
    list.setSelectedIndex(items.length - 1);
    list.onSelect = done;
    list.onCancel = () => done(undefined);
    const content = new Container();
    content.addChild(new Text(theme.bold(theme.fg('accent', 'Remove an attachment')), 0, 0));
    content.addChild(list);
    return {
      capturesViewportInput: list.capturesViewportInput,
      render: (width) => content.render(width),
      invalidate: () => content.invalidate(),
      handleInput(data) {
        list.handleInput(data);
        tui.requestRender();
      },
    };
  }, { blocked: { kind: 'question', message: 'Remove an attachment' } });
}

export default function copypasta(pi, getClipboard = getNativeClipboard) {
  const draft = new Draft();
  let tui;
  let unsubscribe;
  let active = false;
  let pending;
  let choosingAttachment = false;

  function render(ctx) {
    ctx.ui.setWidget(widget, (instance, theme) => {
      tui = instance;
      const labels = draft.items.map((item) => hyperlink(theme.fg('accent', attachmentLabel(item)), pathToFileURL(item.path).href));
      return new Text(labels.join('  '), 0, 0);
    });
  }

  function editorFocused() {
    const focus = tui?.getFocusedComponent();
    // Pi's main CustomEditor has this hook; generic dialogs/inputs do not.
    return Boolean(focus && typeof focus.onPasteImage === 'function');
  }

  function run(ctx, action) {
    if (pending || !active) return pending;
    const focus = tui?.getFocusedComponent();
    const task = Promise.resolve().then(action).then(({ items, text } = {}) => {
      if (pending !== task || !active || tui?.getFocusedComponent() !== focus) return;
      if (items) {
        draft.add(items);
        render(ctx);
      } else if (text) {
        ctx.ui.pasteToEditor(text);
      }
    }).catch((error) => {
      if (pending === task && active) ctx.ui.notify(`Copypasta: ${error.message}`, 'warning');
    }).finally(() => {
      if (pending === task) pending = undefined;
    });
    pending = task;
    return task;
  }

  function paste(ctx) {
    return run(ctx, () => readClipboard(getClipboard()));
  }

  function take(ctx, text, images) {
    if (draft.items.some((item) => item.kind === 'image') && ctx.model && !ctx.model.input.includes('image')) {
      ctx.ui.notify('This model cannot receive images. Switch models or remove the images.', 'warning');
      return;
    }
    const content = payload(text, draft.items, images);
    draft.clear();
    render(ctx);
    return content;
  }

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    active = true;
    render(ctx);
    // Pi normally uses explicit Tab after a slash command name for file completion.
    ctx.ui.addAutocompleteProvider((current) => ({
      getSuggestions(lines, line, col, options) {
        return current.getSuggestions(lines, line, col,
          hasCopypastaArgs(lines, line, col) ? { ...options, force: false } : options);
      },
      applyCompletion: (...args) => current.applyCompletion(...args),
      shouldTriggerFileCompletion: (lines, line, col) =>
        hasCopypastaArgs(lines, line, col) || (current.shouldTriggerFileCompletion?.(lines, line, col) ?? true),
    }));
    unsubscribe = ctx.ui.onTerminalInput((data) => {
      if (!editorFocused() || isKeyRelease(data)) return;
      const keys = getKeybindings();
      const editorText = ctx.ui.getEditorText();
      if (!editorText.trimStart().startsWith('!') &&
          (keys.matches(data, 'app.clipboard.pasteImage') || matchesKey(data, 'ctrl+alt+v') || matchesKey(data, 'super+v'))) {
        void paste(ctx);
        return { consume: true };
      }
      if (data.startsWith(pasteBegin) && data.endsWith(pasteEnd) && !editorText.trimStart().startsWith('!') && !pending) {
        const text = data.slice(pasteBegin.length, -pasteEnd.length);
        const candidates = pastedPaths(text);
        if (candidates.length) {
          void run(ctx, async () => {
            for (const paths of candidates) {
              const items = await readPaths(paths);
              if (items) return { items };
            }
            return { text };
          });
          return { consume: true };
        }
      }
      if (keys.matches(data, 'tui.input.submit')) {
        // A second Enter can reach the editor before the select promise resolves.
        if (choosingAttachment) return { consume: true };
        if (pending) {
          ctx.ui.notify('Copypasta: wait for the paste to finish, then press Enter again.', 'info');
          return { consume: true };
        }
        if (draft.items.length && !editorText.trim()) {
          const content = take(ctx, '');
          if (content) {
            const message = content.text ? [{ type: 'text', text: content.text }, ...content.images] : content.images;
            pi.sendUserMessage(message, ctx.isIdle() ? undefined : { deliverAs: 'followUp' });
          }
          return { consume: true };
        }
      }
    });
  });

  pi.on('input', (event, ctx) => {
    if (!active || event.source !== 'interactive' || !draft.items.length) return;
    const content = take(ctx, event.text, event.images);
    if (content) return { action: 'transform', ...content };
    ctx.ui.setEditorText(event.text);
    return { action: 'handled' };
  });

  pi.registerCommand('copypasta', {
    description: 'Paste from the clipboard, choose an attachment to remove, or clear all',
    getArgumentCompletions: (prefix) => {
      const items = subcommands.filter(({ value }) => value.startsWith(prefix.trimStart()));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      if (!active) return;
      const action = args.trim();
      if (!action || action === 'paste') return paste(ctx);
      if (action === 'clear') {
        pending = undefined;
        draft.clear();
        render(ctx);
        return;
      }
      if (action !== 'remove') {
        ctx.ui.notify('Usage: /copypasta [paste | remove | clear]', 'info');
        return;
      }
      if (draft.items.length === 0) {
        ctx.ui.notify('No pending attachments.', 'info');
        return;
      }
      choosingAttachment = true;
      try {
        const selected = await selectAttachment(ctx, draft.items);
        if (!active || selected === undefined) return;
        if (!draft.remove(Number(selected.value))) {
          ctx.ui.notify('That attachment is not pending.', 'info');
          return;
        }
        render(ctx);
        ctx.ui.notify(`Removed ${selected.label}`, 'info');
      } finally {
        choosingAttachment = false;
      }
    },
  });

  pi.on('session_shutdown', () => {
    active = false;
    pending = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    tui = undefined;
    draft.clear();
  });
}
