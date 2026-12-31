'use strict';
const SG = globalThis.Watchword;

// Word packs live in packs.js, shared with the self-test.
const WORD_PACKS = globalThis.WORD_PACKS;
const packChoice = Object.fromEntries(WORD_PACKS.map(p => [p.id, p.checked]));

let settings = SG.mergeSettings(null);
let unlocked = false;
let changingLock = false;
let challenge = null;

const $ = id => document.getElementById(id);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

const isLocked = () => !!settings.lock && !unlocked;
const lockType = () => (settings.lock && settings.lock.type === 'typing' ? 'typing' : 'password');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function save() {
  await chrome.storage.local.set({ settings });
  render();
}

const noteTimers = {};
function note(id, text, isError = false, ms = 4000) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('error', isError);
  clearTimeout(noteTimers[id]);
  if (text && id !== 'lock-note') noteTimers[id] = setTimeout(() => { el.textContent = ''; }, ms);
}

// Called before anything that loosens protection. Returns true if it has to stop.
function needsUnlock() {
  if (!isLocked()) return false;
  const area = $('lock-area');
  area.classList.remove('nudge');
  void area.offsetWidth;
  area.classList.add('nudge');
  area.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  if (lockType() === 'typing') {
    note('lock-note', 'That change needs unlocking first. Start the typing challenge here.', true);
    const start = $('unlock-start');
    if (start) start.focus({ preventScroll: true });
  } else {
    note('lock-note', 'That change needs the password. Enter it here first.', true);
    const input = $('unlock-input');
    if (input) input.focus({ preventScroll: true });
  }
  return true;
}

// ---------- Words ----------
// Adds words to a list (the real one, or a copy when previewing a restore).
// The list's keys are worked out once, so adding a whole pack to a long list stays quick
// (comparing every new word with every old one froze the page for seconds).
function addWordList(list, items) {
  let added = 0;
  let skipped = 0;
  const indexOf = new Map();
  list.forEach((w, i) => { const k = SG.wordKey(w); if (!indexOf.has(k)) indexOf.set(k, i); });
  for (const item of items) {
    const raw = String(item).trim();
    if (!raw) continue;
    const key = SG.wordKey(raw);
    if (!key) { skipped++; continue; }
    const index = indexOf.has(key) ? indexOf.get(key) : -1;
    if (index === -1) {
      indexOf.set(key, list.length);
      list.push(raw);
      added++;
    } else if (fuzzyActive(raw) && !fuzzyActive(list[index])) {
      list[index] = prefixOf(raw) + SG.parseWord(list[index]).text;
      added++;
    } else {
      skipped++;
    }
  }
  return { added, skipped };
}

function addWords(text) {
  return addWordList(settings.words, String(text).split(/[,\n\r\t]/));
}

// Shows "Adding…" on a button and blocks double clicks while a long add runs. The new label
// is drawn first, so it's visible even if the work takes a moment on a slow computer.
async function whileBusy(button, label, work) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    return await work();
  } finally {
    button.textContent = before;
    button.disabled = false;
  }
}

// Pasting a list keeps its line breaks: each line becomes its own word, separated by commas.
// List markers like "- ", "• " or "1. " are dropped.
function acceptPastedLists(input, noteId, one, many) {
  input.addEventListener('paste', e => {
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (!text || !/[\r\n\t]/.test(text.trim())) return;
    e.preventDefault();
    const items = text.split(/[\r\n\t]+/)
      .map(line => line.replace(/^\s*(?:[-*\u2022\u00b7]|\d{1,3}[.)])\s+/, '').trim())
      .filter(Boolean);
    const before = input.value.slice(0, input.selectionStart).trim();
    const lead = before && !before.endsWith(',') ? ', ' : '';
    input.setRangeText(lead + items.join(', '), input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    note(noteId, `Pasted ${plural(items.length, one, many)}. Press the button to add them.`, false, 8000);
  });
}
acceptPastedLists($('word-input'), 'word-note', 'word', 'words');
acceptPastedLists($('site-input'), 'site-note', 'site', 'sites');

$('word-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('word-input');
  const button = $('word-form').querySelector('button[type="submit"]');
  if (button.disabled) return;
  await whileBusy(button, 'Adding…', async () => {
    const { added, skipped } = addWords(input.value);
    if (added) {
      input.value = '';
      note('word-note', `Blocked ${plural(added, 'word', 'words')}.` +
        (skipped ? ` ${plural(skipped, 'other was', 'others were')} already blocked.` : ''), false, 6000);
      await save();
    } else if (skipped) {
      note('word-note', skipped === 1 ? 'That word is already blocked, or has no letters in it.'
        : 'Those words are already blocked.', true);
    }
  });
});

// ---------- Word packs ----------
function packStatus(pack) {
  // A pack word is "new" if it's missing, or if the pack would switch its ≈ on.
  const have = new Map(settings.words.map(w => [SG.wordKey(w), fuzzyActive(w)]));
  const newWords = pack.words.filter(w => {
    const key = SG.wordKey(w);
    return !have.has(key) || (fuzzyActive(w) && !have.get(key));
  }).length;
  const newSites = (pack.sites || []).filter(site => !settings.sites.includes(site)).length;
  return { newWords, newSites, done: newWords === 0 && newSites === 0 };
}

