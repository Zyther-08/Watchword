/* Watchword: background worker (service worker in Chrome/Edge, event page in Firefox). */
'use strict';

if (typeof importScripts === 'function' && typeof Watchword === 'undefined') {
  importScripts('joined.js', 'core.js', 'packs.js');
}
const SG = globalThis.Watchword;

// ---------- Settings cache ----------
let statePromise = null;
function getState() {
  if (!statePromise) {
    statePromise = SG.loadSettings().then(settings => ({
      settings,
      compiled: SG.compileWords(settings.words),
      allowed: SG.helpCompiled(settings.options)
    }));
    statePromise.catch(() => { statePromise = null; });
  }
  return statePromise;
}

// ---------- Your note ----------
// If the user wrote a note to themselves, a calm page shows it when a search is closed.
// One per window: if it's already open, it comes to the front instead of opening again.
const NOTE_URL = chrome.runtime.getURL('closed.html');
let noteTabsMemory = {};

async function getNoteTabs() {
  try { if (chrome.storage.session) return (await chrome.storage.session.get('noteTabs')).noteTabs || {}; } catch (e) { /* no session storage */ }
  return noteTabsMemory;
}

async function setNoteTabs(map) {
  noteTabsMemory = map;
  try { if (chrome.storage.session) await chrome.storage.session.set({ noteTabs: map }); } catch (e) { /* memory only */ }
}

async function showNote(windowId) {
  const map = await getNoteTabs();
  const existing = map[windowId];
  if (typeof existing === 'number') {
    try {
      const t = await chrome.tabs.get(existing);
      if (t.windowId === windowId && (!t.url || t.url.startsWith(NOTE_URL))) {
        await chrome.tabs.update(existing, { active: true });
        return;
      }
    } catch (e) { /* that tab was closed */ }
  }
  const tab = await chrome.tabs.create({ windowId, url: NOTE_URL, active: true });
  map[windowId] = tab.id;
  await setNoteTabs(map);
}

// ---------- Closing tabs ----------
const closing = new Set();

async function closeTab(tabId) {
  if (typeof tabId !== 'number' || tabId < 0 || closing.has(tabId)) return;
  closing.add(tabId);
  setTimeout(() => closing.delete(tabId), 3000);
  try {
    const { settings } = await getState();
    const tab = await chrome.tabs.get(tabId);
    if (settings.note.trim()) {
      // Opened before the tab closes, so the window never empties.
      await showNote(tab.windowId);
    } else if (settings.options.keepWindow) {
      const tabsInWindow = await chrome.tabs.query({ windowId: tab.windowId });
      if (tabsInWindow.length <= 1) await chrome.tabs.create({ windowId: tab.windowId });
    }
  } catch (e) { /* the tab may already be gone */ }
  try { await chrome.tabs.remove(tabId); } catch (e) { /* already closed */ }
}

// Image search turned off: send the tab to the normal results for the same search.
const redirecting = new Map();
async function redirectTab(tabId, url) {
  const last = redirecting.get(tabId);
  if (last === url) return;
  redirecting.set(tabId, url);
  setTimeout(() => { if (redirecting.get(tabId) === url) redirecting.delete(tabId); }, 3000);
  try { await chrome.tabs.update(tabId, { url }); } catch (e) { /* tab closed */ }
}

async function inspect(tabId, url, frameId) {
  if (frameId !== 0 || typeof tabId !== 'number' || tabId < 0) return;
  if (!url || !/^https?:/i.test(url)) return;
  try {
    const { settings, compiled, allowed } = await getState();
    if (SG.checkUrl(url, compiled, settings, allowed)) { closeTab(tabId); return; }
    if (settings.options.noImageSearch) {
      const pass = await SG.loadImagePass();
      if (webViewApplied !== (settings.options.googleWebView !== false && !SG.imagePassActive(pass))) applySafeSearch();
      const target = SG.imageSearchRedirect(url, settings.options, pass);
      if (target) redirectTab(tabId, target);
    } else if (webViewApplied) {
      applySafeSearch();
    }
  } catch (e) {
    console.error('Watchword:', e);
  }
}

async function sweepOpenTabs() {
  try {
    const { settings, compiled, allowed } = await getState();
    if (!compiled.length && !settings.sites.length) return;
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.url && SG.checkUrl(tab.url, compiled, settings, allowed)) await closeTab(tab.id);
    }
  } catch (e) {
    console.error('Watchword:', e);
  }
}

