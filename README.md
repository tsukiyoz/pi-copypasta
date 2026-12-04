# pi-copypasta

Paste clipboard screenshots, or drag local files and folders into the [Pi](https://pi.dev) terminal. Copypasta keeps attachments above the editor, so the draft stays free of file paths and placeholders.

## Install

Requires Pi 1.7 or later, running on Node.js 22.19 or later. The plugin works in Pi's interactive terminal UI, in both fullscreen and regular mode.

Install the `v0.1.0` release from GitHub once the tag is published:

```sh
pi install git:github.com/tsukiyoz/pi-copypasta@v0.1.0
```

Start Pi, or run `/reload` in an open session. To remove the plugin, run `pi remove git:github.com/tsukiyoz/pi-copypasta@v0.1.0` and reload. The tag pins this version; to upgrade, remove the old source and install the new tag. There is no npm release yet.

To try a local checkout without changing your installed plugins, run this from the repository:

```sh
pi --no-extensions -e ./index.js
```

## Use

1. Copy a screenshot, files, or folders. Press `Ctrl+Option+V` in Alacritty on macOS, use Pi's clipboard shortcut (normally `Ctrl+V`) if your terminal forwards it, or run `/copypasta paste`. You can also drag files and folders from Finder into Alacritty 0.17 or another terminal that sends dropped paths as bracketed paste.
2. Check the attachment links above the input box, such as `[Image]`, `[File: notes.txt]`, or `[Folder: project]`. Click a link to open the local file or folder if your terminal supports it. No button or placeholder appears when there are no attachments.
3. Press Enter, with or without a message. PNG, JPEG, WebP and GIF are sent as image attachments without resizing by Copypasta. Other files and folders are passed as absolute paths for Pi to inspect locally. Copypasta does not expand folders or upload their contents as attachments.

Press Tab after `/copypasta ` to complete a command.

| Command | Action |
| --- | --- |
| `/copypasta paste` | Read the clipboard. Plain text is inserted into the editor. |
| `/copypasta remove` | Open the list in the same order as the attachment bar. Use the arrow keys to choose, Enter to remove, or Esc to cancel. |
| `/copypasta clear` | Remove all pending attachments. |

## Troubleshooting

- **The shortcut pastes text instead of adding an attachment.** Your terminal may handle `Ctrl+V` or `Cmd+V` itself. Try `Ctrl+Option+V` on macOS or `/copypasta paste`. No global terminal changes are required.
- **Dragging a file or folder inserts its path as text.** First check whether `/copypasta` appears in Pi's command completion. Opening or resuming a session in this repository does not load the local checkout on its own; use the local startup command above. If the plugin is loaded, the terminal must send drops as bracketed paste. Try copying the item in Finder and using the shortcut or `/copypasta paste`. A bracketed paste consisting only of existing absolute paths can also become attachments.
- **Nothing happens over SSH.** Clipboard access and file lookup happen on the machine running Pi, not on the machine running your terminal. Copy the file to the Pi host first.
- **The model cannot receive an image, or the draft is full.** Use an image-capable model or remove the images. A draft holds up to 24 attachments and 20 MiB of inline image data. Large image files may be referenced by path instead. File references must remain accessible to Pi when it reads them.
- **Pasting twice or seeing another clipboard UI.** Disable other clipboard extensions with `pi config` and retry, or use the isolated local command above.

## Data and Privacy

Copypasta reads the clipboard on explicit paste actions. It does not send clipboard contents when you paste them into the draft. On submission, images and file or folder paths become part of Pi's message and can be stored in Pi's session history or sent to the configured model provider. If Pi reads a referenced file, that content can also enter the model context. Copypasta does not delete source files. It removes its private clipboard preview files on send, removal, reload or normal exit.

## Development

```sh
npm test
npm run test:tui
```

The TUI smoke test requires `pi` and Python 3 on `PATH` and a Unix PTY. It exercises both Pi modes with a fake clipboard and intercepts messages before any model request. When reporting a paste issue, include your Pi, OS and terminal versions, TUI mode, and the way you pasted. Use a synthetic screenshot or file instead of private clipboard contents.

See [CHANGELOG.md](CHANGELOG.md) for release notes and [RELEASING.md](RELEASING.md) for the release checklist.