function renderPacks() {
  const list = $('pack-list');
  list.replaceChildren();
  for (const pack of WORD_PACKS) {
    const { newWords, newSites, done } = packStatus(pack);
    const id = `pack-${pack.id}`;
    const total = pack.words.length;
    let count = newWords === total ? plural(total, 'word', 'words') : `${newWords} of ${total} words new`;
    if (pack.sites) count += `, ${newSites === pack.sites.length ? plural(pack.sites.length, 'site', 'sites') : `${newSites} sites new`}`;
    if (done) count = 'Already added';

    const box = h('input', {
      type: 'checkbox', id, disabled: done,
      onchange: e => { packChoice[pack.id] = e.target.checked; updatePackButton(); }
    });
    box.checked = !done && packChoice[pack.id];

    list.append(h('div', { class: 'pack' + (pack.warn ? ' warn' : '') + (done ? ' is-done' : '') },
      box,
      h('div', {},
        h('label', { for: id }, h('strong', {}, pack.title)),
        h('span', { class: 'pack-count' }, count),
        h('p', { class: 'pack-about' }, pack.about),
        h('details', {},
          h('summary', {}, 'Show words'),
          h('p', {}, pack.words.map(w => isRule(w) ? `combination: ${SG.ruleLabel(w)}`
            : SG.parseWord(w).fuzzy ? `${SG.parseWord(w).text} ≈` : SG.parseWord(w).text).join(', ') + (pack.sites ? `. Sites: ${pack.sites.join(', ')}` : ''))
        )
      )
    ));
  }
  updatePackButton();
}

function updatePackButton() {
  const any = [...document.querySelectorAll('#pack-list input:checked')].length > 0;
  $('add-packs').disabled = !any;
}

function setPacksOpen(open) {
  $('packs').hidden = !open;
  $('starter').setAttribute('aria-expanded', String(open));
  $('starter').textContent = open ? 'Close word packs' : 'Add word packs';
  if (open) renderPacks();
}

$('starter').addEventListener('click', () => setPacksOpen($('packs').hidden));
$('close-packs').addEventListener('click', () => setPacksOpen(false));

$('add-packs').addEventListener('click', async () => {
  const button = $('add-packs');
  if (button.disabled) return;
  let words = 0;
  let sites = 0;
  await whileBusy(button, 'Adding…', async () => {
    for (const pack of WORD_PACKS) {
      const box = $(`pack-${pack.id}`);
      if (!box || !box.checked) continue;
      words += addWords(pack.words.join(',')).added;
      for (const site of pack.sites || []) {
        if (!settings.sites.includes(site)) { settings.sites.push(site); sites++; }
      }
    }
    if (words || sites) await save();
  });
  updatePackButton();
  if (!words && !sites) return;
  setPacksOpen(false);
  note('word-note', `Added ${plural(words, 'word', 'words')}${sites ? ` and ${plural(sites, 'site', 'sites')}` : ''}.`, false, 8000);
});

$('toggle-hide').addEventListener('click', async () => {
  settings.options.hideList = !settings.options.hideList;
  await save();
});

function renderWords() {
  const list = $('word-list');
  list.replaceChildren();
  list.classList.toggle('locked', isLocked());
  const count = settings.words.length;
  $('word-count').textContent = count
    ? `${plural(count, 'word', 'words')} blocked${settings.options.hideList ? ', list hidden' : ''}`
    : 'No words blocked yet.';
  $('toggle-hide').textContent = settings.options.hideList ? 'Show list' : 'Hide list';
  $('toggle-hide').hidden = count === 0;
  $('fuzzy-all-on').hidden = !settings.words.some(w => !isRule(w) && !fuzzyActive(w));
  $('fuzzy-all-off').hidden = !settings.words.some(w => fuzzyActive(w));
  if (settings.options.hideList) return;

  settings.words.forEach((stored, i) => {
    const { text } = SG.parseWord(stored);
    if (isRule(stored)) {
      // A word-group rule from a pack: no misspellings to switch, only a remove button.
      list.append(h('li', { class: 'is-rule', title: `Closes searches with ${SG.ruleLabel(stored, true)}.` },
        h('span', {}, `Combination: ${SG.ruleLabel(stored)}`),
        h('button', {
          type: 'button',
          class: 'chip-x',
          'aria-label': `Stop closing the combination ${SG.ruleLabel(stored)}`,
          title: 'Unblock',
          onclick: async () => {
            if (needsUnlock()) return;
            settings.words.splice(i, 1);
            await save();
          }
        }, '×')
      ));
      return;
    }
    const active = fuzzyActive(stored);
    const what = fuzzyCatches(text);
    list.append(h('li', { class: active ? 'is-fuzzy' : '' },
      h('button', {
        type: 'button',
        class: 'chip-fuzzy',
        'aria-pressed': active ? 'true' : 'false',
        'aria-label': `Also catch ${what} for ${text}`,
        title: active ? `Catching ${what}. Click to turn off.` : `Also catch ${what}`,
        onclick: async () => {
          if (active && needsUnlock()) return;   // turning it off loosens
          settings.words[i] = active ? text : fuzzyPrefixFor(text) + text;
          await save();
        }
      }, '≈'),
      h('span', {}, text),
      h('button', {
        type: 'button',
        class: 'chip-x',
        'aria-label': `Unblock ${text}`,
        title: 'Unblock',
        onclick: async () => {
          if (needsUnlock()) return;
          settings.words.splice(i, 1);
          await save();
        }
      }, '×')
    ));
  });
}

