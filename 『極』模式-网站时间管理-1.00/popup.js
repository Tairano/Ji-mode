const STORAGE_KEY = "webLimitBall.settings.v1";

const currentHostEl = document.querySelector("#current-host");
const currentMinutesEl = document.querySelector("#current-minutes");
const currentMinusEl = document.querySelector("#current-minus");
const currentPlusEl = document.querySelector("#current-plus");
const addCurrentEl = document.querySelector("#add-current");
const siteListEl = document.querySelector("#site-list");
const emptyStateEl = document.querySelector("#empty-state");

let currentHost = "";
let currentMinutes = 30;
let settings = { sites: [] };

init();

async function init() {
  settings = await loadSettings();
  currentHost = await getCurrentHost();
  currentHostEl.textContent = currentHost || "\u5f53\u524d\u9875\u9762\u4e0d\u53ef\u6dfb\u52a0";

  currentMinusEl.addEventListener("click", () => updateCurrentMinutes(-15));
  currentPlusEl.addEventListener("click", () => updateCurrentMinutes(15));
  addCurrentEl.addEventListener("click", addCurrentSite);
  renderCurrentMinutes();
  renderList();
}

async function loadSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || { sites: [] };
}

async function saveSettings() {
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  await notifyTabs();
}

async function getCurrentHost() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) {
    return "";
  }

  try {
    const url = new URL(tab.url);
    if (!/^https?:$/.test(url.protocol)) {
      return "";
    }
    return normalizeDomain(url.hostname);
  } catch {
    return "";
  }
}

async function addCurrentSite() {
  if (!currentHost) {
    return;
  }

  upsertSite(currentHost, currentMinutes);
  await saveSettings();
  renderList();
}

function upsertSite(domain, minutes) {
  const existing = settings.sites.find((site) => site.domain === domain);
  if (existing) {
    existing.dailyLimitMinutes = minutes;
    return;
  }

  settings.sites.push({
    id: createId(),
    domain,
    dailyLimitMinutes: minutes,
  });
}

function renderList() {
  siteListEl.textContent = "";
  emptyStateEl.style.display = settings.sites.length ? "none" : "block";

  settings.sites
    .slice()
    .sort((a, b) => a.domain.localeCompare(b.domain))
    .forEach((site) => {
      const row = document.createElement("div");
      row.className = "site-item";

      const domain = document.createElement("div");
      domain.className = "domain";
      domain.title = site.domain;
      domain.textContent = site.domain;

      const timeControl = document.createElement("div");
      timeControl.className = "time-control";

      const minus = document.createElement("button");
      minus.type = "button";
      minus.className = "step";
      minus.textContent = "-";
      minus.title = "\u51cf\u5c1115min";
      minus.addEventListener("click", async () => {
        site.dailyLimitMinutes = Math.max(0, Number(site.dailyLimitMinutes) - 15);
        await saveSettings();
        renderList();
      });

      const value = document.createElement("span");
      value.className = "minutes";
      value.textContent = `${site.dailyLimitMinutes}min`;

      const plus = document.createElement("button");
      plus.type = "button";
      plus.className = "step";
      plus.textContent = "+";
      plus.title = "\u589e\u52a015min";
      plus.addEventListener("click", async () => {
        site.dailyLimitMinutes = Number(site.dailyLimitMinutes) + 15;
        await saveSettings();
        renderList();
      });

      timeControl.append(minus, value, plus);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remove";
      remove.textContent = "\u79fb\u9664";
      remove.addEventListener("click", async () => {
        settings.sites = settings.sites.filter((item) => item.id !== site.id);
        await saveSettings();
        renderList();
      });

      row.append(domain, timeControl, remove);
      siteListEl.appendChild(row);
    });
}

function normalizeDomain(value) {
  const raw = String(value || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .split(":")[0]
    .toLowerCase();

  return raw.replace(/^\.+|\.+$/g, "");
}

function readMinutes(input) {
  return Math.max(0, Math.floor(Number(input.value) || 0));
}

function updateCurrentMinutes(delta) {
  currentMinutes = Math.max(0, currentMinutes + delta);
  renderCurrentMinutes();
}

function renderCurrentMinutes() {
  currentMinutesEl.textContent = `${currentMinutes}min`;
}

function createId() {
  if (crypto?.randomUUID) {
    return crypto.randomUUID();
  }

  return `site-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function notifyTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.map((tab) => {
      if (!tab.id || !/^https?:\/\//.test(tab.url || "")) {
        return Promise.resolve();
      }
      return chrome.tabs.sendMessage(tab.id, { type: "WLB_SETTINGS_UPDATED" });
    })
  );
}
