# Slate

A calm layout for Herdr's desktop app, herdr-app: rounded islands, hairline
borders, quiet chrome and status shown only where it says something.

![Slate: spaces with their agents in the sidebar, tab islands on top](docs/screenshot.png)

- **Sidebar**: agents nested under their space, spaces that fold (the dot becomes a chevron on
  hover), machines spaced apart, pin on hover in place of the status.
- **Tabs**: each tab is an island, the agent's folder is in its tooltip, Files and Changes sit on
  the right, a slim 38 px top bar.
- **Menus**: every item has an icon, every button a hover state and a pointer cursor.
- **Chat view** (preview): the chat button beside Files and Changes swaps the terminals for the
  focused agent's conversation as a chat: Markdown replies, tool calls you can open, your messages
  as bubbles, a box that types into the agent's terminal, and buttons for the choices of a
  permission prompt. The box picks the model, lists commands and skills on `/` and files and
  folders on `@`, and attaches files (picked, dropped, or pictures pasted). Claude Code, on this computer, for now; agents plug in as adapters
  (`mods/slate-chat/adapters/`).
- **Command palette**: Ctrl+Shift+P opens it centred in the window.
- **System monitor**: Ctrl+Shift+M, the pulse button in the tab row or "System monitor" in the
  palette opens `btop` in a floating window (it remembers where you drop it); the same key, ✕
  or `q` closes it. btop runs only while the window is open, so nothing watches the machine the
  rest of the time. Needs `btop` on the PATH (`scoop install btop`, `brew install btop`, your
  distribution's package).
- **Claude quotas**: `5h 26% · 7d 32%` in the tab row, your Claude plan's 5-hour and weekly
  limits, yellow from 70 % and red from 90 %; a click shows bars and when each starts again. It
  needs the status line below.
- **Sub-agent peek**: a slim bar with square icon buttons.
- **Themes**: `slate-dark` and `slate-light`.

## Options

Settings > Look shows Slate's options. Besides pane gaps, the sidebar button, space marks and
helpers, four switches turn Slate's own pieces off, back to Herdr's:

- **Agents under their space**: off, one Agents list below the spaces.
- **Centred command palette**: off, Herdr's palette at the top of the window.
- **Slate + menu**: off, Herdr's + menu.
- **Slate sub-agent bar**: off, Herdr's peek.

The chat view has its own:

- **Chat font**: Interface, Terminal or Serif. Code is always in the terminal's font.
- **Chat text size** and **Chat width** (narrow to full).
- **Chat spacing**: Compact, Comfortable or Airy: line height, room between messages, bubble padding.
- **Chat text contrast**: Soft eases the text toward the background for long reads; Sharp keeps the theme's.
- **Tool calls in the chat**: show them between the messages, or only the messages.
- **Line numbers in chat code**.

In the chat, fenced code is a read-only editor in the terminal's font, colored from the
terminal theme's palette, with a Copy button. Tables are a grid with a tinted header and striped
rows. A file name in inline code (`src/main.js`, `main.js:12`) is colored; a click copies it.

## Split panes

- Bringing the pointer near a pane's top right corner shows its buttons there, over the
  terminal: split right or down, swap with the next pane, zoom and close. Elsewhere on the pane
  nothing covers the terminal.
- The tab bar has Split right and Split down for the focused pane, and a split tab shows how
  many panes it holds.
- A terminal's right-click menu adds Swap with the next pane.
- To move a pane, hover its top edge and drag the grip that appears in the middle; drop on the
  centre of another pane to swap, or on an edge to place it there. Drag the gap between two
  panes to resize them.
- Keys: Ctrl+Shift+O and Ctrl+Shift+E split, Ctrl+Shift+Z zooms, Ctrl+Shift+X closes,
  Alt+H/J/K/L moves between panes, Alt+Shift+H/J/K/L swaps.

## Claude quotas

Claude Code hands its status line command the plan's limits (`rate_limits.five_hour` and
`rate_limits.seven_day`, Pro and Max plans). Slate's command only copies what it gets to
`~/.cache/slate/claude-status.json`, and the tab row reads that file every 30 s while the window
shows: nothing asks Anthropic anything, and the figures move while a Claude Code session runs.
Add it to `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "mkdir -p ~/.cache/slate && cat > ~/.cache/slate/claude-status.json" }
```

It prints nothing, so Claude Code's own status line stays empty. Already using one? Copy stdin to
the file in your script before it prints (`tee ~/.cache/slate/claude-status.json | your-script`).
Claude Code reports no per-model weekly limit, so neither does Slate.

## What the chat view reads and runs

`slate-chat` reads two things on this computer, and sends nothing anywhere:

- `~/.claude/sessions/`, to find which Claude Code session runs in which terminal (a session
  belongs to the newest terminal opened before it started);
- that session's transcript in `~/.claude/projects/`, a range of lines at a time, through
  `hc file read`;
- for `/`, the skills and commands in `~/.claude/` and in the session's folder `.claude/`; for `@`,
  the session's folder (`git ls-files` when it is a repository).

What you write goes to the agent's terminal with `hc send`; a choice presses its number key in
that terminal.

## Install

Run `./install.sh` (macOS, Linux, Git Bash on Windows) or `./install.ps1` (PowerShell). Either one
copies `layouts/`, `themes/` and `mods/` into herdr-app's home (`$HERDR_APP_HOME`, else `~/.config/herdr-app`), sets the layout's pane gaps
to 8 unless you chose some, adds Slate's keys from `keys.json` where you have none, and switches to the layout when herdr-app is running. Herdr reads the
folder live: no restart.

To switch by hand: `herdr-app do layout.switch '{"name":"slate"}'`.

The layout uses the Inter font when it is installed, and the app's default font otherwise.

## Layout

| Path | What it is |
| --- | --- |
| `layouts/slate.json` | The layout, cloned from Herdr's `main` (0.1.20) |
| `themes/slate-*.json` | Dark and light themes |
| `mods/slate-side` | Sidebar: search, machines, spaces with their agents |
| `mods/slate-tabs` | Tab islands and window buttons |
| `mods/slate-menu` | Terminal and tab menu with icons |
| `mods/slate-new-menu` | The + menu |
| `mods/slate-chat` | The chat view and its agent adapters |
| `mods/slate-pane` | A pane's buttons in its top right corner: split, swap, zoom, close |
| `mods/slate-palette` | The command palette, opened centred |
| `keys.json` | Ctrl+Shift+P for the palette, in the slate layout only |
| `mods/slate-peek` | The bar over a peeked sub-agent |
| `mods/slate-files`, `mods/slate-changes` | Files and Changes panels |

The mods are modified copies of Herdr's shipped mods. They still use some of Herdr's own assets,
such as `mods/workspace-chrome/*.svg`, which herdr-app installs itself.

## License

Apache License 2.0, as Herdr. See `NOTICE`.
