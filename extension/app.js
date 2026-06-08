/* ================================================================
   Tab Out — Dashboard App (Pure Extension Edition)

   This file is the brain of the dashboard. Now that the dashboard
   IS the extension page (not inside an iframe), it can call
   chrome.tabs and chrome.storage directly — no postMessage bridge needed.

   What this file does:
   1. Reads open browser tabs directly via chrome.tabs.query()
   2. Groups tabs by domain with a landing pages category
   3. Renders domain cards, banners, and stats
   4. Handles all user actions (close tabs, save for later, focus tab)
   5. Stores "Saved for Later" tabs in chrome.storage.local (no server)
   ================================================================ */

'use strict';


/* ----------------------------------------------------------------
   CHROME TABS — Direct API Access

   Since this page IS the extension's new tab page, it has full
   access to chrome.tabs and chrome.storage. No middleman needed.
   ---------------------------------------------------------------- */

// All open tabs — populated by fetchOpenTabs()
let openTabs = [];

/**
 * fetchOpenTabs()
 *
 * Reads all currently open browser tabs directly from Chrome.
 * Sets the extensionId flag so we can identify Tab Out's own pages.
 */
async function fetchOpenTabs() {
  // 清理规范化缓存以确保最新状态
  URL_NORMALIZER.clearCache();

  try {
    const extensionId = chrome.runtime.id;
    // The new URL for this page is now index.html (not newtab.html)
    const newtabUrl = `chrome-extension://${extensionId}/index.html`;

    const tabs = await chrome.tabs.query({});
    openTabs = tabs.map(t => ({
      id:         t.id,
      url:        t.url,
      title:      t.title,
      windowId:   t.windowId,
      active:     t.active,
      favIconUrl: t.favIconUrl || null, // Chrome's detected favicon URL
      // Flag Tab Out's own pages so we can detect duplicate new tabs
      isTabOut:   t.url === newtabUrl || t.url === 'chrome://newtab/',
    }));
  } catch {
    // chrome.tabs API unavailable (shouldn't happen in an extension page)
    openTabs = [];
  }
}

/**
 * closeTabsByUrls(urls)
 *
 * Closes all open tabs whose hostname matches any of the given URLs.
 * After closing, re-fetches the tab list to keep our state accurate.
 *
 * Special case: file:// URLs are matched exactly (they have no hostname).
 */
