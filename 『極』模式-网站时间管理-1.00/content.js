const SETTINGS_KEY = "webLimitBall.settings.v1";
const USAGE_KEY = "webLimitBall.usage.v1";
const TICK_MS = 1000;

let matchedSite = null;
let usage = null;
let timer = null;
let ball = null;
let infoPanel = null;
let overlay = null;
let dragState = null;

init();

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "WLB_SETTINGS_UPDATED") {
    reloadState();
  }
});

async function init() {
  await reloadState();
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("beforeunload", saveUsage);
}

async function reloadState() {
  stopTimer();
  removeBall();
  removeOverlay();

  const settings = await loadSettings();
  matchedSite = findMatchedSite(settings.sites || [], location.hostname);

  if (!matchedSite) {
    usage = null;
    return;
  }

  usage = await loadTodayUsage(matchedSite.id);
  renderBall();
  updateLimitState();
  startTimer();
}

async function loadSettings() {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  return result[SETTINGS_KEY] || { sites: [] };
}

async function loadAllUsage() {
  const result = await chrome.storage.local.get(USAGE_KEY);
  return result[USAGE_KEY] || {};
}

async function loadTodayUsage(siteId) {
  const allUsage = await loadAllUsage();
  const today = getTodayKey();
  const current = allUsage[siteId]?.[today] || {};

  return {
    date: today,
    usedSeconds: Number(current.usedSeconds) || 0,
    extendedSeconds: Number(current.extendedSeconds) || 0,
  };
}

async function saveUsage() {
  if (!matchedSite || !usage) {
    return;
  }

  const allUsage = await loadAllUsage();
  allUsage[matchedSite.id] = allUsage[matchedSite.id] || {};
  allUsage[matchedSite.id][usage.date] = {
    usedSeconds: usage.usedSeconds,
    extendedSeconds: usage.extendedSeconds,
  };
  await chrome.storage.local.set({ [USAGE_KEY]: allUsage });
}

function startTimer() {
  stopTimer();
  timer = window.setInterval(async () => {
    if (!matchedSite || !usage || document.hidden || isOverLimit()) {
      return;
    }

    await ensureTodayUsage();
    usage.usedSeconds += TICK_MS / 1000;
    await saveUsage();
    updateInfoPanel();
    updateLimitState();
  }, TICK_MS);
}

function stopTimer() {
  if (timer) {
    window.clearInterval(timer);
    timer = null;
  }
}

async function handleVisibilityChange() {
  await saveUsage();
  updateLimitState();
}

async function ensureTodayUsage() {
  const today = getTodayKey();
  if (!usage || usage.date === today) {
    return;
  }

  await saveUsage();
  usage = await loadTodayUsage(matchedSite.id);
}

function findMatchedSite(sites, hostname) {
  const host = normalizeDomain(hostname);
  return sites.find((site) => {
    const domain = normalizeDomain(site.domain);
    return host === domain || host.endsWith(`.${domain}`);
  });
}