// ---------- Misspellings for all words ----------
// Every word catches at least repeated letters, so "≈ on for all" covers them all.
// Pack phrases marked repeats-only ("+") would match normal phrases if misspellings were
// allowed ("eat ass" -> "eat asks"), so they catch repeated letters only, both when added
// by the pack and when re-enabled here.
const repeatsOnlyKeys = new Set(
  (WORD_PACKS || []).flatMap(p => p.words)
    .filter(w => SG.parseWord(w).repeatsOnly)
    .map(w => SG.wordKey(w))
);
function fuzzyActive(stored) {
  const p = SG.parseWord(stored);
  return p.fuzzy || p.repeatsOnly;
}
// A word-group rule from a pack ("&looks-rear"): several words together, in any order.
function isRule(stored) {
  return !!SG.ruleId(SG.parseWord(stored).text);
}
function prefixOf(raw) {
  const p = SG.parseWord(raw);
  return p.fuzzy ? SG.FUZZY_PREFIX : p.repeatsOnly ? SG.REPEAT_PREFIX : '';
}
function fuzzyPrefixFor(text) {
  return repeatsOnlyKeys.has(SG.wordKey(text)) ? SG.REPEAT_PREFIX : SG.FUZZY_PREFIX;
}
function fuzzyCatches(text) {
  if (fuzzyPrefixFor(text) === SG.REPEAT_PREFIX) {
    return 'repeated letters (a changed letter would catch normal words, so misspellings stay off)';
  }
  const c = SG.compileWord(text);
  const typos = c ? SG.typoBudget(c.letters.length) : 0;
  return typos
    ? `misspellings (up to ${typos} wrong ${typos === 1 ? 'letter' : 'letters'}) and repeated letters`
    : 'repeated letters, like nsfww for nsfw';
}

$('fuzzy-all-on').addEventListener('click', async () => {
  let changed = 0;
  settings.words = settings.words.map(w => {
    if (fuzzyActive(w) || isRule(w)) return w;
    changed++;
    return fuzzyPrefixFor(SG.parseWord(w).text) + SG.parseWord(w).text;
  });
  if (!changed) return;
  note('word-note',
    `Now catching misspellings for ${plural(changed, 'more word', 'more words')}. Try a few normal searches in Try it below, since one wrong letter can turn a blocked word into an ordinary one, like “naked” and “baked”.`,
    false, 12000);
  await save();
});

$('fuzzy-all-off').addEventListener('click', async () => {
  if (needsUnlock()) return;
  let changed = 0;
  settings.words = settings.words.map(w => {
    if (!fuzzyActive(w)) return w;
    changed++;
    return SG.parseWord(w).text;
  });
  if (!changed) return;
  note('word-note', `Stopped catching misspellings for ${plural(changed, 'word', 'words')}.`);
  await save();
});

// ---------- Sites ----------
$('site-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('site-input');
  const parts = input.value.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return;
  const added = [];
  const bad = [];
  let already = 0;
  for (const part of parts) {
    const site = SG.cleanSite(part);
    if (!site) bad.push(part);
    else if (settings.sites.includes(site)) already++;
    else { settings.sites.push(site); added.push(site); }
  }
  if (parts.length === 1) {
    if (bad.length) { note('site-note', 'Enter a site like example.com.', true); return; }
    if (already) { note('site-note', `${SG.cleanSite(parts[0])} is already blocked.`, true); return; }
  }
  // Anything that isn't a site stays in the box so it can be fixed.
  input.value = bad.join(', ');
  let text = added.length === 1 ? `Blocked ${added[0]}.` : added.length ? `Blocked ${plural(added.length, 'site', 'sites')}.` : '';
  if (already) text += already === 1 ? ' One was already blocked.' : ` ${already} were already blocked.`;
  if (bad.length) text += ` ${bad.length === 1 ? "One isn't" : `${bad.length} aren't`} a site, so ${bad.length === 1 ? "it's" : "they're"} left in the box.`;
  note('site-note', text.trim(), !added.length, 8000);
  if (added.length) await save();
});

function renderSites() {
  const list = $('site-list');
  list.replaceChildren();
  list.classList.toggle('locked', isLocked());
  settings.sites.forEach((site, i) => {
    list.append(h('li', {},
      h('span', {}, site),
      h('button', {
        type: 'button',
        class: 'chip-x',
        'aria-label': `Unblock ${site}`,
        title: 'Unblock',
        onclick: async () => {
          if (needsUnlock()) return;
          settings.sites.splice(i, 1);
          await save();
        }
      }, '×')
    ));
  });
}

// ---------- Help searches (fixed list) ----------
function renderHelp() {
  const list = $('help-list');
  list.replaceChildren(...SG.HELP_PHRASES.map(p => h('li', {}, p)));
  list.classList.toggle('is-off', !settings.options.helpPhrases);
}

// ---------- Tester ----------
function highlighted(hit) {
  const from = Math.max(0, hit.start - 30);
  const to = Math.min(hit.chars.length, hit.end + 30);
  return h('span', {},
    from > 0 ? '…' : '',
    hit.chars.slice(from, hit.start).join(''),
    h('mark', {}, hit.chars.slice(hit.start, hit.end).join('')),
    hit.chars.slice(hit.end, to).join(''),
    to < hit.chars.length ? '…' : ''
  );
}

// ---------- Report a wrong result ----------
// Opens the user's own email app with the search filled in. Nothing is sent unless they send it.
const REPORT_EMAIL = 'watchword_help@protonmail.com';