async function closeTabsByUrls(urls) {
  if (!urls || urls.length === 0) return;

  // Separate file:// URLs (exact match) from regular URLs (hostname match)
  const targetHostnames = [];
  const exactUrls = new Set();

  for (const u of urls) {
    if (u.startsWith('file://')) {
      exactUrls.add(u);
    } else {
      try { targetHostnames.push(new URL(u).hostname); }
      catch { /* skip unparseable */ }
    }
  }

  const allTabs = await chrome.tabs.query({});
  const toClose = allTabs
    .filter(tab => {
      const tabUrl = tab.url || '';
      if (tabUrl.startsWith('file://') && exactUrls.has(tabUrl)) return true;
      try {
        const tabHostname = new URL(tabUrl).hostname;
        return tabHostname && targetHostnames.includes(tabHostname);
      } catch { return false; }
    })
    .map(tab => tab.id);

  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

/**
 * closeTabsExact(urls)
 *
 * Closes tabs by exact URL match (not hostname). Used for landing pages
 * so closing "Gmail inbox" doesn't also close individual email threads.
 */
async function closeTabsExact(urls) {
  if (!urls || urls.length === 0) return;
  const urlSet = new Set(urls);
  const allTabs = await chrome.tabs.query({});
  const toClose = allTabs.filter(t => urlSet.has(t.url)).map(t => t.id);
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

/**
 * focusTab(url)
 *
 * Switches Chrome to the tab with the given URL (exact match first,
 * then hostname fallback). Also brings the window to the front.
 */
async function focusTab(url) {
  if (!url) return;
  const allTabs = await chrome.tabs.query({});
  const currentWindow = await chrome.windows.getCurrent();

  // Try exact URL match first
  let matches = allTabs.filter(t => t.url === url);

  // Fall back to hostname match
  if (matches.length === 0) {
    try {
      const targetHost = new URL(url).hostname;
      matches = allTabs.filter(t => {
        try { return new URL(t.url).hostname === targetHost; }
        catch { return false; }
      });
    } catch {}
  }

  if (matches.length === 0) return;

  // Prefer a match in a different window so it actually switches windows
  const match = matches.find(t => t.windowId !== currentWindow.id) || matches[0];
  await chrome.tabs.update(match.id, { active: true });
  await chrome.windows.update(match.windowId, { focused: true });
}

/**
 * closeDuplicateTabs(urls, keepOne)
 *
 * Closes duplicate tabs for the given list of URLs.
 * keepOne=true → keep one copy of each, close the rest.
 * keepOne=false → close all copies.
 */
async function closeDuplicateTabs(urls, keepOne = true) {
  const allTabs = await chrome.tabs.query({});
  const toClose = [];

  for (const url of urls) {
    const matching = allTabs.filter(t => t.url === url);
    if (keepOne) {
      const keep = matching.find(t => t.active) || matching[0];
      for (const tab of matching) {
        if (tab.id !== keep.id) toClose.push(tab.id);
      }
    } else {
      for (const tab of matching) toClose.push(tab.id);
    }
  }

  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

/**
 * closeSemanticDuplicateTabs(normalizedUrls, keepOne)
 *
 * 关闭语义重复的标签页
 * @param {string[]} normalizedUrls - 规范化后的URL列表
 * @param {boolean} keepOne - 是否每个URL保留一个
 */
async function closeSemanticDuplicateTabs(normalizedUrls, keepOne = true) {
  const allTabs = await chrome.tabs.query({});
  const toClose = [];

  for (const normalizedUrl of normalizedUrls) {
    // 找出所有规范化后匹配的标签
    const matching = allTabs.filter(t => URL_NORMALIZER.normalize(t.url) === normalizedUrl);

    if (keepOne) {
      const keep = matching.find(t => t.active) || matching[0];
      for (const tab of matching) {
        if (tab.id !== keep.id) toClose.push(tab.id);
      }
    } else {
      for (const tab of matching) toClose.push(tab.id);
    }
  }

  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

/**
 * closeTabOutDupes()
 *
 * Closes all duplicate Tab Out new-tab pages except the current one.
 */
async function closeTabOutDupes() {
  const extensionId = chrome.runtime.id;
  const newtabUrl = `chrome-extension://${extensionId}/index.html`;

  const allTabs = await chrome.tabs.query({});
  const currentWindow = await chrome.windows.getCurrent();
  const tabOutTabs = allTabs.filter(t =>
    t.url === newtabUrl || t.url === 'chrome://newtab/'
  );

  if (tabOutTabs.length <= 1) return;

  // Keep the active Tab Out tab in the CURRENT window — that's the one the
  // user is looking at right now. Falls back to any active one, then the first.
  const keep =
    tabOutTabs.find(t => t.active && t.windowId === currentWindow.id) ||
    tabOutTabs.find(t => t.active) ||
    tabOutTabs[0];
  const toClose = tabOutTabs.filter(t => t.id !== keep.id).map(t => t.id);
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

/**
 * createChromeTabGroups()
 *
 * 为所有域名组创建 Chrome 原生标签组
 */
async function createChromeTabGroups() {
  try {
    // 调试信息：检查 API 可用性
    console.log('[Tab Out] Chrome APIs:', {
      hasTabsApi: typeof chrome.tabs !== 'undefined',
      hasTabGroupsApi: typeof chrome.tabGroups !== 'undefined',
      hasGroupMethod: typeof chrome.tabs?.group === 'function',
      permissions: chrome.runtime?.getManifest()?.permissions
    });

    // 验证数据
    if (!domainGroups || domainGroups.length === 0) {
      showToast('No tabs to group');
      return;
    }

    let successCount = 0;
    let errorCount = 0;
    const errors = [];

    // 处理每个域名组
    for (const group of domainGroups) {
      try {
        if (!group.tabs || group.tabs.length === 0) continue;

        // 提取标签 ID
        const tabIds = group.tabs.map(tab => tab.id).filter(Boolean);

        if (tabIds.length === 0) continue;

        console.log(`[Tab Out] Grouping ${group.domain} with tabs:`, tabIds);

        // 创建 Chrome 标签组
        const groupId = await chrome.tabs.group({
          tabIds: tabIds
        });

        console.log(`[Tab Out] Created group ${groupId} for ${group.domain}`);

        // 设置组标题和颜色
        const groupTitle = group.label || friendlyDomain(group.domain);
        const groupColor = getDomainColor(group.domain);

        await chrome.tabGroups.update(groupId, {
          title: groupTitle,
          color: groupColor
        });

        successCount++;
      } catch (error) {
        errorCount++;
        errors.push(`${group.domain}: ${error.message}`);
        console.error(`[Tab Out] Error grouping ${group.domain}:`, error);
      }
    }

    // 用户反馈
    if (successCount > 0) {
      showToast(`Created ${successCount} tab group${successCount > 1 ? 's' : ''}`);
    }

    if (errorCount > 0) {
      console.error('[Tab Out] Grouping errors:', errors);
      if (successCount === 0) {
        showToast('Failed to create tab groups');
      } else {
        showToast(`Created ${successCount} group${successCount > 1 ? 's' : ''}, ${errorCount} failed`);
      }
    }

    // 刷新仪表板
    await renderStaticDashboard();

  } catch (error) {
    console.error('[Tab Out] Failed to create tab groups:', error);
    // 检查是否是权限问题
    if (error.message && error.message.includes('permission')) {
      showToast('Tab groups permission required. Please reload the extension.');
    } else if (error.message && error.message.includes('not supported')) {
      showToast('Tab groups not supported in this Chrome version');
    } else {
      showToast(`Failed: ${error.message}`);
    }
  }
}

/**
 * createDomainTabGroup(domain)
 *
 * 为单个域名创建 Chrome 标签组
 */
async function createDomainTabGroup(domain) {
  try {
    const group = domainGroups.find(g => g.domain === domain);
    if (!group || !group.tabs || group.tabs.length === 0) {
      showToast('No tabs to group');
      return;
    }

    const tabIds = group.tabs.map(tab => tab.id).filter(Boolean);
    const groupId = await chrome.tabs.group({
      tabIds: tabIds
    });

    await chrome.tabGroups.update(groupId, {
      title: group.label || friendlyDomain(domain),
      color: getDomainColor(domain)
    });

    showToast(`Created group for ${group.label || friendlyDomain(domain)}`);
    await renderStaticDashboard();
  } catch (error) {
    console.error('[Tab Out] Failed to create domain group:', error);
    // 检查是否是权限问题
    if (error.message && error.message.includes('permission')) {
      showToast('Tab groups permission required. Please reload the extension.');
    } else if (error.message && error.message.includes('not supported')) {
      showToast('Tab groups not supported in this Chrome version');
    } else {
      showToast('Failed to create tab group');
    }
  }
}


/* ----------------------------------------------------------------
   DUPLICATES MODAL FUNCTIONS
   ---------------------------------------------------------------- */

/**
 * openDuplicatesModal()
 *
 * Opens a modal showing all duplicate tabs for review.
 */
function openDuplicatesModal() {
  const modal = document.getElementById('dupesModal');
  const body = document.getElementById('dupesModalBody');
  const subtitle = document.getElementById('dupesModalSubtitle');

  // Collect all duplicates
  const duplicates = [];
  const urlCounts = {};

  for (const tab of openTabs) {
    if (tab.isTabOut) continue;
    urlCounts[tab.url] = (urlCounts[tab.url] || 0) + 1;
  }

  for (const tab of openTabs) {
    if (tab.isTabOut) continue;
    if (urlCounts[tab.url] > 1 && !duplicates.find(d => d.url === tab.url)) {
      duplicates.push(tab);
    }
  }

  if (duplicates.length === 0) {
    subtitle.textContent = 'No duplicates found';
    body.innerHTML = '<p style="text-align:center;color:var(--color-text-muted);padding:var(--space-4);">No duplicate tabs detected.</p>';
  } else {
    subtitle.textContent = `${duplicates.length} duplicate URL${duplicates.length > 1 ? 's' : ''} found`;

    body.innerHTML = duplicates.map(tab => {
      const letter = (new URL(tab.url).hostname || '?')[0].toUpperCase();
      return `
        <div class="dupe-item">
          <input type="checkbox" checked data-dupe-url="${encodeURIComponent(tab.url)}">
          <div class="dupe-item__favicon" style="background:${getColorForHostname(new URL(tab.url).hostname)}">${letter}</div>
          <div class="dupe-item__content">
            <div class="dupe-item__title">${tab.title || 'Untitled'}</div>
            <div class="dupe-item__url">${new URL(tab.url).hostname}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

/**
 * closeDuplicatesModal()
 *
 * Closes the duplicates modal.
 */
function closeDuplicatesModal() {
  const modal = document.getElementById('dupesModal');
  modal.classList.remove('active');
  document.body.style.overflow = '';
}

/**
 * closeSelectedDuplicates()
 *
 * Closes all selected duplicate tabs from the modal.
 */
async function closeSelectedDuplicates() {
  const body = document.getElementById('dupesModalBody');
  const checked = body.querySelectorAll('input[type="checkbox"]:checked');

  if (checked.length === 0) {
    showToast('No tabs selected');
    return;
  }

  const urls = Array.from(checked).map(cb => decodeURIComponent(cb.dataset.dupeUrl));
  await closeDuplicateTabs(urls, true); // Keep one copy

  closeDuplicatesModal();
  playCloseSound();
  showToast(`Closed duplicates for ${urls.length} URL${urls.length > 1 ? 's' : ''}`);

  // Re-render to update counts
  await renderDashboard();
}

/**
 * getColorForHostname(hostname)
 *
 * Generates a consistent color for a given hostname.
 */
function getColorForHostname(hostname) {
  const colors = ['#24292f', '#f48024', '#4285f4', '#0d7377', '#6366f1', '#f24e1e', '#ff4757', '#10b981'];
  let hash = 0;
  for (let i = 0; i < hostname.length; i++) {
    hash = hostname.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}


/* ----------------------------------------------------------------
   SAVED FOR LATER — chrome.storage.local

   Replaces the old server-side SQLite + REST API with Chrome's
   built-in key-value storage. Data persists across browser sessions
   and doesn't require a running server.

   Data shape stored under the "deferred" key:
   [
     {
       id: "1712345678901",          // timestamp-based unique ID
       url: "https://example.com",
       title: "Example Page",
       savedAt: "2026-04-04T10:00:00.000Z",  // ISO date string
       completed: false,             // true = checked off (archived)
       dismissed: false              // true = dismissed without reading
     },
     ...
   ]
   ---------------------------------------------------------------- */

/**
 * saveTabForLater(tab)
 *
 * Saves a single tab to the "Saved for Later" list in chrome.storage.local.
 * @param {{ url: string, title: string, description?: string, favIconUrl?: string }} tab
 */
async function saveTabForLater(tab) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  deferred.push({
    id:          Date.now().toString(),
    url:         tab.url,
    title:       tab.title,
    description: tab.description || '',
    favIconUrl:  tab.favIconUrl || null, // Save Chrome's favicon URL
    savedAt:     new Date().toISOString(),
    completed:   false,
    dismissed:   false,
  });
  await chrome.storage.local.set({ deferred });
}

/**
 * getSavedTabs()
 *
 * Returns all saved tabs from chrome.storage.local.
 * Filters out dismissed items (those are gone for good).
 * Splits into active (not completed) and archived (completed).
 */
async function getSavedTabs() {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  console.log('[TabOut Debug] Raw deferred data:', deferred);
  const visible = deferred.filter(t => !t.dismissed);
  console.log('[TabOut Debug] Visible items (not dismissed):', visible);
  const result = {
    active:   visible.filter(t => !t.completed),
    archived: visible.filter(t => t.completed),
  };
  console.log('[TabOut Debug] Final result - active:', result.active.length, 'archived:', result.archived.length);
  return result;
}

/**
 * getSavedTabsMap()
 *
 * 返回已保存标签的 URL Set，用于批量检查
 */
async function getSavedTabsMap() {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const visible = deferred.filter(t => !t.dismissed);
  return new Set(visible.map(t => t.url));
}

/**
 * removeTabFromSaved(url)
 *
 * 从保存的项目中移除标签（标记为 dismissed）
 */
async function removeTabFromSaved(url) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const tab = deferred.find(t => t.url === url && !t.dismissed);
  if (tab) {
    tab.dismissed = true;
    await chrome.storage.local.set({ deferred });
  }
}

/**
 * checkOffSavedTab(id)
 *
 * Marks a saved tab as completed (checked off). It moves to the archive.
 */
async function checkOffSavedTab(id) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const tab = deferred.find(t => t.id === id);
  if (tab) {
    tab.completed = true;
    tab.completedAt = new Date().toISOString();
    await chrome.storage.local.set({ deferred });
  }
}

/**
 * dismissSavedTab(id)
 *
 * Marks a saved tab as dismissed (removed from all lists).
 */
async function dismissSavedTab(id) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const tab = deferred.find(t => t.id === id);
  if (tab) {
    tab.dismissed = true;
    await chrome.storage.local.set({ deferred });
  }
}

/**
 * updateSavedTab(id, updates)
 *
 * Updates fields of an existing saved tab (title, description).
 * @param {string} id - The tab's unique ID
 * @param {{ title?: string, description?: string }} updates - Fields to update
 */
async function updateSavedTab(id, updates) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const tab = deferred.find(t => t.id === id);
  if (tab) {
    if (updates.title !== undefined) tab.title = updates.title;
    if (updates.description !== undefined) tab.description = updates.description;
    tab.editedAt = new Date().toISOString();
    await chrome.storage.local.set({ deferred });
  }
}

/**
 * exportSavedTabs()
 *
 * Exports all saved tabs (active and archived) as a JSON file.
 * Creates a downloadable file with title, URL, description, and timestamps.
 */
async function exportSavedTabs() {
  try {
    const { active = [], archived = [] } = await getSavedTabs();
    const allItems = [...active, ...archived];

    if (allItems.length === 0) {
      showToast('No saved items to export');
      return;
    }

    // Create export data with relevant fields
    const exportData = allItems.map(item => ({
      title: item.title,
      url: item.url,
      description: item.description,
      savedAt: item.savedAt,
      completedAt: item.completedAt
    }));

    // Create downloadable JSON file
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tab-out-saved-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`Exported ${allItems.length} saved items`);
  } catch (error) {
    console.error('[tab-out] Failed to export saved tabs:', error);
    showToast('Failed to export saved items');
  }
}


/* ----------------------------------------------------------------
   UI HELPERS
   ---------------------------------------------------------------- */

/**
 * pluralize(count, singular, plural)
 *
 * Returns the singular or plural form based on count.
 * @param {number} count - The count to check
 * @param {string} singular - Singular form (e.g., 'tab')
 * @param {string} [plural] - Plural form (defaults to singular + 's')
 * @returns {string} The appropriate form
 */
function pluralize(count, singular, plural) {
  return count === 1 ? singular : (plural || singular + 's');
}

/**
 * playCloseSound()
 *
 * Plays a clean "swoosh" sound when tabs are closed.
 * Built entirely with the Web Audio API — no sound files needed.
 * A filtered noise sweep that descends in pitch, like air moving.
 */
function playCloseSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const t = ctx.currentTime;

    // Swoosh: shaped white noise through a sweeping bandpass filter
    const duration = 0.25;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Generate noise with a natural envelope (quick attack, smooth decay)
    for (let i = 0; i < data.length; i++) {
      const pos = i / data.length;
      // Envelope: ramps up fast in first 10%, then fades out smoothly
      const env = pos < 0.1 ? pos / 0.1 : Math.pow(1 - (pos - 0.1) / 0.9, 1.5);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    // Bandpass filter sweeps from high to low — creates the "swoosh" character
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(4000, t);
    filter.frequency.exponentialRampToValueAtTime(400, t + duration);

    // Volume
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(t);

    setTimeout(() => ctx.close(), 500);
  } catch {
    // Audio not supported — fail silently
  }
}

/**
 * shootConfetti(x, y)
 *
 * Shoots a burst of colorful confetti particles from the given screen
 * coordinates (typically the center of a card being closed).
 * Pure CSS + JS, no libraries.
 */
function shootConfetti(x, y) {
  const colors = [
    '#c8713a', // amber
    '#e8a070', // amber light
    '#5a7a62', // sage
    '#8aaa92', // sage light
    '#5a6b7a', // slate
    '#8a9baa', // slate light
    '#d4b896', // warm paper
    '#b35a5a', // rose
  ];

  const particleCount = 17;

  for (let i = 0; i < particleCount; i++) {
    const el = document.createElement('div');

    const isCircle = Math.random() > 0.5;
    const size = 5 + Math.random() * 6; // 5–11px
    const color = colors[Math.floor(Math.random() * colors.length)];

    el.style.cssText = `
      position: fixed;
      left: ${x}px;
      top: ${y}px;
      width: ${size}px;
      height: ${size}px;
      background: ${color};
      border-radius: ${isCircle ? '50%' : '2px'};
      pointer-events: none;
      z-index: 9999;
      transform: translate(-50%, -50%);
      opacity: 1;
    `;
    document.body.appendChild(el);

    // Physics: random angle and speed for the outward burst
    const angle   = Math.random() * Math.PI * 2;
    const speed   = 60 + Math.random() * 120;
    const vx      = Math.cos(angle) * speed;
    const vy      = Math.sin(angle) * speed - 80; // bias upward
    const gravity = 200;

    const startTime = performance.now();
    const duration  = 700 + Math.random() * 200; // 700–900ms

    function frame(now) {
      const elapsed  = (now - startTime) / 1000;
      const progress = elapsed / (duration / 1000);

      if (progress >= 1) { el.remove(); return; }

      const px = vx * elapsed;
      const py = vy * elapsed + 0.5 * gravity * elapsed * elapsed;
      const opacity = progress < 0.5 ? 1 : 1 - (progress - 0.5) * 2;
      const rotate  = elapsed * 200 * (isCircle ? 0 : 1);

      el.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px)) rotate(${rotate}deg)`;
      el.style.opacity = opacity;

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }
}

/**
 * animateCardOut(card)
 *
 * Smoothly removes a mission card: fade + scale down, then confetti.
 * After the animation, checks if the grid is now empty.
 */
function animateCardOut(card) {
  if (!card) return;

  const rect = card.getBoundingClientRect();
  shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2);

  card.classList.add('closing');
  setTimeout(() => {
    card.remove();
    checkAndShowEmptyState();
  }, 300);
}

/**
 * showToast(message)
 *
 * Brief pop-up notification at the bottom of the screen.
 */
function showToast(message) {
  const toast = document.getElementById('toast');
  document.getElementById('toastText').textContent = message;
  toast.classList.add('visible');
  setTimeout(() => toast.classList.remove('visible'), 2500);
}

/**
 * checkAndShowEmptyState()
 *
 * Shows a cheerful "Inbox zero" message when all domain cards are gone.
 */
function checkAndShowEmptyState() {
  const missionsEl = document.getElementById('openTabsMissions');
  if (!missionsEl) return;

  const remaining = missionsEl.querySelectorAll('.mission-card:not(.closing)').length;
  if (remaining > 0) return;

  missionsEl.innerHTML = `
    <div class="missions-empty-state">
      <div class="empty-checkmark">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
        </svg>
      </div>
      <div class="empty-title">Inbox zero, but for tabs.</div>
      <div class="empty-subtitle">You're free.</div>
    </div>
  `;

  const countEl = document.getElementById('openTabsSectionCount');
  if (countEl) countEl.textContent = '0 domains';
}


/* ----------------------------------------------------------------
   EDIT MODAL — Helper functions
   ---------------------------------------------------------------- */

/**
 * openEditModal(id)
 *
 * Opens the edit modal with the current title and description of a saved item.
 */
async function openEditModal(id) {
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const item = deferred.find(t => t.id === id && !t.dismissed);
  if (!item) return;

  // Populate the modal fields
  const modal = document.getElementById('editModal');
  const titleInput = document.getElementById('editTitle');
  const descInput = document.getElementById('editDescription');
  const idInput = document.getElementById('editTabId');
  const metaInfo = document.getElementById('editMetaInfo');

  titleInput.value = item.title || '';
  descInput.value = item.description || '';
  idInput.value = id;

  // Show meta info (saved date, URL domain)
  let domain = '';
  try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
  const savedAgo = timeAgo(item.savedAt);
  metaInfo.innerHTML = `Saved ${savedAgo} from ${domain}`;

  // Show the modal
  modal.classList.add('active');
  titleInput.focus();

  // Store current values for cancel comparison
  modal.dataset.originalTitle = titleInput.value;
  modal.dataset.originalDescription = descInput.value;
}

/**
 * closeEditModal()
 *
 * Closes the edit modal and resets the form.
 */
function closeEditModal() {
  const modal = document.getElementById('editModal');
  modal.classList.remove('active');

  // Clear form fields
  document.getElementById('editTitle').value = '';
  document.getElementById('editDescription').value = '';
  document.getElementById('editTabId').value = '';
}

/**
 * openAddModal()
 *
 * Opens the add new item modal with empty fields.
 */
function openAddModal() {
  const modal = document.getElementById('addModal');
  const urlInput = document.getElementById('addUrl');
  const titleInput = document.getElementById('addTitle');
  const descInput = document.getElementById('addDescription');

  // Clear all fields
  urlInput.value = '';
  titleInput.value = '';
  descInput.value = '';

  // Show the modal
  modal.classList.add('active');
  urlInput.focus();
}

/**
 * closeAddModal()
 *
 * Closes the add modal and resets the form.
 */
function closeAddModal() {
  const modal = document.getElementById('addModal');
  modal.classList.remove('active');

  // Clear form fields
  document.getElementById('addUrl').value = '';
  document.getElementById('addTitle').value = '';
  document.getElementById('addDescription').value = '';
}

/**
 * addNewSavedItem()
 *
 * Saves a new item to the saved for later list from the add modal.
 */
async function addNewSavedItem() {
  const urlInput = document.getElementById('addUrl');
  const titleInput = document.getElementById('addTitle');
  const descInput = document.getElementById('addDescription');

  const url = urlInput.value.trim();
  const title = titleInput.value.trim();
  const description = descInput.value.trim();

  // URL is required
  if (!url) {
    showToast('Please enter a URL');
    urlInput.focus();
    return;
  }

  // Get favicon URL using Google's favicon service
  let favIconUrl = '';
  try {
    const urlObj = new URL(url);
    favIconUrl = `https://www.google.com/s2/favicons?domain=${urlObj.hostname}&sz=64`;
  } catch {
    // If URL parsing fails, use a default favicon
    favIconUrl = `https://www.google.com/s2/favicons?domain=example.com&sz=64`;
  }

  // Create the new saved item
  const { deferred = [] } = await chrome.storage.local.get('deferred');
  const newItem = {
    id: Date.now().toString(),
    url: url,
    title: title || url, // Use URL as fallback title
    description: description,
    favIconUrl: favIconUrl,
    savedAt: new Date().toISOString(),
    completed: false,
    dismissed: false
  };

  deferred.push(newItem);
  await chrome.storage.local.set({ deferred });

  // Close modal and show toast
  closeAddModal();
  showToast('Added to saved for later');

  // Re-render the deferred column
  await renderDeferredColumn();
}

/**
 * saveEditModal()
 *
 * Saves the edited title and description to chrome.storage.local.
 */
async function saveEditModal() {
  const id = document.getElementById('editTabId').value;
  const title = document.getElementById('editTitle').value.trim();
  const description = document.getElementById('editDescription').value.trim();

  if (!id) return;

  // Use original title if user left it blank
  const updates = {
    title: title || undefined,
    description: description || '',
  };

  await updateSavedTab(id, updates);

  // Re-render the deferred column
  await renderDeferredColumn();

  // Close modal and show toast
  closeEditModal();
  showToast('Saved item updated');
}

/**
 * timeAgo(dateStr)
 *
 * Converts an ISO date string into a human-friendly relative time.
 * "2026-04-04T10:00:00Z" → "2 hrs ago" or "yesterday"
 */
function timeAgo(dateStr) {
  if (!dateStr) return '';
  const then = new Date(dateStr);
  const now  = new Date();
  const diffMins  = Math.floor((now - then) / 60000);
  const diffHours = Math.floor((now - then) / 3600000);
  const diffDays  = Math.floor((now - then) / 86400000);

  if (diffMins < 1)   return 'just now';
  if (diffMins < 60)  return diffMins + ' min ago';
  if (diffHours < 24) return diffHours + ' hr' + (diffHours !== 1 ? 's' : '') + ' ago';
  if (diffDays === 1) return 'yesterday';
  return diffDays + ' days ago';
}

/**
 * getGreeting() — "Good morning / afternoon / evening"
 */
function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * getDateDisplay() — "Friday, April 4, 2026"
 */
function getDateDisplay() {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year:    'numeric',
    month:   'long',
    day:     'numeric',
  });
}


/* ----------------------------------------------------------------
   DOMAIN & TITLE CLEANUP HELPERS
   ---------------------------------------------------------------- */

// Map of known hostnames → friendly display names.
const FRIENDLY_DOMAINS = {
  'github.com':           'GitHub',
  'www.github.com':       'GitHub',
  'gist.github.com':      'GitHub Gist',
  'youtube.com':          'YouTube',
  'www.youtube.com':      'YouTube',
  'music.youtube.com':    'YouTube Music',
  'x.com':                'X',
  'www.x.com':            'X',
  'twitter.com':          'X',
  'www.twitter.com':      'X',
  'reddit.com':           'Reddit',
  'www.reddit.com':       'Reddit',
  'old.reddit.com':       'Reddit',
  'substack.com':         'Substack',
  'www.substack.com':     'Substack',
  'medium.com':           'Medium',
  'www.medium.com':       'Medium',
  'linkedin.com':         'LinkedIn',
  'www.linkedin.com':     'LinkedIn',
  'stackoverflow.com':    'Stack Overflow',
  'www.stackoverflow.com':'Stack Overflow',
  'news.ycombinator.com': 'Hacker News',
  'google.com':           'Google',
  'www.google.com':       'Google',
  'mail.google.com':      'Gmail',
  'docs.google.com':      'Google Docs',
  'drive.google.com':     'Google Drive',
  'calendar.google.com':  'Google Calendar',
  'meet.google.com':      'Google Meet',
  'gemini.google.com':    'Gemini',
  'chatgpt.com':          'ChatGPT',
  'www.chatgpt.com':      'ChatGPT',
  'chat.openai.com':      'ChatGPT',
  'claude.ai':            'Claude',
  'www.claude.ai':        'Claude',
  'code.claude.com':      'Claude Code',
  'notion.so':            'Notion',
  'www.notion.so':        'Notion',
  'figma.com':            'Figma',
  'www.figma.com':        'Figma',
  'slack.com':            'Slack',
  'app.slack.com':        'Slack',
  'discord.com':          'Discord',
  'www.discord.com':      'Discord',
  'wikipedia.org':        'Wikipedia',
  'en.wikipedia.org':     'Wikipedia',
  'amazon.com':           'Amazon',
  'www.amazon.com':       'Amazon',
  'netflix.com':          'Netflix',
  'www.netflix.com':      'Netflix',
  'spotify.com':          'Spotify',
  'open.spotify.com':     'Spotify',
  'vercel.com':           'Vercel',
  'www.vercel.com':       'Vercel',
  'npmjs.com':            'npm',
  'www.npmjs.com':        'npm',
  'developer.mozilla.org':'MDN',
  'arxiv.org':            'arXiv',
  'www.arxiv.org':        'arXiv',
  'huggingface.co':       'Hugging Face',
  'www.huggingface.co':   'Hugging Face',
  'producthunt.com':      'Product Hunt',
  'www.producthunt.com':  'Product Hunt',
  'xiaohongshu.com':      'RedNote',
  'www.xiaohongshu.com':  'RedNote',
  'local-files':          'Local Files',

  // 新增域名映射
  'xingyun.com':          'Xingyun',
  'www.xingyun.com':      'Xingyun',
  'joyspace.com':         'Joyspace',
  'www.joyspace.com':     'Joyspace',
  'jdock.com':            'JDOck',
  'www.jdock.com':        'JDOck',
  'deepseek.com':         'DeepSeek',
  'www.deepseek.com':     'DeepSeek',
  'deepseek.ai':          'DeepSeek',
  'www.deepseek.ai':      'DeepSeek',
};

/**
 * URL规范化器 - 用于语义重复检测
 *
 * 设计原则：
 * 1. 基础规范化：移除跟踪参数（始终应用）
 * 2. 平台规则：用户在config.local.js中自定义（可选）
 * 3. 规则失败：降级到精确匹配（保守策略）
 * 4. 冲突解决：取最激进结果（最多重复）
 */
const URL_NORMALIZER = {
  // 基础忽略的查询参数（跟踪参数，始终应用）
  baseIgnoreParams: [
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'ref', 'source', 'fbclid', 'gclid', 'msclkid', '_ga', '_gid',
    'spma', 'spmd', 'scm', 'from', 'nsource'
  ],

  // 规范化缓存
  cache: new Map(),

  /**
   * 主规范化函数
   * @param {string} url - 原始URL
   * @returns {string} 规范化后的URL（失败则返回原URL）
   */
  normalize(url) {
    // 检查缓存
    if (this.cache.has(url)) {
      return this.cache.get(url);
    }

    let result = url;

    // 1. 基础规范化（移除跟踪参数、片段、尾部斜杠）
    result = this._basicNormalize(result);

    // 2. 应用平台特定规则（从config.local.js加载）
    // 规则失败时跳过，不影响基础规范化
    if (typeof LOCAL_URL_NORMALIZATION_RULES !== 'undefined' && LOCAL_URL_NORMALIZATION_RULES.length > 0) {
      const semanticResult = this._applyPlatformRules(result, LOCAL_URL_NORMALIZATION_RULES);
      // 如果规则成功应用且返回了不同的结果，使用语义结果
      if (semanticResult && semanticResult !== result) {
        result = semanticResult;
      }
      // 否则：规则失败，使用基础规范化结果（已包含跟踪参数移除）
    }

    this.cache.set(url, result);
    return result;
  },

  /**
   * 基础规范化：始终应用的安全清理
   * 失败时返回原URL，确保不会误判
   */
  _basicNormalize(url) {
    try {
      const parsed = new URL(url);

      // 移除片段标识符
      parsed.hash = '';

      // 移除尾部斜杠
      parsed.pathname = parsed.pathname.replace(/\/$/, '');

      // 移除跟踪参数
      const params = new URLSearchParams(parsed.search);
      for (const param of this.baseIgnoreParams) {
        params.delete(param);
      }
      parsed.search = params.toString();

      // 标准化协议和主机名为小写
      parsed.protocol = parsed.protocol.toLowerCase();
      parsed.hostname = parsed.hostname.toLowerCase();

      return parsed.toString();
    } catch (e) {
      // URL解析失败，返回原始URL
      // 这确保了不会因为格式错误而产生误判
      return url;
    }
  },

  /**
   * 应用平台特定规则
   * 策略：匹配的所有规则中，取"最激进"的结果（即产生最多重复的）
   * 规则执行失败时跳过该规则
   */
  _applyPlatformRules(url, rules) {
    const candidates = [url]; // 至少包含原始URL

    for (const rule of rules) {
      try {
        const parsed = new URL(url);

        // 检查主机名匹配
        const hostnames = Array.isArray(rule.hostname) ? rule.hostname : [rule.hostname];
        const hostnameMatch = hostnames.some(h => {
          if (h === '*') return true; // 通配符匹配所有
          return parsed.hostname === h || parsed.hostname.endsWith('.' + h);
        });
        if (!hostnameMatch) continue;

        // 检查路径模式（如果定义了）
        if (rule.pathPattern && !rule.pathPattern.test(parsed.pathname)) {
          continue;
        }

        // 应用规范化函数
        const normalized = rule.normalize(url);
        if (normalized && typeof normalized === 'string') {
          candidates.push(normalized);
        }
      } catch (e) {
        // 规则应用失败，跳过该规则
        // 继续尝试其他规则
        continue;
      }
    }

    // 策略：返回最短的结果（最激进的规范化）
    // 最短的URL意味着最多细节被移除，会产生更多重复
    candidates.sort((a, b) => a.length - b.length);
    return candidates[0];
  },

  /**
   * 清除缓存
   */
  clearCache() {
    this.cache.clear();
  },

  /**
   * 重载配置（用于config.local.js热更新）
   */
  reloadConfig() {
    this.clearCache();
    // 下次normalize时会重新读取全局变量
  }
};

function friendlyDomain(hostname) {
  if (!hostname) return '';
  if (FRIENDLY_DOMAINS[hostname]) return FRIENDLY_DOMAINS[hostname];

  if (hostname.endsWith('.substack.com') && hostname !== 'substack.com') {
    return capitalize(hostname.replace('.substack.com', '')) + "'s Substack";
  }
  if (hostname.endsWith('.github.io')) {
    return capitalize(hostname.replace('.github.io', '')) + ' (GitHub Pages)';
  }

  let clean = hostname
    .replace(/^www\./, '')
    .replace(/\.(com|org|net|io|co|ai|dev|app|so|me|xyz|info|us|uk|co\.uk|co\.jp)$/, '');

  return clean.split('.').map(part => capitalize(part)).join(' ');
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function stripTitleNoise(title) {
  if (!title) return '';
  // Strip leading notification count: "(2) Title"
  title = title.replace(/^\(\d+\+?\)\s*/, '');
  // Strip inline counts like "Inbox (16,359)"
  title = title.replace(/\s*\([\d,]+\+?\)\s*/g, ' ');
  // Strip email addresses (privacy + cleaner display)
  title = title.replace(/\s*[\-\u2010-\u2015]\s*[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  title = title.replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  // Clean X/Twitter format
  title = title.replace(/\s+on X:\s*/, ': ');
  title = title.replace(/\s*\/\s*X\s*$/, '');
  return title.trim();
}

function cleanTitle(title, hostname) {
  if (!title || !hostname) return title || '';

  const friendly = friendlyDomain(hostname);
  const domain   = hostname.replace(/^www\./, '');
  const seps     = [' - ', ' | ', ' — ', ' · ', ' – '];

  for (const sep of seps) {
    const idx = title.lastIndexOf(sep);
    if (idx === -1) continue;
    const suffix     = title.slice(idx + sep.length).trim();
    const suffixLow  = suffix.toLowerCase();
    if (
      suffixLow === domain.toLowerCase() ||
      suffixLow === friendly.toLowerCase() ||
      suffixLow === domain.replace(/\.\w+$/, '').toLowerCase() ||
      domain.toLowerCase().includes(suffixLow) ||
      friendly.toLowerCase().includes(suffixLow)
    ) {
      const cleaned = title.slice(0, idx).trim();
      if (cleaned.length >= 5) return cleaned;
    }
  }
  return title;
}

function smartTitle(title, url) {
  if (!url) return title || '';
  let pathname = '', hostname = '';
  try { const u = new URL(url); pathname = u.pathname; hostname = u.hostname; }
  catch { return title || ''; }

  const titleIsUrl = !title || title === url || title.startsWith(hostname) || title.startsWith('http');

  if ((hostname === 'x.com' || hostname === 'twitter.com' || hostname === 'www.x.com') && pathname.includes('/status/')) {
    const username = pathname.split('/')[1];
    if (username) return titleIsUrl ? `Post by @${username}` : title;
  }

  if (hostname === 'github.com' || hostname === 'www.github.com') {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const [owner, repo, ...rest] = parts;
      if (rest[0] === 'issues' && rest[1]) return `${owner}/${repo} Issue #${rest[1]}`;
      if (rest[0] === 'pull'   && rest[1]) return `${owner}/${repo} PR #${rest[1]}`;
      if (rest[0] === 'blob' || rest[0] === 'tree') return `${owner}/${repo} — ${rest.slice(2).join('/')}`;
      if (titleIsUrl) return `${owner}/${repo}`;
    }
  }

  if ((hostname === 'www.youtube.com' || hostname === 'youtube.com') && pathname === '/watch') {
    if (titleIsUrl) return 'YouTube Video';
  }

  if ((hostname === 'www.reddit.com' || hostname === 'reddit.com' || hostname === 'old.reddit.com') && pathname.includes('/comments/')) {
    const parts  = pathname.split('/').filter(Boolean);
    const subIdx = parts.indexOf('r');
    if (subIdx !== -1 && parts[subIdx + 1]) {
      if (titleIsUrl) return `r/${parts[subIdx + 1]} post`;
    }
  }

  return title || url;
}


/* ----------------------------------------------------------------
   SVG ICON STRINGS
   ---------------------------------------------------------------- */
const ICONS = {
  tabs:      `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3 8.25V18a2.25 2.25 0 0 0 2.25 2.25h13.5A2.25 2.25 0 0 0 21 18V8.25m-18 0V6a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 6v2.25m-18 0h18" /></svg>`,
  close:     `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>`,
  archive:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z" /></svg>`,
  focus:     `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 19.5 15-15m0 0H8.25m11.25 0v11.25" /></svg>`,
  duplicate: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" /></svg>`,
  similar:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244" /></svg>`,
  group:     `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-6-7.5h6M4.5 9h15M4.5 15h15" /></svg>`,
  bookmark:  `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z" /></svg>`,
  bookmarkFilled: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z" /></svg>`,
};


/* ----------------------------------------------------------------
   IN-MEMORY STORE FOR OPEN-TAB GROUPS
   ---------------------------------------------------------------- */
let domainGroups = [];


/* ----------------------------------------------------------------
   HELPER: filter out browser-internal pages
   ---------------------------------------------------------------- */

/**
 * getRealTabs()
 *
 * Returns tabs that are real web pages — no chrome://, extension
 * pages, about:blank, etc.
 */
function getRealTabs() {
  return openTabs.filter(t => {
    const url = t.url || '';
    return (
      !url.startsWith('chrome://') &&
      !url.startsWith('chrome-extension://') &&
      !url.startsWith('about:') &&
      !url.startsWith('edge://') &&
      !url.startsWith('brave://')
    );
  });
}

/**
 * getDomainColor(domain)
 *
 * 根据域名字符串哈希返回一致的颜色
 */
function getDomainColor(domain) {
  const colors = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'];
  let hash = 0;
  for (let i = 0; i < domain.length; i++) {
    hash = domain.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

/**
 * checkTabOutDupes()
 *
 * Counts how many Tab Out pages are open. If more than 1,
 * shows a banner offering to close the extras.
 */
function checkTabOutDupes() {
  const tabOutTabs = openTabs.filter(t => t.isTabOut);
  const banner  = document.getElementById('tabOutDupeBanner');
  const countEl = document.getElementById('tabOutDupeCount');
  if (!banner) return;

  if (tabOutTabs.length > 1) {
    if (countEl) countEl.textContent = tabOutTabs.length;
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}


/* ----------------------------------------------------------------
   OVERFLOW CHIPS ("+N more" expand button in domain cards)
   ---------------------------------------------------------------- */

function buildOverflowChips(hiddenTabs, urlCounts = {}, semanticCounts = {}) {
  const hiddenChips = hiddenTabs.map(tab => {
    const label    = cleanTitle(smartTitle(stripTitleNoise(tab.title || ''), tab.url), '');
    const exactCount = urlCounts[tab.url] || 1;
    const semanticKey = URL_NORMALIZER.normalize(tab.url);
    const semanticCount = semanticCounts[semanticKey] || 1;

    // 优先显示精确重复，其次显示语义重复
    let dupeTag = '';
    if (exactCount > 1) {
      dupeTag = ` <span class="chip-dupe-badge">(${exactCount}x)</span>`;
    } else if (semanticCount > 1) {
      dupeTag = ` <span class="chip-dupe-badge" style="color:var(--accent-blue);">(~${semanticCount})</span>`;
    }

    const chipClass = exactCount > 1 ? ' chip-has-dupes' :
                      semanticCount > 1 ? ' chip-has-similar' : '';
    const safeUrl   = (tab.url || '').replace(/"/g, '&quot;');
    const safeTitle = label.replace(/"/g, '&quot;');
    let domain = '';
    try { domain = new URL(tab.url).hostname; } catch {}
    // Use Chrome's detected favicon URL first, then fallback to direct /favicon.ico
    const faviconUrl = tab.favIconUrl || (domain ? `https://${domain}/favicon.ico` : '');
    const faviconFallback = domain && !tab.favIconUrl ? `https://www.google.com/s2/favicons?domain=${domain}&sz=16` : '';
    const onerrorHandler = faviconFallback
      ? `onerror="this.src='${faviconFallback}';this.onerror=function(){this.style.display='none'}"`
      : `onerror="this.style.display='none'"`;
    return `<div class="page-chip clickable${chipClass}" data-action="focus-tab" data-tab-url="${safeUrl}" data-url="${tab.url}" title="${safeTitle}">
      ${faviconUrl ? `<img class="chip-favicon" src="${faviconUrl}" data-fallback="${faviconFallback}" alt="">` : ''}
      <span class="chip-text tab-title">${label}</span>${dupeTag}
      <div class="chip-actions">
        <button class="chip-action chip-save" data-action="defer-single-tab" data-tab-url="${safeUrl}" data-tab-title="${safeTitle}" title="Save for later">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z" /></svg>
        </button>
        <button class="chip-action chip-close" data-action="close-single-tab" data-tab-url="${safeUrl}" title="Close this tab">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
        </button>
      </div>
    </div>`;
  }).join('');

  return `
    <div class="page-chips-overflow" style="display:none">${hiddenChips}</div>
    <div class="page-chip page-chip-overflow clickable" data-action="expand-chips">
      <span class="chip-text">+${hiddenTabs.length} more</span>
    </div>`;
}


/* ----------------------------------------------------------------
   DOMAIN CARD RENDERER
   ---------------------------------------------------------------- */

/**
 * renderTabCard(tab, urlCounts, semanticCounts, savedTabsMap)
 *
 * Builds the HTML for a single tab card within a collection group.
 */
function renderTabCard(tab, urlCounts, semanticCounts, savedTabsMap = new Set()) {
  let label = cleanTitle(smartTitle(stripTitleNoise(tab.title || ''), tab.url), '');
  try {
    const parsed = new URL(tab.url);
    if (parsed.hostname === 'localhost' && parsed.port) label = `${parsed.port} ${label}`;
  } catch {}

  const exactCount = urlCounts[tab.url] || 1;
  const semanticKey = URL_NORMALIZER.normalize(tab.url);
  const semanticCount = semanticCounts[semanticKey] || 1;

  let badge = '';
  if (exactCount > 1) {
    badge = `<span class="tab-card__badge tab-card__badge--dupe">DUPE (${exactCount}x)</span>`;
  }

  let domain = '';
  try { domain = new URL(tab.url).hostname; } catch {}

  const isSaved = savedTabsMap.has(tab.url);
  const bookmarkClass = isSaved ? 'tab-card__bookmark tab-card__bookmark--saved' : 'tab-card__bookmark';
  const bookmarkIcon = `
    <button class="${bookmarkClass}" data-action="toggle-bookmark"
            data-tab-url="${encodeURIComponent(tab.url)}"
            data-tab-title="${escapeHtml(label)}"
            title="${isSaved ? 'Remove from saved' : 'Save for later'}"
            aria-label="${isSaved ? 'Remove from saved items' : 'Save for later'}"
            aria-pressed="${isSaved}">
      ${isSaved ? ICONS.bookmarkFilled : ICONS.bookmark}
    </button>`;

  const faviconUrl = tab.favIconUrl || (domain ? `https://${domain}/favicon.ico` : '');
  const faviconFallback = domain && !tab.favIconUrl ? `https://www.google.com/s2/favicons?domain=${domain}&sz=24` : '';

  // Generate favicon HTML
  let faviconHtml = '';
  if (faviconUrl) {
    faviconHtml = `<img class="tab-card__favicon" src="${faviconUrl}"
                   data-fallback="${faviconFallback}"
                   onerror="this.src='${faviconFallback}';this.onerror=function(){this.style.display='none'}"
                   alt="">`;
  } else {
    // Generate colored fallback with first letter
    const color = getDomainColor(tab.url);
    const letter = getFaviconLetter(tab.url);
    faviconHtml = `<div class="tab-card__favicon" style="background:${color};">${letter}</div>`;
  }

  return `
    <div class="tab-card" data-tab-id="${tab.id}" data-action="focus-tab" data-tab-url="${encodeURIComponent(tab.url)}">
      ${faviconHtml}
      <div class="tab-card__content">
        <div class="tab-card__title">${escapeHtml(label)}</div>
        <div class="tab-card__url">${domain || tab.url}</div>
      </div>
      ${badge}
      ${bookmarkIcon}
      <button class="tab-card__close" data-action="close-single-tab" data-tab-url="${encodeURIComponent(tab.url)}" title="Close tab">
        ${ICONS.close}
      </button>
    </div>`;
}

/**
 * getDomainColor(url)
 *
 * Generate a consistent color for a domain based on hostname.
 */
function getDomainColor(url) {
  try {
    const hostname = new URL(url).hostname;
    let hash = 0;
    for (let i = 0; i < hostname.length; i++) {
      hash = hostname.charCodeAt(i) + ((hash << 5) - hash);
    }
    const colors = ['#ff4757', '#2ed573', '#1e90ff', '#ffa502', '#5352ed', '#ff6348', '#7bed9f', '#70a1ff'];
    return colors[Math.abs(hash) % colors.length];
  } catch {
    return '#6b7280';
  }
}

/**
 * getFaviconLetter(url)
 *
 * Extract first letter for favicon fallback.
 */
function getFaviconLetter(url) {
  try {
    const hostname = new URL(url).hostname;
    return hostname.charAt(0).toUpperCase();
  } catch {
    return '?';
  }
}

/**
 * escapeHtml(str)
 *
 * Escape HTML special characters.
 */
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * renderDomainCard(group, groupIndex)
 *
 * Builds the HTML for one domain group card.
 * group = { domain: string, tabs: [{ url, title, id, windowId, active }] }
 */
async function renderDomainCard(group) {
  const tabs      = group.tabs || [];
  const tabCount  = tabs.length;
  const isLanding = group.domain === '__landing-pages__';
  const stableId  = 'domain-' + group.domain.replace(/[^a-z0-9]/g, '-');

  // Get saved tabs map once for all tabs in this domain
  const savedTabsMap = await getSavedTabsMap();

  // Count duplicates (both exact and semantic)
  const urlCounts = {};
  const semanticCounts = {};
  for (const tab of tabs) {
    // 精确重复计数
    urlCounts[tab.url] = (urlCounts[tab.url] || 0) + 1;
    // 语义重复计数
    const normalized = URL_NORMALIZER.normalize(tab.url);
    semanticCounts[normalized] = (semanticCounts[normalized] || 0) + 1;
  }

  const exactDupes = Object.entries(urlCounts).filter(([, c]) => c > 1);
  const semanticDupes = Object.entries(semanticCounts).filter(([, c]) => c > 1);
  const hasExactDupes = exactDupes.length > 0;
  const hasSemanticDupes = semanticDupes.length > 0;

  // 计算总数
  const totalExactExtras = exactDupes.reduce((s, [, c]) => s + c - 1, 0);
  const totalSemanticExtras = semanticDupes.reduce((s, [, c]) => s + c - 1, 0);

  const tabBadge = `<span class="open-tabs-badge">
    ${ICONS.tabs}
    ${tabCount} ${pluralize(tabCount, 'tab', 'tabs')} open
  </span>`;

  // 同时显示精确重复和语义重复
  const dupeBadges = [];
  if (hasExactDupes) {
    dupeBadges.push(
      `<span class="open-tabs-badge" style="color:var(--accent-amber);background:rgba(200,113,58,0.08);">
        ${totalExactExtras} ${pluralize(totalExactExtras, 'duplicate', 'duplicates')}
      </span>`
    );
  }
  if (hasSemanticDupes && totalSemanticExtras !== totalExactExtras) {
    dupeBadges.push(
      `<span class="open-tabs-badge" style="color:var(--accent-blue);background:rgba(59,130,246,0.08);">
        ~${totalSemanticExtras} similar
      </span>`
    );
  }
  const dupeBadge = dupeBadges.join('');

  // Deduplicate for display: show each URL once, with (Nx) badge if duped
  const seen = new Set();
  const uniqueTabs = [];
  for (const tab of tabs) {
    if (!seen.has(tab.url)) { seen.add(tab.url); uniqueTabs.push(tab); }
  }

  const visibleTabs = uniqueTabs.slice(0, 8);
  const extraCount  = uniqueTabs.length - visibleTabs.length;

  const pageChips = visibleTabs.map(tab => {
    let label = cleanTitle(smartTitle(stripTitleNoise(tab.title || ''), tab.url), group.domain);
    // For localhost tabs, prepend port number so you can tell projects apart
    try {
      const parsed = new URL(tab.url);
      if (parsed.hostname === 'localhost' && parsed.port) label = `${parsed.port} ${label}`;
    } catch {}
    const exactCount = urlCounts[tab.url];
    const semanticKey = URL_NORMALIZER.normalize(tab.url);
    const semanticCount = semanticCounts[semanticKey];

    // 优先显示精确重复，其次显示语义重复
    let dupeTag = '';
    if (exactCount > 1) {
      dupeTag = ` <span class="chip-dupe-badge">(${exactCount}x)</span>`;
    } else if (semanticCount > 1) {
      dupeTag = ` <span class="chip-dupe-badge" style="color:var(--accent-blue);">(~${semanticCount})</span>`;
    }

    const chipClass = exactCount > 1 ? ' chip-has-dupes' :
                      semanticCount > 1 ? ' chip-has-similar' : '';
    const safeUrl   = (tab.url || '').replace(/"/g, '&quot;');
    const safeTitle = label.replace(/"/g, '&quot;');
    let domain = '';
    try { domain = new URL(tab.url).hostname; } catch {}
    // Use Chrome's detected favicon URL first, then fallback to direct /favicon.ico
    const faviconUrl = tab.favIconUrl || (domain ? `https://${domain}/favicon.ico` : '');
    const faviconFallback = domain && !tab.favIconUrl ? `https://www.google.com/s2/favicons?domain=${domain}&sz=16` : '';
    const onerrorHandler = faviconFallback
      ? `onerror="this.src='${faviconFallback}';this.onerror=function(){this.style.display='none'}"`
      : `onerror="this.style.display='none'"`;
    return `<div class="page-chip clickable${chipClass}" data-action="focus-tab" data-tab-url="${safeUrl}" data-url="${tab.url}" title="${safeTitle}">
      ${faviconUrl ? `<img class="chip-favicon" src="${faviconUrl}" data-fallback="${faviconFallback}" alt="">` : ''}
      <span class="chip-text tab-title">${label}</span>${dupeTag}
      <div class="chip-actions">
        <button class="chip-action chip-save" data-action="defer-single-tab" data-tab-url="${safeUrl}" data-tab-title="${safeTitle}" title="Save for later">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z" /></svg>
        </button>
        <button class="chip-action chip-close" data-action="close-single-tab" data-tab-url="${safeUrl}" title="Close this tab">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
        </button>
      </div>
    </div>`;
  }).join('') + (extraCount > 0 ? buildOverflowChips(uniqueTabs.slice(8), urlCounts, semanticCounts) : '');

  let actionsHtml = `
    <button class="action-btn close-tabs" data-action="close-domain-tabs" data-domain-id="${stableId}">
      ${ICONS.close}
      <span>Close all</span>
    </button>
    <button class="action-btn group-tabs" data-action="create-tab-groups" title="Create Chrome tab group for all domains">
      ${ICONS.group}
      <span>Group all</span>
    </button>`;

  // 单域名分组按钮
  actionsHtml += `
    <button class="action-btn group-domain" data-action="create-domain-group" data-domain="${group.domain}" title="Create Chrome tab group for this domain">
      ${ICONS.group}
      <span>Group</span>
    </button>`;

  // 精确重复去重按钮
  if (hasExactDupes) {
    const dupeUrlsEncoded = exactDupes.map(([url]) => encodeURIComponent(url)).join(',');
    actionsHtml += `
      <button class="action-btn action-btn--dupes" data-action="dedup-keep-one" data-dupe-urls="${dupeUrlsEncoded}">
        ${ICONS.duplicate}
        <span>${totalExactExtras} ${pluralize(totalExactExtras, 'dupe', 'dupes')}</span>
      </button>`;
  }

  // 语义重复去重按钮
  if (hasSemanticDupes) {
    const semanticUrlsEncoded = semanticDupes.map(([url]) => encodeURIComponent(url)).join(',');
    actionsHtml += `
      <button class="action-btn action-btn--similar" data-action="dedup-semantic-keep-one" data-sem-urls="${semanticUrlsEncoded}">
        ${ICONS.similar}
        <span>~${totalSemanticExtras} similar</span>
      </button>`;
  }

  // Generate individual tab cards for the collection
  const tabCards = visibleTabs.map(tab => renderTabCard(tab, urlCounts, semanticCounts, savedTabsMap)).join('');

  return `
    <div class="collection-group" data-domain="${group.domain}" data-domain-id="${stableId}" draggable="true">
      <div class="collection-group__header">
        <div class="collection-group__header-left" onclick="toggleCollectionGroup(this)">
          <svg class="collection-group__arrow" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
          <h2 class="collection-group__title">${isLanding ? 'Homepages' : (group.label || friendlyDomain(group.domain))}</h2>
          <span class="collection-group__count">${tabCount} tabs</span>
          ${dupeBadge}
        </div>
        <div class="collection-group__actions" onclick="event.stopPropagation()">
          ${actionsHtml}
        </div>
      </div>
      <div class="collection-group__cards">
        ${tabCards}
      </div>
      ${extraCount > 0 ? `<div class="page-chip-overflow">+${extraCount} more tabs</div>` : ''}
    </div>`;
}

/**
 * toggleCollectionGroup(header)
 *
 * Handles collapse/expand of collection groups.
 * Persists collapsed state to localStorage.
 */
function toggleCollectionGroup(header) {
  const group = header.closest('.collection-group');
  if (!group) return;

  const domain = group.dataset.domain;

  group.classList.toggle('collapsed');

  // Save collapsed state to localStorage
  try {
    const collapsedGroups = JSON.parse(localStorage.getItem('collapsedCollections') || '[]');
    if (group.classList.contains('collapsed')) {
      if (!collapsedGroups.includes(domain)) {
        collapsedGroups.push(domain);
      }
    } else {
      const index = collapsedGroups.indexOf(domain);
      if (index > -1) {
        collapsedGroups.splice(index, 1);
      }
    }
    localStorage.setItem('collapsedCollections', JSON.stringify(collapsedGroups));
  } catch (e) {
    console.error('Failed to save collapsed state:', e);
  }
}


/* ----------------------------------------------------------------
   SAVED FOR LATER — Render Checklist Column
   ---------------------------------------------------------------- */

/**
 * renderDeferredColumn()
 *
 * Reads saved tabs from chrome.storage.local and renders the right-side
 * "Saved for Later" checklist column. Shows active items as a checklist
 * and completed items in a collapsible archive.
 */
async function renderDeferredColumn() {
  console.log('[TabOut Debug] renderDeferredColumn called');

  // New sidebar elements (.right-sidebar)
  const rightSidebar      = document.getElementById('rightSidebar');
  const rightSidebarEmpty = document.getElementById('rightSidebarEmpty');
  const rightSidebarContent = document.getElementById('rightSidebarContent');

  console.log('[TabOut Debug] DOM elements found:', {
    rightSidebar: !!rightSidebar,
    rightSidebarEmpty: !!rightSidebarEmpty,
    rightSidebarContent: !!rightSidebarContent
  });

  if (!rightSidebar) return;

  try {
    const { active, archived } = await getSavedTabs();

    // Handle new .right-sidebar
    if (active.length === 0 && archived.length === 0) {
      rightSidebar.style.display = 'none';
    } else {
      rightSidebar.style.display = 'flex';
      rightSidebarEmpty.style.display = (active.length === 0 && archived.length === 0) ? 'block' : 'none';

      // Build content for new right sidebar
      let contentHtml = '';

      // Saved for Later section
      if (active.length > 0) {
        contentHtml += `
          <div class="sidebar-section">
            <div class="sidebar-section__header">
              <span class="sidebar-section__title">Saved for Later</span>
              <span class="sidebar-section__count">${active.length}</span>
            </div>
            ${active.map(item => renderNewSidebarItem(item)).join('')}
          </div>`;
      }

      // Archive section
      if (archived.length > 0) {
        contentHtml += `
          <div class="sidebar-section">
            <div class="sidebar-section__header">
              <span class="sidebar-section__title">Archive</span>
              <span class="sidebar-section__count">${archived.length}</span>
            </div>
            ${archived.map(item => renderNewSidebarArchiveItem(item)).join('')}
          </div>`;
      }

      rightSidebarContent.innerHTML = contentHtml;
    }

  } catch (err) {
    console.warn('[tab-out] Could not load saved tabs:', err);
    if (rightSidebar) rightSidebar.style.display = 'none';
  }
}

/**
 * renderDeferredItem(item)
 *
 * Builds HTML for one active checklist item: checkbox, title link,
 * domain, time ago, dismiss button, and edit button.
 */
function renderDeferredItem(item) {
  let domain = '';
  try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
  // Use saved favicon URL first (from Chrome when tab was open), then fallback
  const faviconUrl = item.favIconUrl || (domain ? `https://${domain}/favicon.ico` : '');
  const faviconFallback = domain && !item.favIconUrl ? `https://www.google.com/s2/favicons?domain=${domain}&sz=16` : '';
  const onerrorHandler = faviconFallback
    ? `onerror="this.src='${faviconFallback}';this.onerror=function(){this.style.display='none'}"`
    : `onerror="this.style.display='none'"`;
  const ago = timeAgo(item.savedAt);
  const descriptionHtml = item.description ? `<div class="deferred-description">${item.description.replace(/"/g, '&quot;')}</div>` : '';

  return `
    <div class="deferred-item" data-deferred-id="${item.id}">
      <input type="checkbox" class="deferred-checkbox" data-action="check-deferred" data-deferred-id="${item.id}">
      <div class="deferred-info">
        <a href="${item.url}" target="_blank" rel="noopener" class="deferred-title" title="${(item.title || '').replace(/"/g, '&quot;')}">
          <img src="${faviconUrl}" alt="" style="width:14px;height:14px;vertical-align:-2px;margin-right:4px" ${onerrorHandler}>${item.title || item.url}
        </a>
        ${descriptionHtml}
        <div class="deferred-meta">
          <span>${domain}</span>
          <span>${ago}</span>
        </div>
      </div>
      <div class="deferred-actions">
        <button class="deferred-edit" data-action="edit-deferred" data-deferred-id="${item.id}" title="Edit">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.5 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" /></svg>
        </button>
        <button class="deferred-dismiss" data-action="dismiss-deferred" data-deferred-id="${item.id}" title="Dismiss">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
        </button>
      </div>
    </div>`;
}

/**
 * renderArchiveItem(item)
 *
 * Builds HTML for one completed/archived item: title, date, and edit button.
 */
function renderArchiveItem(item) {
  const ago = item.completedAt ? timeAgo(item.completedAt) : timeAgo(item.savedAt);
  const descriptionHtml = item.description ? `<div class="archive-item-description">${item.description.replace(/"/g, '&quot;')}</div>` : '';

  return `
    <div class="archive-item" data-deferred-id="${item.id}">
      <div class="archive-item-content">
        <a href="${item.url}" target="_blank" rel="noopener" class="archive-item-title" title="${(item.title || '').replace(/"/g, '&quot;')}">
          ${item.title || item.url}
        </a>
        ${descriptionHtml}
        <span class="archive-item-date">${ago}</span>
      </div>
      <div class="archive-item-actions">
        <button class="archive-item-edit" data-action="edit-deferred" data-deferred-id="${item.id}" title="Edit">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" /></svg>
        </button>
        <button class="archive-item-dismiss" data-action="dismiss-deferred" data-deferred-id="${item.id}" title="Dismiss">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
        </button>
      </div>
    </div>`;
}

/**
 * renderNewSidebarItem(item)
 *
 * Builds HTML for one saved item in the new right-sidebar design:
 * favicon, title, domain, time saved, and remove button.
 */
function renderNewSidebarItem(item) {
  let domain = '';
  try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
  const ago = timeAgo(item.savedAt);

  // Favicon handling with fallback (matching deferred-item pattern)
  const faviconUrl = item.favIconUrl || (domain ? `https://${domain}/favicon.ico` : '');
  const faviconFallback = domain && !item.favIconUrl ? `https://www.google.com/s2/favicons?domain=${domain}&sz=32` : '';
  const onerrorHandler = faviconFallback
    ? `onerror="this.src='${faviconFallback}';this.onerror=function(){this.style.display='none'}"`
    : `onerror="this.style.display='none'"`;

  return `
    <div class="saved-item" data-saved-id="${item.id}">
      <img class="saved-item__favicon" src="${faviconUrl}" alt="" ${onerrorHandler}>
      <div class="saved-item__content">
        <div class="saved-item__title">${item.title || item.url}</div>
        <div class="saved-item__meta">${domain} · Saved ${ago}</div>
      </div>
      <div class="saved-item__actions">
        <button class="saved-item__edit" data-action="edit-deferred" data-deferred-id="${item.id}" title="Edit">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
          </svg>
        </button>
        <button class="saved-item__remove" data-action="dismiss-deferred" data-deferred-id="${item.id}" title="Remove">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>`;
}

/**
 * renderNewSidebarArchiveItem(item)
 *
 * Builds HTML for one archived item in the new right-sidebar design:
 * icon, title, and date.
 */
function renderNewSidebarArchiveItem(item) {
  const ago = item.completedAt ? timeAgo(item.completedAt) : timeAgo(item.savedAt);

  return `
    <div class="archive-item" data-archive-id="${item.id}">
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" d="M21 8v13H3V8M1 3h22v5H1zM10 12h4" />
      </svg>
      <span class="archive-item__title">${item.title || item.url}</span>
      <span class="archive-item__date">${ago}</span>
    </div>`;
}

/* ----------------------------------------------------------------
   MAIN DASHBOARD RENDERER
   ---------------------------------------------------------------- */

/**
 * renderStaticDashboard()
 *
 * The main render function:
 * 1. Paints greeting + date
 * 2. Fetches open tabs via chrome.tabs.query()
 * 3. Groups tabs by domain (with landing pages pulled out to their own group)
 * 4. Renders domain cards
 * 5. Updates footer stats
 * 6. Renders the "Saved for Later" checklist
 */
async function renderStaticDashboard() {
  // --- Header ---
  const greetingEl = document.getElementById('greeting');
  const dateEl     = document.getElementById('dateDisplay');
  if (greetingEl) greetingEl.textContent = getGreeting();
  if (dateEl)     dateEl.textContent     = getDateDisplay();

  // --- Fetch tabs ---
  await fetchOpenTabs();
  const realTabs = getRealTabs();

  // --- Group tabs by domain ---

  // --- Load saved domain order (Phase 2) ---
  // This must be called before rendering so cards appear in saved order
  loadDomainOrder();

  // Landing pages (Gmail inbox, Twitter home, etc.) get their own special group
  // Landing pages (Gmail inbox, Twitter home, etc.) get their own special group
  // so they can be closed together without affecting content tabs on the same domain.
  const LANDING_PAGE_PATTERNS = [
    { hostname: 'mail.google.com', test: (p, h) =>
        !h.includes('#inbox/') && !h.includes('#sent/') && !h.includes('#search/') },
    { hostname: 'x.com',               pathExact: ['/home'] },
    { hostname: 'www.linkedin.com',    pathExact: ['/'] },
    { hostname: 'github.com',          pathExact: ['/'] },
    { hostname: 'www.youtube.com',     pathExact: ['/'] },
    // Merge personal patterns from config.local.js (if it exists)
    ...(typeof LOCAL_LANDING_PAGE_PATTERNS !== 'undefined' ? LOCAL_LANDING_PAGE_PATTERNS : []),
  ];

  function isLandingPage(url) {
    try {
      const parsed = new URL(url);
      return LANDING_PAGE_PATTERNS.some(p => {
        // Support both exact hostname and suffix matching (for wildcard subdomains)
        const hostnameMatch = p.hostname
          ? parsed.hostname === p.hostname
          : p.hostnameEndsWith
            ? parsed.hostname.endsWith(p.hostnameEndsWith)
            : false;
        if (!hostnameMatch) return false;
        if (p.test)       return p.test(parsed.pathname, url);
        if (p.pathPrefix) return parsed.pathname.startsWith(p.pathPrefix);
        if (p.pathExact)  return p.pathExact.includes(parsed.pathname);
        return parsed.pathname === '/';
      });
    } catch { return false; }
  }

  domainGroups = [];
  const groupMap    = {};
  const landingTabs = [];

  // Custom group rules from config.local.js (if any)
  const customGroups = typeof LOCAL_CUSTOM_GROUPS !== 'undefined' ? LOCAL_CUSTOM_GROUPS : [];

  // Check if a URL matches a custom group rule; returns the rule or null
  function matchCustomGroup(url) {
    try {
      const parsed = new URL(url);
      return customGroups.find(r => {
        const hostMatch = r.hostname
          ? parsed.hostname === r.hostname
          : r.hostnameEndsWith
            ? parsed.hostname.endsWith(r.hostnameEndsWith)
            : false;
        if (!hostMatch) return false;
        if (r.pathPrefix) return parsed.pathname.startsWith(r.pathPrefix);
        return true; // hostname matched, no path filter
      }) || null;
    } catch { return null; }
  }

  for (const tab of realTabs) {
    try {
      if (isLandingPage(tab.url)) {
        landingTabs.push(tab);
        continue;
      }

      // Check custom group rules first (e.g. merge subdomains, split by path)
      const customRule = matchCustomGroup(tab.url);
      if (customRule) {
        const key = customRule.groupKey;
        if (!groupMap[key]) groupMap[key] = { domain: key, label: customRule.groupLabel, tabs: [] };
        groupMap[key].tabs.push(tab);
        continue;
      }

      let hostname;
      if (tab.url && tab.url.startsWith('file://')) {
        hostname = 'local-files';
      } else {
        hostname = new URL(tab.url).hostname;
      }
      if (!hostname) continue;

      if (!groupMap[hostname]) groupMap[hostname] = { domain: hostname, tabs: [] };
      groupMap[hostname].tabs.push(tab);
    } catch {
      // Skip malformed URLs
    }
  }

  if (landingTabs.length > 0) {
    groupMap['__landing-pages__'] = { domain: '__landing-pages__', tabs: landingTabs };
  }

  // Sort: landing pages first, then domains from landing page sites, then by tab count
  // Collect exact hostnames and suffix patterns for priority sorting
  const landingHostnames = new Set(LANDING_PAGE_PATTERNS.map(p => p.hostname).filter(Boolean));
  const landingSuffixes = LANDING_PAGE_PATTERNS.map(p => p.hostnameEndsWith).filter(Boolean);
  function isLandingDomain(domain) {
    if (landingHostnames.has(domain)) return true;
    return landingSuffixes.some(s => domain.endsWith(s));
  }
  domainGroups = Object.values(groupMap).sort((a, b) => {
    const aIsLanding = a.domain === '__landing-pages__';
    const bIsLanding = b.domain === '__landing-pages__';
    if (aIsLanding !== bIsLanding) return aIsLanding ? -1 : 1;

    const aIsPriority = isLandingDomain(a.domain);
    const bIsPriority = isLandingDomain(b.domain);
    if (aIsPriority !== bIsPriority) return aIsPriority ? -1 : 1;

    return b.tabs.length - a.tabs.length;
  });

  // --- Render domain cards ---
  const openTabsSection      = document.getElementById('openTabsSection');
  const openTabsMissionsEl   = document.getElementById('openTabsMissions');
  const openTabsSectionCount = document.getElementById('openTabsSectionCount');
  const openTabsSectionTitle = document.getElementById('openTabsSectionTitle');

  if (domainGroups.length > 0 && openTabsSection) {
    if (openTabsSectionTitle) openTabsSectionTitle.textContent = 'Open tabs';
    if (openTabsSectionCount) {
      openTabsSectionCount.innerHTML = `${domainGroups.length} ${pluralize(domainGroups.length, 'domain', 'domains')} &nbsp;&middot;&nbsp; <button class="action-btn close-tabs" data-action="close-all-open-tabs" style="font-size:11px;padding:3px 10px;">${ICONS.close} Close all ${realTabs.length} ${pluralize(realTabs.length, 'tab', 'tabs')}</button>`;
    }
    // Wait for all async renderDomainCard calls to complete
    const domainCards = await Promise.all(domainGroups.map(g => renderDomainCard(g)));
    openTabsMissionsEl.innerHTML = domainCards.join('');
    openTabsSection.style.display = 'block';

    // Restore collapsed state from localStorage
    try {
      const collapsedGroups = JSON.parse(localStorage.getItem('collapsedCollections') || '[]');
      collapsedGroups.forEach(domain => {
        const group = document.querySelector(`.collection-group[data-domain="${domain}"]`);
        if (group) {
          group.classList.add('collapsed');
        }
      });
    } catch (e) {
      console.error('Failed to restore collapsed state:', e);
    }
  } else if (openTabsSection) {
    openTabsSection.style.display = 'none';
  }

  // --- Footer stats ---
  const statTabs = document.getElementById('statTabs');
  if (statTabs) statTabs.textContent = openTabs.length;

  // --- Check for duplicate Tab Out tabs ---
  checkTabOutDupes();

  // --- Update duplicate count in top bar button ---
  const removeDuplicatesBtn = document.getElementById('removeDuplicatesBtn');
  if (removeDuplicatesBtn) {
    // Count total duplicates across all domains
    let totalDupes = 0;
    for (const tab of openTabs) {
      if (tab.isTabOut) continue;
      const urlCounts = {};
      for (const t of openTabs) {
        if (t.isTabOut) continue;
        urlCounts[t.url] = (urlCounts[t.url] || 0) + 1;
      }
      for (const [url, count] of Object.entries(urlCounts)) {
        if (count > 1) totalDupes += (count - 1);
      }
      break; // Only need to count once
    }

    if (totalDupes > 0) {
      removeDuplicatesBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        Remove Duplicate (${totalDupes})
      `;
    } else {
      removeDuplicatesBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        Remove Duplicate
      `;
    }
  }

  // --- Render "Saved for Later" column ---
  await renderDeferredColumn();
}

async function renderDashboard() {
  await renderStaticDashboard();
}


/* ----------------------------------------------------------------
   PHASE 1 FEATURES: Filter Strip, Search, Collapsible Sidebar
   ---------------------------------------------------------------- */

// ---- Current filter state ----
let currentFilter = 'all';
let searchQuery = '';

// ---- Filter strip functionality ----
function setupFilterStrip() {
  const filterButtons = document.querySelectorAll('.filter-btn');
  const filterStrip = document.getElementById('filterStrip');

  // Filter button clicks
  filterButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.filter;

      // Toggle filter: if clicking active filter, reset to 'all'
      if (currentFilter === filter) {
        currentFilter = 'all';
        filterButtons.forEach(b => b.classList.remove('active'));
        document.querySelector('[data-filter="all"]')?.classList.add('active');
      } else {
        currentFilter = filter;
        filterButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      }

      // Re-render dashboard with filter applied
      renderDashboard();
    });
  });
}

// ---- Search bar functionality ----
function setupSearchBar() {
  const searchInput = document.getElementById('searchInput');
  const searchBar = document.getElementById('searchBar');

  if (!searchInput || !searchBar) return;

  // Handle input changes
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim().toLowerCase();

    if (searchQuery === '') {
      searchBar.classList.remove('has-query');
    } else {
      searchBar.classList.add('has-query');
    }

    // Re-render with search applied
    renderDashboard();
  });

  // Clear search on Escape key
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      searchInput.value = '';
      searchQuery = '';
      searchBar.classList.remove('has-query');
      searchInput.blur();
      renderDashboard();
    }
  });

  // Focus search on "/" keypress (when not in an input field)
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
      e.preventDefault();
      searchInput.focus();
    }
  });
}

// ---- Sidebar collapse/expand and resize functionality removed ----
// Using right-sidebar instead with simplified approach

// ---- Hook into original renderStaticDashboard to apply filters ----
const originalRenderStaticDashboard = renderStaticDashboard;
renderStaticDashboard = async function() {
  // Call original to populate domainGroups global variable
  await originalRenderStaticDashboard();

  // Now apply filters and search to the rendered domain cards
  const openTabsMissionsEl = document.getElementById('openTabsMissions');
  if (!openTabsMissionsEl) return;

  // Get all rendered domain cards
  const domainCards = openTabsMissionsEl.querySelectorAll('.mission-card');

  // Apply filters
  domainCards.forEach(card => {
    const cardDomain = card.dataset.domain;
    const cardLabel = card.querySelector('.mission-name')?.textContent;
    const tabCount = parseInt(card.querySelector('.tab-count')?.textContent || '0');

    let shouldShow = true;

    // Apply current filter
    if (currentFilter === 'homepages') {
      shouldShow = cardLabel === 'Homepages';
    } else if (currentFilter === 'duplicates') {
      shouldShow = tabCount > 1;
    } else if (currentFilter === 'saved') {
      // Check if any tabs in this domain are saved
      const deferred = JSON.parse(localStorage.getItem('tabout_deferred') || '{}');
      const savedUrls = new Set((deferred.items || []).map(item => item.url));
      const cardTabs = card.querySelectorAll('.tab-chip');
      shouldShow = Array.from(cardTabs).some(tab => {
        const tabUrl = tab.dataset.url;
        return savedUrls.has(tabUrl);
      });
    }

    // Apply search filter
    if (shouldShow && searchQuery) {
      const cardTabs = card.querySelectorAll('.tab-chip');
      const matchingTabs = Array.from(cardTabs).filter(tab => {
        const tabTitle = tab.querySelector('.tab-title')?.textContent.toLowerCase() || '';
        const tabUrl = tab.dataset.url?.toLowerCase() || '';
        return tabTitle.includes(searchQuery) || tabUrl.includes(searchQuery);
      });

      if (matchingTabs.length === 0) {
        shouldShow = false;
      } else {
        // Hide non-matching tabs within the card
        cardTabs.forEach(tab => {
          const tabTitle = tab.querySelector('.tab-title')?.textContent.toLowerCase() || '';
          const tabUrl = tab.dataset.url?.toLowerCase() || '';
          const matches = tabTitle.includes(searchQuery) || tabUrl.includes(searchQuery);
          tab.style.display = matches ? '' : 'none';
        });
      }
    }

    // Show or hide the card
    card.style.display = shouldShow ? '' : 'none';
  });

  // Update section count to reflect visible cards
  const visibleCount = Array.from(domainCards).filter(card => card.style.display !== 'none').length;
  const openTabsSectionCount = document.getElementById('openTabsSectionCount');
  if (openTabsSectionCount && visibleCount >= 0) {
    const realTabs = getRealTabs();
    openTabsSectionCount.innerHTML = `${visibleCount} ${pluralize(visibleCount, 'domain', 'domains')} &nbsp;&middot;&nbsp; <button class="action-btn close-tabs" data-action="close-all-open-tabs" style="font-size:11px;padding:3px 10px;">${ICONS.close} Close all ${realTabs.length} ${pluralize(realTabs.length, 'tab', 'tabs')}</button>`;
  }
};

// ---- Initialize Phase 1 features ----
function initializePhase1Features() {
  setupFilterStrip();
  setupSearchBar();
  // setupSidebarCollapse(); // Removed - using right-sidebar instead
  // setupSidebarResize(); // Removed - using right-sidebar instead
  renderDeferredColumn(); // Initialize saved items column
}

// Call initialization when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializePhase1Features);
} else {
  initializePhase1Features();
}

