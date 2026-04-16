# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Tab Out is a Chrome extension (Manifest V3) that replaces the new tab page with a dashboard of all open tabs, grouped by domain. It's a pure extension—no server, no Node.js, no build process. All data is stored locally in `chrome.storage.local`.

### Key Features
- Tabs grouped by domain with special handling for "homepages" (Gmail inbox, X home, etc.)
- Close tabs with a synthesized "swoosh" sound + CSS confetti animation
- Duplicate tab detection and one-click cleanup
- "Save for later" checklist for tabs you want to close but revisit
- 100% local—no external API calls or data transmission

## Development Setup

To load the extension into Chrome:
1. Open `chrome://extensions`
2. Enable "Developer mode" (top-right toggle)
3. Click "Load unpacked" and select the `extension/` folder
4. Open a new tab to see Tab Out

To reload after code changes: click the refresh icon on the Tab extension card at `chrome://extensions`.

## Architecture

The `extension/` folder contains the entire application:

- **manifest.json**: Chrome extension configuration (permissions, background worker, newtab override)
- **background.js**: Service worker that maintains the toolbar badge count (green ≤10 tabs, amber 11-20, red 21+)
- **index.html**: Main UI—the new tab page. Two-column layout (open tabs + saved sidebar)
- **app.js**: Core application logic (~1400 lines). Handles tab querying, grouping, rendering, and all user actions
- **style.css**: All styling (uses CSS custom properties for theming)
- **config.local.js**: **(Optional, gitignored)** Personal config for custom landing page patterns and grouping rules

### Key Patterns in app.js

**Tab Grouping Logic** (lines 1030-1143):
- Landing pages (Gmail inbox, X home, etc.) are identified by `LANDING_PAGE_PATTERNS` and grouped separately
- Custom grouping rules can be added via `config.local.js` (see `LOCAL_CUSTOM_GROUPS`)
- Default grouping: by hostname, with friendly name mapping in `FRIENDLY_DOMAINS`

**Event Delegation** (lines 1184-1434):
- All button clicks handled by a single document-level listener
- Uses `data-action` attributes to identify actions (e.g., `data-action="close-domain-tabs"`)
- Walks up the DOM via `closest()` to find the action element

**Chrome APIs**:
- `chrome.tabs.query()` to fetch all open tabs
- `chrome.tabs.remove()` to close tabs
- `chrome.storage.local.get/set()` for saved tabs persistence
- `chrome.windows.getCurrent()` for multi-window tab focusing

**No external dependencies**:
- Sound effects: Web Audio API (synthesized noise sweep, no audio files)
- Animations: CSS transitions + requestAnimationFrame for confetti
- Favicons: Google's favicon service (`https://www.google.com/s2/favicons?domain=...`)

## Custom Configuration

Users can extend Tab Out behavior by creating `extension/config.local.js` (gitignored):

```javascript
// Define custom landing page patterns
const LOCAL_LANDING_PAGE_PATTERNS = [
  { hostname: 'example.com', pathExact: ['/'] },
];

// Define custom grouping rules (e.g., merge subdomains)
const LOCAL_CUSTOM_GROUPS = [
  {
    groupKey: 'my-custom-group',
    groupLabel: 'My Custom Group',
    hostname: 'example.com',
    pathPrefix: '/blog/'
  },
];
```

If `config.local.js` doesn't exist, the app uses sensible defaults defined in `app.js`.

## Important Constraints

- This is a **Manifest V3** extension—service workers cannot use DOM APIs or persistent background pages
- All `chrome.tabs` calls must happen in the extension page (app.js) or background.js—they cannot be called from content scripts
- The "Saved for later" feature uses `chrome.storage.local` with this data shape:
  ```javascript
  {
    deferred: [
      { id: "1712345678901", url: "...", title: "...", savedAt: "...", completed: false, dismissed: false }
    ]
  }
  ```