function browserName() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/OPR\//.test(ua)) return 'Opera';
  if (navigator.brave) return 'Brave';
  if (/Chrome\//.test(ua)) return 'Chrome';
  return 'another browser';
}

function showReport(value, closes) {
  const box = $('report');
  const subject = closes ? 'Watchword: closed by mistake' : 'Watchword: missed search';
  const body = [
    `What I searched: ${value}`,
    `Watchword: ${closes ? 'closed the tab' : 'let it through'}`,
    `It should: ${closes ? 'stay open' : 'close'}`,
    `Version: Watchword ${chrome.runtime.getManifest().version} in ${browserName()}`,
    '',
    'Anything else (optional):',
    ''
  ].join('\n');
  const href = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const copied = h('span', { class: 'report-small', role: 'status' });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`To: ${REPORT_EMAIL}\nSubject: ${subject}\n\n${body}`);
      copied.textContent = `Copied. Paste it into an email to ${REPORT_EMAIL}.`;
    } catch (e) {
      copied.textContent = `Couldn't copy. Email ${REPORT_EMAIL} instead.`;
    }
  };
  box.replaceChildren(
    h('p', {}, closes ? 'Should this stay open? ' : 'Should this have closed? ', 'Let the Watchword Project know, so the word lists get better for everyone.'),
    h('div', { class: 'report-actions' },
      h('a', { class: 'btn', id: 'report-mail', href }, 'Report it by email'),
      h('button', { type: 'button', class: 'link', id: 'report-copy', onclick: copy }, 'Copy the report instead'),
      copied),
    h('p', { class: 'report-small' }, 'This opens your own email with the search filled in. Nothing is sent unless you send it.'));
  box.hidden = false;
}

function runTest() {
  const out = $('verdict');
  const panel = document.querySelector('.tester');
  out.replaceChildren();
  out.className = 'verdict';
  panel.classList.remove('is-blocked');
  $('report').hidden = true;

  const value = $('test-input').value.trim();
  if (!value) {
    out.append(h('p', { class: 'muted' }, 'The result shows here as you type.'));
    return;
  }

  const compiled = SG.compileWords(settings.words);
  const allowedCompiled = SG.helpCompiled(settings.options);
  const blocked = (detail) => {
    out.classList.add('blocked');
    panel.classList.add('is-blocked');
    out.append(h('p', { class: 'headline' }, 'Tab closes'), h('p', { class: 'detail' }, detail));
    showReport(value, true);
  };
  const allowed = (detail) => {
    out.classList.add('allowed');
    out.append(h('p', { class: 'headline' }, 'Allowed'), h('p', { class: 'detail' }, detail));
    showReport(value, false);
  };

  const isLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^www\./i.test(value);
  if (isLink) {
    const url = /^www\./i.test(value) ? 'https://' + value : value;
    const result = SG.checkUrl(url, compiled, settings, allowedCompiled);
    const terms = SG.extractSearchTerms(url);
    if (result && result.kind === 'site') {
      blocked(`${result.site} is on your blocked sites list.`);
    } else if (result) {
      blocked(h('span', {}, `This link searches for “${result.term}”, which ${result.hit.typos ? 'is a close spelling of' : 'contains'} “${result.hit.word}”: `, highlighted(result.hit)));
    } else if (!terms.length) {
      allowed('This link isn’t a search, so the words inside the address aren’t checked.');
    } else {
      allowed(`This link searches for “${terms.join(' ')}”, which has no blocked words.`);
    }
    return;
  }

  if (!compiled.length) {
    out.append(h('p', { class: 'muted' }, 'Add a blocked word above to try it.'));
    return;
  }
  const hit = SG.findBlocked(value, compiled, settings.options, true, allowedCompiled);
  if (hit) {
    const how = hit.group ? `Counts as the combination ${SG.ruleLabel(hit.word, true)}: `
      : hit.pieces ? `Counts as “${hit.word}”, written in pieces: `
      : hit.reordered ? `Counts as “${hit.word}”, in another order: `
      : hit.typos ? `Close spelling of “${hit.word}”: ` : `Counts as “${hit.word}”: `;
    blocked(h('span', {}, how, highlighted(hit)));
  } else {
    const phrase = SG.findAllowed(value, allowedCompiled, settings.options);
    const excused = phrase && SG.findBlocked(value, compiled, settings.options, true);
    const onHelpList = excused && SG.HELP_PHRASES.includes(phrase);
    allowed(!excused ? 'No blocked words in this.'
      : onHelpList ? `“${phrase}” is on the help list, so this gets through.`
      : `“${phrase}” is an everyday phrase, so this stays open.`);
  }
}
$('test-input').addEventListener('input', runTest);

// ---------- Toggles ----------
document.querySelectorAll('[data-opt]').forEach(box => {
  box.addEventListener('change', async () => {
    const key = box.dataset.opt;
    // Loosening needs unlocking: switching a protection off, or switching the help list on.
    const loosening = (SG.PROTECTIVE_OPTIONS.includes(key) && !box.checked) ||
                      (SG.LOOSENING_OPTIONS.includes(key) && box.checked);
    if (loosening && needsUnlock()) { box.checked = !box.checked; return; }
    settings.options[key] = box.checked;
    await save();
  });
});