/* ----------------------------------------------------------------
   PHASE 2 FEATURES: Drag-and-Drop Card Reordering
   ---------------------------------------------------------------- */

let draggedCard = null;
let draggedOverCard = null;

// ---- Setup drag-and-drop for domain cards ----
function setupDragAndDrop() {
  // We'll use event delegation to handle drag events on dynamically added cards
  document.addEventListener('dragstart', handleDragStart);
  document.addEventListener('dragend', handleDragEnd);
  document.addEventListener('dragover', handleDragOver);
  document.addEventListener('dragleave', handleDragLeave);
  document.addEventListener('drop', handleDrop);
}

function handleDragStart(e) {
  const card = e.target.closest('.mission-card.domain-card');
  if (!card) return;

  draggedCard = card;
  card.classList.add('dragging');

  // Set drag data
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/html', card.outerHTML);

  // Create a custom drag image (optional)
}

function handleDragEnd(e) {
  if (draggedCard) {
    draggedCard.classList.remove('dragging');
    draggedCard = null;
  }

  if (draggedOverCard) {
    draggedOverCard.classList.remove('drag-over');
    draggedOverCard = null;
  }
}

function handleDragOver(e) {
  e.preventDefault(); // Necessary to allow dropping
  e.dataTransfer.dropEffect = 'move';

  const card = e.target.closest('.mission-card.domain-card');
  if (!card || card === draggedCard) return;

  draggedOverCard = card;
  card.classList.add('drag-over');
}

