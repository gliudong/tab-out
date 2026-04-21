# Tab Out - Changelog

All notable changes to the Tab Out Chrome extension.

---

## [Unreleased]

### Added
- **Left Filter Strip** - Quick filter buttons for All, Homepages, Saved, and Duplicates
- **Search Bar** - Real-time tab filtering with keyboard shortcut (`/` to focus)
- **Collapsible Sidebar** - Drag-to-resize "Saved for Later" panel with collapse/expand functionality
- **Drag-and-Drop Reordering** - Drag domain cards to reorder them, with visual feedback
- **State Persistence** - Sidebar collapse state, width, and domain card order saved across sessions
- **Responsive Design** - Improved mobile layout with horizontal filter strip and stacked sidebar

### Fixed
- Content Security Policy (CSP) violation - Removed inline event handlers from favicons
- Footer positioning - Fixed footer layout in new three-panel structure
- SVG centering - Fixed collapse button SVG alignment
- Sidebar expand button - Fixed positioning and visibility when sidebar is collapsed

### Changed
- Layout structure - Moved from two-column to flexible three-panel design
- HTML structure - Reorganized container hierarchy for better layout control
- Event handling - Improved event delegation for new UI elements

---

## [0.1.0] - 2026-04-21

### Initial Release
- Domain-based tab grouping
- Landing page detection (Gmail inbox, X home, etc.)
- Duplicate tab detection and cleanup
- "Saved for Later" checklist with archive
- Close tab with sound effect and confetti animation
- Tab count badge with color-coded states
- 100% local - no external API calls or data transmission

---

## Versioning Convention

This project follows [Semantic Versioning](https://semver.org/):

- **MAJOR** version - Breaking changes or major new features
- **MINOR** version - New features (backwards compatible)
- **PATCH** version - Bug fixes (backwards compatible)

## Format

- **Added** - New features
- **Changed** - Changes in existing functionality
- **Deprecated** - Soon-to-be removed features
- **Removed** - Removed features
- **Fixed** - Bug fixes
- **Security** - Security vulnerability fixes
