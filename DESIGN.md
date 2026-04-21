# Tab Out — Design Document

**核心理念：** 让浏览器 tab 从"负担"变成"资源"

> **功能价值**（高效管理） + **情绪价值**（愉悦体验） = 产品护城河

---

## 🎯 产品愿景

### 解决的问题

**Tab 膨胀焦虑症**
- 浏览器打开 50+ tabs 成为常态，电脑卡顿、找页面困难
- 不敢关闭 tabs，怕忘记重要内容或找不到入口
- 重复打开相同页面，浪费资源

### 我们的解决方案

Tab Out 通过**智能分组 + 批量操作 + 情绪价值**，让用户重新掌控浏览器 tabs。

**一句话总结：**
> Tab Out 让浏览器 tabs 从"失控的负担"变成"可控的资源"，让你重获浏览器的轻盈感。

---

## ✨ 当前功能

### 1. 全局视图，一目了然
- 按域名自动分组（GitHub、Stack Overflow、...）
- 首页独立分组（Gmail、Twitter、YouTube）
- 跨窗口可见，无需切换

### 2. 智能去重
- 自动检测重复 tabs（相同 URL）
- 视觉标记 `(2x)` 橙色徽章
- 一键清理重复项

### 3. 批量关闭
- 按域名组关闭所有 tabs
- 一键关闭所有打开的 tabs
- 保存单个 tab 到"稍后读"

### 4. 稍后保存
- Checklist 管理保存的 tabs
- 归档已完成的项目
- 支持搜索归档内容
- 可编辑标题和描述

### 5. 愉悦体验
- Swoosh 音效（Web Audio API）
- 彩带爆炸动画
- "Inbox zero" 庆祝

### 6. 本地优先
- 100% 本地运行，无服务器
- 数据存储在 `chrome.storage.local`
- 支持个人配置文件

---

## 🎨 交互设计优化

> 以下是基于当前功能的改进建议，旨在增强**功能价值**和**情绪价值**。

---

## 1️⃣ 删除操作增强

### 当前问题
- 删除操作单调，缺乏仪式感
- 批量删除没有"高潮体验"
- 没有成就感累积

### 优化方案

#### 阶段 1：连击效果
```javascript
// 检测连续删除操作
let deleteStreak = 0;
let deleteTimer = null;

function trackDelete() {
  deleteStreak++;
  clearTimeout(deleteTimer);
  
  // 3 秒内没有删除，重置连击
  deleteTimer = setTimeout(() => {
    deleteStreak = 0;
  }, 3000);
  
  // 连击奖励
  if (deleteStreak >= 3) {
    showComboEffect(deleteStreak);
  }
}

function showComboEffect(count) {
  const messages = [
    "Nice!", // 3
    "Great!", // 5
    "Amazing!", // 7
    "Unstoppable!", // 10+
  ];
  
  const msgIndex = Math.min(Math.floor((count - 3) / 2), messages.length - 1);
  
  // 显示连击文字 + 额外彩带
  showToast(`🔥 ${messages[msgIndex]} ${count}x combo!`);
  shootConfetti(x, y, count * 1.5); // 更多彩带
}
```

#### 阶段 2：里程碑庆祝
```javascript
// 清理里程碑
const milestones = {
  10: { message: "First steps! 🌱", confetti: "small" },
  50: { message: "Making progress! 🌿", confetti: "medium" },
  100: { message: "Tab master! 🌳", confetti: "large" },
  500: { message: "LEGENDARY! 🏆", confetti: "epic" }
};

function checkMilestone(totalDeleted) {
  for (const [count, data] of Object.entries(milestones)) {
    if (totalDeleted == count) {
      showMilestoneCelebration(data);
    }
  }
}

function showMilestoneCelebration(data) {
  // 全屏彩带雨
  // 特殊音效
  // 动画文字
  createModal(`
    <div class="milestone-modal">
      <h1>${data.message}</h1>
      <p>You've closed ${count} tabs!</p>
      <button>Continue</button>
    </div>
  `);
}
```

---

## 2️⃣ 批量操作优化

### 当前问题
- 无法跨选多个域名组
- 没有批量处理能力