function handleDragLeave(e) {
  const card = e.target.closest('.mission-card.domain-card');
  if (card && card === draggedOverCard) {
    card.classList.remove('drag-over');
  }
}

function handleDrop(e) {
  e.preventDefault();

  const card = e.target.closest('.mission-card.domain-card');
  if (!card || !draggedCard || card === draggedCard) return;

  // Get the container
  const container = draggedCard.parentNode;
  if (!container) return;

  // Get all cards in the container
  const cards = Array.from(container.querySelectorAll('.mission-card.domain-card'));
  const draggedIndex = cards.indexOf(draggedCard);
  const dropIndex = cards.indexOf(card);

  if (draggedIndex === -1 || dropIndex === -1) return;

  // Reorder the cards in the DOM
  if (draggedIndex < dropIndex) {
    // Dragging down: insert after the drop target
    card.after(draggedCard);
  } else {
    // Dragging up: insert before the drop target
    card.before(draggedCard);
  }

  // Update the domainGroups array to match the new order
  updateDomainGroupsOrder();

  // Clean up
  card.classList.remove('drag-over');
  draggedCard.classList.remove('dragging');
  draggedCard = null;
  draggedOverCard = null;
}

function updateDomainGroupsOrder() {
  // Get the new order from the DOM
  const cards = document.querySelectorAll('#openTabsMissions .mission-card.domain-card');
  const newOrder = [];

  cards.forEach(card => {
    const domainId = card.dataset.domain;
    const group = domainGroups.find(g => {
      return 'domain-' + g.domain.replace(/[^a-z0-9]/g, '-') === domainId;
    });
    if (group) {
      newOrder.push(group);
    }
  });

  // Update the global domainGroups array
  if (newOrder.length === domainGroups.length) {
    domainGroups.length = 0;
    domainGroups.push(...newOrder);

    // Save the order to localStorage for persistence
    try {
      const orderMap = newOrder.map(g => g.domain);
      localStorage.setItem('tabout-domain-order', JSON.stringify(orderMap));
    } catch (err) {
      console.warn('[tab-out] Could not save domain order:', err);
    }
  }
}

