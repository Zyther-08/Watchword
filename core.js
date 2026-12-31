/*
 * Watchword: shared logic.
 * Loaded by the background worker, the content script and the settings page.
 * Nothing here talks to the network; everything stays on this device.
 */
(function () {
  'use strict';

  const DEFAULT_OPTIONS = {
    spaces: true,      // "b all" counts as "ball"
    leet: true,        // "b4ll", "@ss", "$ex"
    plurals: true,     // blocking "ball" also blocks "balls"
    typing: true,      // close the tab while a blocked word is typed into a search box
    instantTyping: false, // short words close instantly too, even mid-word ("ass" in "assignment")
    safeSearch: true,  // strict SafeSearch on Google/Bing/DuckDuckGo
    youtubeRestricted: true, // YouTube Restricted Mode, the Moderate level unless youtubeStrict is on
    youtubeStrict: false,    // YouTube's Strict level: hides many more videos, some normal ones too
    noImageSearch: false, // send image search tabs to the normal results for the same search
    googleWebView: true,  // with image search off: Google shows only links (its Web view: no videos, shopping, AI)
    keepWindow: true,  // if the last tab is closed, open a new one so the window stays
    hideList: false,   // hide the word list on the settings page
    helpPhrases: true  // let the fixed list of help searches through ("how to quit porn")
  };

  // Searches that get through even though they contain a blocked word, so looking for help
  // isn't blocked. The list is fixed and shown on the settings page: nobody can add to it,
  // so it can't become a back door ("free porn"). Any other blocked word still closes the tab.
  const HELP_PHRASES = ['quit porn', 'stop watching porn', 'porn addiction', 'porn recovery', 'sex addiction',
    'sex education', 'masturbation addiction', 'stop masturbating', 'quit masturbating'];

  // Everyday phrases that contain a pack phrase without being explicit: "how should glasses sit on
  // your face", "my cat sat on my face". Always on and fixed, like the help list, and they only
  // excuse the words inside them. Objects and cats only: no people or other animals, so the list
  // can't be turned into a way around the packs.
  const EVERYDAY_SUBJECTS = ['glasses', 'sunglasses', 'eyeglasses', 'frames', 'goggles', 'mask', 'masks', 'cat', 'cats', 'kitten'];
  const EVERYDAY_PHRASES = EVERYDAY_SUBJECTS.flatMap(who => ['', 'that ', 'should '].flatMap(link =>
    ['sit on', 'sits on', 'sitting on', 'sat on'].flatMap(verb =>
      ['face', 'my face', 'your face', 'his face', 'her face'].map(face => `${who} ${link}${verb} ${face}`))));
  // "Leaked" (in the suggestive pack, for "<name> leaked") is also news, tech and plumbing.
  EVERYDAY_PHRASES.push(...['documents', 'document', 'email', 'emails', 'memo', 'report', 'files', 'trailer', 'roadmap',
    'specs', 'benchmark', 'benchmarks', 'data', 'password', 'passwords', 'game', 'water', 'oil', 'gas']
    .map(w => `leaked ${w}`),
    ...['data', 'password', 'roof', 'pipe', 'water', 'oil', 'gas', 'battery', 'tire', 'tyre', 'game', 'trailer', 'album']
    .map(w => `${w} leaked`));

  // Options that let more through while ON. Turning one ON needs unlocking.
  // Nothing here now: the help list is fixed and safe, so it can be turned on and off freely.
  const LOOSENING_OPTIONS = [];

  // Options that make blocking stricter while ON. Turning one OFF needs the password.
  const PROTECTIVE_OPTIONS = ['spaces', 'leet', 'plurals', 'typing', 'instantTyping', 'safeSearch',
    'youtubeRestricted', 'youtubeStrict', 'noImageSearch', 'googleWebView'];

  // ---------------------------------------------------------------------------
  // Image search. When it's turned off, an image search page is swapped for the
  // normal results of the same search, so the search itself still works. A short
  // pass (started from the settings page) allows it for a while, then it ends.
  // ---------------------------------------------------------------------------
  const IMAGE_PASS_MINUTES = 10;
  const IMAGE_PASS_WAIT_SECONDS = 120;

  /** If `urlString` is an image search, the address of the normal results for it; otherwise null. */
  function normalResultsFor(urlString) {
    let url;
    try { url = new URL(urlString); } catch (e) { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    const p = url.searchParams;
    const path = url.pathname.toLowerCase();

    // Google: the Images tab is /search with tbm=isch or udm=2; images.google.* is the old home.
    if (/(^|\.)google\.[a-z.]+$/.test(host)) {
      const isImages = (path === '/search' && (p.get('tbm') === 'isch' || p.get('udm') === '2')) ||
                       /^images\.google\./.test(host) || path.startsWith('/imghp');
      if (!isImages) return null;
      const q = p.get('q');
      const base = `https://${host.replace(/^images\./, 'www.')}`;
      return q ? `${base}/search?q=${encodeURIComponent(q)}` : `${base}/`;
    }
    // Bing: /images/... ; DuckDuckGo: ia=images or iax=images.
    if (/(^|\.)bing\.com$/.test(host)) {
      if (!path.startsWith('/images')) return null;
      const q = p.get('q');
      return q ? `https://www.bing.com/search?q=${encodeURIComponent(q)}` : 'https://www.bing.com/';
    }
    if (/(^|\.)duckduckgo\.com$/.test(host)) {
      if (p.get('ia') !== 'images' && p.get('iax') !== 'images') return null;
      const q = p.get('q');
      return q ? `https://duckduckgo.com/?q=${encodeURIComponent(q)}` : 'https://duckduckgo.com/';
    }
    // Yahoo, Brave, Ecosia and Yandex image search.
    if (/^images\.search\.yahoo\.com$/.test(host)) {
      const q = p.get('p');
      return q ? `https://search.yahoo.com/search?p=${encodeURIComponent(q)}` : 'https://search.yahoo.com/';
    }
    if (host === 'search.brave.com' && path.startsWith('/images')) {
      const q = p.get('q');
      return q ? `https://search.brave.com/search?q=${encodeURIComponent(q)}` : 'https://search.brave.com/';
    }
    if (/(^|\.)ecosia\.org$/.test(host) && path.startsWith('/images')) {
      const q = p.get('q');
      return q ? `https://www.ecosia.org/search?q=${encodeURIComponent(q)}` : 'https://www.ecosia.org/';
    }
    if (/(^|\.)yandex\.[a-z.]+$/.test(host) && path.startsWith('/images')) {
      const q = p.get('text');
      return q ? `https://${host}/search/?text=${encodeURIComponent(q)}` : `https://${host}/`;
    }
    return null;
  }

  function imagePassActive(pass, now = Date.now()) {
    return !!pass && Number.isFinite(pass.until) && pass.until > now;
  }

  // With image search off and plain Google results on (googleWebView), Google searches go to Google's Web
  // view (udm=14): plain links, no image or video strips. News, Forums, Books and Places are left as they are.
  // background.js does this before the page loads; this is the backup, and what the settings page tests.
  const GOOGLE_TEXT_VIEWS = new Set(['14', '18', '12', '36', '1']);
  function googleWebViewFor(urlString) {
    let url;
    try { url = new URL(urlString); } catch (e) { return null; }
    const host = url.hostname.toLowerCase();
    if (!/(^|\.)google\.[a-z.]+$/.test(host) || /^images\./.test(host) || url.pathname !== '/search') return null;
    const p = url.searchParams;
    if (!p.get('q')) return null;
    if (GOOGLE_TEXT_VIEWS.has(p.get('udm') || '') || ['nws', 'bks'].includes(p.get('tbm'))) return null;
    p.delete('tbm');
    p.set('udm', '14');
    return url.toString();
  }

  /** Whether `urlString` is a search results page, where pictures are hidden while image search is off. */
  function isResultsPage(urlString) {
    let url;
    try { url = new URL(urlString); } catch (e) { return false; }
    const host = url.hostname.toLowerCase(), path = url.pathname.toLowerCase(), p = url.searchParams;
    if (/(^|\.)google\.[a-z.]+$/.test(host)) return path === '/search';
    if (/(^|\.)bing\.com$/.test(host)) return /^\/(videos\/|images\/|news\/)?search/.test(path);
    if (/^(www\.)?duckduckgo\.com$/.test(host)) return !!p.get('q');
    if (host === 'search.brave.com') return /^\/(search|images|videos|news)/.test(path);
    if (/(^|\.)search\.yahoo\.com$/.test(host)) return path.startsWith('/search');
    if (/(^|\.)ecosia\.org$/.test(host)) return /^\/(search|images|videos|news)/.test(path);
    if (/(^|\.)yandex\.[a-z.]+$/.test(host)) return /^\/(search|images|video)/.test(path);
    return false;
  }

  /** Where an image search (or, with plain Google results on, any Google search outside the Web view) should go instead, or null. */
  function imageSearchRedirect(urlString, options, pass, now = Date.now()) {
    if (!options || !options.noImageSearch || imagePassActive(pass, now)) return null;
    const normal = normalResultsFor(urlString);
    if (options.googleWebView === false) return normal;
    return googleWebViewFor(normal || urlString) || normal;
  }

  /** Whether pictures on this page should be hidden right now. */
  function hidePicturesOn(urlString, options, pass, now = Date.now()) {
    return !!options && !!options.noImageSearch && !imagePassActive(pass, now) && isResultsPage(urlString);
  }

  async function loadImagePass() {
    try {
      const data = await chrome.storage.local.get('imagePass');
      return data.imagePass || null;
    } catch (e) {
      return null;
    }
  }

  // The user's note to themselves, shown when a search is closed. Stays on this device.
  const NOTE_MAX = 600;

  // Before 1.17.0, SafeSearch also switched YouTube Restricted Mode. Someone who had SafeSearch off
  // keeps YouTube off too, instead of having it switched on by the update.
  function mergeOptions(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const out = Object.assign({}, DEFAULT_OPTIONS, o);
    if (typeof o.youtubeRestricted !== 'boolean' && o.safeSearch === false) out.youtubeRestricted = false;
    return out;
  }

  function mergeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      words: Array.isArray(s.words) ? s.words.filter(w => typeof w === 'string') : [],
      sites: Array.isArray(s.sites) ? s.sites.filter(w => typeof w === 'string') : [],
      options: mergeOptions(s.options),
      lock: validLock(s.lock),
      note: typeof s.note === 'string' ? s.note.slice(0, NOTE_MAX) : '',
      // Pack words and sites already offered to this user (see syncPacks in background.js).
      packSeen: Array.isArray(s.packSeen) ? s.packSeen.filter(k => typeof k === 'string') : []
    };
  }

  // Two kinds of lock: a password (someone else keeps it), or a typing challenge
  // (for people on their own: about 10, 20 or 30 minutes of typing random text).
  function validLock(l) {
    if (!l || typeof l !== 'object') return null;
    if (l.type === 'typing') {
      return Number.isFinite(l.chars) && l.chars > 0 ? { type: 'typing', minutes: l.minutes || 20, chars: l.chars } : null;
    }
    return l.hash && l.salt ? { type: 'password', salt: l.salt, hash: l.hash } : null;
  }

  async function loadSettings() {
    const data = await chrome.storage.local.get('settings');
    return mergeSettings(data.settings);
  }

  // ---------------------------------------------------------------------------
  // Text clean-up: lower case, strip accents (bàll), undo full-width and fancy
  // letters (ｂａｌｌ, 𝐛𝐚𝐥𝐥) and swap common look-alike letters from other alphabets.
  // ---------------------------------------------------------------------------
  const LOOKALIKES = {
    // Cyrillic
    'а': 'a', 'в': 'b', 'е': 'e', 'ѕ': 's', 'і': 'i', 'ј': 'j', 'к': 'k', 'м': 'm',
    'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'ԁ': 'd',
    'һ': 'h', 'ԛ': 'q', 'ԝ': 'w',
    // Greek
    'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o',
    'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w',
    // Latin extras that don't decompose on their own
    'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ł': 'l', 'ı': 'i', 'ħ': 'h',
    'ŧ': 't', 'ɡ': 'g'
  };

  function normalize(text) {
    const base = String(text == null ? '' : text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '');
    let out = '';
    for (const ch of base) out += LOOKALIKES[ch] ?? ch;
    return out;
  }

  // Characters that can stand in for letters when "look-alike characters" is on.
  const LEET = {
    '4': 'a', '@': 'a', '8': 'b', '(': 'c', '3': 'e', '€': 'e', '6': 'g', '9': 'g',
    '1': 'il', '!': 'i', '|': 'il', '0': 'o', '5': 's', '$': 's', '7': 't', '+': 't',
    '2': 'z'
  };

  const WORD_CHAR = /[\p{L}\p{N}]/u;
  const LETTER = /\p{L}/u;
  const SPACE = /\s/u;
  const APOSTROPHE = /['’ʼ‘`]/u;
  const MAX_CHARS = 1000;

  const isWordChar = c => c !== undefined && WORD_CHAR.test(c);

  function canBe(c, letter, o) {
    return c === letter || (o.leet && LEET[c] !== undefined && LEET[c].includes(letter));
  }

  // Anything that isn't a letter or digit can sit inside a word (b.all, b_all, b?all).
  // Spaces only count when "split by spaces" is on, or the blocked phrase has a space there.
  function isSeparator(c, phraseGap, o) {
    return !isWordChar(c) && (o.spaces || phraseGap || !SPACE.test(c));
  }

  // A blocked word may only start where a word starts: "ass" never matches inside "pass".
  // An apostrophe between letters keeps a word together, so "it's hit" doesn't read as "s hit".
  function startsWord(chars, i) {
    if (i === 0) return true;
    const prev = chars[i - 1];
    if (isWordChar(prev)) return false;
    if (APOSTROPHE.test(prev) && i >= 2 && LETTER.test(chars[i - 2])) return false;
    return true;
  }

  // Words saved with a leading "~" (shown as ≈) also catch repeated letters ("nsfww",
  // "poorn"), and if they have 5+ letters, misspellings too ("cuomshot"). Short words
  // only get repeated letters, because one changed letter turns "porn" into "pork".
  const FUZZY_PREFIX = '~';
  const MIN_FUZZY_LETTERS = 5;

  // Typos allowed: 1 for words of 5 to 8 letters, 2 for longer words and phrases.
  function typoBudget(letterCount) {
    if (letterCount >= 9) return 2;
    if (letterCount >= MIN_FUZZY_LETTERS) return 1;
    return 0;
  }

  // Words saved with a leading "+" catch repeated letters only ("her ahhh" for "her ahh"),
  // never misspellings. Used for short slang phrases, where one changed letter would
  // turn them into normal words ("her ask", "big boots").
  const REPEAT_PREFIX = '+';

  function parseWord(raw) {
    const text = String(raw == null ? '' : raw).trim();
    const fuzzy = text.startsWith(FUZZY_PREFIX);
    const repeatsOnly = !fuzzy && text.startsWith(REPEAT_PREFIX);
    return { text: fuzzy || repeatsOnly ? text.slice(1).trim() : text, fuzzy, repeatsOnly };
  }

  // Letters that are often written out: nyström → nystroem, åsa → aasa.
  const SPELLED_OUT = { 'ä': 'e', 'ö': 'e', 'ü': 'e', 'ø': 'e', 'å': 'a' };

  function hasLetter(chars, start, end) {
    for (let x = start; x < end; x++) if (LETTER.test(chars[x])) return true;
    return false;
  }

  function compileWord(raw) {
    const { text, fuzzy, repeatsOnly } = parseWord(raw);
    const rule = ruleId(text);
    if (rule) {
      return { word: text, rule, letters: [], gapAfter: [], follow: [], key: RULE_PREFIX + rule, typos: 0,
        repeats: false, hasDouble: false, lastWord: 0, protectedEnd: [] };
    }
    const letters = [];
    const gapAfter = [];
    const follow = [];
    let gap = false;
    for (const original of text.toLowerCase().normalize('NFC')) {
      for (const ch of normalize(original)) {
        if (isWordChar(ch)) {
          if (gap && letters.length) gapAfter[letters.length - 1] = true;
          letters.push(ch);
          gapAfter.push(false);
          follow.push(null);
          gap = false;
        } else {
          gap = true;
        }
      }
      if (SPELLED_OUT[original] && follow.length) follow[follow.length - 1] = SPELLED_OUT[original];
    }
    if (!letters.length) return null;
    const isPhrase = gapAfter.some(Boolean);
    // Each phrase word's ending (including a repeated last letter: both f's in "off") is
    // marked, so it can't go missing when the words are written separately ("jack of").
    const protectedEnd = letters.map(() => false);
    if (isPhrase) {
      for (let j = 0; j < letters.length; j++) {
        if (!gapAfter[j] && j !== letters.length - 1) continue;
        for (let m = j; m >= 0 && letters[m] === letters[j] && (m === j || !gapAfter[m]); m--) protectedEnd[m] = true;
      }
    }
    const key = letters.map((l, i) => l + (gapAfter[i] ? ' ' : '')).join('');
    return {
      word: text, letters, gapAfter, follow, key,
      typos: fuzzy ? typoBudget(letters.length) : 0,
      repeats: fuzzy || repeatsOnly,
      hasDouble: letters.some((l, i) => i > 0 && l === letters[i - 1]),
      // Letters in the last word: typing waits on short endings ("her ass" → "her assistant").
      lastWord: letters.length - 1 - Math.max(-1, gapAfter.lastIndexOf(true)),
      protectedEnd
    };
  }

  function wordKey(raw) {
    const c = compileWord(raw);
    return c ? c.key : '';
  }

  function compileWords(words) {
    const byKey = new Map();
    const joinedOk = globalThis.WATCHWORD_JOINED;
    const joinedAlt = globalThis.WATCHWORD_JOINED_ALT;
    for (const w of words || []) {
      const c = compileWord(w);
      if (!c) continue;
      if (c.rule) { if (!byKey.has(c.key)) byKey.set(c.key, c); continue; }   // a word-group rule: no letters to match
      const text = parseWord(w).text;
      if (joinedOk) {
        const k = joinedKey(text);
        if (joinedOk.has(k)) c.joined = k;
        // The same phrase glued in another order ("gymass"), where that was checked too (joined.js).
        const alt = joinedAlt && joinedAlt[k];
        if (alt) c.joinedAlt = alt;
      }
      if (/\s/.test(text)) {
        const order = phraseWords(text);
        if (order) c.order = order;
      }
      const prev = byKey.get(c.key);
      if (!prev) { byKey.set(c.key, c); continue; }
      prev.typos = Math.max(prev.typos, c.typos);
      prev.repeats = prev.repeats || c.repeats;
      prev.joined = prev.joined || c.joined;
      prev.joinedAlt = prev.joinedAlt || c.joinedAlt;
      prev.order = prev.order || c.order;
      c.follow.forEach((f, i) => { if (f) prev.follow[i] = f; });
    }
    return [...byKey.values()];
  }

  // Walks the text once, keeping every partial match alive at the same time
  // (no backtracking, so odd input can't slow the browser down).
  // States: 'm' = j letters matched, 'x' = two letters swapped (saw letter j+1, waiting
  // for letter j), 'E'/'S' = plural ending. e = typos used so far.
  // from: only look for matches starting at or after this position.
  // allowed: optional mask; a match lying entirely inside an allowed phrase doesn't count.
  // For each character: is it inside a word with a symbol in the middle ("a.s", "bu.t")?
  // Nobody writes "as" or "but" with a dot inside by accident.
  const symbolWordCache = new WeakMap();
  function symbolWords(chars) {
    let mask = symbolWordCache.get(chars);
    if (mask) return mask;
    mask = new Uint8Array(chars.length);
    for (let i = 0; i < chars.length;) {
      if (SPACE.test(chars[i])) { i++; continue; }
      let j = i;
      let sawWord = false;
      let sawSymbolAfterWord = false;
      let flagged = false;
      while (j < chars.length && !SPACE.test(chars[j])) {
        if (isWordChar(chars[j])) {
          if (sawSymbolAfterWord) flagged = true;
          sawWord = true;
        } else if (sawWord) {
          sawSymbolAfterWord = true;
        }
        j++;
      }
      if (flagged) mask.fill(1, i, j);
      i = j;
    }
    symbolWordCache.set(chars, mask);
    return mask;
  }

  function matchOne(chars, kw, o, endIsBoundary, from = 0, allowed = null) {
    const n = kw.letters.length;
    const k = kw.typos || 0;
    let active = new Map();
    // A double letter may be written once ("a.s" for "ass") on ≈ and "+" words, but only in
    // a word with a symbol inside it, so "her as she walked" is left alone.
    const collapse = kw.repeats && kw.hasDouble ? symbolWords(chars) : null;
    const isDouble = j => j > 0 && j < n && kw.letters[j] === kw.letters[j - 1];

    // e = typos used, r = ≈ repeated letters used, sp = crossed a space that isn't part of the
    // blocked phrase itself ("b all"). Spacing and misspelling can't be combined: otherwise
    // separate everyday words glue together into a blocked one ("it jobs" → "tit job").
    // For phrases: g = written with a real space between its words ("jack off"),
    // d = a word's ending went missing. Both together is how "jack of all trades" would read
    // as "jack off", so it isn't allowed; written as one word ("blojob") it's fine.
    const put = (map, t, j, e, r, sp, g, d, start) => {
      const key = t + j + ':' + e + ':' + (r ? 1 : 0) + (sp ? 1 : 0) + (g ? 1 : 0) + (d ? 1 : 0);
      const prev = map.get(key);
      if (prev !== undefined && prev.start <= start) return;
      map.set(key, { t, j, e, r, sp, g, d, start });
      // A letter missing from the text ("nystrm") costs one typo. The first letter must be there.
      if (t === 'm' && j > 0 && j < n && e < k && !sp) {
        if (!kw.protectedEnd[j]) put(map, 'm', j + 1, e + 1, r, sp, g, d, start);
        else if (!g) put(map, 'm', j + 1, e + 1, r, sp, g, true, start);
      }
    };

    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (i >= from && startsWord(chars, i)) put(active, 'm', 0, 0, false, false, false, false, i);
      if (active.size === 0) continue;

      if (collapse && collapse[i]) {
        for (const st of [...active.values()]) {
          if (st.t === 'm' && !st.sp && isDouble(st.j)) put(active, 'm', st.j + 1, st.e, true, st.sp, st.g, st.d, st.start);
        }
      }

      const isLetter = isWordChar(c);
      const isSpace = SPACE.test(c);
      // No misspellings right after a space either ("a mass hole" reading as "ass hole").
      const typoAllowed = !(i > 0 && SPACE.test(chars[i - 1]));
      const next = new Map();
      for (const { t, j, e, r, sp, g, d, start } of active.values()) {
        if (t === 'm') {
          if (j > 0 && isSeparator(c, kw.gapAfter[j - 1], o)) {
            if (!isSpace) put(next, 'm', j, e, r, sp, g, d, start);
            else if (kw.gapAfter[j - 1]) { if (!d) put(next, 'm', j, e, r, sp, true, d, start); }
            else if (e === 0 && !r) put(next, 'm', j, e, r, true, g, d, start);
          }
          if (j < n && canBe(c, kw.letters[j], o)) put(next, 'm', j + 1, e, r, sp, g, d, start);
          if (j > 0 && canBe(c, kw.letters[j - 1], o)) {
            // ≈ repeats only count right next to the letter ("ahhh"), not after a space ("thick kass").
            if (kw.repeats && !sp && !(i > 0 && SPACE.test(chars[i - 1]))) put(next, 'm', j, e, true, sp, g, d, start);
          }
          if (j > 0 && kw.follow[j - 1] && c === kw.follow[j - 1]) put(next, 'm', j, e, r, sp, g, d, start);
          if (j === n && o.plurals) {
            if (canBe(c, 's', o) || c === 'z') put(next, 'S', n, e, r, sp, g, d, start);   // "balls", "nudez"
            if (canBe(c, 'e', o)) put(next, 'E', n, e, r, sp, g, d, start);
          }
          if (j > 0 && e < k && isLetter && typoAllowed && !sp) {
            if (j < n) put(next, 'm', j + 1, e + 1, r, sp, g, d, start);      // wrong letter: "nystrum"
            put(next, 'm', j, e + 1, r, sp, g, d, start);                     // extra letter: "noystrom"
            if (j + 1 < n && canBe(c, kw.letters[j + 1], o)) {
              put(next, 'x', j, e, r, sp, g, d, start);                       // swapped letters: "nystorm"
            }
          }
        } else if (t === 'x') {
          if (canBe(c, kw.letters[j], o)) put(next, 'm', j + 2, e + 1, r, sp, g, d, start);
        } else if (t === 'E') {
          if (isSeparator(c, false, o) && !isSpace) put(next, 'E', n, e, r, sp, g, d, start);
          if (canBe(c, 's', o)) put(next, 'Z', n, e, r, sp, g, d, start);   // "-es" ending: no repeats after it ("assess")
        } else if (t === 'S') {
          if (kw.repeats && !sp && canBe(c, 's', o)) put(next, 'S', n, e, r, sp, g, d, start);
        }
      }

      active = next;
      if (active.size === 0) continue;

      const after = i + 1;
      const atBoundary = after < chars.length ? !isWordChar(chars[after]) : endIsBoundary;
      if (!atBoundary) continue;
      let best = null;
      for (const st of active.values()) {
        const collapsedEnd = collapse && collapse[i] && st.t === 'm' && !st.sp && st.j === n - 1 && isDouble(n - 1);
        if ((st.t === 'm' && st.j === n) || st.t === 'S' || st.t === 'Z' || collapsedEnd) {
          // A dot, comma or "?" after the word isn't part of it: "how to quit ...?" is still a help search.
          let wordEnd = after;
          while (wordEnd > st.start + 1 && !isWordChar(chars[wordEnd - 1])) wordEnd--;
          if (allowed && insideAllowed(allowed, st.start, wordEnd)) continue;
          // Numbers alone don't count ("8008", "455" in a product code or page number).
          if (!hasLetter(chars, st.start, after)) continue;
          if (!best || st.e < best.e) best = st;
        }
      }
      if (best) return { start: best.start, end: after, typos: best.e };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Allowed phrases: "quit porn" lets "how to quit porn" through. Only the blocked
  // word inside the allowed phrase is excused; any other blocked word still counts.
  // ---------------------------------------------------------------------------
  // The fixed everyday list, plus the help list when that option is on.
  let helpCache = null, everydayCache = null;
  function helpCompiled(options) {
    if (!options || options.helpPhrases === false) {
      if (!everydayCache) everydayCache = compileAllowed(EVERYDAY_PHRASES);
      return everydayCache;
    }
    if (!helpCache) helpCache = compileAllowed([...HELP_PHRASES, ...EVERYDAY_PHRASES]);
    return helpCache;
  }

  function compileAllowed(phrases) {
    return compileWords((phrases || []).map(p => parseWord(p).text));
  }

  function insideAllowed(mask, start, end) {
    for (let x = start; x < end; x++) if (!mask[x]) return false;
    return true;
  }

  function allowedMask(chars, allowedCompiled, o, endIsBoundary) {
    if (!allowedCompiled || !allowedCompiled.length) return null;
    const mask = new Uint8Array(chars.length);
    let any = false;
    for (const kw of allowedCompiled) {
      let from = 0;
      for (;;) {
        const hit = matchOne(chars, kw, o, endIsBoundary, from);
        if (!hit) break;
        mask.fill(1, hit.start, hit.end);
        any = true;
        from = hit.start + 1;
      }
    }
    return any ? mask : null;
  }

  // While typing, "porn" on the way to the allowed "porn addiction" shouldn't close the tab.
  // After a pause, it only waits if the next word has actually been started ("porn ad").
  function startsAllowedPhrase(chars, start, end, allowedCompiled, paused) {
    if (paused && !chars.slice(end).some(isWordChar)) return false;
    const typed = chars.slice(start).filter(isWordChar).join('');
    return allowedCompiled.some(kw => {
      const full = kw.letters.join('');
      return full.startsWith(typed);
    });
  }

  // ---------------------------------------------------------------------------
  // Words broken into pieces on purpose. Spacing and misspelling normally can't
  // combine (or "it jobs" would read as "tit job"), but some spacing is never how
  // anyone writes a normal search: a lone dot or symbol between words ("as . yhole")
  // or two or more single letters in a row ("a s s y hole"). Those pieces are glued
  // back together, with their neighbours, and checked again with misspellings allowed.
  // ---------------------------------------------------------------------------
  const LONE_SYMBOL = /^[._*?!~^#=]+$/;

  function gluePieces(chars) {
    const tokens = chars.join('').split(/\s+/).filter(Boolean);
    if (tokens.length < 2) return null;
    const isLoose = t => LONE_SYMBOL.test(t) || Array.from(t).length === 1;
    const out = [];
    let changed = false;
    let i = 0;
    while (i < tokens.length) {
      if (!isLoose(tokens[i])) { out.push(tokens[i]); i++; continue; }
      let j = i;
      while (j < tokens.length && isLoose(tokens[j])) j++;
      const run = tokens.slice(i, j);
      if (run.length >= 2 || run.some(t => LONE_SYMBOL.test(t))) {
        // Glue the run to the word before it and the word after it.
        let piece = run.join('');
        if (out.length) piece = out.pop() + piece;
        if (j < tokens.length) { piece += tokens[j]; j++; }
        out.push(piece);
        changed = true;
      } else {
        out.push(...run);
      }
      i = j;
    }
    return changed ? Array.from(out.join(' ')) : null;
  }

  function searchChars(chars, compiled, o, endIsBoundary, allowedCompiled, typing) {
    // Most searches contain no blocked word at all, so look for one first, and only build the
    // allowed-phrase mask (help and everyday lists) when there's a hit it might excuse.
    // The mask can only remove hits, so skipping it when there are none changes nothing.
    if (allowedCompiled && allowedCompiled.length && !searchWith(chars, compiled, o, endIsBoundary, null, null, false)) return null;
    // An allowed phrase counts as soon as it's fully typed.
    const mask = allowedMask(chars, allowedCompiled, o, true);
    return searchWith(chars, compiled, o, endIsBoundary, mask, allowedCompiled, typing);
  }

  // A blocked word's first letter has to be in the search, at the start of a word: only later
  // letters can be misspelled (see matchOne). So any word whose first letter (or a stand-in like
  // 4 for a) starts no word in the search can be skipped without changing the result.
  function wordStartLetters(chars, o) {
    const letters = new Set();
    for (let i = 0; i < chars.length; i++) {
      if (!startsWord(chars, i)) continue;
      const c = chars[i];
      letters.add(c);
      if (o.leet && LEET[c] !== undefined) for (const l of LEET[c]) letters.add(l);
    }
    return letters;
  }

  function searchWith(chars, compiled, o, endIsBoundary, mask, allowedCompiled, typing) {
    const starts = wordStartLetters(chars, o);
    for (const kw of compiled) {
      if (!starts.has(kw.letters[0])) continue;
      let from = 0;
      for (;;) {
        const hit = matchOne(chars, kw, o, endIsBoundary, from, mask);
        if (!hit) break;
        if (typing && allowedCompiled && allowedCompiled.length &&
            startsAllowedPhrase(chars, hit.start, hit.end, allowedCompiled, typing === 'paused')) {
          from = hit.start + 1;
          continue;
        }
        return { word: kw.word, length: kw.letters.length, lastWord: kw.lastWord, chars, start: hit.start, end: hit.end, typos: hit.typos };
      }
    }
    return null;
  }

  /**
   * Looks for any blocked word in `text`.
   * endIsBoundary: whether the end of the text counts as the end of a word. It's false
   * while someone is still typing, so "ass" doesn't fire on the way to "assignment".
   * allowedCompiled: compiled allowed phrases (or null).
   * typing: false for a finished search, 'live' while keys are being pressed, 'paused' after a pause.
   * Returns { word, length, chars, start, end, typos, pieces } or null.
   */
  // ---------- Words written together ----------
  // Pack phrases that were checked against large word lists in eight languages (tests/make_joined.js)
  // also count when glued to other words: "hercurvybunsgym". The checked list is joined.js.
  // Exact letters only, inside one run without spaces, repeated letters allowed. Words people add
  // themselves stay whole-word only, so "ball" never closes "football".
  function joinedKey(text) {
    let out = '';
    for (const ch of normalize(text)) {
      if (!LETTER.test(ch)) continue;
      if (out[out.length - 1] !== ch) out += ch;
    }
    return out;
  }

  // Each run of characters without spaces, as letters (number and symbol stand-ins read as letters,
  // other symbols skipped, repeated letters collapsed), remembering where each letter came from.
  // A 1 or | can stand for i or l, so a run with one is read both ways.
  function joinedRuns(chars, o) {
    const runs = [];
    for (const pick of [0, 1]) {
      let s = '', at = [], twoWays = false;
      const flush = () => { if (s) runs.push({ s, at }); s = ''; at = []; };
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (/\s/.test(ch)) { flush(); continue; }
        let l = LETTER.test(ch) ? ch : '';
        if (!l && o.leet && LEET[ch] !== undefined) {
          if (LEET[ch].length > 1) twoWays = true;
          l = LEET[ch][Math.min(pick, LEET[ch].length - 1)];
        }
        if (!l) continue;
        if (s[s.length - 1] === l) { at[at.length - 1][1] = i + 1; continue; }
        s += l; at.push([i, i + 1]);
      }
      flush();
      if (!twoWays) break;
    }
    return runs;
  }

  function findJoined(chars, compiled, o, allowedCompiled, typing) {
    let runs = null, longest = 0, mask;
    const pairs = new Set();   // letter pairs in the search: a key whose first two letters aren't there can't match
    for (const kw of compiled) {
      if (!kw.joined && !kw.joinedAlt) continue;
      if (!runs) {
        runs = joinedRuns(chars, o);
        for (const r of runs) {
          longest = Math.max(longest, r.s.length);
          for (let i = 0; i + 1 < r.s.length; i++) pairs.add(r.s.substr(i, 2));
        }
      }
      // The phrase glued as written, then in its other checked orders ("gymass").
      for (const key of kw.joinedAlt ? [kw.joined, ...kw.joinedAlt] : [kw.joined]) {
        if (!key || key.length > longest || !pairs.has(key.substr(0, 2))) continue;
        for (const r of runs) {
          for (let at = r.s.indexOf(key); at !== -1; at = r.s.indexOf(key, at + 1)) {
            const start = r.at[at][0], end = r.at[at + key.length - 1][1];
            // While typing, a match at the very end may still be part of a longer word.
            if (typing && end >= chars.length) continue;
            if (mask === undefined) mask = allowedCompiled && allowedCompiled.length ? allowedMask(chars, allowedCompiled, o, true) : null;
            if (mask && insideAllowed(mask, start, end)) continue;
            return { word: kw.word, length: key.length, lastWord: key.length, chars, start, end, typos: 0, joined: true };
          }
        }
      }
    }
    return null;
  }

  // ---------- Words in another order ----------
  // "gym ass" for "ass gym", "kardashian kim pics" for "kim kardashian". A phrase of 2 to 4 words also
  // counts with its words in any order, next to each other, when only filler follows them ("pics", "hd",
  // "video") or nothing. So "girl thick hair" stays open: "hair" isn't filler. Exact words (plural s/es
  // allowed), no misspellings. Tested on 125,678 sentences of books and news, the everyday searches and
  // 40,983 made-up searches like "mom hot chocolate recipe": no extra closes.
  // While typing it waits until a filler word after it is finished; a submitted search counts at once.
  const ORDER_FILLER = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'or', 'is',
    'my', 'your', 'her', 'his', 'their', 'me', 'you', 'i', 'it', 'pics', 'pic', 'photos', 'photo', 'pictures', 'picture',
    'images', 'image', 'video', 'videos', 'vid', 'vids', 'clip', 'clips', 'hd', 'compilation', 'tiktok', 'reel', 'reels',
    'shorts', 'gif', 'gifs', 'live', 'new', 'best', 'top', 'real', 'full']);
  const MAX_ORDER_WORDS = 4;
  const orderTables = new WeakMap();

  /** A phrase's words, normalized and in order ("kim kardashian"), or '' if it isn't 2 to 4 plain words. */
  function phraseWords(text) {
    if (/\d/.test(text)) return '';
    const words = normalize(text).split(/\s+/).map(w => w.replace(/[^\p{L}]/gu, '')).filter(Boolean);
    return words.length >= 2 && words.length <= MAX_ORDER_WORDS ? words.join(' ') : '';
  }

  function permutations(a) {
    if (a.length <= 1) return [a];
    return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
  }

  /** Glued forms of a 2- or 3-word phrase in its other orders ("gymass"). Only those in joined.js are used. */
  function reorderedJoinedKeys(text) {
    const words = phraseWords(text);
    if (!words) return [];
    const parts = words.split(' ');
    if (parts.length > 3) return [];
    return [...new Set(permutations(parts).slice(1).map(p => joinedKey(p.join(' '))))];
  }

  const sortedKey = words => words.slice().sort().join(' ');
  const singulars = w => w.length > 3 && w.endsWith('es') ? [w, w.slice(0, -2), w.slice(0, -1)]
    : w.length > 2 && w.endsWith('s') ? [w, w.slice(0, -1)] : [w];

  function findReordered(chars, compiled, o, allowedCompiled, typing) {
    let table = orderTables.get(compiled);
    if (!table) {
      table = new Map();
      for (const kw of compiled) if (kw.order) {
        const k = sortedKey(kw.order.split(' '));
        if (!table.has(k)) table.set(k, kw);
      }
      orderTables.set(compiled, table);
    }
    if (!table.size) return null;
    // The words of the search and where each one is.
    const words = [];
    let text = '', start = -1;
    for (let i = 0; i <= chars.length; i++) {
      const ch = i < chars.length ? chars[i] : ' ';
      let l = LETTER.test(ch) ? ch : '';
      if (!l && o.leet && LEET[ch] !== undefined && !SPACE.test(ch)) l = LEET[ch][0];
      if (l || APOSTROPHE.test(ch)) {
        if (start < 0) start = i;
        if (l) text += l;
        continue;
      }
      if (start >= 0 && text) words.push({ text, start, end: i });
      text = ''; start = -1;
    }
    if (words.length < 2) return null;
    const finished = words[words.length - 1].end < chars.length;
    let mask;
    for (let n = 2; n <= MAX_ORDER_WORDS; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const rest = words.slice(i + n);
        if (!rest.every(w => ORDER_FILLER.has(w.text))) continue;
        if (typing && (!rest.length || !finished)) continue;
        let options = [[]];
        for (const w of words.slice(i, i + n)) options = options.flatMap(k => singulars(w.text).map(x => [...k, x]));
        for (const k of options) {
          const kw = table.get(sortedKey(k));
          if (!kw || kw.order === k.join(' ')) continue;   // in its own order the normal search handles it
          const s0 = words[i].start, e0 = words[i + n - 1].end;
          if (mask === undefined) mask = allowedCompiled && allowedCompiled.length ? allowedMask(chars, allowedCompiled, o, true) : null;
          if (mask && insideAllowed(mask, s0, e0)) continue;
          return { word: kw.word, length: kw.letters.length, lastWord: kw.letters.length, chars, start: s0, end: e0, typos: 0, reordered: true };
        }
      }
    }
    return null;
  }

  // ---------- Word groups ----------
  // Some searches are only a problem as a combination: a word for a woman, a word about her looks and a
  // slang word for her behind, in any order, with anything between them. Each pair on its own is everyday
  // ("curvy jeans", "booty workout"), and writing out every combination as a phrase would take thousands
  // of entries. A pack holds such a rule as one entry, "&" and its name, so it can be removed like a word,
  // and an update that adds a rule reaches everyone who has the pack. Each group's word has to be there
  // as a whole word (the usual disguises count), in its own place, and outside the rule's everyday
  // phrases ("bum bag"), and none of its "unless" words anywhere in the search. While typing, a rule waits until another word is finished after the last one,
  // like a phrase in another order, because "booty" may still become "booty workout".
  const RULE_PREFIX = '&';
  // Words for adult women only. "+" = repeated letters count too ("baddiee"), never misspellings.
  const WORD_GROUPS = {
    women: ['woman', 'women', 'womens', 'lady', 'ladies', 'wife', 'wives', 'mom', 'moms', 'mum', 'mums', 'girlfriend',
      'gf', 'chick', 'chicks', 'babe', 'babes', 'girl', 'girls', 'gurl', 'gurls', 'female', 'females'],
    looks: ['+baddie', '+baddies', '+curvy', '+thicc', '+thick', '+hot', '+phat', '+juicy'],
    rearSlang: ['+booty', '+bum', '+bums'],
    booty: ['+booty'],
    looksForClothes: ['+baddie', '+baddies', '+thicc', '+curvy'],
    modelWords: ['influencer', 'influencers', 'instagram model', 'insta model', 'ig model', 'fitness model', 'tiktoker',
      'tiktok star', 'instagram star'],
    bum: ['+bum', '+bums'],
    tightClothes: ['tight leggings', 'leggings', 'yoga pants', 'tights', 'spandex', 'gym shorts', 'tight jeans', 'tight dress',
      'bodycon', 'sports bra', 'bikini', 'crop top', 'tight clothes', 'tight outfit', 'booty shorts']
  };
  const BOOTY_EVERYDAY = ['booty workout', 'booty workouts', 'booty exercise', 'booty exercises', 'booty band', 'booty bands',
    'pirate booty', 'pirates booty', 'war booty', 'booty of war'];
  const BUM_EVERYDAY = ['bum bag', 'bum bags', 'beach bum', 'beach bums', 'ski bum', 'ski bums', 'bum around', 'bum knee', 'bum leg'];
  // "Bum" is also the everyday British word for a bottom, a homeless person and a verb ("bum a ride").
  const BUM_PHRASES = [...BUM_EVERYDAY, 'sofa bum', 'surf bum', 'surf bums', 'bums on seats', 'bum a'];
  // Words that mean a search is about babies or exercise: "mom influencer baby bum cream", "nappy rash on her bum".
  const BABY_OR_WORKOUT = ['baby', 'babies', 'babys', 'newborn', 'toddler', 'nappy', 'nappies', 'diaper', 'diapers', 'potty', 'rash',
    'cream', 'creams', 'balm', 'workout', 'workouts', 'exercise', 'exercises'];
  // And health, sitting, cycling, cosmetic surgery and homeless people ("itchy bum at night", "sore bum after cycling").
  const BUM_HEALTH_AND_MORE = [...BABY_OR_WORKOUT, 'pain', 'painful', 'hurt', 'hurts', 'hurting', 'sore', 'itchy', 'itch', 'itching',
    'spots', 'pimples', 'acne', 'boil', 'boils', 'bleeding', 'blood', 'lump', 'doctor', 'gp', 'nhs', 'physio', 'injury', 'pregnant',
    'pregnancy', 'birth', 'sitting', 'sit', 'chair', 'numb', 'cycling', 'bike', 'saddle', 'padded', 'surgery', 'lift', 'implants', 'fat',
    'homeless', 'street', 'cigarette', 'ride', 'lazy'];
  // Tested on 403,271 sentences of books, news, reviews and chat, and 26,690 made-up everyday searches
  // ("hot yoga", "thick tights", "baddie outfits", "booty workout", "bum bag", "back to school").
  // Plain words like back, hips and bottom, and tight clothes on by default, closed too many of those.
  const GROUP_RULES = {
    'looks-rear': {
      short: 'woman + looks + booty or bum',
      label: 'a word for a woman, a word about looks (baddie, curvy, thicc, hot…) and booty or bum, in any order',
      groups: ['women', 'looks', 'rearSlang'], except: [...BOOTY_EVERYDAY, ...BUM_EVERYDAY]
    },
    'woman-booty': {
      short: 'woman + booty',
      label: 'a word for a woman and “booty”, in any order (not “booty workout” or “pirate booty”)',
      groups: ['women', 'booty'], except: BOOTY_EVERYDAY
    },
    'model-bum': {
      short: 'woman + influencer or model + bum',
      label: 'a word for a woman, influencer or Instagram or fitness model, and “bum”, in any order (not about babies or workouts)',
      groups: ['women', 'modelWords', 'bum'], except: BUM_EVERYDAY, unless: BABY_OR_WORKOUT
    },
    'woman-bum': {
      short: 'woman + bum',
      label: 'a word for a woman and “bum”, in any order (not about health, babies, exercise or a homeless person)',
      groups: ['women', 'bum'], except: BUM_PHRASES, unless: BUM_HEALTH_AND_MORE
    },
    'looks-clothes': {
      short: 'woman + baddie, curvy or thicc + tight clothes',
      label: 'a word for a woman, baddie, curvy or thicc, and tight clothes like leggings, in any order',
      groups: ['women', 'looksForClothes', 'tightClothes']
    }
  };

  /** The rule name in a pack entry like "&looks-rear", or '' if it isn't one. */
  function ruleId(text) {
    if (typeof text !== 'string' || !text.startsWith(RULE_PREFIX)) return '';
    const id = text.slice(1).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(GROUP_RULES, id) ? id : '';
  }

  /** What a rule entry is called on the settings page: short for the word list, long for explanations. */
  function ruleLabel(text, long = false) {
    const id = ruleId(parseWord(text).text);
    return id ? (long ? GROUP_RULES[id].label : GROUP_RULES[id].short) : '';
  }

  const ruleCache = new Map();
  function compiledRule(id) {
    let r = ruleCache.get(id);
    if (!r) {
      const def = GROUP_RULES[id];
      r = {
        groups: def.groups.map(g => compileWords(WORD_GROUPS[g] || [])),
        except: def.except && def.except.length ? compileAllowed(def.except) : null,
        unless: def.unless && def.unless.length ? compileWords(def.unless) : null
      };
      ruleCache.set(id, r);
    }
    return r;
  }

  function findRules(chars, compiled, o, endIsBoundary, allowedCompiled, typing) {
    let helpMask;
    for (const kw of compiled) {
      if (!kw.rule || !GROUP_RULES[kw.rule]) continue;
      const r = compiledRule(kw.rule);
      // Quick look first, rarest group first: most searches have no "booty" at all, so the masks
      // below are only built when every group's word is somewhere in the search.
      let all = true;
      for (let g = r.groups.length - 1; g >= 0 && all; g--) all = !!searchWith(chars, r.groups[g], o, endIsBoundary, null, null, false);
      if (!all) continue;
      // A word anywhere in the search that shows it's about something else ("baby", "workout").
      if (r.unless && searchWith(chars, r.unless, o, true, null, null, false)) continue;
      if (helpMask === undefined) helpMask = allowedCompiled && allowedCompiled.length ? allowedMask(chars, allowedCompiled, o, true) : null;
      // Places that can't count: help and everyday phrases, the rule's own everyday phrases, and
      // words already used for another group of this rule.
      const used = new Uint8Array(chars.length);
      if (helpMask) used.set(helpMask);
      const ex = r.except ? allowedMask(chars, r.except, o, true) : null;
      if (ex) for (let x = 0; x < ex.length; x++) used[x] |= ex[x];
      const hits = [];
      for (const g of r.groups) {
        const hit = searchWith(chars, g, o, endIsBoundary, used, allowedCompiled, typing);
        if (!hit) break;
        hits.push(hit);
        used.fill(1, hit.start, hit.end);
      }
      if (hits.length !== r.groups.length) continue;
      const start = Math.min(...hits.map(h => h.start)), end = Math.max(...hits.map(h => h.end));
      // While typing, another word has to be finished after the last one.
      if (typing && !/[\p{L}\p{N}]+[^\p{L}\p{N}]/u.test(chars.slice(end).join(''))) continue;
      return { word: kw.word, rule: kw.rule, label: GROUP_RULES[kw.rule].short, length: 0, lastWord: 0, chars, start, end,
        typos: 0, group: true, reordered: true };
    }
    return null;
  }

  function findBlocked(text, compiled, options, endIsBoundary = true, allowedCompiled = null, typing = false) {
    if (!compiled || !compiled.length) return null;
    const o = Object.assign({}, DEFAULT_OPTIONS, options);
    const chars = Array.from(normalize(text)).slice(0, MAX_CHARS);
    const hit = searchChars(chars, compiled, o, endIsBoundary, allowedCompiled, typing);
    if (hit) return hit;
    const glued = gluePieces(chars);
    if (glued) {
      const gluedHit = searchChars(glued, compiled, o, endIsBoundary, allowedCompiled, typing);
      if (gluedHit) return Object.assign(gluedHit, { pieces: true });
    }
    return findJoined(chars, compiled, o, allowedCompiled, typing) ||
      findReordered(chars, compiled, o, allowedCompiled, typing) ||
      findRules(chars, compiled, o, endIsBoundary, allowedCompiled, typing) ||
      (glued ? findRules(glued, compiled, o, endIsBoundary, allowedCompiled, typing) : null);
  }

  /** Which allowed phrase (if any) appears in `text`. For the settings page. */
  function findAllowed(text, allowedCompiled, options) {
    if (!allowedCompiled || !allowedCompiled.length) return null;
    const o = Object.assign({}, DEFAULT_OPTIONS, options);
    const chars = Array.from(normalize(text)).slice(0, MAX_CHARS);
    for (const kw of allowedCompiled) if (matchOne(chars, kw, o, true)) return kw.word;
    return null;
  }

  // ---------------------------------------------------------------------------
  // Pulling the search out of a link. Only what was searched for is checked,
  // never the rest of the address, so a link like .../provpass.pdf is left alone.
  // ---------------------------------------------------------------------------
  const SEARCH_PARAMS = new Set([
    'q', 'query', 'search', 'search_query', 'searchterm', 'search_term', 'searchtext',
    'keyword', 'keywords', 'term', 's'
  ]);
  const SITE_SEARCH_PARAMS = [
    [/(^|\.)yahoo\.[a-z.]+$/, ['p']],
    [/(^|\.)baidu\.com$/, ['wd', 'word']],
    [/(^|\.)yandex\.[a-z.]+$/, ['text']],
    [/(^|\.)amazon\.[a-z.]+$/, ['k', 'field-keywords']],
    [/(^|\.)ebay\.[a-z.]+$/, ['_nkw']]
  ];
  const PATH_SEARCH_MARKERS = new Set(['search', 'tag', 'tags', 'hashtag', 'hashtags']);

  function safeDecode(value) {
    let out = String(value);
    for (let i = 0; i < 2; i++) {
      if (!/%[0-9a-f]{2}/i.test(out)) break;
      try { out = decodeURIComponent(out); } catch (e) { break; }
    }
    return out;
  }

  function extractSearchTerms(urlString) {
    let url;
    try { url = new URL(urlString); } catch (e) { return []; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return [];

    const host = url.hostname.toLowerCase();
    const names = new Set(SEARCH_PARAMS);
    for (const [pattern, extra] of SITE_SEARCH_PARAMS) {
      if (pattern.test(host)) extra.forEach(p => names.add(p));
    }

    const terms = [];
    const collect = params => {
      for (const [key, value] of params) {
        if (value && names.has(key.toLowerCase())) terms.push(safeDecode(value));
      }
    };
    collect(url.searchParams);
    if (url.hash.length > 1) {
      try { collect(new URLSearchParams(url.hash.slice(1).replace(/^[!/?]+/, ''))); } catch (e) { /* not a query */ }
    }

    const segments = url.pathname.split('/').filter(Boolean);
    for (let i = 0; i < segments.length - 1; i++) {
      if (PATH_SEARCH_MARKERS.has(segments[i].toLowerCase())) terms.push(safeDecode(segments[i + 1]));
    }
    return terms;
  }

  // ---------------------------------------------------------------------------
  // Blocked sites
  // ---------------------------------------------------------------------------
  function cleanSite(input) {
    let s = String(input || '').trim().toLowerCase();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = 'http://' + s;
    try {
      const host = new URL(s).hostname.replace(/^www\./, '').replace(/\.$/, '');
      return host.includes('.') ? host : '';
    } catch (e) {
      return '';
    }
  }

  function blockedSiteFor(urlString, sites) {
    let url;
    try { url = new URL(urlString); } catch (e) { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    for (const site of sites || []) {
      if (site && (host === site || host.endsWith('.' + site))) return site;
    }
    return null;
  }

  /** Returns why a URL should be closed ({kind:'site'|'word', ...}) or null. */
  function checkUrl(urlString, compiled, settings, allowedCompiled = null) {
    const site = blockedSiteFor(urlString, settings.sites);
    if (site) return { kind: 'site', site };
    if (!compiled.length) return null;
    for (const term of extractSearchTerms(urlString)) {
      const hit = findBlocked(term, compiled, settings.options, true, allowedCompiled);
      if (hit) return { kind: 'word', term, hit };
    }
    return null;
  }

  globalThis.Watchword = {
    DEFAULT_OPTIONS,
    PROTECTIVE_OPTIONS,
    normalResultsFor,
    googleWebViewFor,
    isResultsPage,
    hidePicturesOn,
    imageSearchRedirect,
    imagePassActive,
    loadImagePass,
    IMAGE_PASS_MINUTES,
    IMAGE_PASS_WAIT_SECONDS,
    mergeSettings,
    loadSettings,
    NOTE_MAX,
    normalize,
    parseWord,
    typoBudget,
    FUZZY_PREFIX,
    REPEAT_PREFIX,
    MIN_FUZZY_LETTERS,
    compileWord,
    compileWords,
    joinedKey,
    phraseWords,
    reorderedJoinedKeys,
    wordKey,
    findBlocked,
    gluePieces,
    compileAllowed,
    findAllowed,
    helpCompiled,
    HELP_PHRASES,
    LOOSENING_OPTIONS,
    extractSearchTerms,
    cleanSite,
    blockedSiteFor,
    checkUrl,
    RULE_PREFIX,
    WORD_GROUPS,
    GROUP_RULES,
    ruleId,
    ruleLabel,
    clearRuleCache: () => ruleCache.clear()
  };
})();