### 优化方案

#### 批量模式 UI
```html
<!-- 添加批量模式开关 -->
<div class="batch-mode-toggle">
  <label>
    <input type="checkbox" id="batchModeToggle">
    <span>Batch Mode</span>
  </label>
  <span class="shortcut">Press B to toggle</span>
</div>

<!-- 批量操作栏（默认隐藏） -->
<div class="batch-actions-bar" id="batchActionsBar" style="display:none">
  <div class="batch-controls">
    <button id="selectAllBtn">Select All</button>
    <button id="deselectAllBtn">Deselect</button>
    <span class="selection-count">0 selected</span>
  </div>
  
  <div class="batch-actions">
    <button class="batch-action-btn close-selected" data-action="batch-close">
      <svg>...</svg>
      Close Selected (<span class="count">0</span>)
    </button>
    <button class="batch-action-btn save-selected" data-action="batch-save">
      <svg>...</svg>
      Save Selected (<span class="count">0</span>)
    </button>
    <button class="batch-action-btn focus-selected" data-action="batch-focus">
      <svg>...</svg>
      Jump to First
    </button>
  </div>
</div>
```

#### 交互逻辑
```javascript
// 批量模式状态
let batchMode = false;
let selectedGroups = new Set();

// 切换批量模式
function toggleBatchMode() {
  batchMode = !batchMode;
  document.body.classList.toggle('batch-mode', batchMode);
  
  // 显示/隐藏批量操作栏
  const bar = document.getElementById('batchActionsBar');
  bar.style.display = batchMode ? 'flex' : 'none';
  
  // 添加/移除复选框
  document.querySelectorAll('.mission-card').forEach(card => {
    if (batchMode) {
      addCheckboxToCard(card);
    } else {
      removeCheckboxFromCard(card);
    }
  });
}

// 更新批量操作 UI
function updateBatchUI() {
  const count = selectedGroups.size;
  const totalTabs = getTotalTabsInSelectedGroups();
  
  document.querySelector('.selection-count').textContent = 
    `${count} group${count !== 1 ? 's' : ''} selected`;
  
  document.querySelectorAll('.count').forEach(el => {
    el.textContent = totalTabs;
  });
}
```

---

## 3️⃣ 拖拽排序

### 当前问题
- 域名组顺序固定
- 无法个性化组织

### 优化方案

#### 拖拽交互设计
```javascript
// 使用 HTML5 拖放 API
function makeDraggable() {
  const cards = document.querySelectorAll('.mission-card');
  
  cards.forEach(card => {
    card.draggable = true;
    card.addEventListener('dragstart', handleDragStart);
    card.addEventListener('dragover', handleDragOver);
    card.addEventListener('drop', handleDrop);
    card.addEventListener('dragend', handleDragEnd);
  });
}

function handleDrop(e) {
  e.preventDefault();
  
  const draggedId = e.dataTransfer.getData('text/plain');
  const targetId = e.target.closest('.mission-card').dataset.domainId;
  
  if (draggedId !== targetId) {
    reorderGroups(draggedId, targetId);
    saveCustomOrder(); // 保存用户偏好
  }
}
```

#### 视觉指示器
```css
/* 拖拽中的元素样式 */
.mission-card.dragging {
  opacity: 0.5;
  transform: scale(0.95);
}

/* 放置指示器 */
.mission-card.drop-before::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: var(--accent-amber);
  animation: pulse 1s infinite;
}
```

---

## 4️⃣ 情绪价值深化 ⭐

### 核心理念
> **让用户每次打开新 tab 都感到被关怀，而不是面对冷冰冰的任务清单**

### 设计灵感
参考 Claude Code 的 Buddy 系统：友好的助手提供轻量级陪伴