// Load saved domain order from localStorage
function loadDomainOrder() {
  try {
    const saved = localStorage.getItem('tabout-domain-order');
    if (saved) {
      const orderMap = JSON.parse(saved);
      if (Array.isArray(orderMap) && orderMap.length > 0) {
        // Reorder domainGroups based on saved order
        const reordered = [];
        const remaining = [...domainGroups];

        // First, add items in the saved order
        orderMap.forEach(domain => {
          const idx = remaining.findIndex(g => g.domain === domain);
          if (idx !== -1) {
            reordered.push(remaining[idx]);
            remaining.splice(idx, 1);
          }
        });

        // Then add any remaining items (new domains since last save)
        reordered.push(...remaining);

        if (reordered.length === domainGroups.length) {
          domainGroups.length = 0;
          domainGroups.push(...reordered);
        }
      }
    }
  } catch (err) {
    console.warn('[tab-out] Could not load domain order:', err);
  }
}

// ---- Initialize Phase 2 features ----
function initializePhase2Features() {
  setupDragAndDrop();
}

// Call Phase 2 initialization when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializePhase2Features);
} else {
  initializePhase2Features();
}

/* ----------------------------------------------------------------
   EVENT HANDLERS — using event delegation

   One listener on document handles ALL button clicks.
   Think of it as one security guard watching the whole building
   instead of one per door.
   ---------------------------------------------------------------- */

