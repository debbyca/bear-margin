# 𖠅 Antler

**Connect and organize your thoughts, projects, and tasks.**

A private Markdown, plain text, JSON Canvas, and CSV spreadsheet workspace for the web and desktop (Tauri 2). Keep all your files as standard `.md`, `.txt`, `.canvas`, and `.csv` files in **Dropbox**, **Google Drive**, or a **local folder**—with zero proprietary lock-in.

## Features

- **3-Pane Bear Workspace** — Resizable collapsible nested `#parent/child` tag tree, resizable virtualized note list built for thousands of notes, right-click note actions (side view, nested notes/folders, duplicate, delete), and a distraction-free writing canvas with Focus Mode.
- **Live, Source & Read Modes** — Powered by CodeMirror 6 with Bear-style inline Markdown rendering: headings, GFM tables, `==highlights==`, `~~strikethrough~~`, interactive 4-state task checkboxes (`[ ]`, `[/]`, `[!]`, `[x]`), inline `#tags`, `@YYYY-MM-DD` / `@due:` / `@start..end` date markers, callouts, footnotes, collapsible YAML frontmatter, `[[wikilinks]]`, backlinks, nested subnotes/breadcrumbs, inline images, and Mermaid diagrams.
- **Productivity Views & Time Blocking** — Optional sidebar views for **Projects**, **Tasks** (with inline Markdown formatting), **Flashcards**, and **Calendar** (Month grid + Day view with live **Time Blocking** schedules like `08:00-09:00: Commute` synced directly with your daily Markdown notes).
- **Google Calendar Two-Way Sync & iCal Subscriptions** — Configure in **Settings → Calendar** independently of your note storage backend:
  - **Two-Way Sync** — Sync **Time Blocks** (timed events), **Dated Tasks** (`@YYYY-MM-DD`, all-day events), and **Multi-Day Project Spans** (`@start..end`) both ways with Google Calendar, with auto-sync on startup, edits, and every 5 minutes.
  - **Multiple Google Calendars & Routing** — Display multiple calendars, pick separate default target calendars for Time Blocks, Tasks, and Projects/Spans, add `#tag → Calendar` routing rules, and create, edit, reschedule, move between calendars, or delete Google events directly from Antler.
  - **One-Way iCal (`.ics`) Feeds** — Subscribe to read-only `.ics` / `webcal://` calendars (Outlook / Office 365, Apple iCloud, etc.) with custom names, colors, timezone handling, and recurring event expansion.