#### 优化方案 1：动态问候语
```javascript
function getEnhancedGreeting() {
  const hour = new Date().getHours();
  const dayOfWeek = new Date().getDay();
  
  // 基础问候
  let greeting = "";
  if (hour < 6) greeting = ["Working late?", "Burning the midnight oil?"];
  else if (hour < 12) greeting = ["Good morning", "Rise and shine", "Ready to tackle the day?"];
  else if (hour < 14) greeting = ["Good afternoon", "Hope your morning was productive"];
  else if (hour < 18) greeting = ["Good afternoon", "Keep pushing, you're doing great"];
  else if (hour < 22) greeting = ["Good evening", "Time to wind down?", "Almost there"];
  else greeting = ["Working late?", "Night owl mode?"];
  
  // 周五特殊
  if (dayOfWeek === 5) {
    greeting.push("Happy Friday! 🎉");
  }
  
  return greeting[Math.floor(Math.random() * greeting.length)];
}

// 根据用户状态定制
async function getPersonalizedGreeting() {
  const { stats, lastSeen } = await getUserStats();
  
  // 新的一天第一次打开
  if (isNewDay(lastSeen)) {
    return "Welcome back! Ready for a fresh start?";
  }
  
  // 如果昨天清理了很多 tabs
  if (stats.yesterdayClosed > 50) {
    return "You were on fire yesterday! Keep it up! 🔥";
  }
  
  // 如果当前 tabs 很多
  if (stats.currentTabCount > 100) {
    return "Lots of open tabs! Need help organizing?";
  }
  
  return getEnhancedGreeting();
}
```

#### 优化方案 2：每日一图 ⭐⭐⭐⭐⭐
```javascript
// 每日背景图（缓存）
const DAILY_BACKGROUNDS = [
  {
    theme: "calm",
    images: [
      "https://images.unsplash.com/photo-1506905925346-21bda4d32df4", // 山景
      "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05", // 雾景
      "https://images.unsplash.com/photo-1441974231531-c6227db76b6e"  // 森林
    ]
  },
  {
    theme: "energetic",
    images: [
      "https://images.unsplash.com/photo-1495616811223-4d98c6e9c869", // 日出
      "https://images.unsplash.com/photo-1472214103451-9374bd1c798e", // 海浪
      "https://images.unsplash.com/photo-1519681393784-d120267933ba"  // 星空
    ]
  },
  {
    theme: "cozy",
    images: [
      "https://images.unsplash.com/photo-1518173946687-a4c8892bbd9f", // 咖啡
      "https://images.unsplash.com/photo-1516912481808-3406841bd33c", // 书桌
      "https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85"  // 雨窗
    ]
  }
];

function getDailyBackground() {
  const dayOfYear = Math.floor((new Date() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);
  
  // 根据日期选择主题和图片
  const themeIndex = dayOfYear % 3;
  const theme = DAILY_BACKGROUNDS[themeIndex];
  const imageIndex = Math.floor(dayOfYear / 3) % theme.images.length;
  
  return theme.images[imageIndex];
}
```

#### 优化方案 3：Buddy 助手 ⭐⭐⭐⭐⭐
```javascript
// Buddy 角色：友好的助手，提供轻量级陪伴
class TabBuddy {
  constructor() {
    this.mood = 'happy';
  }
  
  // 根据用户行为调整情绪
  async updateMood() {
    const stats = await getUserStats();
    
    if (stats.recentlyClosed > 20) {
      this.mood = 'excited';
    } else if (stats.currentTabCount > 100) {
      this.mood = 'concerned';
    } else if (stats.engagementScore > 0.8) {
      this.mood = 'happy';
    } else {
      this.mood = 'calm';
    }
  }
  
  // 根据 mood 显示不同消息
  getMessage() {
    const messages = {
      excited: ["You're on a roll! 🎉", "Look at you go! 🚀", "Crushing it! 💪"],
      concerned: ["Lots of tabs... need help?", "Feeling overwhelmed? Let's tidy up!"],
      happy: ["Hope you're having a great day!", "Nice to see you again!"],
      calm: ["Take a deep breath...", "One tab at a time.", "You've got this."]
    };
    
    return messages[this.mood][Math.floor(Math.random() * 3)];
  }
  
  getEmoji() {
    return { excited: '😄', concerned: '😰', happy: '🙂', calm: '😌' }[this.mood];
  }
}
```