document.addEventListener('click', async (e) => {
  // ---- Handle saved item clicks (open URL) ----
  // Check this BEFORE the actionEl guard, since saved-item content has no data-action
  const savedItem = e.target.closest('.saved-item[data-saved-id]');
  if (savedItem) {
    // Only handle if not clicking an action button
    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) {
      const itemId = savedItem.dataset.savedId;
      const { active = [] } = await getSavedTabs();
      const item = active.find(i => i.id === itemId);
      if (item && item.url) {
        // Check if tab with this URL already exists
        const allTabs = await chrome.tabs.query({});
        const existingTab = allTabs.find(t => t.url === item.url);
        
        if (existingTab) {
          // Focus existing tab
          await chrome.tabs.update(existingTab.id, { active: true });
          await chrome.windows.update(existingTab.windowId, { focused: true });
        } else {
          // Open in current tab
          const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (currentTab) {
            await chrome.tabs.update(currentTab.id, { url: item.url });
          }
        }
      }
      return;
    }
  }

  // Walk up the DOM to find the nearest element with data-action
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;

  const action = actionEl.dataset.action;

  // ---- Close duplicate Tab Out tabs ----
  if (action === 'close-tabout-dupes') {
    await closeTabOutDupes();
    playCloseSound();
    const banner = document.getElementById('tabOutDupeBanner');
    if (banner) {
      banner.style.transition = 'opacity 0.4s';
      banner.style.opacity = '0';
      setTimeout(() => { banner.style.display = 'none'; banner.style.opacity = '1'; }, 400);
    }
    showToast('Closed extra Tab Out tabs');
    return;
  }

  // ---- Open duplicates modal ----
  if (action === 'open-duplicates-modal') {
    openDuplicatesModal();
    return;
  }

  // ---- Close duplicates modal ----
  if (action === 'close-dupes-modal') {
    closeDuplicatesModal();
    return;
  }

  // ---- Close selected duplicates ----
  if (action === 'close-selected-dupes') {
    closeSelectedDuplicates();
    return;
  }

  // ---- Toggle date filter (placeholder) ----
  if (action === 'toggle-date-filter') {
    showToast('Date filter coming soon');
    return;
  }

  // ---- Toggle tag filter (placeholder) ----
  if (action === 'toggle-tag-filter') {
    showToast('Tag filter coming soon');
    return;
  }

  // ---- Create Chrome tab groups ----
  if (action === 'create-tab-groups') {
    await createChromeTabGroups();
    return;
  }

  // ---- Create single domain tab group ----
  if (action === 'create-domain-group') {
    const domain = actionEl.dataset.domain;
    await createDomainTabGroup(domain);
    return;
  }

  const card = actionEl.closest('.mission-card, .collection-group, .tab-card');

  // ---- Expand overflow chips ("+N more") ----
  if (action === 'expand-chips') {
    const overflowContainer = actionEl.parentElement.querySelector('.page-chips-overflow');
    if (overflowContainer) {
      overflowContainer.style.display = 'contents';
      actionEl.remove();
    }
    return;
  }

  // ---- Focus a specific tab ----
  if (action === 'focus-tab') {
    const tabUrlEncoded = actionEl.dataset.tabUrl;
    const tabUrl = tabUrlEncoded ? decodeURIComponent(tabUrlEncoded) : null;
    if (tabUrl) await focusTab(tabUrl);
    return;
  }

  // ---- Close a single tab ----
  if (action === 'close-single-tab') {
    e.stopPropagation(); // don't trigger parent chip's focus-tab
    const tabUrlEncoded = actionEl.dataset.tabUrl;
    if (!tabUrlEncoded) return;
    const tabUrl = decodeURIComponent(tabUrlEncoded);

    // Close the tab in Chrome directly
    const allTabs = await chrome.tabs.query({});
    const match   = allTabs.find(t => t.url === tabUrl);
    if (match) await chrome.tabs.remove(match.id);
    await fetchOpenTabs();

    playCloseSound();

    // Animate the chip/tab-card out
    const chip = actionEl.closest('.page-chip, .tab-card');
    if (chip) {
      const rect = chip.getBoundingClientRect();
      shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2);
      chip.style.transition = 'opacity 0.2s, transform 0.2s';
      chip.style.opacity    = '0';
      chip.style.transform  = 'scale(0.8)';
      setTimeout(() => {
        chip.remove();
        // For tab-cards, update collection-group count
        const collectionGroup = chip.closest('.collection-group');
        if (collectionGroup) {
          const countEl = collectionGroup.querySelector('.collection-group__count');
          if (countEl) {
            const currentCount = parseInt(countEl.textContent) || 0;
            const newCount = Math.max(0, currentCount - 1);
            if (newCount > 0) {
              countEl.textContent = `${newCount} tabs`;
            }
          }
          // Check if collection-group now has no cards
          const cardsContainer = collectionGroup.querySelector('.collection-group__cards');
          if (cardsContainer && cardsContainer.children.length === 0) {
            animateCardOut(collectionGroup);
          }
        }
        // Legacy mission-card support
        const parentCard = document.querySelector('.mission-card:has(.mission-pages:empty)');
        if (parentCard) animateCardOut(parentCard);
        document.querySelectorAll('.mission-card').forEach(c => {
          if (c.querySelectorAll('.page-chip[data-action="focus-tab"]').length === 0) {
            animateCardOut(c);
          }
        });
      }, 200);
    }

    // Update footer
    const statTabs = document.getElementById('statTabs');
    if (statTabs) statTabs.textContent = openTabs.length;

    showToast('Tab closed');
    return;
  }

  // ---- Save a single tab for later (then close it) ----
  if (action === 'defer-single-tab') {
    e.stopPropagation();
    const tabUrlEncoded = actionEl.dataset.tabUrl;
    const tabUrl = decodeURIComponent(tabUrlEncoded);
    const tabTitle = actionEl.dataset.tabTitle || tabUrl;
    if (!tabUrl) return;

    // Get the tab's favicon URL before closing
    const allTabs = await chrome.tabs.query({});
    const match   = allTabs.find(t => t.url === tabUrl);
    const favIconUrl = match?.favIconUrl || null;

    // Save to chrome.storage.local
    try {
      await saveTabForLater({ url: tabUrl, title: tabTitle, favIconUrl });
    } catch (err) {
      console.error('[tab-out] Failed to save tab:', err);
      showToast('Failed to save tab');
      return;
    }

    // Close the tab in Chrome
    if (match) await chrome.tabs.remove(match.id);
    await fetchOpenTabs();

    // Animate chip/tab-card out
    const chip = actionEl.closest('.page-chip, .tab-card');
    if (chip) {
      chip.style.transition = 'opacity 0.2s, transform 0.2s';
      chip.style.opacity    = '0';
      chip.style.transform  = 'scale(0.8)';
      setTimeout(() => chip.remove(), 200);
    }

    showToast('Saved for later');
    await renderDeferredColumn();
    return;
  }

  // ---- Toggle bookmark on tab-card ----
  if (action === 'toggle-bookmark') {
    e.stopPropagation();
    const tabUrl = decodeURIComponent(actionEl.dataset.tabUrl);
    const tabTitle = actionEl.dataset.tabTitle || tabUrl;
    if (!tabUrl) return;

    const bookmarkIcon = actionEl.closest('.tab-card__bookmark');
    const isCurrentlySaved = bookmarkIcon?.classList.contains('tab-card__bookmark--saved');

    try {
      if (isCurrentlySaved) {
        // Remove from saved
        await removeTabFromSaved(tabUrl);
        if (bookmarkIcon) {
          bookmarkIcon.classList.remove('tab-card__bookmark--saved');
          bookmarkIcon.classList.add('tab-card__bookmark--removed');
          setTimeout(() => bookmarkIcon.classList.remove('tab-card__bookmark--removed'), 300);
        }
        showToast('Removed from saved');
      } else {
        // Add to saved
        const allTabs = await chrome.tabs.query({});
        const match = allTabs.find(t => t.url === tabUrl);
        const favIconUrl = match?.favIconUrl || null;

        await saveTabForLater({ url: tabUrl, title: tabTitle, favIconUrl });
        if (bookmarkIcon) {
          bookmarkIcon.classList.add('tab-card__bookmark--saved');
        }
        showToast('Saved for later');
      }

      await renderDeferredColumn();
    } catch (err) {
      console.error('[tab-out] Failed to toggle bookmark:', err);
      showToast('Failed to update bookmark');
    }
    return;
  }

  // ---- Check off a saved tab (moves it to archive) ----
  if (action === 'check-deferred') {
    const id = actionEl.dataset.deferredId;
    if (!id) return;

    await checkOffSavedTab(id);

    // Animate: strikethrough first, then slide out
    const item = actionEl.closest('.deferred-item');
    if (item) {
      item.classList.add('checked');
      setTimeout(() => {
        item.classList.add('removing');
        setTimeout(() => {
          item.remove();
          renderDeferredColumn(); // refresh counts and archive
        }, 300);
      }, 800);
    }
    return;
  }

  // ---- Dismiss a saved tab (removes it entirely) ----
  if (action === 'dismiss-deferred') {
    const id = actionEl.dataset.deferredId;
    if (!id) return;

    await dismissSavedTab(id);

    const item = actionEl.closest('.deferred-item, .archive-item');
    if (item) {
      item.classList.add('removing');
      setTimeout(() => {
        item.remove();
        renderDeferredColumn();
      }, 300);
    }
    return;
  }

  // ---- Edit a saved tab (opens modal) ----
  if (action === 'edit-deferred') {
    const id = actionEl.dataset.deferredId;
    if (id) await openEditModal(id);
    return;
  }

  // ---- Cancel edit modal ----
  if (action === 'cancel-edit') {
    closeEditModal();
    return;
  }

  // ---- Save edit modal ----
  if (action === 'save-edit') {
    await saveEditModal();
    return;
  }

  // ---- Open add new item modal ----
  if (action === 'open-add-modal') {
    openAddModal();
    return;
  }

  // ---- Cancel add modal ----
  if (action === 'cancel-add') {
    closeAddModal();
    return;
  }

  // ---- Save add modal ----
  if (action === 'save-add') {
    await addNewSavedItem();
    return;
  }

  // ---- Export saved tabs ----
  if (actionEl.id === 'exportSavedBtn' || action === 'export-saved-tabs') {
    await exportSavedTabs();
    return;
  }

  // ---- Handle archive item clicks (restore or open) ----
  const archiveItem = actionEl.closest('.archive-item[data-archive-id]');
  if (archiveItem) {
    const itemId = archiveItem.dataset.archiveId;
    // Open the URL in a new tab
    const { active = [], archived = [] } = await getSavedTabs();
    const item = [...active, ...archived].find(i => i.id === itemId);
    if (item && item.url) {
      chrome.tabs.create({ url: item.url, active: false });
    }
    return;
  }

  // ---- Close all tabs in a domain group ----
  if (action === 'close-domain-tabs') {
    const domainId = actionEl.dataset.domainId;
    const group    = domainGroups.find(g => {
      return 'domain-' + g.domain.replace(/[^a-z0-9]/g, '-') === domainId;
    });
    if (!group) return;

    const urls      = group.tabs.map(t => t.url);
    // Landing pages and custom groups (whose domain key isn't a real hostname)
    // must use exact URL matching to avoid closing unrelated tabs
    const useExact  = group.domain === '__landing-pages__' || !!group.label;

    if (useExact) {
      await closeTabsExact(urls);
    } else {
      await closeTabsByUrls(urls);
    }

    if (card) {
      playCloseSound();
      animateCardOut(card);
    }

    // Remove from in-memory groups
    const idx = domainGroups.indexOf(group);
    if (idx !== -1) domainGroups.splice(idx, 1);

    const groupLabel = group.domain === '__landing-pages__' ? 'Homepages' : (group.label || friendlyDomain(group.domain));
    showToast(`Closed ${urls.length} ${pluralize(urls.length, 'tab', 'tabs')} from ${groupLabel}`);

    const statTabs = document.getElementById('statTabs');
    if (statTabs) statTabs.textContent = openTabs.length;
    return;
  }

  // ---- Close duplicates, keep one copy ----
  if (action === 'dedup-keep-one') {
    const urlsEncoded = actionEl.dataset.dupeUrls || '';
    const urls = urlsEncoded.split(',').map(u => decodeURIComponent(u)).filter(Boolean);
    if (urls.length === 0) return;

    await closeDuplicateTabs(urls, true);
    playCloseSound();

    // Hide the dedup button
    actionEl.style.transition = 'opacity 0.2s';
    actionEl.style.opacity    = '0';
    setTimeout(() => actionEl.remove(), 200);

    // Remove dupe badges from the card
    if (card) {
      card.querySelectorAll('.chip-dupe-badge').forEach(b => {
        b.style.transition = 'opacity 0.2s';
        b.style.opacity    = '0';
        setTimeout(() => b.remove(), 200);
      });
      card.querySelectorAll('.open-tabs-badge').forEach(badge => {
        if (badge.textContent.includes('duplicate')) {
          badge.style.transition = 'opacity 0.2s';
          badge.style.opacity    = '0';
          setTimeout(() => badge.remove(), 200);
        }
      });
      card.classList.remove('has-amber-bar');
      card.classList.add('has-neutral-bar');
    }

    showToast('Closed duplicates, kept one copy each');
    return;
  }

  // ---- Close semantic duplicates, keep one copy ----
  if (action === 'dedup-semantic-keep-one') {
    const semUrlsEncoded = actionEl.dataset.semUrls || '';
    const semUrls = semUrlsEncoded.split(',').map(u => decodeURIComponent(u)).filter(Boolean);
    if (semUrls.length === 0) return;

    await closeSemanticDuplicateTabs(semUrls, true);
    playCloseSound();

    // Hide the dedup button
    actionEl.style.transition = 'opacity 0.2s';
    actionEl.style.opacity    = '0';
    setTimeout(() => actionEl.remove(), 200);

    // Remove dupe badges from the card (both exact and semantic)
    if (card) {
      card.querySelectorAll('.chip-dupe-badge').forEach(b => {
        b.style.transition = 'opacity 0.2s';
        b.style.opacity    = '0';
        setTimeout(() => b.remove(), 200);
      });
      card.querySelectorAll('.open-tabs-badge').forEach(badge => {
        if (badge.textContent.includes('duplicate') || badge.textContent.includes('similar')) {
          badge.style.transition = 'opacity 0.2s';
          badge.style.opacity    = '0';
          setTimeout(() => badge.remove(), 200);
        }
      });
      card.classList.remove('has-amber-bar');
      card.classList.add('has-neutral-bar');
    }

    showToast('Closed similar tabs, kept one copy each');
    return;
  }

  // ---- Close ALL open tabs ----
  if (action === 'close-all-open-tabs') {
    const allUrls = openTabs
      .filter(t => t.url && !t.url.startsWith('chrome') && !t.url.startsWith('about:'))
      .map(t => t.url);
    await closeTabsByUrls(allUrls);
    playCloseSound();

    document.querySelectorAll('#openTabsMissions .mission-card').forEach(c => {
      shootConfetti(
        c.getBoundingClientRect().left + c.offsetWidth / 2,
        c.getBoundingClientRect().top  + c.offsetHeight / 2
      );
      animateCardOut(c);
    });

    showToast('All tabs closed. Fresh start.');
    return;
  }
});

