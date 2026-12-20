# Reading lock

An Obsidian plugin for reading on a phone or tablet. Notes stay in reading view, so a stray tap or double-tap never brings up the keyboard or a cursor. To edit a note, unlock it from its header. On a computer the plugin does nothing.

## What it does

On iPhone, iPad and Android:

- **Every note opens in reading view**, including notes that were in editing view when Obsidian was last closed, and notes opened from links, search or the file list.
- **Nothing switches a locked note to editing:** not a double-tap, the toggle command, or a link that asks for editing view. Obsidian's own read/edit button is hidden while a note is locked.
- **Taps that would edit in reading view are blocked:** task checkboxes, property fields and the note title. Links in properties still open.
- **A lock button in the note's header** unlocks the note: it switches to editing view and you can type. Tap it again to lock the note. The unlock lasts while that tab shows that note. Open another note in the tab and it is locked again.
- **New notes open in editing view**, so creating a note works as usual. They stay editable while open, even after you rename them.

Commands (they appear only on a phone or tablet):

| Command | What it does |
| --- | --- |
| Reading lock: Unlock or lock this note for editing | Same as the header button. |
| Reading lock: Turn off or on for this device (until restart) | For a longer editing session, for example on an iPad with a keyboard. Obsidian starts locked again next time. |

The lock state is per device and is not synced.

## Install

### Phone or tablet (Android, iPhone, iPad)

Install with BRAT, which installs plugins from GitHub releases and keeps them updated:

1. Settings → Community plugins → turn off Restricted mode if it is on → Browse → search for **BRAT** ("Obsidian42 - BRAT") → Install → Enable.
2. Settings → BRAT → **Add beta plugin** → enter `https://github.com/anton-dergunov/obsidian-reading-lock` → choose the latest version → **Add plugin**.
3. Settings → Community plugins → make sure **Reading lock** is turned on.

BRAT checks for new releases when Obsidian starts (Settings → BRAT → "Auto-update plugins at startup").

### Computer (development)

```sh
npm install
npm run build     # type-check and bundle to main.js
npm run deploy    # build, then copy main.js, manifest.json, styles.css into ~/obsidian/.obsidian/plugins/reading-lock
npm run dev       # rebuild on change (then deploy and reload the plugin)
```

Set `OBSIDIAN_VAULT=/path/to/vault` to deploy elsewhere. After a deploy, reload the plugin (`obsidian plugin:reload id=reading-lock`). To try it on a computer, turn on mobile emulation with `obsidian dev:mobile on`, and back off with `obsidian dev:mobile off`.

## Release

```sh
npm version patch          # or minor / major: updates package.json, manifest.json and versions.json, commits and tags
git push --follow-tags     # the Release workflow builds and publishes main.js, manifest.json and styles.css
```

## How it works

`src/main.ts` wraps two methods of Obsidian's Markdown view. Every switch between reading and editing goes through them: `setState({ mode })`, which knows the note about to be shown, and `setMode`. A request for editing view on a locked note is turned into a request for reading view. Event handlers put notes back in reading view when they open or are restored. This relies on internals checked against Obsidian 1.15. If a future version changes them, the plugin may stop locking, but it won't break editing.

## Licence

MIT.