#### 优化方案 4：情境感知消息
```javascript
function getContextualMessage() {
  const hour = new Date().getHours();
  const dayOfWeek = new Date().getDay();
  
  // 周一早晨
  if (dayOfWeek === 1 && hour < 10) {
    return ["New week, fresh start!", "Monday motivation: You've got this!"];
  }
  
  // 周五下午
  if (dayOfWeek === 5 && hour >= 15) {
    return ["Almost weekend time! 🙌", "Finish strong, then relax!"];
  }
  
  // 深夜
  if (hour >= 23 || hour < 5) {
    return ["Burning the midnight oil?", "Late night warrior mode 💪"];
  }
  
  // 午餐时间
  if (hour >= 12 && hour < 14) {
    return ["Happy lunch! 🍽️", "Time to refuel!"];
  }
  
  return null;
}
```

---

## 🎨 完整 UI 结构

```html
<!-- 顶部横幅：每日一图 + 问候 -->
<div id="dailyBanner" class="daily-banner">
  <div class="banner-overlay">
    <!-- Buddy 助手 -->
    <div id="tabBuddy" class="tab-buddy">
      <div class="buddy-avatar">😄</div>
      <div class="buddy-message">You're on a roll!</div>
    </div>
    
    <!-- 问候语 -->
    <h1 id="greeting">Happy Friday! 🎉</h1>
    <div class="date" id="dateDisplay">Friday, April 16, 2026</div>
  </div>
</div>

<!-- 批量模式操作栏 -->
<div class="batch-actions-bar" style="display:none">
  <button id="selectAllBtn">Select All</button>
  <span class="selection-count">0 selected</span>
  <button class="batch-close">Close Selected (0)</button>
  <button class="batch-save">Save Selected (0)</button>
</div>

<!-- Tab 列表（可拖拽排序）-->
<div class="missions">
  <div class="mission-card" draggable="true">...</div>
  <div class="mission-card" draggable="true">...</div>
</div>
```

---

## 📊 情绪曲线设计

```
用户打开新 tab 的情绪变化：

焦虑/混乱 → 惊喜/愉悦 → 掌控/释然 → 成就/满足
   ↓            ↓            ↓           ↓
 (tabs太多)  (看到buddy)  (批量清理)  (清空完成)
```

### 触点设计

| 触点 | 情绪目标 | 设计手段 |
|------|----------|----------|
| 打开新 tab | 惊喜、温暖 | 每日一图 + 个性化问候 |
| 看到大量 tabs | 被理解、不焦虑 | Buddy 关心 + 解决方案 |
| 批量清理 | 掌控感 | 拖拽选择 + 即时反馈 |
| 删除 tabs | 愉悦 | 音效 + 彩带 + 连击 |
| 完成清理 | 成就感 | 里程碑庆祝 + 统计 |

---

## 📋 实施优先级

| 功能 | 优先级 | 复杂度 | 情绪价值 |
|------|--------|--------|----------|
| 动态问候语 | P0 | 低 | ⭐⭐⭐ |
| 情境感知消息 | P0 | 中 | ⭐⭐⭐⭐ |
| 删除连击效果 | P1 | 中 | ⭐⭐⭐⭐ |
| 批量操作 | P1 | 高 | ⭐⭐ |
| 拖拽排序 | P1 | 中 | ⭐⭐ |
| 每日一图 | P2 | 中 | ⭐⭐⭐⭐⭐ |
| Buddy 助手 | P2 | 高 | ⭐⭐⭐⭐⭐ |
| 里程碑庆祝 | P2 | 中 | ⭐⭐⭐⭐ |

---

## 🎯 成功指标

### 情绪价值指标
- **打开频率** → 用户愿意主动打开（而非被动看到）
- **停留时间** → 在页面停留时间增加
- **分享意愿** → 愿意截图分享给朋友
- **NPS** → 净推荐值

### 功能价值指标
- **Tab 清理率** → 每日清理的 tabs 数量
- **重复清理率** → 去重功能使用频率
- **批量操作率** → 批量模式使用率
- **自定义使用率** → 拖拽排序使用率

---

## 🔗 相关文档

- [FEATURES.md](FEATURES.md) - 功能特性详解
- [README.md](README.md) - 快速开始和安装
- [CLAUDE.md](CLAUDE.md) - 代码架构说明