function normalizeDomain(value) {
  return String(value || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .split(":")[0]
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
}

function getTodayKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getAllowedSeconds() {
  return Math.max(0, Number(matchedSite.dailyLimitMinutes) || 0) * 60 + usage.extendedSeconds;
}

function getRemainingSeconds() {
  return Math.max(0, getAllowedSeconds() - usage.usedSeconds);
}

function isOverLimit() {
  return usage.usedSeconds >= getAllowedSeconds();
}

function updateLimitState() {
  if (!matchedSite || !usage) {
    return;
  }

  if (isOverLimit()) {
    renderOverlay();
    if (ball) {
      ball.dataset.state = "blocked";
    }
    return;
  }

  removeOverlay();
  if (ball) {
    ball.dataset.state = "active";
  }
  updateInfoPanel();
}

function renderBall() {
  if (ball) {
    return;
  }

  ball = document.createElement("div");
  ball.id = "wlb-ball";
  ball.textContent = "\u6975";
  ball.title = `${matchedSite.domain} ${matchedSite.dailyLimitMinutes}\u5206\u949f`;
  ball.addEventListener("pointerdown", startBallDrag);
  ball.addEventListener("click", toggleInfoPanel);
  document.documentElement.appendChild(ball);
  restoreBallPosition();
}

function removeBall() {
  if (!ball) {
    return;
  }

  ball.remove();
  ball = null;
  removeInfoPanel();
}

function startBallDrag(event) {
  if (event.button !== 0) {
    return;
  }

  const rect = ball.getBoundingClientRect();
  dragState = {
    startX: event.clientX,
    startY: event.clientY,
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top,
    moved: false,
  };

  ball.setPointerCapture(event.pointerId);
  ball.addEventListener("pointermove", moveBall);
  ball.addEventListener("pointerup", stopBallDrag, { once: true });
}

function moveBall(event) {
  if (!dragState) {
    return;
  }

  const distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
  if (distance > 4) {
    dragState.moved = true;
  }

  const nextLeft = clamp(event.clientX - dragState.offsetX, 0, window.innerWidth - ball.offsetWidth);
  const nextTop = clamp(event.clientY - dragState.offsetY, 0, window.innerHeight - ball.offsetHeight);
  setBallPosition(nextLeft, nextTop);
  positionInfoPanel();
}

function stopBallDrag() {
  if (!dragState) {
    return;
  }

  ball.removeEventListener("pointermove", moveBall);
  saveBallPosition();
  window.setTimeout(() => {
    dragState = null;
  }, 0);
}

function restoreBallPosition() {
  const saved = JSON.parse(localStorage.getItem(getBallPositionKey()) || "null");
  if (!saved) {
    return;
  }

  const left = clamp(Number(saved.left) || 0, 0, window.innerWidth - ball.offsetWidth);
  const top = clamp(Number(saved.top) || 0, 0, window.innerHeight - ball.offsetHeight);
  setBallPosition(left, top);
}

function saveBallPosition() {
  const rect = ball.getBoundingClientRect();
  localStorage.setItem(getBallPositionKey(), JSON.stringify({ left: rect.left, top: rect.top }));
}

function setBallPosition(left, top) {
  ball.style.left = `${left}px`;
  ball.style.top = `${top}px`;
  ball.style.right = "auto";
  ball.style.bottom = "auto";
}

function getBallPositionKey() {
  return `webLimitBall.ballPosition.${matchedSite.id}`;
}

function toggleInfoPanel() {
  if (dragState?.moved) {
    return;
  }

  if (infoPanel) {
    removeInfoPanel();
    return;
  }

  renderInfoPanel();
}

function renderInfoPanel() {
  infoPanel = document.createElement("div");
  infoPanel.id = "wlb-info-panel";
  document.documentElement.appendChild(infoPanel);
  updateInfoPanel();
  positionInfoPanel();
}

function updateInfoPanel() {
  if (!infoPanel) {
    return;
  }

  infoPanel.textContent = formatClock(getRemainingSeconds());
  positionInfoPanel();
}

function positionInfoPanel() {
  if (!infoPanel || !ball) {
    return;
  }

  const ballRect = ball.getBoundingClientRect();
  const panelRect = infoPanel.getBoundingClientRect();
  const left = clamp(ballRect.left + ballRect.width / 2 - panelRect.width / 2, 8, window.innerWidth - panelRect.width - 8);
  const top = clamp(ballRect.top - panelRect.height - 10, 8, window.innerHeight - panelRect.height - 8);
  infoPanel.style.left = `${left}px`;
  infoPanel.style.top = `${top}px`;
}

function removeInfoPanel() {
  if (!infoPanel) {
    return;
  }

  infoPanel.remove();
  infoPanel = null;
}

function renderOverlay() {
  if (overlay) {
    return;
  }

  overlay = document.createElement("div");
  overlay.id = "wlb-overlay";
  overlay.innerHTML = `
    <div class="wlb-overlay-box">
      <div class="wlb-overlay-mark">\u6975</div>
      <h1>\u4eca\u65e5\u4f7f\u7528\u65f6\u95f4\u5df2\u8fbe\u4e0a\u9650</h1>
      <p>${matchedSite.domain} \u4eca\u65e5\u9650\u989d\uff1a${matchedSite.dailyLimitMinutes} \u5206\u949f</p>
      <div class="wlb-overlay-actions">
        <button type="button" data-action="extend-15">\u5ef6\u957f15\u5206\u949f</button>
        <button type="button" data-action="extend-30">\u5ef6\u957f30\u5206\u949f</button>
        <button type="button" data-action="close">\u5173\u95ed\u9875\u9762</button>
      </div>
    </div>
  `;

  overlay.querySelector('[data-action="extend-15"]').addEventListener("click", () => extendUsage(15));
  overlay.querySelector('[data-action="extend-30"]').addEventListener("click", () => extendUsage(30));
  overlay.querySelector('[data-action="close"]').addEventListener("click", closePage);
  document.documentElement.appendChild(overlay);
}

function removeOverlay() {
  if (!overlay) {
    return;
  }

  overlay.remove();
  overlay = null;
}

async function extendUsage(minutes) {
  usage.extendedSeconds += minutes * 60;
  await saveUsage();
  updateInfoPanel();
  updateLimitState();
}

function closePage() {
  window.close();
  window.setTimeout(() => {
    location.href = "about:blank";
  }, 100);
}

function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remainSeconds = seconds % 60;
  return `${minutes}:${String(remainSeconds).padStart(2, "0")}`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