function renderToggles() {
  document.querySelectorAll('[data-opt]').forEach(box => {
    box.checked = !!settings.options[box.dataset.opt];
  });
  // The Strict level only matters while YouTube Restricted Mode is on.
  const strict = document.querySelector('[data-opt="youtubeStrict"]');
  strict.disabled = !settings.options.youtubeRestricted;
  $('youtube-strict-row').classList.toggle('off', strict.disabled);
  // Plain Google results only matter while image search is off.
  const web = document.querySelector('[data-opt="googleWebView"]');
  web.disabled = !settings.options.noImageSearch;
  $('google-webview-row').classList.toggle('off', web.disabled);
}

// ---------- Short image search pass ----------
// Image search can be opened for a few minutes without unlocking, after a wait on this page.
// The pass always ends by itself, so it can't be left open by accident.
let imagePass = null;
let passWait = null;   // { endsAt, timer } while the wait is counting down
let passTick = null;

const clock = ms => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

async function loadPass() {
  imagePass = await SG.loadImagePass();
  renderImagePass();
}

function cancelPassWait() {
  if (passWait) clearInterval(passWait.timer);
  passWait = null;
}

function renderImagePass() {
  const box = $('image-pass');
  clearInterval(passTick);
  box.hidden = !settings.options.noImageSearch;
  if (box.hidden) { cancelPassWait(); return; }
  box.replaceChildren();

  if (SG.imagePassActive(imagePass)) {
    const left = h('span', { class: 'clock' }, clock(imagePass.until - Date.now()));
    box.append(
      h('p', {}, 'Image search is open for ', left, ' more. It closes again by itself.'),
      h('div', { class: 'lock-row' }, h('button', {
        type: 'button', class: 'btn',
        onclick: async () => { await chrome.storage.local.remove('imagePass'); }
      }, 'Close it now'))
    );
    passTick = setInterval(() => {
      if (!SG.imagePassActive(imagePass)) { renderImagePass(); return; }
      left.textContent = clock(imagePass.until - Date.now());
    }, 1000);
    return;
  }

  if (passWait) {
    const left = h('span', { class: 'clock' }, clock(passWait.endsAt - Date.now()));
    box.append(
      h('p', {}, 'Image search opens in ', left, '. Keep this page open; leaving it cancels the wait.'),
      h('div', { class: 'lock-row' }, h('button', {
        type: 'button', class: 'btn',
        onclick: () => { cancelPassWait(); renderImagePass(); }
      }, 'Cancel'))
    );
    passWait.label = left;
    return;
  }

  box.append(
    h('p', {}, `Need a picture? Open image search for ${SG.IMAGE_PASS_MINUTES} minutes after a ${SG.IMAGE_PASS_WAIT_SECONDS / 60}-minute wait. No unlocking needed.`),
    h('div', { class: 'lock-row' }, h('button', {
      type: 'button', class: 'btn',
      onclick: () => {
        const endsAt = Date.now() + SG.IMAGE_PASS_WAIT_SECONDS * 1000;
        passWait = { endsAt, timer: null, label: null };
        passWait.timer = setInterval(async () => {
          if (!passWait) return;
          const left = passWait.endsAt - Date.now();
          if (passWait.label) passWait.label.textContent = clock(left);
          if (left > 0) return;
          cancelPassWait();
          await chrome.storage.local.set({ imagePass: { until: Date.now() + SG.IMAGE_PASS_MINUTES * 60000 } });
        }, 250);
        renderImagePass();
      }
    }, `Open image search for ${SG.IMAGE_PASS_MINUTES} minutes`))
  );
}

// ---------- Password ----------
const toHex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 150000 },
    key,
    256
  );
  return toHex(bits);
}