- **Visual Canvas Editor (`.canvas`)** — JSON Canvas compatible infinite canvas with drag-and-drop cards, groups, connecting edges, color coding, zoom/pan, fullscreen mode, and a raw JSON view.
- **CSV Spreadsheets (`.csv`)** — Minimal Bear-style interactive spreadsheet editor with a **Sheet | CSV** view toggle, backed by standard RFC 4180 `.csv` files compatible with Excel and Numbers:
  - **Column Data Types** — Text, Number, Checkmark, Date (styled to match Antler's Calendar pills), Single Choice, and Multiple Choices with automatic type inference and per-column local preferences.
  - **Formulas & Fill Handle** — Safe built-in formula bar supporting math operators (`+`, `-`, `*`, `/`, `^`), cell/range references (`B2`, `B2:B10`, `$` anchors), and functions (`SUM`, `AVERAGE`/`AVG`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `COUNTIF`, `SUMIF`, `IF`, `ROUND`, `TODAY`, and more). Drag or double-click the lower-right fill handle to copy formulas with automatic relative reference shifting, plus optional per-column `Σ` footer summaries.
  - **Sorting, Filtering & Reordering** — Non-destructive column sorting (with optional **Apply** to write order to CSV), stacked type-aware column filters + quick search, drag-and-drop row and column reordering with automatic formula reference remapping, and virtualized scrolling for large sheets.
- **Flexible Storage Backends**
  - **Dropbox** — Browser OAuth 2.0 PKCE sync, IndexedDB offline cache, conflict resolution, and automatic sync on window focus.
  - **Google Drive** — Direct browser OAuth sync with your chosen Drive folder.
  - **Local Folder** — Direct read/write access via Tauri filesystem plugins on desktop (or browser File System Access API on web).
  - **Demo Mode** — Try the workspace immediately with built-in sample notes.
- **15 Curated Themes & Typography** — System, Red Graphite, Dark Graphite, Sepia Paper, Solarized Light/Dark, Nord, Dracula, Tokyo Night, Gruvbox Dark, Rosé Pine / Dawn, Catppuccin Mocha / Latte, and Panic Mode, plus built-in or custom local fonts and adjustable font size (`12px–24px`), line height, paragraph spacing, and note width.
- **Local AI Assistant (Desktop)** — Built-in AI panel (`Cmd/Ctrl + Shift + A`) that runs your locally installed **Claude Code (`claude`)**, **Antigravity (`agy`)**, **GitHub Copilot CLI (`copilot`)**, or a custom CLI directly against your open note or workspace — with zero API keys required.
- **REST API & Remote MCP Server** — Optional Netlify Functions exposing `/api/notes`, `/api/tags`, `/openapi.json`, and a Streamable HTTP MCP endpoint at `/mcp` so AI agents and scripts can search, read, create, and update your Dropbox notes.

---

## Keyboard Shortcuts

### Global & Workspace

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + S` | Save current note (or download in read-only local mode) |
| `Cmd/Ctrl + N` | Open **New Note** dialog (`.md`, `.txt`, `.canvas`, or `.csv`) |
| `Cmd/Ctrl + \` | Toggle **Focus Mode** (hide both tags sidebar and note list) |
| `Cmd/Ctrl + Shift + \` | Toggle **Tags Sidebar** |
| `Cmd/Ctrl + Shift + A` | Toggle **Local AI Assistant** pane (Desktop) |
| `Cmd/Ctrl + =` or `Cmd/Ctrl + +` | Increase editor font size |
| `Cmd/Ctrl + -` | Decrease editor font size |
| `Cmd/Ctrl + 0` | Reset editor font size to `16px` |

### Markdown Editor (Live & Source)

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + Shift + H` | Toggle `==highlight==` on selection |
| `Cmd/Ctrl + Shift + X` | Toggle `~~strikethrough~~` on selection |
| `Tab` / `Shift + Tab` | Indent / outdent |
| `Cmd/Ctrl + Z` | Undo |
| `Cmd/Ctrl + Shift + Z` | Redo |
| `Cmd/Ctrl + Click` on link | Open external Markdown link in a new tab |
| `Cmd/Ctrl + Click` on `#tag` | Filter sidebar by that tag |
| `Click` on `[[wikilink]]` / `[^fn]` | Jump to linked note or footnote definition |

### Note List & Canvas Editor

| Shortcut | Action |
| --- | --- |
| `Enter` / `Space` | Open focused note card in the note list |
| `Cmd/Ctrl + Scroll` | Zoom in / out on `.canvas` |
| `Delete` / `Backspace` | Delete selected node or edge (editable `.canvas`) |
| `Escape` | Cancel connect mode or exit fullscreen (`.canvas`) |
| `Enter` / `Shift + Enter` | Commit card edit / insert newline while editing a canvas node |

### CSV Spreadsheet Editor

| Shortcut / Gesture | Action |
| --- | --- |
| `Arrow keys` / `Tab` / `Shift + Tab` | Navigate between cells |
| `Enter` / `F2` | Edit selected cell (or open date / choice picker) |
| `Space` | Toggle Checkmark cell |
| `Backspace` / `Delete` | Clear selected cell |
| `Drag` lower-right fill handle | Copy value or formula across rows/columns (auto-shifts relative cell references) |
| `Double-click` fill handle | Auto-fill formula or value down to the last contiguous data row |
| `Drag` column header / row number | Reorder columns or rows (automatically remaps formula references) |

---

## REST API

The Netlify Functions in `netlify/functions/` expose a JSON REST API backed by your Dropbox notes folder.

### Authentication & Rate Limits

- Send a Bearer token header on all `/api/*` requests:
  ```http
  Authorization: Bearer <NOTES_API_TOKEN>
  ```
- Verified using constant-time comparison against `NOTES_API_TOKEN` (with `MCP_BEARER_TOKEN` fallback). Fails closed if no token is configured.
- Rate limited to **100 requests per 60 seconds** per IP and domain.
- OpenAPI 3.1.0 schema is available at `GET /openapi.json` (unauthenticated, ready to import into API clients or ChatGPT Actions).

### Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/notes` | List recent notes, or search with `?q=<keyword>&tag=<tag>&folder=<subpath>&limit=<n>` (default limit: `50` list, `25` search, max `200`) |
| `POST` | `/api/notes` | Create a new note. JSON body: `{ "content": "...", "path?": "work/plan.md", "title?": "Plan", "folder?": "work", "overwrite?": false }` |
| `GET` | `/api/notes/{path}` | Read a single note (returns `content`, `title`, `snippet`, `tags`, `rev`, `serverModified`) |
| `PUT` | `/api/notes/{path}` | Replace full note content. JSON body: `{ "content": "...", "rev?": "<dropbox-rev>" }` (`rev` enables conflict protection) |
| `PATCH` | `/api/notes/{path}` | Append or prepend text without rewriting the full file. JSON body: `{ "append": "..." }`, `{ "prepend": "..." }`, or `{ "text": "...", "position": "append"\|"prepend", "separator?": "\n\n" }` |
| `GET` | `/api/tags` | List Bear-style `#tags` and their note counts (optional `?folder=<subpath>`) |
| `GET` | `/openapi.json` | Serve the OpenAPI 3.1.0 specification |

### Example Requests

```bash
# Search notes by keyword and tag
curl -H "Authorization: Bearer $NOTES_API_TOKEN" \
  "https://your-site.netlify.app/api/notes?q=roadmap&tag=work"

# Create a note
curl -X POST "https://your-site.netlify.app/api/notes" \
  -H "Authorization: Bearer $NOTES_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title": "Weekly Sync", "folder": "work", "content": "# Weekly Sync\n\n#work/meetings\n\n- Review milestones"}'

# Append a line to an existing note
curl -X PATCH "https://your-site.netlify.app/api/notes/work/Weekly%20Sync.md" \
  -H "Authorization: Bearer $NOTES_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"append": "- Follow up on release checklist"}'
```

---

## MCP Server

A remote **Model Context Protocol (MCP)** server is served at `POST /mcp` (`netlify/functions/mcp.mts`) using the Streamable HTTP transport (`@modelcontextprotocol/sdk`, server name `antler-notes`).

- **Authentication:** `Authorization: Bearer <NOTES_API_TOKEN>`
- **Rate Limit:** 100 requests per 60 seconds per IP and domain

### Available Tools

| Tool | Access | Description |
| --- | --- | --- |
| `list_notes` | Read-only | List Markdown notes sorted by most recently modified (`folder?`, `limit?` 1–200) |
| `search_notes` | Read-only | Search notes by full-text `query` and/or Bear-style `#tag` (`folder?`, `limit?` 1–100) |
| `read_note` | Read-only | Read full Markdown content, tags, title, and `rev` for a given `path` |
| `list_tags` | Read-only | List Bear-style `#tags` and their note counts (`folder?`) |
| `create_note` | Write | Create a new Markdown note (`content`, `path?`, `title?`, `folder?`, `overwrite?`) |
| `update_note` | Write | Replace an existing note's content (`path`, `content`, optional `rev` for conflict protection) |
| `append_to_note` | Write | Append or prepend text to an existing note (`path`, `text`, `position?`, `separator?`) |

### Connecting an MCP Client

Add the remote server to your MCP client configuration (such as Claude Code, Cursor, or any Streamable HTTP MCP client):

```json
{
  "mcpServers": {
    "antler-notes": {
      "url": "https://your-site.netlify.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_NOTES_API_TOKEN"
      }
    }
  }
}
```

---

## Web Deployment (Netlify & Local Development)

### Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

Vite serves the app at `http://localhost:5173`. To also test the Netlify Functions (`/api/*`, `/mcp`, `/openapi.json`) locally, run with the Netlify CLI:

```bash
npx netlify dev
```

### Environment Variables

See `.env.example` for the full list:

| Variable | Scope | Required | Description |
| --- | --- | --- | --- |
| `VITE_DROPBOX_APP_KEY` | Client (public) | Optional | Pre-fills the Dropbox App Key (OAuth PKCE public client ID) |
| `VITE_DROPBOX_DEFAULT_FOLDER` | Client (public) | Optional | Default Dropbox folder path (defaults to `/Notes`) |
| `VITE_GOOGLE_CLIENT_ID` | Client (public) | Optional | Google OAuth Client ID for Google Drive mode |
| `NOTES_API_TOKEN` | Server (secret) | For API/MCP | Bearer token protecting `/api/*` and `/mcp` (generate with `openssl rand -hex 32`) |
| `DROPBOX_REFRESH_TOKEN` | Server (secret) | For API/MCP | Dropbox OAuth refresh token used by server-side functions |
| `DROPBOX_APP_KEY` | Server (secret) | For API/MCP | Dropbox App Key used to mint short-lived access tokens |
| `DROPBOX_APP_SECRET` | Server (secret) | Optional | Only required if `DROPBOX_REFRESH_TOKEN` was created with a confidential OAuth client (not PKCE) |
| `DROPBOX_NOTES_FOLDER` | Server | Optional | Dropbox root folder for API/MCP (falls back to `VITE_DROPBOX_DEFAULT_FOLDER` or `/Notes`) |
| `NOTES_ALLOWED_ORIGIN` | Server | Optional | Restrict CORS `Access-Control-Allow-Origin` (defaults to `*`) |

### Deploying to Netlify

`netlify.toml` is already configured with:
- Build command: `npm run build` (`tsc --noEmit && vite build`)
- Publish directory: `dist`
- SPA fallback redirect (`/* -> /index.html`, `200`)
- Security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`)
- Serverless functions in `netlify/functions/`

1. Connect the repository to Netlify (or deploy via `npx netlify deploy --prod`).
2. Add any desired environment variables in **Site configuration → Environment variables** (mark `NOTES_API_TOKEN`, `DROPBOX_REFRESH_TOKEN`, and `DROPBOX_APP_SECRET` as secret/Functions-scoped).
3. In your Dropbox App Console (and/or Google Cloud Console), add your deployed site URL (e.g., `https://your-site.netlify.app/`) as an allowed OAuth Redirect URI.

---

## Installing on macOS

### Option 1: Homebrew Cask (Apple Silicon)

```bash
brew tap debbyca/antler https://github.com/debbyca/bear-margin.git
brew install --cask debbyca/antler/antler
```

**Updating to a newer version via Homebrew:**

```bash
brew update
brew upgrade --cask debbyca/antler/antler
```

*(Note: Once installed, use `brew upgrade --cask` rather than `brew install --cask`. If you also mirror `Casks/antler.rb` in a `debbyca/homebrew-tap` repo, users can run `brew upgrade --cask debbyca/tap/antler`.)*

### Option 2: Direct `.dmg` Download

Download `Antler_<version>_aarch64.dmg` from [GitHub Releases](https://github.com/debbyca/bear-margin/releases) and drag **Antler.app** into `/Applications`.

### First Launch (Unsigned App)

Antler is currently not signed with a paid Apple Developer ID certificate. If macOS Gatekeeper blocks it on first launch, clear the quarantine attribute once:

```bash
xattr -cr /Applications/Antler.app
```

*(Alternatively, open **System Settings → Privacy & Security** and click **Open Anyway**.)*

---

## Compiling the Desktop App (Tauri 2)

Antler uses **Tauri 2** (`src-tauri/`) with native dialog and filesystem plugins (`tauri-plugin-dialog`, `tauri-plugin-fs`) for direct local folder editing.

### Prerequisites

- **Node.js** (18+) and `npm`
- **Rust toolchain** (Rust `1.92+` / `edition = "2024"`, installed via [rustup](https://rustup.rs/))
- **Platform build tools:**
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Windows:** Microsoft C++ Build Tools & WebView2
  - **Linux:** `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`

### Run in Desktop Dev Mode

```bash
npm install
npx tauri dev
```

### Compile Production Release

**macOS:**
```bash
npm run build:mac
```

**Other platforms (Windows / Linux):**
```bash
npx tauri build
```

`tauri build` automatically runs `npm run build` first, compiles the Rust binary in release mode, and generates native bundles under `src-tauri/target/release/bundle/`:
- **macOS App Bundle:** `src-tauri/target/release/bundle/macos/Antler.app`
- **macOS Disk Image:** `src-tauri/target/release/bundle/dmg/Antler_1.7.0_aarch64.dmg` (or `x64` on Intel Macs)

To publish a new macOS release for Homebrew:

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, then run `npm run build:mac`.
2. Refresh [Casks/antler.rb](Casks/antler.rb) with the new version and `.dmg` SHA-256:
   ```bash
   npm run cask:update
   ```
3. Create a GitHub Release tagged `mac-<version>` (e.g., `mac-1.7.0`) and attach `Antler_<version>_aarch64.dmg`.
4. Commit and push the updated `Casks/antler.rb` to `main` so `brew update && brew upgrade --cask debbyca/antler/antler` picks up the new release.

### Desktop OAuth Setup (Dropbox, Google Drive & Google Calendar)

The desktop app signs in through your system default browser using a local loopback callback (`http://localhost:43821/oauth/callback`):

- **Dropbox:** In the Dropbox App Console under **Settings → OAuth 2 → Redirect URIs**, add `http://localhost:43821/oauth/callback`.
- **Google Drive & Google Calendar:**
  - Enable the **Google Drive API** (for Drive notes) and/or **Google Calendar API** (for two-way Calendar sync) in Google Cloud Console. Both share the same OAuth Client ID & Secret.
  - **Recommended (Desktop app Client ID):** In **Google Cloud Console → Credentials**, click **+ Create Credentials → OAuth client ID → Desktop app**, and paste both the **Client ID** and **Client Secret** into Antler. No redirect URI configuration is required, and sessions refresh automatically in the background.
  - **Existing Web application Client ID:** Open your Web OAuth client in **Google Cloud Console → Credentials**, scroll to **Authorized redirect URIs** (separate from *Authorized JavaScript origins*), add `http://localhost:43821/oauth/callback`, click **Save**, and wait ~30 seconds before signing in.

### Local AI CLI Support (Desktop)

In the desktop app, press `Cmd/Ctrl + Shift + A` (or click the **✦** icon in the toolbar) to open the **Local AI Assistant** pane. Antler automatically detects locally installed AI CLIs from your shell `PATH` and standard macOS/Unix install locations (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, NVM, etc.):

- **Claude Code** (`claude`) — runs `claude -p ... --output-format text --no-session-persistence --tools ""`
- **Antigravity** (`agy`) — runs `agy -p ... --output-format text`
- **GitHub Copilot CLI** (`copilot`) — runs `copilot -s -p ...`
- **Custom CLI** — configure any custom binary path and optional model override in **Settings → Local AI CLIs (Desktop)**

### Regenerating App Icons

To update the desktop icon set from a `1024×1024` PNG source image:

```bash
npx tauri icon path/to/icon-1024.png
```
