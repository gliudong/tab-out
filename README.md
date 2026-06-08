# Tab Out

**Keep tabs on your tabs.**

A Chrome extension that replaces your new tab page with a powerful dashboard for managing all your open tabs. Group by domain, detect duplicates, save for later, and close tabs with satisfying confetti explosions.

100% local. No server. No account. No external API calls.

---

## Quick Start

### Option 1: Manual Installation

```bash
git clone https://github.com/zarazhangrui/tab-out.git
```

Then in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `extension/` folder

### Option 2: Install with a Coding Agent

Send your coding agent (Claude Code, Codex, etc.) this repo and say **"install this"**:

```
https://github.com/zarazhangrui/tab-out
```

---

## Features

### 🗂️ Smart Tab Grouping

- **Domain-based grouping** — Tabs automatically grouped by website
- **Friendly names** — GitHub instead of github.com, Gmail instead of google.com
- **Homepages section** — Gmail inbox, X home, YouTube, LinkedIn pulled into their own group
- **Collapsible groups** — Click to expand/collapse, state saved automatically
- **Drag & drop reordering** — Rearrange groups to your preference

### 🔍 Duplicate Detection

- **Exact duplicates** — Same URL opened multiple times
- **Semantic duplicates** — Same page with tracking parameters (customizable)
- **Smart badges** — Orange for exact dupes, blue for similar
- **One-click cleanup** — Keep one copy or close all duplicates
- **Review modal** — See all duplicates before deciding

### 📌 Save for Later

- **Right sidebar checklist** — Save tabs you want to revisit
- **Active & Archive** — Separate pending and completed items
- **Editable details** — Add titles and descriptions
- **Export to JSON** — Backup your saved items
- **Click to open** — Open saved items directly in current tab

### 🔗 Chrome Native Tab Groups

- **Create tab groups** — Turn domains into Chrome native tab groups
- **Auto color assignment** — Consistent colors based on domain
- **Batch operations** — Group all tabs or specific domains

### ✨ Interactive Experience

- **Hover actions** — Bookmark and close buttons appear on hover
- **Sound effects** — Satisfying "swoosh" when closing tabs
- **Confetti animations** — Celebrate closing tabs and reaching "Inbox Zero"
- **Toast notifications** — Instant feedback on actions
- **Empty state celebration** — Greetings and confetti when all tabs are closed

### 🔍 Search & Navigation

- **Quick search** — Press `/` to focus search box
- **Fuzzy matching** — Search titles and URLs
- **Category navigation** — All Tabs, Home, Saved, Duplicates

### ⚙️ Custom Configuration

Create `extension/config.local.js` to customize behavior:

```javascript
// Custom landing page patterns
const LOCAL_LANDING_PAGE_PATTERNS = [
  { hostname: 'example.com', pathExact: ['/'] },
];

// Custom grouping rules
const LOCAL_CUSTOM_GROUPS = [
  {
    groupKey: 'my-group',
    groupLabel: 'My Custom Group',
    hostname: 'example.com',
    pathPrefix: '/blog/'
  },
];

// URL normalization for semantic duplicates
const LOCAL_NORMALIZATION_RULES = [
  {
    hostname: ['github.com'],
    pathPattern: /\/[^/]+\/[^/]+\/(tree|blob|edit|raw)\//,
    normalize: (url) => {
      // Remove commit hashes from GitHub URLs
      return url.split('/').slice(0, 7).join('/');
    }
  },
];
```

---

## Technical Details

### Architecture

- **Extension Type:** Chrome Manifest V3
- **Storage:** `chrome.storage.local` (100% local, no server)
- **Sound:** Web Audio API (synthesized, no audio files)
- **Animations:** CSS transitions + JavaScript confetti particles
- **No build process:** Pure HTML, CSS, JavaScript

### Data Privacy

- All data stored locally in your browser
- No external API calls
- No analytics or tracking
- No account required
- Export functionality for data portability

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `/` | Focus search box |
| `ESC` | Close modal dialogs |
| `Cmd/Ctrl + Enter` | Save edits |

---

## Development

The extension folder contains everything:

```
extension/
├── manifest.json       # Chrome extension config
├── index.html          # Main UI
├── app.js              # Core logic (~2000 lines)
├── style.css           # All styling
└── config.local.js     # (Optional) Custom config (gitignored)
```

To reload after changes: click the refresh icon on the Tab extension card at `chrome://extensions`.

---

## License

MIT