function newPasswordForm() {
  const pw1 = h('input', { type: 'password', id: 'pw1', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', id: 'pw2', autocomplete: 'new-password' });
  return h('form', {
    class: 'lock-form',
    onsubmit: async e => {
      e.preventDefault();
      if (pw1.value.length < 4) { note('lock-note', 'Use at least 4 characters.', true); return; }
      if (pw1.value !== pw2.value) { note('lock-note', 'The two passwords don’t match.', true); return; }
      const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
      settings.lock = { type: 'password', salt, hash: await hashPassword(pw1.value, salt) };
      unlocked = false;
      changingLock = false;
      await save();
      note('lock-note', 'Password set. Settings are locked.');
    }
  },
    h('label', { for: 'pw1' }, 'New password'), pw1,
    h('label', { for: 'pw2' }, 'Type it again'), pw2,
    h('div', { class: 'lock-row' },
      h('button', { type: 'submit', class: 'btn primary' }, 'Lock with a password')
    )
  );
}

// The typing challenge needs a physical keyboard: a phone's on-screen keyboard doesn't open for it.
// So on a phone it isn't offered, and a backup's typing lock isn't restored there.
const ON_PHONE = /Android/i.test(navigator.userAgent);

function typingLockForm() {
  if (ON_PHONE) {
    return h('p', { class: 'hint', id: 'typing-phone' }, 'Not on a phone: unlocking needs a physical keyboard, and the on-screen keyboard doesn’t open for it. Lock on a computer instead, or use a password someone else keeps.');
  }
  const select = h('select', { id: 'typing-minutes' },
    h('option', { value: '10' }, 'About 10 minutes'),
    h('option', { value: '20', selected: true }, 'About 20 minutes'),
    h('option', { value: '30' }, 'About 30 minutes')
  );
  return h('form', {
    class: 'lock-form',
    onsubmit: async e => {
      e.preventDefault();
      const minutes = Number(select.value);
      settings.lock = { type: 'typing', minutes, chars: WatchwordChallenge.MINUTES_TO_CHARS[minutes] };
      unlocked = false;
      changingLock = false;
      await save();
      note('lock-note', `Locked. Unlocking now takes about ${minutes} minutes of typing.`);
    }
  },
    h('label', { for: 'typing-minutes' }, 'How long unlocking should take'), select,
    h('div', { class: 'lock-row' }, h('button', { type: 'submit', class: 'btn primary' }, 'Lock with a typing challenge'))
  );
}

function renderLock() {
  const area = $('lock-area');
  const keepNote = $('lock-note') ? $('lock-note').textContent : '';
  if (challenge) { challenge.destroy(); challenge = null; }
  area.replaceChildren();

  if (!settings.lock || changingLock) {
    area.append(
      h('p', { class: 'hint' }, 'Lock your settings so nobody can remove blocked words or sites, turn off ≈, or switch off a protection without unlocking. Adding new words, sites and protections always works. Choose one way to lock:'),
      h('div', { class: 'lock-choice' },
        h('div', { class: 'lock-option' },
          h('h3', {}, 'Typing challenge'),
          h('span', { class: 'lock-tag' }, 'To lock yourself'),
          h('p', { class: 'hint' }, 'The right choice when you’re locking your own settings. To unlock, you type fresh random text by hand, in one sitting: no pasting, and no saving progress for later. There’s nothing to write down or keep, so there’s no way to let yourself back in early.'),
          typingLockForm()
        ),
        h('div', { class: 'lock-option' },
          h('h3', {}, 'Password'),
          h('span', { class: 'lock-tag' }, 'Only if someone else holds it'),
          h('p', { class: 'hint' }, 'Only use this if a person you trust sets the password and keeps it, so you never know it. A password you set yourself is not a real lock: you could write it down, copy it, or press Ctrl+Z to bring it back, and use it in a weak moment. ' +
            (ON_PHONE ? 'To lock your own settings, use the typing challenge on a computer.' : 'To lock your own settings, use the typing challenge.')),
          newPasswordForm()
        )
      ),
      ...(changingLock ? [h('div', { class: 'lock-row' }, h('button', {
        type: 'button', class: 'btn', onclick: () => { changingLock = false; renderLock(); }
      }, 'Keep the current lock'))] : [])
    );
  } else if (!unlocked && lockType() === 'typing') {
    const holder = h('div', {});
    area.append(
      h('p', { class: 'lock-state' }, h('strong', {}, 'Locked with a typing challenge. '),
        `You can still add words and sites. To remove something or switch a protection off, type about ${settings.lock.minutes} minutes of random text.`,
        ON_PHONE ? ' On a phone this needs a physical keyboard connected.' : ''),
      h('div', { class: 'lock-row' }, h('button', {
        type: 'button', class: 'btn primary', id: 'unlock-start',
        onclick: e => {
          e.target.hidden = true;
          challenge = WatchwordChallenge.create(holder, {
            chars: settings.lock.chars,
            onDone: () => { challenge = null; unlocked = true; render(); note('lock-note', 'Unlocked until this page is closed.'); },
            onCancel: () => { challenge = null; e.target.hidden = false; }
          });
        }
      }, 'Start the typing challenge')),
      holder
    );
  } else if (!unlocked) {
    const input = h('input', { type: 'password', id: 'unlock-input', autocomplete: 'current-password' });
    area.append(
      h('p', { class: 'lock-state' }, h('strong', {}, 'Locked with a password. '), 'You can still add words and sites. To remove something or switch a protection off, enter the password.'),
      h('form', {
        class: 'lock-form',
        onsubmit: async e => {
          e.preventDefault();
          const hash = await hashPassword(input.value, settings.lock.salt);
          if (hash !== settings.lock.hash) { note('lock-note', 'That password isn’t right.', true); input.select(); return; }
          unlocked = true;
          render();
          note('lock-note', 'Unlocked until this page is closed.');
        }
      },
        h('label', { for: 'unlock-input' }, 'Password'), input,
        h('div', { class: 'lock-row' }, h('button', { type: 'submit', class: 'btn primary' }, 'Unlock'))
      )
    );
  } else {
    area.append(
      h('p', { class: 'lock-state' }, h('strong', {}, 'Unlocked '), 'until this page is closed.'),
      h('div', { class: 'lock-row' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => { unlocked = false; render(); note('lock-note', 'Locked.'); } }, 'Lock now'),
        h('button', { type: 'button', class: 'btn', onclick: () => { changingLock = true; renderLock(); } }, 'Change how it’s locked'),
        h('button', {
          type: 'button', class: 'btn danger',
          onclick: async () => { settings.lock = null; unlocked = false; await save(); note('lock-note', 'Lock removed.'); }
        }, 'Remove the lock')
      )
    );
  }
  area.append(h('p', { id: 'lock-note', class: 'form-note', role: 'status' }, keepNote));
}

// ---------- Page ----------
function renderStatus() {
  const w = settings.words.length;
  const s = settings.sites.length;
  let text = w || s
    ? `Watching ${plural(w, 'word', 'words')} and ${plural(s, 'site', 'sites')}.`
    : 'Nothing blocked yet. Add a word below to start.';
  if (settings.lock) text += !isLocked() ? ' Unlocked for now.' : lockType() === 'typing' ? ' Locked with a typing challenge.' : ' Locked with a password.';
  $('status').textContent = text;
}

// ---------- A note to yourself ----------
function renderNote() {
  const input = $('note-input');
  if (document.activeElement !== input) input.value = settings.note || '';
}

async function saveNote() {
  const text = $('note-input').value.trim().slice(0, SG.NOTE_MAX);
  if (text === (settings.note || '')) { note('note-note', text ? 'Saved.' : ''); return; }
  // Removing the note while locked needs unlocking, like switching off a protection.
  if (!text && settings.note && needsUnlock()) { $('note-input').value = settings.note; return; }
  settings.note = text;
  await save();
  note('note-note', text ? 'Saved. It shows whenever Watchword closes a search.' : 'Note removed.');
}

// ---------- Back up and restore ----------
// A backup is a file the person keeps. Restoring only ever adds: words and sites, protections
// switched on, and a note or lock only where none is set yet. So a backup can't be used to get
// words out of a locked copy, and restoring never needs unlocking.
const BACKUP_FORMAT = 1;
const BACKUP_MAX_BYTES = 2 * 1024 * 1024;
const BACKUP_MAX_ITEMS = 20000;
// Which way is stricter for options that aren't protections. A restore only moves that way.
const STRICTER = { helpPhrases: false, hideList: true };
let pendingRestore = null;

function encodeText(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function decodeText(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function makeBackup() {
  const data = {
    words: settings.words, sites: settings.sites, options: settings.options,
    note: settings.note || '', lock: settings.lock, packSeen: settings.packSeen
  };
  return {
    app: 'Watchword',
    type: 'backup',
    format: BACKUP_FORMAT,
    made: new Date().toISOString(),
    version: chrome.runtime.getManifest().version,
    about: "A Watchword backup. Restore it from the Back up and restore section of Watchword's settings. The words are encoded so they don't show when this file is opened. That isn't encryption, so keep the file private.",
    words: settings.words.length,
    sites: settings.sites.length,
    data: encodeText(JSON.stringify(data))
  };
}

function backupFileName() {
  const d = new Date();
  const two = n => String(n).padStart(2, '0');
  return `watchword-backup-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`;
}

$('backup-save').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(makeBackup(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: backupFileName(), hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  note('backup-note', 'Backup saved to your downloads. Keep it somewhere private.', false, 10000);
});

// Reads a backup file's text. Throws an Error whose message is shown to the person.
function readBackup(text) {
  const notBackup = "That file isn't a Watchword backup. Choose the .json file saved from this page.";
  let file;
  try { file = JSON.parse(text); } catch (e) { throw new Error(notBackup); }
  if (!file || file.app !== 'Watchword' || file.type !== 'backup') throw new Error(notBackup);
  if (Number(file.format) > BACKUP_FORMAT) throw new Error('That backup was made by a newer version of Watchword. Update Watchword, then try again.');
  let raw;
  try { raw = JSON.parse(decodeText(String(file.data))); } catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.words)) throw new Error('That backup looks damaged, so nothing was restored.');
  const s = SG.mergeSettings(raw);
  const options = {};
  for (const key of Object.keys(SG.DEFAULT_OPTIONS)) {
    if (raw.options && typeof raw.options[key] === 'boolean') options[key] = raw.options[key];
  }
  return {
    made: Date.parse(file.made) || null,
    version: typeof file.version === 'string' ? file.version.slice(0, 20) : '',
    words: s.words.filter(w => w.length <= 200).slice(0, BACKUP_MAX_ITEMS),
    sites: [...new Set(s.sites.slice(0, BACKUP_MAX_ITEMS).map(SG.cleanSite).filter(Boolean))],
    options,
    note: s.note.trim(),
    lock: s.lock,
    packSeen: s.packSeen.filter(k => k.length <= 260).slice(0, BACKUP_MAX_ITEMS * 2)
  };
}

// Works out what restoring would change, on a copy. Nothing is saved here.
function planRestore(b) {
  const words = settings.words.slice();
  const addedWords = addWordList(words, b.words).added;
  const sites = settings.sites.slice();
  let addedSites = 0;
  for (const site of b.sites) if (!sites.includes(site)) { sites.push(site); addedSites++; }
  const options = Object.assign({}, settings.options);
  let protections = 0;
  let otherOptions = 0;
  for (const [key, value] of Object.entries(b.options)) {
    if (options[key] === value) continue;
    const protective = SG.PROTECTIVE_OPTIONS.includes(key);
    const stricter = protective ? true : SG.LOOSENING_OPTIONS.includes(key) ? false : STRICTER[key];
    if (stricter !== undefined && value !== stricter) continue;
    options[key] = value;
    if (protective) protections++; else otherOptions++;
  }
  const current = (settings.note || '').trim();
  const addNote = !current && !!b.note;
  const phoneSkipsLock = ON_PHONE && !!b.lock && b.lock.type === 'typing';
  const addLock = !settings.lock && !!b.lock && !phoneSkipsLock;
  const packSeen = [...new Set([...settings.packSeen, ...b.packSeen])];
  return {
    next: Object.assign({}, settings, {
      words, sites, options, packSeen,
      note: addNote ? b.note : settings.note,
      lock: addLock ? b.lock : settings.lock
    }),
    addedWords, addedSites, protections, otherOptions, addNote, addLock,
    noteKept: !!current && !!b.note && b.note !== current,
    lockSkipped: !settings.lock && phoneSkipsLock,
    lockKept: !!settings.lock && !!b.lock && JSON.stringify(settings.lock) !== JSON.stringify(b.lock),
    // Which pack words were already offered (packSeen) is merged too, but isn't a change on its own.
    changes: addedWords + addedSites + protections + otherOptions + (addNote ? 1 : 0) + (addLock ? 1 : 0)
  };
}

function listJoin(parts) {
  if (parts.length < 2) return parts.join('');
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

function showRestorePreview() {
  const box = $('restore-preview');
  if (!pendingRestore) { box.hidden = true; box.replaceChildren(); return; }
  const b = pendingRestore;
  const plan = planRestore(b);
  const from = b.made ? new Date(b.made).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const about = `This backup${from ? ` is from ${from}` : ''}${b.version ? `${from ? ',' : ''} made with Watchword ${b.version}` : ''}. ` +
    `It has ${plural(b.words.length, 'word', 'words')} and ${plural(b.sites.length, 'site', 'sites')}.`;

  const adds = [];
  if (plan.addedWords) adds.push(plural(plan.addedWords, 'word', 'words'));
  if (plan.addedSites) adds.push(plural(plan.addedSites, 'site', 'sites'));
  if (plan.addNote) adds.push('your note');
  if (plan.addLock) adds.push(b.lock.type === 'typing' ? 'the typing challenge lock' : 'the password lock');
  const parts = [];
  if (adds.length) parts.push(`adds ${listJoin(adds)}`);
  if (plan.protections) parts.push(`switches on ${plural(plan.protections, 'protection', 'protections')}`);
  let what = parts.length ? `Restoring ${parts.join(', and ')}. Nothing is removed or switched off.`
    : plan.changes ? 'Restoring brings back a few settings. Nothing is removed or switched off.'
    : 'Everything in this backup is already here, so there is nothing to restore.';
  const kept = [];
  if (plan.noteKept) kept.push('Your current note stays as it is.');
  if (plan.lockKept) kept.push('The lock already set here stays as it is.');
  if (plan.lockSkipped) kept.push('The typing challenge lock isn’t restored on a phone: unlocking it needs a physical keyboard.');

  box.replaceChildren(...[
    h('p', { class: 'muted' }, about),
    h('p', {}, what, kept.length ? ' ' + kept.join(' ') : ''),
    plan.addLock && b.lock.type !== 'typing'
      ? h('p', { class: 'muted' }, "After restoring, changes that need unlocking need the backup's password. If someone else keeps it, you'll need them.")
      : null,
    h('div', { class: 'lock-row' },
      plan.changes ? h('button', { type: 'button', id: 'restore-go', class: 'btn primary', onclick: applyRestore }, 'Restore') : null,
      h('button', { type: 'button', id: 'restore-cancel', class: 'btn', onclick: () => { pendingRestore = null; showRestorePreview(); } },
        plan.changes ? 'Cancel' : 'Close')
    )
  ].filter(Boolean));
  box.hidden = false;
}

async function applyRestore() {
  if (!pendingRestore) return;
  // Planned again against the current settings, in case they changed in another tab.
  const plan = planRestore(pendingRestore);
  pendingRestore = null;
  showRestorePreview();
  if (!plan.changes) { note('backup-note', 'Nothing to restore: everything is already here.'); return; }
  settings = SG.mergeSettings(plan.next);
  await save();
  const done = [];
  if (plan.addedWords) done.push(plural(plan.addedWords, 'word', 'words'));
  if (plan.addedSites) done.push(plural(plan.addedSites, 'site', 'sites'));
  note('backup-note', done.length ? `Restored. Added ${listJoin(done)}.` : 'Restored.', false, 10000);
}

$('backup-open').addEventListener('click', () => {
  const input = $('backup-file');
  input.value = '';
  input.click();
});

$('backup-file').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';  // so choosing the same file again still works
  if (!file) return;
  pendingRestore = null;
  showRestorePreview();
  if (file.size > BACKUP_MAX_BYTES) { note('backup-note', 'That file is too big to be a Watchword backup.', true, 8000); return; }
  try {
    pendingRestore = readBackup(await file.text());
    note('backup-note', '');
    showRestorePreview();
  } catch (err) {
    note('backup-note', err.message, true, 10000);
  }
});