// ---- Favicon fallback handling (replaces inline onerror) ----
document.addEventListener('error', (e) => {
  if (e.target.classList.contains('chip-favicon') && e.target.hasAttribute('data-fallback')) {
    e.target.src = e.target.getAttribute('data-fallback');
    e.target.addEventListener('error', () => {
      e.target.style.display = 'none';
    }, { once: true });
  }
}, true); // Use capture phase to catch img errors before they bubble


/* ----------------------------------------------------------------
   EDIT MODAL — Keyboard shortcuts
   ---------------------------------------------------------------- */

document.addEventListener('keydown', (e) => {
  const modal = document.getElementById('editModal');
  if (!modal.classList.contains('active')) return;

  // Escape to cancel
  if (e.key === 'Escape') {
    e.preventDefault();
    closeEditModal();
    return;
  }

  // Cmd/Ctrl + Enter to save
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    saveEditModal();
    return;
  }
});


/* ----------------------------------------------------------------
   DUPLICATES MODAL — Keyboard shortcuts and overlay click
   ---------------------------------------------------------------- */

// Escape to close duplicates modal
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modal = document.getElementById('dupesModal');
    if (modal && modal.classList.contains('active')) {
      e.preventDefault();
      closeDuplicatesModal();
    }
  }
});

// Close modal on overlay click
document.addEventListener('click', (e) => {
  const modal = document.getElementById('dupesModal');
  if (modal && modal.classList.contains('active') && e.target === modal) {
    closeDuplicatesModal();
  }
});


/* ----------------------------------------------------------------
   INITIALIZE
   ---------------------------------------------------------------- */
renderDashboard();
