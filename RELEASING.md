# Releasing pi-copypasta

## GitHub first

1. Add the chosen open-source license as `LICENSE` and set the matching SPDX expression in `package.json`. Keep any required third-party notices if code or substantial snippets were reused.
2. Confirm that `package.json`, `CHANGELOG.md` and the README install example use the intended release version. Check that the working tree contains no personal clipboard examples, session logs or credentials.
3. Run the automated checks. The TUI test needs Python 3, Pi and a Unix PTY; it does not call a model. In a real terminal, also try pasting a screenshot, copying multiple Finder files, dragging a file with spaces in its name, and removing an attachment before sending. Use synthetic fixtures.

   ```sh
   npm test
   npm run test:tui
   npm pack --dry-run --ignore-scripts
   ```

4. Commit the release, publish the GitHub repository, then tag the release commit as `v0.1.0` and publish the tag. Use the matching changelog entry as the GitHub release notes.
5. Verify the tagged install with a clean Pi configuration. `PI_CODING_AGENT_DIR` keeps the smoke test out of your normal settings. `/copypasta` should appear in autocomplete and a pasted image should appear above the editor.

   ```sh
   export PI_CODING_AGENT_DIR="$(mktemp -d)"
   pi install git:github.com/tsukiyoz/pi-copypasta@v0.1.0
   pi list
   pi
   unset PI_CODING_AGENT_DIR
   ```

## Optional npm release

1. Decide whether to publish the unscoped `pi-copypasta` name or a scoped name. Verify name availability and registry permissions. Remove `private: true` only when ready for npm; update the README to document the npm install command and commit these changes before tagging the version that will ship to npm. Do not move an existing GitHub tag; use a new patch version if the GitHub-only tag already exists.
2. Keep `pi-package` in `keywords` for gallery discovery. Review `npm pack --dry-run --ignore-scripts`: include `index.js`, `src/attachments.js`, `package.json`, `README.md`, `CHANGELOG.md` and `LICENSE`; omit tests, local tooling and configuration files.
3. From the intended release commit, publish to the public npm registry. Then install with `pi install npm:pi-copypasta@<version>` (or the scoped equivalent) under a clean Pi configuration and confirm that the extension loads. The everyday install command can be unpinned.