function render() {
  renderStatus();
  renderNote();
  if (!$('packs').hidden) renderPacks();
  renderWords();
  renderSites();
  renderHelp();
  renderToggles();
  renderImagePass();
  renderLock();
  if (pendingRestore) showRestorePreview();
  runTest();
}

// Only web pages matter; local files are a separate opt-in in Chrome and Edge.
const WEB_ORIGINS = ['http://*/*', 'https://*/*'];

async function checkPermission() {
  try {
    const ok = await chrome.permissions.contains({ origins: WEB_ORIGINS });
    $('permission-banner').hidden = ok;
  } catch (e) { /* older browser: assume granted */ }
}
$('grant').addEventListener('click', async () => {
  try { await chrome.permissions.request({ origins: WEB_ORIGINS }); } catch (e) { /* declined */ }
  checkPermission();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.imagePass) loadPass();
  if (area !== 'local' || !changes.settings) return;
  const incoming = SG.mergeSettings(changes.settings.newValue);
  if (JSON.stringify(incoming) === JSON.stringify(settings)) return;
  settings = incoming;
  render();
});

$('note-save').addEventListener('click', saveNote);

(async () => {
  settings = await SG.loadSettings();
  imagePass = await SG.loadImagePass();
  render();
  checkPermission();
})();