// Catch the search as early as possible: before the page loads, and also when
// sites like YouTube change the address without loading a new page.
chrome.webNavigation.onBeforeNavigate.addListener(d => inspect(d.tabId, d.url, d.frameId));
chrome.webNavigation.onHistoryStateUpdated.addListener(d => inspect(d.tabId, d.url, d.frameId));
chrome.webNavigation.onReferenceFragmentUpdated.addListener(d => inspect(d.tabId, d.url, d.frameId));
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url) inspect(tabId, info.url, 0); });

// The content script asks for its tab to be closed when a blocked word is typed.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'ww-close' && sender.tab) closeTab(sender.tab.id);
});

// ---------- SafeSearch / YouTube Restricted Mode ----------
const SAFE_RULE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// Adds key=value to matching search URLs, unless it's already there.
function forceParamRules(allowId, redirectId, urlRegex, key, value) {
  return [
    {
      id: allowId,
      priority: 2,
      action: { type: 'allow' },
      condition: { regexFilter: `${urlRegex}(.*&)?${key}=${value}(&|$)`, resourceTypes: ['main_frame'] }
    },
    {
      id: redirectId,
      priority: 1,
      action: {
        type: 'redirect',
        redirect: { transform: { queryTransform: { addOrReplaceParams: [{ key, value }] } } }
      },
      condition: { regexFilter: urlRegex, resourceTypes: ['main_frame'] }
    }
  ];
}

const GOOGLE_SEARCH = '^https?://(www\\.)?google\\.[a-z.]+/search\\?';
// Google's text views: Web (14), Forums (18), News (12 or tbm=nws), Books (36 or tbm=bks), Places (1).
const GOOGLE_TEXT_VIEW = '(udm=(14|18|12|36|1)|tbm=(nws|bks))';

// With image search off, every Google search goes to the Web view (udm=14), with SafeSearch too if it's on.
// Rules 8 and 11 let a search that already has both through (one for each order: a single pattern for
// both is too big for Chrome), rule 9 adds only SafeSearch to a text view, rule 10 sends everything
// else to the Web view.
function googleWebViewRules(safe) {
  const rules = [];
  if (safe) {
    rules.push({
      id: 8, priority: 3, action: { type: 'allow' },
      condition: { regexFilter: `${GOOGLE_SEARCH}(.*&)?${GOOGLE_TEXT_VIEW}&(.*&)?safe=active(&|$)`, resourceTypes: ['main_frame'] }
    }, {
      id: 11, priority: 3, action: { type: 'allow' },
      condition: { regexFilter: `${GOOGLE_SEARCH}(.*&)?safe=active&(.*&)?${GOOGLE_TEXT_VIEW}(&|$)`, resourceTypes: ['main_frame'] }
    }, {
      id: 9, priority: 2,
      action: { type: 'redirect', redirect: { transform: { queryTransform: { addOrReplaceParams: [{ key: 'safe', value: 'active' }] } } } },
      condition: { regexFilter: `${GOOGLE_SEARCH}(.*&)?${GOOGLE_TEXT_VIEW}(&|$)`, resourceTypes: ['main_frame'] }
    });
  } else {
    rules.push({
      id: 8, priority: 3, action: { type: 'allow' },
      condition: { regexFilter: `${GOOGLE_SEARCH}(.*&)?${GOOGLE_TEXT_VIEW}(&|$)`, resourceTypes: ['main_frame'] }
    });
  }
  const params = [{ key: 'udm', value: '14' }];
  if (safe) params.push({ key: 'safe', value: 'active' });
  rules.push({
    id: 10, priority: 1,
    action: { type: 'redirect', redirect: { transform: { queryTransform: { addOrReplaceParams: params, removeParams: ['tbm'] } } } },
    condition: { regexFilter: GOOGLE_SEARCH, resourceTypes: ['main_frame'] }
  });
  return rules;
}

