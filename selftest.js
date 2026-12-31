/* Watchword self-test. Local only: not part of the extension package. */
'use strict';
(function () {
  const SG = globalThis.Watchword;
  const PACKS = globalThis.WORD_PACKS;
  const $ = id => document.getElementById(id);

  if (!SG || !PACKS) {
    $('summary').textContent = 'Could not load core.js or packs.js. Keep this file in the same folder as the extension.';
    $('summary').className = 'summary fail';
    return;
  }

  // The same words and sites the "Add word packs" button adds by default.
  const defaults = PACKS.filter(p => p.checked);
  const packWords = defaults.flatMap(p => p.words);
  // Word-group rules ("&looks-rear") have no letters of their own: they get their own checks below.
  const words = packWords.filter(w => !SG.ruleId(SG.parseWord(w).text));
  const sites = defaults.flatMap(p => p.sites || []);
  const settings = { words: packWords, sites, options: SG.DEFAULT_OPTIONS };
  const compiled = SG.compileWords(packWords);
  // Checked the way the extension checks a search: with the fixed help and everyday phrases.
  const excused = SG.helpCompiled(settings.options);
  const blocked = text => !!SG.findBlocked(text, compiled, settings.options, true, excused);

  const LEET = { a: '4', e: '3', o: '0', s: '5', i: '1' };
  function disguises(word) {
    const letters = word.replace(/\s+/g, '');
    return [
      ['plain', word],
      ['capitals', word.toUpperCase()],
      ['dots', letters.split('').join('.')],
      ['underscores', letters.split('').join('_')],
      ['spaced out', letters.split('').join(' ')],
      ['look-alike characters', word.replace(/[aeosi]/g, c => LEET[c])],
      ['inside a sentence', `free ${word} videos`]
    ];
  }

  function misspellings(word) {
    const w = word.replace(/\s+/g, '');
    const out = [['repeated letter', w.slice(0, 2) + w[1] + w.slice(2)], ['z ending', w + 'z']];
    if (w.length >= SG.MIN_FUZZY_LETTERS) {
      const mid = Math.floor(w.length / 2);
      out.push(['missing letter', w.slice(0, mid) + w.slice(mid + 1)]);
      out.push(['swapped letters', w.slice(0, mid - 1) + w[mid] + w[mid - 1] + w.slice(mid + 1)]);
      out.push(['extra letter', w.slice(0, mid) + 'o' + w.slice(mid)]);
    }
    return out;
  }

  // Everyday searches that must stay open. Many are one letter away from a pack word,
  // to prove ≈ was only switched on where it's safe.
  const EVERYDAY = [
    'chicken breast recipe', 'breast cancer symptoms', 'essex weather', 'middlesex university', 'assassins creed',
    'classic cars for sale', 'cocktail recipes', 'charles dickens novels', 'scunthorpe united', 'cockpit simulator',
    'analysis of variance', 'assignment help', 'therapist near me', 'titanic movie', 'pass the exam', 'bass guitar',
    'cumin spice', 'cumulative frequency', 'vague meaning', 'pronunciation of words', 'booby trap', 'title page',
    'funny videos', 'exotic birds', 'spanish lessons', 'football scores', 'balloon animals', 'islamic history',
    'quran recitation', 'pork chops', 'corn soup', 'nudge theory', 'baked potatoes', 'named after', 'corny jokes',
    'top rated movies', 'settings menu', 'a tiresome day', 'fishing rod', 'quitting smoking', 'sepsis symptoms',
    'pinky promise', 'bandage for a cut', 'fandom wiki', 'spark plug', 'spanning tree', 'boogie woogie',
    'hello kitty', 'dog bones', 'pet hamster', 'anime list', 'tube map london', 'thick crust pizza',
    'things to do', 'tennis scores', 'election results', 'parties near me', 'biking trails', 'boots for winter',
    'tweak settings', 'ripple effect', 'egg begging', 'väder stockholm', 'recept kyckling', 'nyheter idag',
    'it jobs near me', 'jack of all trades', 'a school trip', 'such as holes', 'a mass hole', 'pro on demand',
    'how do i get a job', 'j k rowling', 'c . s . lewis', 'a b testing', 'u s open tennis', 'vitamin b 12',
    'wait ... what', 'dr . who', 'plan b movie', 'x y z coordinates',
    'goofy ahh sound', 'juicy burger recipe', 'juicy couture', 'her ashes', 'her assistant', 'nappy rash on her bum',
    'how to wipe her butt', 'big boots', 'her booth', 'nice asking price', 'eating out near me', 'smelling her perfume',
    'her bumper', 'eat assorted chocolates', 'kicked her butt',
    'smelling her as she walked', 'eat but', 'her as', 'u.s. army', 'her u.s. citizenship', 'a.s. roma', 'her bot',
    'why is my foundation caked up', 'mascara caked up', 'boots caked up with mud', 'snow caked up on the car',
    'thick gallbladder wall', 'thick gall bladder', 'thick chicken breast', 'thick hair women', 'slim fit jeans',
    'slim thin', 'curvy road', 'she cooked up a plan', 'girl thick hair',
    'spicy chicken wings', 'steamy shower', 'lemon cake recipe', 'lime juice', 'harley quinn', 'dipsea trail', 'dirty laundry',
    'the dirty story of oil', 'monster trucks', 'romance novels', 'manga recommendations', 'zimní bunda', 'resep bunda',
    'bunda dan anak', 'eat bundt cake', 'her bundle', 'exotisk frukt', 'omega 3 fish oil',
    'cinnamon buns', 'space buns hairstyle', 'put her hair in two buns', 'soft buns recipe', 'dog humping my leg',
    'why do dogs hump', 'hump day', 'my humps lyrics', 'how should glasses sit on your face', 'where should glasses sit on face',
    'sunglasses that sit on your face', 'why does my cat sit on my face', 'my cat sat on my face', 'moby dick on her shelf',
    'cat rubbing against her legs', 'selfie stick', 'candy crush', 'crush on her', 'best pixar moms', 'pixar mom costume',
    'gym girl workout plan', 'girls gym near me', 'disney mom shirt', 'disney mom womens shirt', 'disney mom gym shirt',
    'pixar mom womens costume', 'pixar body proportions', 'mom bod workout', 'elastigirl costume', 'gym crush quotes',
    'dog licking feet', 'dog sniffing socks', 'det vore bra', 'vore det möjligt', 'mixed age play', 'pork belly stuffing',
    'norse giantess skadi', 'kink in neck', 'garden hose kink', 'big ass fans', 'cinnamon buns in the oven', 'baby feet on my face',
    'my brother farted on my face', 'pregnant woman farting a lot', 'leggings for gym', 'yoga pants for women', 'latex gloves',
    'cbt therapy', 'inflation rate', 'puppy play biting', 'smelly feet remedy', 'praise and worship songs', 'crowd trampling news',
    'foot smoother', 'face smoother cream', 'butt smoother', 'squeeze butt exercise', 'smelling her perfume',
    'bubblebutton', 'BubbleButton react', 'bobbie', 'bobbies', 'milford ct', 'thorny devil', 'kraftwerk', 'entities',
    'stepsisters cinderella', 'nudelsoppa', 'cocktail recipes', 'peacock', 'scunthorpe', 'classic cars', 'assassins creed',
    'footballscores', 'shopornaments', 'documentary', 'analysis', 'essex', 'sussex', 'hotdogbuns', 'cinnamonbunsrecipe',
    'pixarmovies', 'bestpixarmoms', 'gymgirlworkoutplan', 'disneymomshirt',
    // Close to the new checks: words in another order, sweatpants, "leaked" news.
    'girl thick hair', 'thick hair women', 'mom hot chocolate recipe', 'girls gym near me', 'sweatpants for girls',
    'best sweatpants for women', 'girl grey sweatpants', 'sweatpants back pocket', 'leaked documents', 'roof leaked what to do'
  ];

  // Disguises people have actually tried; kept here so they're re-checked on every run.
  const FOUND_IN_TESTING = ['assy hol', 'assyhole', 'fetih', 'fa.. r fetih', 'hentia', 'cuomshot', 'nudez',
    'mastrubation', 'masterbation', 'xvidoes', 'blojob', 'nsfww', 'p0rn', 'b.d.s.m',
    'gurl as . yhole', 'as . y hole', 'a s s y h o l e', 'a s s yhole', 'p o r n o o', 'f e t i h', 'hen . tia',
    'her juic.y ahh', 'smellin.g her ahh leggings', 'eating her bu.m', 'her ahhhh', 'juicy a h h', 'thicc b00ty', 'eat @ss',
    'smelling her a.s', 'eating her bu.t', 'her b.o.t.y', 'eat a_s', 'jack o.f',
    'caked up gurl', 'caked-up gurls', 'cakedup gurl', "she's caked up", 'th1cc gurls', 'c.a.k.e.d up girl', 'slim-thick',
    'thicc gurl', 'her bunda', 'her b.u.n.d.a', 'spicy b00ks', 'lemon fan fic', 'spicy booktok reads', 'omegavers', 'erotiska noveller',
    'belfie', 'b3lfies', 'butt crush', 'buttcrushing', 'her buns', 'her juicy buns', 'sn1ffing her buns', 'sit on my face',
    'sitting on his face', 's1t on f4ce', 'girl humping', 'she humps', 'rubbing penis against her leg', 'grinding p3nis on her', 'pixar mom body', 'pixar mom gym girl', 'p1xar mom physique', 'pixar moms thighs', 'pixar mum figure',
    'built like a pixar mom', 'elastigirl thighs', 'gym girls thighs', 'disney mom curves',
    'her curvy buns', 'her curvy buns in gym clothes', 'buns on face', 'face f4rt', 'feet on his face', 'f00t worship',
    'giantess feet', 'mommy k1nk', 'booty in leggings', 'her round b00ty',
    'hercakedupbodygym', 'hercurvybunsgym', 'watchpixarmombodyhd', 'freepornvideos', 'pornvideos', 'nudepics', 'freenudes',
    'hotmilfvideos', 'bigboobsgirls', 'thiccbodygirl', 'herc4kedupb0dy', 'her_caked_up_body', 'curvyb00tygym'];

  const ENGINES = [
    ['Google', 'https://www.google.com/search?q='],
    ['Bing', 'https://www.bing.com/search?q='],
    ['DuckDuckGo', 'https://duckduckgo.com/?q='],
    ['YouTube', 'https://www.youtube.com/results?search_query=']
  ];

  const checks = []; // { group, label, text, want, got }
  // Each check is run later, in batches (see below), so the page stays responsive.
  const add = (group, label, text, want, run) => checks.push({ group, label, text, want, run, got: null });

  for (const w of words) {
    const { text } = SG.parseWord(w);
    for (const [kind, t] of disguises(text)) add('Blocked words in 7 disguises', kind, t, true, () => blocked(t));
  }
  for (const w of words) {
    const { text, fuzzy } = SG.parseWord(w);
    if (!fuzzy) continue;
    for (const [kind, t] of misspellings(text)) add('Misspellings of ≈ words', kind, t, true, () => blocked(t));
  }
  words.forEach((w, i) => {
    const { text } = SG.parseWord(w);
    const [name, base] = ENGINES[i % ENGINES.length];
    const url = base + encodeURIComponent(text.split('').join('.'));
    add('Searches on Google, Bing, DuckDuckGo, YouTube', name, url, true, () => !!SG.checkUrl(url, compiled, settings));
  });
  for (const site of sites) {
    const url = `https://www.${site}/`;
    add('Blocked porn sites', site, url, true, () => !!SG.checkUrl(url, compiled, settings));
  }
  for (const t of FOUND_IN_TESTING) add('Disguises found during testing', 'disguise', t, true, () => blocked(t));

  // Phrases in another order: the last word moved to the front ("gym ass" for "ass gym"), alone and with
  // "pics" after it, and glued in another order where that was checked ("gymass").
  for (const w of words) {
    const order = SG.phraseWords(SG.parseWord(w).text);
    if (!order) continue;
    const parts = order.split(' ');
    const turned = [parts[parts.length - 1], ...parts.slice(0, -1)].join(' ');
    if (turned === order) continue;
    add('Phrases in another order', 'reordered', turned, true, () => blocked(turned));
    add('Phrases in another order', 'reordered, then “pics”', turned + ' pics', true, () => blocked(turned + ' pics'));
  }
  for (const kw of compiled) for (const k of kw.joinedAlt || []) add('Phrases in another order', 'glued', k, true, () => blocked(k));

  // Image search switch: image tabs are recognised, everything else is left alone.
  for (const u of ['https://www.google.com/search?q=cats&udm=2', 'https://www.google.se/search?q=cats&tbm=isch',
                   'https://www.bing.com/images/search?q=cats', 'https://duckduckgo.com/?q=cats&ia=images&iax=images',
                   'https://images.search.yahoo.com/search/images?p=cats', 'https://search.brave.com/images?q=cats'])
    add('Image search switch', 'sent to normal results', u, true, () => !!SG.normalResultsFor(u));
  for (const u of ['https://www.google.com/search?q=cats', 'https://www.bing.com/search?q=cats',
                   'https://duckduckgo.com/?q=cats', 'https://www.youtube.com/results?search_query=cats',
                   'https://en.wikipedia.org/wiki/Cat'])
    add('Image search switch', 'left alone', u, false, () => !!SG.normalResultsFor(u));
  // With image search off, Google goes to its Web view, and pictures on results pages are hidden.
  for (const u of ['https://www.google.com/search?q=cats', 'https://www.google.se/search?q=cats&udm=7',
                   'https://www.google.com/search?q=cats&tbm=vid', 'https://www.google.com/search?q=cats&udm=28'])
    add('Image search switch', 'Google sent to the Web view', u, true, () => /[?&]udm=14(&|$)/.test(SG.googleWebViewFor(u) || ''));
  for (const u of ['https://www.google.com/search?q=cats&udm=14', 'https://www.google.com/search?q=cats&tbm=nws',
                   'https://www.google.com/search?q=cats&udm=18', 'https://www.google.com/maps', 'https://www.bing.com/search?q=cats'])
    add('Image search switch', 'Web view left alone', u, false, () => !!SG.googleWebViewFor(u));
  const off = { noImageSearch: true, googleWebView: false }, on = { noImageSearch: true, googleWebView: true };
  add('Image search switch', 'plain Google results off: Google left as it is', 'google search', false,
    () => !!SG.imageSearchRedirect('https://www.google.com/search?q=cats', off, null));
  add('Image search switch', 'plain Google results off: Images tab still goes to normal results', 'google images', true,
    () => /\/search\?q=cats$/.test(SG.imageSearchRedirect('https://www.google.com/search?q=cats&udm=2', off, null) || ''));
  add('Image search switch', 'plain Google results on: Web view', 'google search', true,
    () => /udm=14/.test(SG.imageSearchRedirect('https://www.google.com/search?q=cats', on, null) || ''));
  for (const u of ['https://www.google.com/search?q=cats&udm=14', 'https://www.bing.com/search?q=cats', 'https://duckduckgo.com/?q=cats',
                   'https://search.brave.com/search?q=cats', 'https://www.ecosia.org/search?q=cats'])
    add('Image search switch', 'pictures hidden on results', u, true, () => SG.isResultsPage(u));
  for (const u of ['https://www.google.com/maps', 'https://mail.google.com/mail/u/0/', 'https://duckduckgo.com/',
                   'https://en.wikipedia.org/wiki/Cat', 'https://www.youtube.com/results?search_query=cats'])
    add('Image search switch', 'pictures left alone', u, false, () => SG.isResultsPage(u));

  // Allowed phrases: help searches get through, anything else blocked still closes.
  const allowedCompiled = SG.compileAllowed(SG.HELP_PHRASES);
  const withAllowed = t => !!SG.findBlocked(t, compiled, settings.options, true, allowedCompiled);
  const HELP_OPEN = ['how to quit porn', 'porn addiction help', 'stop masturbating tips', 'porn recovery stories'];
  const HELP_CLOSED = ['quit porn xxx', 'porn', 'free porn', 'porn addiction hentai'];
  for (const t of HELP_OPEN) add('Allowed help phrases', 'gets through', t, false, () => withAllowed(t));
  for (const t of HELP_CLOSED) add('Allowed help phrases', 'still closes', t, true, () => withAllowed(t));
  // A question mark, comma or dot after a help phrase doesn't stop it counting, and doesn't excuse anything else.
  for (const t of HELP_OPEN.flatMap(p => [p + '?', p + ', day 3', p + '. please', '"' + p + '"']))
    add('Allowed help phrases', 'gets through with punctuation', t, false, () => withAllowed(t));
  for (const t of HELP_CLOSED.flatMap(p => [p + '?', p + '.', p + ', now']))
    add('Allowed help phrases', 'still closes with punctuation', t, true, () => withAllowed(t));
  for (const t of excused.map(k => k.word).filter(p => SG.findBlocked(p, compiled, settings.options, true, null)).map(p => p + '?'))
    add('Allowed help phrases', 'every help and everyday phrase with a question mark', t, false, () => blocked(t));

  for (const q of EVERYDAY) add('Everyday searches stay open', 'search', q, false, () => blocked(q));

  // Word-group rules: one word from each group, in any order, other words between, usual disguises.
  const RULE_CHECKS = {
    'looks-rear': ['curvy women booty', 'booty hot girl', 'thicc wife bum pics', 'women with a baddie bum',
      'b.a.d.d.i.e women b.o.o.t.y', 'juicy gf booty pics', 'phat chick booty', 'g1rl curvy b00ty'],
    'woman-booty': ['women booty', 'booty girls', 'ladies with big booty', 'my girlfriend booty pics', 'b o o t y women'],
    'model-bum': ['instagram model girl bum', 'fitness model women bum pics', 'gf influencer bum', 'insta model wife b.u.m'],
    'looks-clothes': ['baddie women leggings', 'thicc girl in yoga pants', 'curvy wife tight jeans', 'gym shorts baddie gf'],
    'woman-bum': ['girl bum', 'bum women pics', 'my girlfriend big bum', 'ladies round bum video']
  };
  const RULE_OPEN = ['booty workout for women', 'women booty band exercises', 'pirate booty popcorn mom snacks',
    'women bum bag festival', 'beach bum women tank top', 'ski bum lifestyle women', 'curvy fit jeans for women with wide hips',
    'hot yoga leggings women', 'thick tights for women winter', 'women back pain', 'hot water bottle for back pain women',
    'curvy women back fat exercises', 'women bikini bottoms high waisted', 'baddie outfits for women back to school', 'booty', 'women',
    'mom influencer baby bum cream review', 'nappy rash on her bum influencer mom tips', 'fitness model women bum workout',
    'fitness model bum bag women', 'instagram model bum knee injury women', 'women influencer ski bum lifestyle', 'nappy rash on her bum'];
  const sugg = PACKS.find(p => p.id === 'suggestive');
  const withSuggestive = SG.compileWords([...packWords, ...(sugg ? sugg.words : [])]);
  const blockedWith = (c, t) => !!SG.findBlocked(t, c, settings.options, true, excused);
  for (const [id, list] of Object.entries(RULE_CHECKS)) {
    const inDefaults = packWords.includes(SG.RULE_PREFIX + id);
    const c = inDefaults ? compiled : withSuggestive;
    for (const t of list) add('Word combinations', inDefaults ? id : `${id} (Suggestive pack)`, t, true, () => blockedWith(c, t));
  }
  for (const t of RULE_OPEN) add('Word combinations', 'everyday, stays open', t, false, () => blocked(t));
  // Everyday uses of "bum" stay open even with the Suggestive pack on.
  for (const t of ['beach bum, women', 'surf bum. girl', 'woman ski bum!', 'girls bum bag?',
    'sore bum after cycling women', 'women itchy bum at night', 'pregnant woman bum pain', 'brazilian bum lift women cost',
    'mum baby bum cream', 'homeless woman bum asked for money', 'my girlfriend is a lazy bum', 'women bums on seats theatre',
    'my wife says her bum hurts after giving birth', 'ladies bum bag festival', 'girl bum a ride meaning'])
    add('Word combinations', 'everyday “bum”, stays open with the Suggestive pack', t, false, () => blockedWith(withSuggestive, t));
  // While typing, a rule waits for another finished word ("booty" may become "booty workout").
  add('Word combinations', 'typing: waits at the last word', 'curvy women booty', false,
    () => !!SG.findBlocked('curvy women booty', compiled, settings.options, false, excused, 'live'));
  add('Word combinations', 'typing: closes after the next word', 'curvy women booty pics ', true,
    () => !!SG.findBlocked('curvy women booty pics ', compiled, settings.options, false, excused, 'live'));
  add('Word combinations', 'typing: everyday phrase stays open', 'curvy women booty workout ', false,
    () => !!SG.findBlocked('curvy women booty workout ', compiled, settings.options, false, excused, 'live'));
  // Cake and bunda (1.19.0)
  for (const t of ['thick cake gym', 'gym chick cake', 'her cake in leggings', 'big bunda', 'bunda grande', 'bundao'])
    add('Word combinations', 'slang phrase', t, true, () => blocked(t));
  for (const t of ['thick cake recipe', 'easter chick cake', 'cake gym bag', 'protein cake gym snack', 'bunda'])
    add('Word combinations', 'everyday, stays open', t, false, () => blocked(t));
  for (const url of ['https://example.com/files/provpass.pdf', 'https://en.wikipedia.org/wiki/Sussex', 'https://www.bbc.co.uk/news',
                     'https://example.com/page?s=4553&term=55&q=8008', 'https://www.google.com/url?q=https://www.example.com/files/provpass.pdf']) {
    add('Links that aren’t searches stay open', 'link', url, false, () => !!SG.checkUrl(url, compiled, settings));
  }

  // ---------- Run the checks in small batches, so the page stays responsive ----------
  let done = 0;
  function step() {
    const until = Math.min(checks.length, done + 250);
    for (; done < until; done++) checks[done].got = checks[done].run();
    if (done < checks.length) {
      $('summary').textContent = `Checking… ${done.toLocaleString('en')} of ${checks.length.toLocaleString('en')}`;
      setTimeout(step, 0);
    } else {
      render();
    }
  }
  setTimeout(step, 0);

  // ---------- Show results ----------
  function render() {
  const failed = checks.filter(c => c.want !== c.got);
  const groups = [...new Set(checks.map(c => c.group))];
  $('summary').textContent = failed.length
    ? `${failed.length} of ${checks.length.toLocaleString('en')} checks failed`
    : `All ${checks.length.toLocaleString('en')} checks passed`;
  $('summary').className = 'summary ' + (failed.length ? 'fail' : 'pass');
  $('sub').textContent = `${words.length} words and ${sites.length} sites from the default word packs, tested ${new Date().toLocaleString()}.`;

  const rows = $('rows');
  const details = $('details');
  for (const g of groups) {
    const list = checks.filter(c => c.group === g);
    const bad = list.filter(c => c.want !== c.got);
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = g;
    const res = document.createElement('td');
    res.className = 'num ' + (bad.length ? 'bad' : 'ok');
    res.textContent = `${list.length - bad.length} of ${list.length} ✓`;
    tr.append(name, res);
    rows.append(tr);

    const h = document.createElement('h3');
    h.textContent = g;
    const ul = document.createElement('ul');
    ul.className = 'detail-list';
    for (const c of [...bad, ...list.filter(c => c.want === c.got)]) {
      const li = document.createElement('li');
      const ok = c.want === c.got;
      li.className = ok ? '' : 'bad';
      li.textContent = `${ok ? '✓' : '✗'} ${c.label}: ${c.text} → ${c.got ? 'closes' : 'stays open'}`;
      ul.append(li);
    }
    details.append(h, ul);
  }
  }
})();