// SafeSearch on the search engines (rules 1 to 6), YouTube Restricted Mode (rule 7), Google's Web view
// while image search is off (rules 8 to 10, which also carry Google's SafeSearch). Each has its own option.
function safeSearchRules(options, webView = false) {
  const rules = [];
  if (webView) rules.push(...googleWebViewRules(options.safeSearch));
  if (options.safeSearch) {
    if (!webView) rules.push(...forceParamRules(1, 2, GOOGLE_SEARCH, 'safe', 'active'));
    rules.push(
      ...forceParamRules(3, 4, '^https?://(www\\.|cn\\.)?bing\\.com/(images/|videos/)?search\\?', 'adlt', 'strict'),
      ...forceParamRules(5, 6, '^https?://(html\\.|lite\\.)?duckduckgo\\.com/(html/?|lite/?)?\\?', 'kp', '1'));
  }
  if (options.youtubeRestricted) {
    rules.push({
      id: 7,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'YouTube-Restrict', operation: 'set', value: options.youtubeStrict ? 'Strict' : 'Moderate' }]
      },
      condition: {
        requestDomains: ['youtube.com', 'youtube-nocookie.com', 'youtubei.googleapis.com', 'youtube.googleapis.com'],
        resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest']
      }
    });
  }
  return rules;
}

let ruleQueue = Promise.resolve();
// Whether the Google Web view rules are in place (null: not known since the worker started).
// An image pass turns them off for a while; inspect() puts them back once it has ended.
let webViewApplied = null;
function applySafeSearch() {
  ruleQueue = ruleQueue.then(async () => {
    let settings;
    try { ({ settings } = await getState()); } catch (e) { return; }
    const o = settings.options;
    const webView = !!o.noImageSearch && o.googleWebView !== false && !SG.imagePassActive(await SG.loadImagePass());
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: SAFE_RULE_IDS });
    } catch (e) { /* nothing to remove */ }
    webViewApplied = webView;
    // One at a time, so a rule one browser doesn't support can't block the others.
    for (const rule of safeSearchRules(settings.options, webView)) {
      try {
        await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [rule] });
      } catch (e) {
        console.warn('Watchword: this browser rejected SafeSearch rule', rule.id, e);
      }
    }
  });
  return ruleQueue;
}

// ---------- Keep added word packs up to date ----------
// "Add word packs" copies a pack's words into the settings. After an update or a browser start,
// packs the user has added also get the words and sites added to them since. Only additions,
// which never need unlocking. What the packs offered before is remembered (packSeen), so a word
// the user removed on purpose isn't added back.
async function syncPacks() {
  const packs = globalThis.WORD_PACKS;
  if (!packs) return;
  const raw = (await chrome.storage.local.get('settings')).settings;
  if (!raw || !Array.isArray(raw.words)) return;
  const words = raw.words.filter(w => typeof w === 'string');
  const sites = Array.isArray(raw.sites) ? raw.sites.filter(x => typeof x === 'string') : [];
  const have = new Set(words.map(SG.wordKey));
  const seen = new Set(Array.isArray(raw.packSeen) ? raw.packSeen : []);
  let added = 0;
  for (const pack of packs) {
    const keys = pack.words.map(SG.wordKey);
    // A pack counts as added once a good share of its words are in the list.
    if (keys.filter(k => have.has(k)).length < Math.min(15, Math.ceil(keys.length / 2))) continue;
    pack.words.forEach((w, i) => {
      const k = keys[i];
      if (!k || have.has(k) || seen.has(k)) return;
      words.push(w); have.add(k); added++;
    });
    for (const site of pack.sites || []) {
      if (!sites.includes(site) && !seen.has('site:' + site)) { sites.push(site); added++; }
    }
  }
  const nowSeen = new Set(seen);
  for (const pack of packs) {
    for (const w of pack.words) nowSeen.add(SG.wordKey(w));
    for (const site of pack.sites || []) nowSeen.add('site:' + site);
  }
  if (!added && nowSeen.size === seen.size) return;
  await chrome.storage.local.set({ settings: Object.assign({}, raw, { words, sites, packSeen: [...nowSeen] }) });
}

// ---------- Lifecycle ----------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.imagePass && !changes.settings) { applySafeSearch(); return; }
  if (!changes.settings) return;
  statePromise = null;
  applySafeSearch();
  sweepOpenTabs();
});

chrome.runtime.onInstalled.addListener(details => {
  syncPacks().catch(e => console.warn('Watchword: pack update failed', e));
  applySafeSearch();
  sweepOpenTabs();
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(() => {
  syncPacks().catch(e => console.warn('Watchword: pack update failed', e));
  applySafeSearch();
  sweepOpenTabs();
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
