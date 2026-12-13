// LexiLab: Duolingo-style Learning Path, Mixed Lesson Engine, Word Bank & Match Madness
(function () {
  const M = () => window.Modes;
  const esc = (s) => M().esc(s);
  const shuffle = (arr) => M().shuffle(arr);
  const cleanRuForQuiz = (ru) => M().cleanRuForQuiz(ru);
  const normalizeEn = (s) => M().normalizeEn(s);
  const matchAnswer = (inp, target, fullEn) => M().matchAnswer(inp, target, fullEn);
  const highlightInSentence = (s, t) => M().highlightInSentence(s, t);
  const sharesRuMeaning = (a, b) => M().sharesRuMeaning(a, b);
  const maskHint = (t, lvl) => M().maskHint(t, lvl);
  const buildQuizOptions = (c, all, dir) => M().buildQuizOptions(c, all, dir);
  const formatScoreMeta = (ok, bad, combo) => M().formatScoreMeta(ok, bad, combo);

  const SPEAKER_SVG = '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';

  function playFx(kind, arg) {
    if (window.Fx && typeof window.Fx[kind] === 'function') {
      window.Fx[kind](arg);
    }
  }

  function syncChrome(opts) {
    if (window.App && typeof window.App.updateStudyChrome === 'function') {
      window.App.updateStudyChrome(opts);
    }
  }

  function getDeckTitle(deckId) {
    const d = Store.getAllDecks().find((x) => x.id === deckId);
    return d ? d.short : deckId;
  }

  function shouldIgnoreKey(e) {
    const mb = document.getElementById('modalBackdrop');
    if (mb && !mb.classList.contains('hidden')) return true;
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return true;
    return false;
  }

  function shortRuForTile(ru) {
    const cleaned = cleanRuForQuiz(ru);
    if (cleaned.length <= 34) return cleaned;
    const semi = cleaned.split(';')[0].trim();
    if (semi.length >= 4 && semi.length <= 36) return semi;
    const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      let acc = parts[0];
      for (let i = 1; i < parts.length; i++) {
        if ((acc + ', ' + parts[i]).length <= 34) acc += ', ' + parts[i];
        else break;
      }
      if (acc.length <= 36) return acc;
    }
    return cleaned.slice(0, 32).replace(/[,\s;]+$/, '') + '…';
  }

  // =========================================================================
  // 1. WORD BANK TOKENIZATION & DISTRACTOR BUILDER
  // =========================================================================
  const PREP_CONFUSIONS = {
    in: ['at', 'on', 'into'],
    on: ['in', 'at'],
    at: ['in', 'to', 'on'],
    to: ['for', 'into', 'at'],
    for: ['to', 'with', 'of'],
    with: ['by', 'from'],
    by: ['with', 'through'],
    of: ['from', 'for'],
    from: ['of', 'with'],
    under: ['over', 'in'],
    into: ['in', 'onto'],
    after: ['before', 'during'],
    before: ['after', 'until'],
    through: ['across', 'by']
  };

  function normToken(t) {
    return String(t || '')
      .toLowerCase()
      .replace(/^[.,;:!?'"]+|[.,;:!?'"]+$/g, '')
      .trim();
  }

  function stripTokenEdgePunct(raw) {
    let s = String(raw || '').trim();
    s = s.replace(/[.,;:!?]+$/g, '');
    s = s.replace(/^['"«]+|['"»]+$/g, '');
    s = s.replace(/[.,;:!?]+$/g, '');
    return s.trim();
  }

  function tokenizeExample(sentence) {
    const cleaned = String(sentence || '')
      .replace(/\s+[—–]\s+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return [];

    const rawParts = cleaned.split(' ').filter(Boolean);

    // 1. Merge parenthesized multi-word chunks like (1.2 equiv)
    const parenMerged = [];
    for (let i = 0; i < rawParts.length; i++) {
      let cur = rawParts[i];
      if (cur.startsWith('(') && !cur.includes(')')) {
        let j = i + 1;
        while (j < rawParts.length) {
          cur += ' ' + rawParts[j];
          if (rawParts[j].includes(')')) break;
          j++;
        }
        i = j;
      }
      parenMerged.push(cur);
    }

    // 2. Strip edge punctuation first so unit check handles e.g. "10 mol%." or "−78 °C,"
    const stripped = parenMerged.map(stripTokenEdgePunct).filter(Boolean);

    // 3. Glue natural number + unit pairs: −78 °C, 1 mol%, 99% ee, 4.5 kcal/mol, 1 h
    const tokens = [];
    const numRe = /^[−\-+]?\d+(?:[.,]\d+)?$/;
    for (let i = 0; i < stripped.length; i++) {
      const cur = stripped[i];
      const next = stripped[i + 1] || '';
      const nextLow = next.toLowerCase();
      if (numRe.test(cur) && (next === '°C' || nextLow === 'mol%' || nextLow === 'kcal/mol' || nextLow === 'h')) {
        tokens.push(`${cur} ${next}`);
        i += 1;
        continue;
      }
      if (/^\d+(?:[.,]\d+)?%$/.test(cur) && nextLow === 'ee') {
        tokens.push(`${cur} ${next}`);
        i += 1;
        continue;
      }
      tokens.push(cur);
    }

    return tokens.filter((t) => Boolean(normToken(t)));
  }

  function buildWordBank(card, allCards) {
    const expected = tokenizeExample(card && card.example);
    const distractorCount = expected.length >= 13 ? 2 : 3;
    const usedNorms = new Set(expected.map(normToken));
    const distractors = [];

    const tryAdd = (rawWord) => {
      if (distractors.length >= distractorCount) return false;
      let w = String(rawWord || '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      w = stripTokenEdgePunct(w);
      if (!w || w.includes(' ') || w.includes('/')) return false;
      const n = normToken(w);
      if (!n || usedNorms.has(n)) return false;
      usedNorms.add(n);
      distractors.push(w);
      return true;
    };

    // 1. Single-word curated English distractors for this card (1-2 max)
    const curatedMap = window.VOCAB_EN_DISTRACTORS || {};
    const curated = Array.isArray(curatedMap[card.id]) ? shuffle(curatedMap[card.id]) : [];
    let curatedUsed = 0;
    for (const c of curated) {
      if (curatedUsed >= 2 || distractors.length >= distractorCount) break;
      if (tryAdd(c)) curatedUsed++;
    }

    // 2. Contrastive preposition trap if sentence contains a known preposition
    const expLow = expected.map((t) => normToken(t));
    for (const tok of expLow) {
      if (distractors.length >= distractorCount) break;
      const alts = PREP_CONFUSIONS[tok];
      if (alts) {
        const shuffledAlts = shuffle(alts);
        for (const alt of shuffledAlts) {
          if (tryAdd(alt)) break;
        }
        break;
      }
    }

    // 3. Fill remaining traps from same-deck single words, then all cards
    const sourceCards = Array.isArray(allCards) ? allCards : Store.getAllCards();
    const sameDeck = shuffle(sourceCards.filter((c) => c.id !== card.id && c.deck === card.deck));
    for (const c of sameDeck) {
      if (distractors.length >= distractorCount) break;
      const candidate = (c.cloze || c.en || '').trim();
      if (candidate.length >= 3 && candidate.length <= 10) tryAdd(candidate);
    }
    if (distractors.length < distractorCount) {
      const other = shuffle(sourceCards.filter((c) => c.id !== card.id));
      for (const c of other) {
        if (distractors.length >= distractorCount) break;
        const candidate = (c.cloze || c.en || '').trim();
        if (candidate.length >= 3 && candidate.length <= 10) tryAdd(candidate);
      }
    }

    const rawTiles = [
      ...expected.map((text) => ({ text, isTrap: false })),
      ...distractors.map((text) => ({ text, isTrap: true }))
    ];
    const tiles = shuffle(rawTiles).map((item, idx) => ({
      tileId: idx,
      text: item.text,
      isTrap: item.isTrap
    }));

    return { expected, tiles };
  }

  // =========================================================================
  // 2. LEARNING PATH (6 UNITS x 31 SECTION NODES)
  // =========================================================================
  function buildLearningPath() {
    const decks = Store.getAllDecks();
    const srs = Store.getState().srs || {};
    const now = Date.now();
    const units = [];
    const allNodes = [];
    const crackedNodes = [];
    let goldCount = 0;
    let completedCount = 0;

    for (const deck of decks) {
      const cards = Store.getCardsByDeck(deck.id);
      if (!cards.length) continue;

      const sectionOrder = [];
      const secMap = new Map();
      for (const c of cards) {
        const sec = (c.section || 'Основной раздел').trim();
        if (!secMap.has(sec)) {
          secMap.set(sec, []);
          sectionOrder.push(sec);
        }
        secMap.get(sec).push(c);
      }

      const nodes = [];
      let unitLearned = 0;
      let unitGold = 0;
      let unitDue = 0;

      for (let i = 0; i < sectionOrder.length; i++) {
        const sectionName = sectionOrder[i];
        const secCards = secMap.get(sectionName);
        const nodeId = `${deck.id}::${sectionName}`;
        const studyCards = secCards.filter((c) => !Store.isCardKnown(c.id));
        const dueCards = studyCards.filter((c) => srs[c.id] && srs[c.id].due <= now);
        const learnedCount = secCards.filter((c) => Store.isCardKnown(c.id) || (srs[c.id] && srs[c.id].reps >= 1)).length;
        const masteredCount = secCards.filter((c) => Store.isCardKnown(c.id) || (srs[c.id] && srs[c.id].interval >= 14)).length;
        const progress = Store.getNodeProgress(nodeId);

        const isGold = Boolean(progress.gold);
        const isCompleted = progress.lessons >= 1 || isGold || (secCards.length > 0 && learnedCount === secCards.length);
        const isCracked = isCompleted && dueCards.length >= 1;
        const pct = secCards.length
          ? Math.round((Math.max(learnedCount, isCompleted ? secCards.length * 0.5 : 0) / secCards.length) * 100)
          : 0;

        if (isGold) {
          goldCount++;
          unitGold++;
        }
        if (isCompleted) completedCount++;
        unitLearned += learnedCount;
        unitDue += dueCards.length;

        const node = {
          nodeId,
          deckId: deck.id,
          deckTitle: deck.title,
          deckShort: deck.short,
          accent: deck.accent || '#4255FF',
          sectionName,
          indexInUnit: i,
          cards: secCards,
          total: secCards.length,
          studyCards,
          dueCards,
          learnedCount,
          masteredCount,
          pct: Math.min(100, pct),
          progress,
          isGold,
          isCompleted,
          isCracked,
          isRecommended: false
        };
        if (isCracked) crackedNodes.push(node);
        nodes.push(node);
        allNodes.push(node);
      }

      units.push({
        deck,
        nodes,
        totalCards: cards.length,
        learnedCards: unitLearned,
        dueCards: unitDue,
        goldNodes: unitGold,
        pct: cards.length ? Math.round((unitLearned / cards.length) * 100) : 0
      });
    }

    const recommendedNode = crackedNodes[0] || allNodes.find((n) => !n.isCompleted) || allNodes[0] || null;
    if (recommendedNode) recommendedNode.isRecommended = true;

    return {
      units,
      allNodes,
      recommendedNode,
      crackedNodes,
      goldCount,
      completedCount
    };
  }

  // =========================================================================
  // 3. MIXED LESSON ENGINE (STANDARD / REPAIR / LEGENDARY / MISTAKES)
  // =========================================================================
  const lessonState = {
    active: false,
    mode: 'standard', // 'standard' | 'repair' | 'legendary' | 'mistakes'
    nodeId: null,
    nodeTitle: '',
    deckId: null,
    accent: '#4255FF',
    cards: [],
    steps: [],
    retryQueue: [],
    inRetryPhase: false,
    idx: 0,
    totalBaseSteps: 0,
    correctSteps: 0,
    totalAttempts: 0,
    combo: 0,
    maxCombo: 0,
    hearts: 3,
    failedHearts: false,
    startTime: 0,
    elapsedSec: 0,
    cardErrors: {},
    finished: false,
    summaryData: null,
    // per-step transient UI state
    stepState: null
  };

  function selectLessonCards(opts, pathData) {
    const mode = opts.mode || 'standard';
    const srs = Store.getState().srs || {};
    const now = Date.now();

    if (mode === 'mistakes') {
      const mistakes = Store.getMistakeCards(opts.deckId || 'all');
      return {
        cards: mistakes.slice(0, 6),
        node: null,
        title: 'Работа над ошибками',
        accent: '#E11D48',
        deckId: opts.deckId || 'all'
      };
    }

    const node = (opts.nodeId && pathData.allNodes.find((n) => n.nodeId === opts.nodeId))
      || (opts.deckId && pathData.allNodes.find((n) => n.deckId === opts.deckId && !n.isCompleted))
      || (opts.deckId && pathData.allNodes.find((n) => n.deckId === opts.deckId))
      || pathData.recommendedNode
      || pathData.allNodes[0];

    if (!node) {
      return { cards: [], node: null, title: 'Урок', accent: '#4255FF', deckId: 'all' };
    }

    const pool = node.studyCards.length ? [...node.studyCards] : [...node.cards];
    let picked = [];

    if (mode === 'repair') {
      const due = shuffle(node.dueCards);
      picked = [...due.slice(0, 6)];
      if (picked.length < 4) {
        const pickedIds = new Set(picked.map((c) => c.id));
        const weak = pool
          .filter((c) => !pickedIds.has(c.id))
          .sort((a, b) => ((srs[a.id] && srs[a.id].interval) || 0) - ((srs[b.id] && srs[b.id].interval) || 0));
        picked.push(...weak.slice(0, Math.min(6 - picked.length, weak.length)));
      }
    } else if (mode === 'legendary') {
      const scored = pool.map((c) => {
        const s = srs[c.id];
        let w = Math.random();
        if (s && s.lapses > 0) w += 1.5;
        if (!s) w += 0.6;
        return { c, w };
      }).sort((a, b) => b.w - a.w);
      picked = scored.slice(0, Math.min(6, scored.length)).map((x) => x.c);
    } else {
      // standard: due -> fresh -> lowest interval
      const due = shuffle(pool.filter((c) => srs[c.id] && srs[c.id].due <= now));
      const fresh = shuffle(pool.filter((c) => !srs[c.id]));
      const rest = pool
        .filter((c) => srs[c.id] && srs[c.id].due > now)
        .sort((a, b) => (srs[a.id].interval || 0) - (srs[b.id].interval || 0));
      picked = [...due, ...fresh, ...rest].slice(0, Math.min(6, pool.length));
    }

    return {
      cards: picked,
      node,
      title: node.sectionName,
      accent: node.accent,
      deckId: node.deckId
    };
  }

  function makeStepForCard(kind, card, allCards, extra = {}) {
    if (kind === 'recognize') {
      const dir = extra.dir || 'en-ru';
      const built = buildQuizOptions(card, allCards, dir);
      return {
        stepKey: `rec:${dir}:${card.id}`,
        kind: 'recognize',
        card,
        dir,
        answer: built.answer,
        options: built.options
      };
    }
    if (kind === 'wordbank') {
      const wb = buildWordBank(card, allCards);
      return {
        stepKey: `wb:${card.id}`,
        kind: 'wordbank',
        card,
        wbKind: extra.wbKind || 'listen',
        expected: wb.expected,
        tiles: wb.tiles
      };
    }
    if (kind === 'cloze_type') {
      return {
        stepKey: `clz:${card.id}`,
        kind: 'cloze_type',
        card
      };
    }
    if (kind === 'dictation') {
      return {
        stepKey: `dic:${card.id}`,
        kind: 'dictation',
        card
      };
    }
    return {
      stepKey: `typ:${card.id}`,
      kind: 'type_en',
      card
    };
  }

  function makePairsStep(cards, allCards) {
    const chosen = [...cards];
    const usedIds = new Set(chosen.map((c) => c.id));
    if (chosen.length < 3) {
      const sameDeck = shuffle(allCards.filter((c) => !usedIds.has(c.id) && c.deck === (chosen[0] && chosen[0].deck)));
      for (const c of sameDeck) {
        if (chosen.length >= 4) break;
        if (!chosen.some((x) => sharesRuMeaning(cleanRuForQuiz(x.ru), cleanRuForQuiz(c.ru)))) {
          chosen.push(c);
          usedIds.add(c.id);
        }
      }
    }
    // Filter out overlapping meanings so board has clean distinct pairs
    const boardCards = [];
    for (const c of chosen) {
      if (boardCards.length >= 5) break;
      if (!boardCards.some((x) => sharesRuMeaning(cleanRuForQuiz(x.ru), cleanRuForQuiz(c.ru)))) {
        boardCards.push(c);
      }
    }
    if (boardCards.length < 3) return null;
    return {
      stepKey: `pairs:${boardCards.map((c) => c.id).join(',')}`,
      kind: 'pairs',
      card: boardCards[0],
      cards: boardCards
    };
  }

  function buildLessonSteps(cards, mode, allCards) {
    if (!cards.length) return [];
    const steps = [];
    const n = cards.length;
    const at = (i) => cards[i % n];
    const hasCloze = (c) => Boolean(c && c.example && c.cloze && c.example.toLowerCase().includes(c.cloze.toLowerCase()));
    const hasExample = (c) => Boolean(c && c.example && tokenizeExample(c.example).length >= 3);

    if (mode === 'legendary') {
      const total = n === 1 ? 3 : Math.min(8, Math.max(5, n + 2));
      for (let i = 0; i < total; i++) {
        const c = at(i);
        const mod = i % 3;
        if (mod === 0) steps.push(makeStepForCard('type_en', c, allCards));
        else if (mod === 1) steps.push(makeStepForCard('dictation', c, allCards));
        else steps.push(makeStepForCard(hasCloze(c) ? 'cloze_type' : 'type_en', c, allCards));
      }
      return steps;
    }

    if (mode === 'repair') {
      const recCount = Math.min(2, n);
      for (let i = 0; i < recCount; i++) {
        steps.push(makeStepForCard('recognize', at(i), allCards, { dir: i % 2 === 0 ? 'en-ru' : 'ru-en' }));
      }
      const pairs = makePairsStep(cards, allCards);
      if (pairs) steps.push(pairs);
      const wbCount = Math.min(2, n);
      for (let i = 0; i < wbCount; i++) {
        const c = at(i + 1);
        if (hasExample(c)) {
          steps.push(makeStepForCard('wordbank', c, allCards, { wbKind: i === 0 ? 'listen' : 'context' }));
        }
      }
      const typeCount = Math.min(3, Math.max(2, n));
      for (let i = 0; i < typeCount; i++) {
        const c = at(i + 2);
        const kind = (i % 2 === 0 && hasCloze(c)) ? 'cloze_type' : 'type_en';
        steps.push(makeStepForCard(kind, c, allCards));
      }
      return steps;
    }

    // standard & mistakes: progressive difficulty (~12 steps for 5-6 cards; scales cleanly down for 1-4 cards)
    const recCount = n === 1 ? 2 : Math.min(4, Math.max(2, n - 1));
    for (let i = 0; i < recCount; i++) {
      steps.push(makeStepForCard('recognize', at(i), allCards, { dir: i % 2 === 0 ? 'en-ru' : 'ru-en' }));
    }

    const pairs = makePairsStep(cards, allCards);
    if (pairs) steps.push(pairs);

    const wbCount = n === 1 ? 1 : Math.min(3, n);
    for (let i = 0; i < wbCount; i++) {
      const c = at(i + Math.min(2, n - 1));
      if (hasExample(c)) {
        steps.push(makeStepForCard('wordbank', c, allCards, { wbKind: i % 2 === 0 ? 'listen' : 'context' }));
      }
    }

    const hardCount = n === 1 ? 1 : Math.min(4, Math.max(2, n - 1));
    for (let i = 0; i < hardCount; i++) {
      const c = at(i + Math.max(0, n - hardCount));
      const useCloze = i % 2 === 0 && hasCloze(c);
      steps.push(makeStepForCard(useCloze ? 'cloze_type' : 'type_en', c, allCards));
    }

    return steps;
  }

  function initTransientStepState(step) {
    if (!step) return null;
    if (step.kind === 'recognize') {
      return { answered: false, isCorrect: false, picked: '' };
    }
    if (step.kind === 'pairs') {
      return {
        leftOrder: shuffle(step.cards.map((c) => ({ id: c.id, text: c.en }))),
        rightOrder: shuffle(step.cards.map((c) => ({ id: c.id, text: shortRuForTile(c.ru) }))),
        selectedLeft: null,
        selectedRight: null,
        matchedIds: new Set(),
        wrongPair: null,
        mistakes: 0,
        finished: false
      };
    }
    if (step.kind === 'wordbank') {
      return {
        selectedTileIds: [],
        answered: false,
        isCorrect: false,
        showRuHint: false
      };
    }
    return {
      userAnswer: '',
      answered: false,
      isCorrect: false,
      hintLevel: 0
    };
  }

  function startLesson(root, opts = {}) {
    const mode = opts.mode || 'standard';
    const pathData = buildLearningPath();
    const sel = selectLessonCards(opts, pathData);
    const allCards = Store.getAllCards();
    const steps = buildLessonSteps(sel.cards, mode, allCards);

    lessonState.active = true;
    lessonState.mode = mode;
    lessonState.nodeId = sel.node ? sel.node.nodeId : null;
    lessonState.nodeTitle = sel.title;
    lessonState.deckId = sel.deckId;
    lessonState.accent = sel.accent || '#4255FF';
    lessonState.cards = sel.cards;
    lessonState.steps = steps;
    lessonState.retryQueue = [];
    lessonState.inRetryPhase = false;
    lessonState.idx = 0;
    lessonState.totalBaseSteps = steps.length;
    lessonState.correctSteps = 0;
    lessonState.totalAttempts = 0;
    lessonState.combo = 0;
    lessonState.maxCombo = 0;
    lessonState.hearts = 3;
    lessonState.failedHearts = false;
    lessonState.startTime = Date.now();
    lessonState.elapsedSec = 0;
    lessonState.cardErrors = {};
    lessonState.finished = false;
    lessonState.summaryData = null;
    lessonState.stepState = initTransientStepState(steps[0]);

    renderLesson(root);
  }

  function currentLessonStep() {
    if (lessonState.inRetryPhase) return lessonState.retryQueue[0] || null;
    return lessonState.steps[lessonState.idx] || null;
  }

  function finishLesson(root) {
    if (lessonState.finished) return;
    lessonState.finished = true;
    lessonState.elapsedSec = Math.max(1, Math.round((Date.now() - lessonState.startTime) / 1000));

    const mode = lessonState.mode;
    const accuracy = lessonState.totalAttempts
      ? Math.round((lessonState.correctSteps / lessonState.totalAttempts) * 100)
      : 100;

    // Update SM-2 for each target word
    const outcomes = lessonState.cards.map((c) =>
      Store.recordLessonOutcome(c.id, {
        errors: lessonState.cardErrors[c.id] || 0,
        mode
      })
    );

    // XP calculation
    let xp = 20 + Math.min(15, lessonState.maxCombo * 2) + (accuracy === 100 ? 10 : 0);
    if (mode === 'legendary') xp *= 2;
    else if (mode === 'repair') xp += 15;
    else if (mode === 'mistakes') xp += 10;

    Store.addXp(xp, { lessonDone: true });
    if (lessonState.nodeId) {
      Store.markNodeLessonDone(lessonState.nodeId, {
        gold: mode === 'legendary',
        repaired: mode === 'repair'
      });
    }

    if (mode === 'repair') playFx('crackFix');
    else playFx('complete', mode === 'legendary' || accuracy === 100);

    lessonState.summaryData = { xp, accuracy, outcomes };
    renderLesson(root);
  }

  function advanceLessonStep(root) {
    if (window.App && typeof window.App.hideCheckDrawer === 'function') App.hideCheckDrawer();

    if (lessonState.failedHearts) {
      lessonState.finished = true;
      lessonState.elapsedSec = Math.max(1, Math.round((Date.now() - lessonState.startTime) / 1000));
      renderLesson(root);
      return;
    }

    if (lessonState.inRetryPhase) {
      const current = lessonState.retryQueue.shift();
      if (current && current._failedLastTry) {
        current._failedLastTry = false;
        lessonState.retryQueue.push(current);
      }
      if (!lessonState.retryQueue.length) {
        finishLesson(root);
        return;
      }
      lessonState.stepState = initTransientStepState(lessonState.retryQueue[0]);
      renderLesson(root);
      return;
    }

    lessonState.idx += 1;
    if (lessonState.idx >= lessonState.steps.length) {
      if (lessonState.retryQueue.length > 0) {
        lessonState.inRetryPhase = true;
        lessonState.stepState = initTransientStepState(lessonState.retryQueue[0]);
        renderLesson(root);
        return;
      }
      finishLesson(root);
      return;
    }

    lessonState.stepState = initTransientStepState(lessonState.steps[lessonState.idx]);
    renderLesson(root);
  }

  function renderHeartsMeta(hearts) {
    const arr = [];
    for (let i = 0; i < 3; i++) {
      arr.push(`<span class="heart-ico ${i < hearts ? 'alive' : 'lost'}">${i < hearts ? '❤️' : '🤍'}</span>`);
    }
    return arr.join('');
  }

  function formatDurationMMSS(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = String(s % 60).padStart(2, '0');
    return `${m}:${rem}`;
  }

  function renderLesson(root) {
    M().setCleanup('lesson', () => {
      Speech.stop();
      if (window.App && typeof window.App.hideCheckDrawer === 'function') App.hideCheckDrawer();
      window.onkeydown = null;
    });

    if (!lessonState.active) {
      startLesson(root, { mode: 'standard' });
      return;
    }

    if (!lessonState.cards.length || !lessonState.steps.length) {
      syncChrome({ progressPct: 100, metaText: 'Готово', modeTitle: lessonState.nodeTitle, comboCount: 0 });
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <span class="badge success" style="margin-bottom:10px;">Чисто!</span>
          <h2 style="margin:0 0 8px;">${lessonState.mode === 'mistakes' ? 'Ошибок к исправлению пока нет' : 'Нет слов для урока'}</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">Отлично! Можно выбрать следующий узел на пути обучения.</p>
          <button class="btn primary" id="lsBackHome">На главную</button>
        </div>
      `;
      root.querySelector('#lsBackHome')?.addEventListener('click', () => App.navigate('home'));
      return;
    }

    // Legendary hearts-out screen
    if (lessonState.finished && lessonState.failedHearts) {
      syncChrome({ progressPct: 100, metaHtml: renderHeartsMeta(0), modeTitle: 'Легендарный вызов', comboCount: 0 });
      root.innerHTML = `
        <div class="quiz-card lesson-summary is-fail">
          <div class="summary-trophy">💔</div>
          <h2>Сердца закончились</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">В Легендарном вызове допускается не более 2 ошибок. Но слова всё равно ушли в повторение!</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button class="btn primary" id="lsRetryLegendary">Попробовать снова</button>
            <button class="btn subtle" id="lsBackHome">На путь</button>
          </div>
        </div>
      `;
      root.querySelector('#lsRetryLegendary')?.addEventListener('click', () =>
        startLesson(root, { mode: 'legendary', nodeId: lessonState.nodeId })
      );
      root.querySelector('#lsBackHome')?.addEventListener('click', () => App.navigate('home'));
      return;
    }

    // Lesson Summary Screen
    if (lessonState.finished && lessonState.summaryData) {
      const { xp, accuracy, outcomes } = lessonState.summaryData;
      const mode = lessonState.mode;
      const pathAfter = buildLearningPath();
      const curNode = lessonState.nodeId ? pathAfter.allNodes.find((n) => n.nodeId === lessonState.nodeId) : null;
      const canGoLegendary = Boolean(curNode && curNode.isCompleted && !curNode.isGold && mode !== 'legendary');

      let heading = 'Урок пройден!';
      let trophy = '🎉';
      if (mode === 'legendary') { heading = 'Узел стал золотым!'; trophy = '🏆'; }
      else if (mode === 'repair') { heading = 'Узел починен!'; trophy = '🔧'; }
      else if (mode === 'mistakes') { heading = 'Ошибки исправлены!'; trophy = '✨'; }

      syncChrome({
        progressPct: 100,
        metaHtml: `<span class="meta-ok">+${xp} XP</span>`,
        modeTitle: lessonState.nodeTitle,
        comboCount: lessonState.maxCombo
      });

      root.innerHTML = `
        <div class="quiz-card lesson-summary ${mode === 'legendary' ? 'is-gold' : ''}">
          <div class="summary-trophy">${trophy}</div>
          <span class="badge ${mode === 'legendary' ? 'amber' : 'success'}" style="margin-bottom:8px;">${esc(lessonState.nodeTitle)}</span>
          <h2>${heading}</h2>

          <div class="summary-stats-grid">
            <div class="summary-stat xp">
              <strong>+${xp}</strong>
              <small>XP заработано</small>
            </div>
            <div class="summary-stat">
              <strong>${accuracy}%</strong>
              <small>Точность</small>
            </div>
            <div class="summary-stat">
              <strong>${formatDurationMMSS(lessonState.elapsedSec)}</strong>
              <small>Время</small>
            </div>
            <div class="summary-stat">
              <strong>🔥×${lessonState.maxCombo}</strong>
              <small>Макс. комбо</small>
            </div>
          </div>

          <div class="summary-words-head">Обновление интервалов SM-2 (${outcomes.length})</div>
          <div class="summary-words-list">
            ${outcomes.map((out) => {
              const card = lessonState.cards.find((c) => c.id === out.cardId);
              if (!card) return '';
              const prevLbl = out.prevInterval > 0 ? Store.formatInterval(out.prevInterval) : 'Новое';
              const errs = lessonState.cardErrors[card.id] || 0;
              return `
                <div class="summary-word-row">
                  <div class="summary-word-main">
                    <strong>${esc(card.en)}</strong>
                    <small>${esc(shortRuForTile(card.ru))}</small>
                  </div>
                  <div class="summary-word-right">
                    <span class="badge ${errs === 0 ? 'success' : 'amber'}">${esc(prevLbl)} → ${esc(out.label)}</span>
                    <button class="icon-btn sm" data-sumspeak="${esc(card.id)}" title="Озвучить">${SPEAKER_SVG}</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="summary-actions">
            <button class="btn primary lg" id="lsDoneHome">На путь обучения</button>
            ${canGoLegendary ? `<button class="btn gold lg" id="lsGoLegendary">🏆 Легендарный вызов</button>` : ''}
            ${mode !== 'mistakes' && pathAfter.recommendedNode ? `<button class="btn tinted" id="lsNextLesson">Следующий урок →</button>` : ''}
          </div>
        </div>
      `;

      root.querySelectorAll('[data-sumspeak]').forEach((b) => {
        b.addEventListener('click', () => {
          const c = lessonState.cards.find((x) => x.id === b.dataset.sumspeak);
          if (c) Speech.speak(c.en, { cardId: c.id, kind: 'word' });
        });
      });
      root.querySelector('#lsDoneHome')?.addEventListener('click', () => App.navigate('home'));
      root.querySelector('#lsGoLegendary')?.addEventListener('click', () =>
        startLesson(root, { mode: 'legendary', nodeId: curNode.nodeId })
      );
      root.querySelector('#lsNextLesson')?.addEventListener('click', () =>
        startLesson(root, {
          mode: pathAfter.recommendedNode.isCracked ? 'repair' : 'standard',
          nodeId: pathAfter.recommendedNode.nodeId
        })
      );
      return;
    }

    // Active Step
    const step = currentLessonStep();
    if (!step) {
      finishLesson(root);
      return;
    }
    const st = lessonState.stepState;
    const totalNeeded = lessonState.totalBaseSteps + (lessonState.inRetryPhase ? lessonState.retryQueue.length : 0);
    const doneSteps = lessonState.inRetryPhase
      ? lessonState.totalBaseSteps
      : lessonState.idx;
    const progressPct = totalNeeded ? Math.min(98, Math.round((doneSteps / Math.max(1, totalNeeded)) * 100)) : 0;

    if (step.card && window.Speech && typeof Speech.preload === 'function') {
      Speech.preload(step.card);
      if (step.kind === 'wordbank' && typeof Speech.preloadExample === 'function') {
        Speech.preloadExample(step.card);
      }
    }

    const modeBadgeMap = {
      standard: 'Урок',
      repair: '🔧 Ремонт',
      legendary: '🏆 Легендарный',
      mistakes: '🩹 Работа над ошибками'
    };

    const metaHtml = lessonState.mode === 'legendary'
      ? renderHeartsMeta(lessonState.hearts)
      : (lessonState.combo >= 2
          ? `<span class="meta-combo">🔥×${lessonState.combo}</span>`
          : `<span>${Math.min(doneSteps + 1, Math.max(1, totalNeeded))} / ${Math.max(1, totalNeeded)}</span>`);

    syncChrome({
      progressPct,
      metaHtml,
      isCombo: lessonState.mode !== 'legendary' && lessonState.combo >= 2,
      comboCount: lessonState.combo,
      hearts: lessonState.mode === 'legendary' ? lessonState.hearts : null,
      modeTitle: lessonState.nodeTitle
    });

    const retryBanner = lessonState.inRetryPhase
      ? `<div class="retry-phase-pill">🔧 Исправь ошибки · осталось ${lessonState.retryQueue.length}</div>`
      : '';

    const handleStepResult = (isCorrect, card, drawerCfg) => {
      lessonState.totalAttempts += 1;
      if (isCorrect) {
        lessonState.correctSteps += 1;
        lessonState.combo += 1;
        if (lessonState.combo > lessonState.maxCombo) lessonState.maxCombo = lessonState.combo;
        Store.updateBestCombo(lessonState.combo);
        if (lessonState.combo > 0 && lessonState.combo % 5 === 0) {
          playFx('milestone', lessonState.combo);
        } else {
          playFx('ok', lessonState.combo);
        }
      } else {
        lessonState.combo = 0;
        if (card) {
          lessonState.cardErrors[card.id] = (lessonState.cardErrors[card.id] || 0) + 1;
        }
        if (lessonState.mode === 'legendary') {
          lessonState.hearts = Math.max(0, lessonState.hearts - 1);
          playFx('heartLost');
          if (lessonState.hearts <= 0) lessonState.failedHearts = true;
        } else {
          playFx('bad');
          if (lessonState.inRetryPhase) {
            step._failedLastTry = true;
          } else if (!lessonState.retryQueue.some((q) => q.stepKey === step.stepKey)) {
            lessonState.retryQueue.push({
              ...step,
              isRetry: true
            });
          }
        }
      }

      // Refresh chrome immediately for glowing bar / hearts
      const nextMetaHtml = lessonState.mode === 'legendary'
        ? renderHeartsMeta(lessonState.hearts)
        : (lessonState.combo >= 2
            ? `<span class="meta-combo">🔥×${lessonState.combo}</span>`
            : `<span>${Math.min(doneSteps + 1, Math.max(1, totalNeeded))} / ${Math.max(1, totalNeeded)}</span>`);
      syncChrome({
        progressPct,
        metaHtml: nextMetaHtml,
        isCombo: lessonState.mode !== 'legendary' && lessonState.combo >= 2,
        comboCount: lessonState.combo,
        hearts: lessonState.mode === 'legendary' ? lessonState.hearts : null,
        modeTitle: lessonState.nodeTitle
      });

      App.showCheckDrawer({
        ...drawerCfg,
        ok: isCorrect,
        btnText: lessonState.failedHearts ? 'Итоги' : 'Продолжить',
        onContinue: () => advanceLessonStep(root)
      });
    };

    // -----------------------------------------------------------------------
    // STEP RENDERING BY KIND
    // -----------------------------------------------------------------------
    if (step.kind === 'recognize') {
      const card = step.card;
      const isEnRu = step.dir === 'en-ru';
      const expectedAnswer = step.answer;

      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row">
            <div class="card-top-badges">
              <span class="badge primary">${esc(modeBadgeMap[lessonState.mode] || 'Урок')}</span>
              <span class="badge">${esc(isEnRu ? 'Выбери перевод' : 'Выбери слово')}</span>
            </div>
            <span class="badge">${esc(getDeckTitle(card.deck))}</span>
          </div>

          <div class="sprint-prompt">
            ${isEnRu ? `
              <h2 class="fc-word">${esc(card.en)}</h2>
              ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
              <div class="fc-audio-row">
                <button class="btn sm subtle" id="lsRecSpeak">${SPEAKER_SVG} Озвучить</button>
              </div>
            ` : `
              <div style="font-size:12.5px; color:var(--text-soft); margin-bottom:6px;">Как это сказать по-английски?</div>
              <h2 class="fc-word" style="font-size:clamp(21px, 3.2vw, 27px);">${esc(cleanRuForQuiz(card.ru))}</h2>
            `}
          </div>

          <div class="options-grid">
            ${step.options.map((opt, i) => {
              let cls = 'opt-btn';
              if (st.answered) {
                if (opt === expectedAnswer) cls += ' correct';
                else if (opt === st.picked) cls += ' wrong';
              }
              return `<button class="${cls}" data-lsopt="${esc(opt)}" ${st.answered ? 'disabled' : ''}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
        <div class="kbd-hint">Клавиши: <kbd>1</kbd>–<kbd>4</kbd> ответ · <kbd>R</kbd> озвучить · <kbd>Enter</kbd> продолжить</div>
      `;

      if (isEnRu && !st.answered) {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }
      root.querySelector('#lsRecSpeak')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));

      const pickRec = (opt) => {
        if (st.answered) return;
        st.picked = opt;
        st.answered = true;
        st.isCorrect = opt === expectedAnswer;
        renderLesson(root);
        handleStepResult(st.isCorrect, card, {
          title: st.isCorrect ? (lessonState.combo + 1 >= 3 ? `Точно! Серия ×${lessonState.combo + 1}` : 'Верно!') : `Правильный ответ: ${expectedAnswer}`,
          detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}`,
          audioText: card.en,
          audioOpts: { cardId: card.id, kind: 'word' }
        });
      };

      root.querySelectorAll('[data-lsopt]').forEach((b) => b.addEventListener('click', () => pickRec(b.dataset.lsopt)));
      window.onkeydown = (e) => {
        if (shouldIgnoreKey(e)) return;
        if (!st.answered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = step.options[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickRec(opt); }
        } else if (e.key.toLowerCase() === 'r') {
          Speech.speak(card.en, { cardId: card.id, kind: 'word' });
        }
      };
      return;
    }

    if (step.kind === 'pairs') {
      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row" style="margin-bottom:10px;">
            <div class="card-top-badges">
              <span class="badge primary">Собери пары</span>
              <span class="badge">${st.matchedIds.size} / ${step.cards.length}</span>
            </div>
            <small style="color:var(--text-soft);">Нажимай слово и перевод</small>
          </div>
          <div class="match-board">
            <div class="match-col">
              ${st.leftOrder.map((item) => {
                const matched = st.matchedIds.has(item.id);
                const sel = st.selectedLeft === item.id;
                const shake = st.wrongPair && st.wrongPair.l === item.id;
                return `<button class="match-item ${matched ? 'matched' : ''} ${sel ? 'selected' : ''} ${shake ? 'shake' : ''}" data-lspairl="${esc(item.id)}" ${matched ? 'disabled' : ''}>${esc(item.text)}</button>`;
              }).join('')}
            </div>
            <div class="match-col">
              ${st.rightOrder.map((item) => {
                const matched = st.matchedIds.has(item.id);
                const sel = st.selectedRight === item.id;
                const shake = st.wrongPair && st.wrongPair.r === item.id;
                return `<button class="match-item ${matched ? 'matched' : ''} ${sel ? 'selected' : ''} ${shake ? 'shake' : ''}" data-lspairr="${esc(item.id)}" ${matched ? 'disabled' : ''}>${esc(item.text)}</button>`;
              }).join('')}
            </div>
          </div>
        </div>
      `;

      const checkPairMatch = () => {
        if (!st.selectedLeft || !st.selectedRight) return;
        const l = st.selectedLeft;
        const r = st.selectedRight;
        if (l === r) {
          st.matchedIds.add(l);
          st.selectedLeft = null;
          st.selectedRight = null;
          st.wrongPair = null;
          const cardObj = step.cards.find((c) => c.id === l);
          if (cardObj) Speech.speak(cardObj.en, { cardId: cardObj.id, kind: 'word' });
          if (st.matchedIds.size === step.cards.length) {
            st.finished = true;
            renderLesson(root);
            handleStepResult(true, null, {
              title: st.mistakes === 0 ? 'Идеально! Все пары без ошибок' : `Все пары собраны (ошибок: ${st.mistakes})`,
              detailHtml: 'Отличная разминка перед фразами и вводом.'
            });
          } else {
            playFx('ok', lessonState.combo);
            renderLesson(root);
          }
        } else {
          st.mistakes += 1;
          lessonState.cardErrors[l] = (lessonState.cardErrors[l] || 0) + 1;
          lessonState.cardErrors[r] = (lessonState.cardErrors[r] || 0) + 1;
          st.wrongPair = { l, r };
          st.selectedLeft = null;
          st.selectedRight = null;
          playFx('bad');
          renderLesson(root);
          setTimeout(() => {
            if (lessonState.stepState === st) {
              st.wrongPair = null;
              renderLesson(root);
            }
          }, 400);
        }
      };

      root.querySelectorAll('[data-lspairl]').forEach((b) => {
        b.addEventListener('click', () => {
          playFx('tile');
          st.selectedLeft = b.dataset.lspairl;
          st.wrongPair = null;
          if (st.selectedRight) checkPairMatch();
          else renderLesson(root);
        });
      });
      root.querySelectorAll('[data-lspairr]').forEach((b) => {
        b.addEventListener('click', () => {
          playFx('tile');
          st.selectedRight = b.dataset.lspairr;
          st.wrongPair = null;
          if (st.selectedLeft) checkPairMatch();
          else renderLesson(root);
        });
      });
      window.onkeydown = null;
      return;
    }

    if (step.kind === 'wordbank') {
      const card = step.card;
      const isListen = step.wbKind === 'listen';
      const selectedTiles = st.selectedTileIds.map((tid) => step.tiles.find((t) => t.tileId === tid)).filter(Boolean);
      const selectedSet = new Set(st.selectedTileIds);
      const canCheck = !st.answered && selectedTiles.length > 0;

      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row" style="margin-bottom:12px;">
            <div class="card-top-badges">
              <span class="badge primary">Собери фразу</span>
              <span class="badge">${isListen ? 'На слух' : 'По смыслу'}</span>
            </div>
            <span class="badge">${esc(getDeckTitle(card.deck))}</span>
          </div>

          <div class="wb-prompt-box">
            <div class="wb-audio-controls">
              <button class="btn sm tinted" id="lsWbPlay">${SPEAKER_SVG} Прослушать фразу</button>
              <button class="btn sm subtle" id="lsWbSlow">🐢 0.7×</button>
              ${isListen ? `<button class="btn sm subtle" id="lsWbHintBtn">${st.showRuHint ? 'Скрыть перевод' : 'Подсказка RU'}</button>` : ''}
            </div>
            ${(!isListen || st.showRuHint) ? `
              <div class="wb-ru-cue">
                <strong>${esc(card.en)}</strong> — ${esc(cleanRuForQuiz(card.ru))}
              </div>
            ` : `<div class="wb-listen-tip">Послушай предложение и собери его из плиток ниже</div>`}
          </div>

          <div class="wb-answer-zone ${st.answered ? (st.isCorrect ? 'ok' : 'bad') : ''}" id="lsWbZone">
            ${selectedTiles.length
              ? selectedTiles.map((t) => `<button class="wb-tile in-answer" data-wbret="${t.tileId}" ${st.answered ? 'disabled' : ''}>${esc(t.text)}</button>`).join('')
              : '<span class="wb-placeholder">Нажимай на слова ниже, чтобы собрать предложение…</span>'}
          </div>

          <div class="wb-bank" id="lsWbBank">
            ${step.tiles.map((t) => {
              const used = selectedSet.has(t.tileId);
              return `<button class="wb-tile ${used ? 'is-used' : ''}" data-wbpick="${t.tileId}" ${(used || st.answered) ? 'disabled' : ''}>${esc(t.text)}</button>`;
            }).join('')}
          </div>

          ${!st.answered ? `
            <div class="wb-actions-row">
              <button class="btn sm subtle" id="lsWbClear" ${selectedTiles.length ? '' : 'disabled'}>Очистить</button>
              <button class="btn primary" id="lsWbCheck" ${canCheck ? '' : 'disabled'}>Проверить</button>
            </div>
          ` : ''}
        </div>
        <div class="kbd-hint">Клавиши: <kbd>R</kbd> повтор аудио · <kbd>Backspace</kbd> убрать слово · <kbd>Enter</kbd> проверить / продолжить</div>
      `;

      if (isListen && !st.answered && !st._autoPlayed) {
        st._autoPlayed = true;
        Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true });
      }

      root.querySelector('#lsWbPlay')?.addEventListener('click', () =>
        Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true })
      );
      root.querySelector('#lsWbSlow')?.addEventListener('click', () =>
        Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true, rate: 0.7 })
      );
      root.querySelector('#lsWbHintBtn')?.addEventListener('click', () => {
        st.showRuHint = !st.showRuHint;
        renderLesson(root);
      });

      root.querySelectorAll('[data-wbpick]').forEach((b) => {
        b.addEventListener('click', () => {
          if (st.answered) return;
          const tid = Number(b.dataset.wbpick);
          if (!selectedSet.has(tid)) {
            playFx('tile');
            st.selectedTileIds.push(tid);
            renderLesson(root);
          }
        });
      });

      root.querySelectorAll('[data-wbret]').forEach((b) => {
        b.addEventListener('click', () => {
          if (st.answered) return;
          const tid = Number(b.dataset.wbret);
          playFx('tile');
          st.selectedTileIds = st.selectedTileIds.filter((id) => id !== tid);
          renderLesson(root);
        });
      });

      root.querySelector('#lsWbClear')?.addEventListener('click', () => {
        if (st.answered) return;
        st.selectedTileIds = [];
        renderLesson(root);
      });

      const checkWb = () => {
        if (st.answered || !st.selectedTileIds.length) return;
        const userNorm = st.selectedTileIds
          .map((tid) => step.tiles.find((t) => t.tileId === tid))
          .filter(Boolean)
          .map((t) => normToken(t.text));
        const expNorm = step.expected.map(normToken);
        const isOk = userNorm.length === expNorm.length && userNorm.every((v, i) => v === expNorm[i]);

        st.answered = true;
        st.isCorrect = isOk;
        renderLesson(root);
        handleStepResult(isOk, card, {
          title: isOk ? 'Отлично собрано!' : 'Правильный порядок:',
          detailHtml: `<div>${highlightInSentence(card.example, card.cloze || card.en)}</div><div style="margin-top:4px; font-size:13px; opacity:0.88;"><strong>${esc(card.en)}</strong> — ${esc(card.ru)}</div>`,
          audioText: card.example,
          audioOpts: { cardId: card.id, kind: 'example', raw: true }
        });
      };

      root.querySelector('#lsWbCheck')?.addEventListener('click', checkWb);

      window.onkeydown = (e) => {
        if (shouldIgnoreKey(e)) return;
        if (e.key.toLowerCase() === 'r') {
          Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true });
        } else if (!st.answered && e.key === 'Backspace' && st.selectedTileIds.length) {
          e.preventDefault();
          st.selectedTileIds.pop();
          renderLesson(root);
        } else if (!st.answered && e.key === 'Enter' && st.selectedTileIds.length) {
          e.preventDefault();
          checkWb();
        }
      };
      return;
    }

    // Typing / Cloze / Dictation steps
    const card = step.card;
    const isCloze = step.kind === 'cloze_type';
    const isDict = step.kind === 'dictation';
    const isLegendary = lessonState.mode === 'legendary';
    const target = isCloze ? (card.cloze || card.en) : card.en;

    let bodyPromptHtml = '';
    if (isCloze) {
      const blankHtml = st.answered
        ? `<span class="cloze-blank ${st.isCorrect ? 'ok' : 'bad'}">${esc(target)}</span>`
        : `<span class="cloze-blank">${st.hintLevel > 0 ? esc(maskHint(target, st.hintLevel)) : '_______'}</span>`;
      const sentenceHtml = esc(card.example).replace(
        new RegExp(esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        blankHtml
      );
      bodyPromptHtml = `
        <div class="cloze-ru-hint"><span class="badge amber">${esc(cleanRuForQuiz(card.ru))}</span></div>
        <div class="cloze-sentence">${sentenceHtml}</div>
      `;
    } else if (isDict) {
      bodyPromptHtml = `
        <div class="audio-orb-wrap" style="padding:10px 0 14px;">
          <button class="audio-orb" id="lsDicPlay" title="Прослушать">
            <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>
          </button>
          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <button class="btn sm subtle" id="lsDicSlow">🐢 0.7×</button>
            ${card.example ? '<button class="btn sm subtle" id="lsDicCtx">В контексте</button>' : ''}
          </div>
        </div>
      `;
    } else {
      bodyPromptHtml = `
        <div class="sprint-prompt" style="padding-bottom:14px;">
          <div style="font-size:12.5px; color:var(--text-soft); margin-bottom:6px;">Впиши английский эквивалент:</div>
          <h2 class="fc-word" style="font-size:clamp(21px, 3.2vw, 27px);">${esc(cleanRuForQuiz(card.ru))}</h2>
          ${st.hintLevel > 0 ? `<div class="fc-ipa" style="margin-top:8px;">Подсказка: ${esc(maskHint(card.en, st.hintLevel))}</div>` : ''}
        </div>
      `;
    }

    root.innerHTML = `
      ${retryBanner}
      <div class="quiz-card">
        <div class="card-top-row" style="margin-bottom:10px;">
          <div class="card-top-badges">
            <span class="badge primary">${isCloze ? 'Пропуск' : isDict ? 'На слух' : 'Перевод EN'}</span>
            ${isLegendary ? '<span class="badge amber">Без подсказок</span>' : ''}
          </div>
          <span class="badge">${esc(getDeckTitle(card.deck))}</span>
        </div>

        ${bodyPromptHtml}

        <div class="input-row">
          <input class="text-input" id="lsTypeInput" placeholder="Введи по-английски..." value="${esc(st.userAnswer)}" ${st.answered ? 'disabled' : ''} autocomplete="off" autocapitalize="off" spellcheck="false" />
          ${!st.answered ? `
            ${!isLegendary ? '<button class="btn subtle" id="lsHintBtn" type="button">Подсказка</button>' : ''}
            <button class="btn primary" id="lsCheckType" type="button">Проверить</button>
          ` : ''}
        </div>
      </div>
      <div class="kbd-hint">Клавиши: <kbd>Enter</kbd> проверить / продолжить ${isDict ? '· <kbd>R</kbd> повтор' : ''}</div>
    `;

    if (isDict && !st.answered && !st._autoPlayed) {
      st._autoPlayed = true;
      Speech.speak(card.en, { cardId: card.id, kind: 'word' });
    }

    root.querySelector('#lsDicPlay')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));
    root.querySelector('#lsDicSlow')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word', rate: 0.7 }));
    root.querySelector('#lsDicCtx')?.addEventListener('click', () => Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true }));

    const inp = root.querySelector('#lsTypeInput');
    if (inp && !st.answered && window.innerWidth > 760) {
      inp.focus();
    }

    const submitTyped = () => {
      if (st.answered) return;
      const val = inp ? inp.value : st.userAnswer;
      if (!val.trim()) return;
      if (inp) inp.blur();
      st.userAnswer = val;
      st.answered = true;
      st.isCorrect = matchAnswer(val, isCloze ? card.cloze : card.en, card.en);
      renderLesson(root);
      handleStepResult(st.isCorrect, card, {
        title: st.isCorrect ? 'Точное попадание!' : `Правильно: ${target}`,
        detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}`,
        audioText: card.en,
        audioOpts: { cardId: card.id, kind: 'word' }
      });
    };

    root.querySelector('#lsCheckType')?.addEventListener('click', submitTyped);
    root.querySelector('#lsHintBtn')?.addEventListener('click', () => {
      st.userAnswer = inp ? inp.value : st.userAnswer;
      st.hintLevel = Math.min(2, st.hintLevel + 1);
      renderLesson(root);
    });
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitTyped();
      }
    });
    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (isDict && e.key.toLowerCase() === 'r') {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }
    };
  }

  // =========================================================================
  // 4. STANDALONE WORD BANK MODE
  // =========================================================================
  const wbState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    wrong: 0,
    combo: 0,
    built: null,
    wbKind: 'listen',
    selectedTileIds: [],
    answered: false,
    isCorrect: false,
    showRuHint: false
  };

  function pickWbKind(pref) {
    if (pref === 'listen' || pref === 'context') return pref;
    return Math.random() < 0.5 ? 'listen' : 'context';
  }

  function prepareWbCard(card) {
    if (!card) {
      wbState.built = null;
      return;
    }
    wbState.built = buildWordBank(card, Store.getAllCards());
    wbState.wbKind = pickWbKind(Store.getState().prefs.wbMode || 'mixed');
    wbState.selectedTileIds = [];
    wbState.answered = false;
    wbState.isCorrect = false;
    wbState.showRuHint = false;
    wbState._autoPlayed = false;
  }

  function renderWordBankMode(root, deckId, forceReset = false) {
    M().setCleanup('wordbank', () => {
      Speech.stop();
      if (window.App && typeof window.App.hideCheckDrawer === 'function') App.hideCheckDrawer();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    const wbPref = prefs.wbMode || 'mixed';
    const eligible = Store.getStudyCards(deckId).filter((c) => c.example && tokenizeExample(c.example).length >= 3);

    if (forceReset || wbState.deckKey !== deckId || wbState.queue.length === 0) {
      wbState.deckKey = deckId;
      wbState.queue = shuffle(eligible);
      wbState.idx = 0;
      wbState.score = 0;
      wbState.wrong = 0;
      wbState.combo = 0;
      prepareWbCard(wbState.queue[0]);
    }

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Режим фраз</span>
        <div class="segmented" id="wbModeSegPop">
          <button class="seg-btn ${wbPref === 'listen' ? 'active' : ''}" data-wbm="listen">На слух</button>
          <button class="seg-btn ${wbPref === 'context' ? 'active' : ''}" data-wbm="context">По смыслу</button>
          <button class="seg-btn ${wbPref === 'mixed' ? 'active' : ''}" data-wbm="mixed">Микс</button>
        </div>
      </div>
    `;
    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#wbModeSegPop .seg-btn').forEach((b) => {
        b.addEventListener('click', () => {
          Store.setPref('wbMode', b.dataset.wbm);
          if (!wbState.answered && wbState.queue[wbState.idx]) {
            wbState.wbKind = pickWbKind(b.dataset.wbm);
            wbState._autoPlayed = false;
          }
          renderWordBankMode(root, deckId, false);
        });
      });
    };

    const card = wbState.queue[wbState.idx];
    const total = wbState.queue.length;
    const pct = card && total ? Math.round((wbState.idx / total) * 100) : 100;

    syncChrome({
      progressPct: pct,
      metaHtml: formatScoreMeta(wbState.score, wbState.wrong, wbState.combo),
      isCombo: wbState.combo >= 2,
      comboCount: wbState.combo,
      settingsHtml,
      bindSettings
    });

    if (!card) {
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <span class="badge ${total ? 'success' : 'known'}" style="margin-bottom:10px;">${total ? 'Раунд пройден' : 'Нет фраз'}</span>
          <h2 style="margin:0 0 8px;">${total ? 'Конструктор фраз завершён!' : 'В этой выборке нет примеров'}</h2>
          ${total ? `<p style="color:var(--text-muted); margin:0 0 20px;">Верно собрано: <strong>${wbState.score} из ${total}</strong></p>` : ''}
          <button class="btn primary" id="wbRestart">Новый раунд</button>
        </div>
      `;
      root.querySelector('#wbRestart')?.addEventListener('click', () => renderWordBankMode(root, deckId, true));
      return;
    }

    if (!wbState.built) prepareWbCard(card);
    if (typeof Speech.preloadExample === 'function') Speech.preloadExample(card);

    const { expected, tiles } = wbState.built;
    const isListen = wbState.wbKind === 'listen';
    const selectedSet = new Set(wbState.selectedTileIds);
    const selectedTiles = wbState.selectedTileIds.map((tid) => tiles.find((t) => t.tileId === tid)).filter(Boolean);

    root.innerHTML = `
      <div class="study-inline-bar">
        <div class="segmented" id="wbModeSeg">
          <button class="seg-btn ${wbPref === 'listen' ? 'active' : ''}" data-wbm="listen">На слух</button>
          <button class="seg-btn ${wbPref === 'context' ? 'active' : ''}" data-wbm="context">По смыслу</button>
          <button class="seg-btn ${wbPref === 'mixed' ? 'active' : ''}" data-wbm="mixed">Микс</button>
        </div>
        <span class="badge">${wbState.idx + 1} / ${total}</span>
      </div>

      <div class="quiz-card">
        <div class="card-top-row" style="margin-bottom:12px;">
          <div class="card-top-badges">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
            <span class="badge">${isListen ? 'На слух' : 'По смыслу'}</span>
          </div>
          <button class="btn sm known-btn" id="wbKnownBtn" title="Отметить как знакомое">${CHECK_SVG} Знаю</button>
        </div>

        <div class="wb-prompt-box">
          <div class="wb-audio-controls">
            <button class="btn sm tinted" id="wbPlay">${SPEAKER_SVG} Прослушать фразу</button>
            <button class="btn sm subtle" id="wbSlow">🐢 0.7×</button>
            ${isListen ? `<button class="btn sm subtle" id="wbHintBtn">${wbState.showRuHint ? 'Скрыть перевод' : 'Подсказка RU'}</button>` : ''}
          </div>
          ${(!isListen || wbState.showRuHint) ? `
            <div class="wb-ru-cue">
              <strong>${esc(card.en)}</strong> — ${esc(cleanRuForQuiz(card.ru))}
            </div>
          ` : `<div class="wb-listen-tip">Послушай фразу и собери её из плиток (есть лишние слова)</div>`}
        </div>

        <div class="wb-answer-zone ${wbState.answered ? (wbState.isCorrect ? 'ok' : 'bad') : ''}">
          ${selectedTiles.length
            ? selectedTiles.map((t) => `<button class="wb-tile in-answer" data-wbret="${t.tileId}" ${wbState.answered ? 'disabled' : ''}>${esc(t.text)}</button>`).join('')
            : '<span class="wb-placeholder">Нажимай на слова ниже, чтобы собрать фразу…</span>'}
        </div>

        <div class="wb-bank">
          ${tiles.map((t) => {
            const used = selectedSet.has(t.tileId);
            return `<button class="wb-tile ${used ? 'is-used' : ''}" data-wbpick="${t.tileId}" ${(used || wbState.answered) ? 'disabled' : ''}>${esc(t.text)}</button>`;
          }).join('')}
        </div>

        ${!wbState.answered ? `
          <div class="wb-actions-row">
            <button class="btn sm subtle" id="wbClear" ${selectedTiles.length ? '' : 'disabled'}>Очистить</button>
            <button class="btn primary" id="wbCheck" ${selectedTiles.length ? '' : 'disabled'}>Проверить</button>
          </div>
        ` : ''}
      </div>
      <div class="kbd-hint">Клавиши: <kbd>R</kbd> повтор · <kbd>Backspace</kbd> убрать слово · <kbd>Enter</kbd> проверить / дальше</div>
    `;

    if (isListen && !wbState.answered && !wbState._autoPlayed) {
      wbState._autoPlayed = true;
      Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true });
    }

    root.querySelectorAll('#wbModeSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        Store.setPref('wbMode', b.dataset.wbm);
        if (!wbState.answered) {
          wbState.wbKind = pickWbKind(b.dataset.wbm);
          wbState._autoPlayed = false;
        }
        renderWordBankMode(root, deckId, false);
      });
    });

    root.querySelector('#wbPlay')?.addEventListener('click', () =>
      Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true })
    );
    root.querySelector('#wbSlow')?.addEventListener('click', () =>
      Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true, rate: 0.7 })
    );
    root.querySelector('#wbHintBtn')?.addEventListener('click', () => {
      wbState.showRuHint = !wbState.showRuHint;
      renderWordBankMode(root, deckId, false);
    });

    root.querySelectorAll('[data-wbpick]').forEach((b) => {
      b.addEventListener('click', () => {
        if (wbState.answered) return;
        const tid = Number(b.dataset.wbpick);
        if (!selectedSet.has(tid)) {
          playFx('tile');
          wbState.selectedTileIds.push(tid);
          renderWordBankMode(root, deckId, false);
        }
      });
    });

    root.querySelectorAll('[data-wbret]').forEach((b) => {
      b.addEventListener('click', () => {
        if (wbState.answered) return;
        const tid = Number(b.dataset.wbret);
        playFx('tile');
        wbState.selectedTileIds = wbState.selectedTileIds.filter((id) => id !== tid);
        renderWordBankMode(root, deckId, false);
      });
    });

    root.querySelector('#wbClear')?.addEventListener('click', () => {
      if (wbState.answered) return;
      wbState.selectedTileIds = [];
      renderWordBankMode(root, deckId, false);
    });

    const nextWb = () => {
      App.hideCheckDrawer();
      wbState.idx += 1;
      prepareWbCard(wbState.queue[wbState.idx]);
      renderWordBankMode(root, deckId, false);
    };

    const checkWb = () => {
      if (wbState.answered || !wbState.selectedTileIds.length) return;
      const userNorm = wbState.selectedTileIds
        .map((tid) => tiles.find((t) => t.tileId === tid))
        .filter(Boolean)
        .map((t) => normToken(t.text));
      const expNorm = expected.map(normToken);
      const isOk = userNorm.length === expNorm.length && userNorm.every((v, i) => v === expNorm[i]);

      wbState.answered = true;
      wbState.isCorrect = isOk;
      if (isOk) {
        wbState.score += 1;
        wbState.combo += 1;
        Store.updateBestCombo(wbState.combo);
        Store.recordActivity(true);
        if (wbState.combo > 0 && wbState.combo % 5 === 0) playFx('milestone', wbState.combo);
        else playFx('ok', wbState.combo);
      } else {
        wbState.wrong += 1;
        wbState.combo = 0;
        playFx('bad');
        Store.rateCard(card.id, 1);
      }

      renderWordBankMode(root, deckId, false);
      App.showCheckDrawer({
        ok: isOk,
        title: isOk ? (wbState.combo >= 3 ? `Верно! Серия ×${wbState.combo}` : 'Отлично собрано!') : 'Эталонный вариант:',
        detailHtml: `<div>${highlightInSentence(card.example, card.cloze || card.en)}</div><div style="margin-top:4px; font-size:13px; opacity:0.88;"><strong>${esc(card.en)}</strong> — ${esc(card.ru)}</div>`,
        audioText: card.example,
        audioOpts: { cardId: card.id, kind: 'example', raw: true },
        onContinue: nextWb
      });
    };

    root.querySelector('#wbCheck')?.addEventListener('click', checkWb);

    root.querySelector('#wbKnownBtn')?.addEventListener('click', () => {
      App.hideCheckDrawer();
      playFx('ok', wbState.combo);
      const idxBefore = wbState.idx;
      App.markKnownWithUndo(
        card,
        () => {
          wbState.queue.splice(idxBefore, 1);
          prepareWbCard(wbState.queue[wbState.idx]);
          renderWordBankMode(root, deckId, false);
        },
        () => {
          if (wbState.deckKey === deckId) {
            if (!wbState.queue.some((c) => c.id === card.id)) {
              wbState.queue.splice(Math.min(idxBefore, wbState.queue.length), 0, card);
            }
            wbState.idx = Math.min(idxBefore, Math.max(0, wbState.queue.length - 1));
            prepareWbCard(wbState.queue[wbState.idx]);
          }
          App.refreshCurrentView(false);
        }
      );
    });

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (e.key.toLowerCase() === 'r') {
        Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true });
      } else if (!wbState.answered && e.key === 'Backspace' && wbState.selectedTileIds.length) {
        e.preventDefault();
        wbState.selectedTileIds.pop();
        renderWordBankMode(root, deckId, false);
      } else if (!wbState.answered && e.key === 'Enter' && wbState.selectedTileIds.length) {
        e.preventDefault();
        checkWb();
      }
    };
  }

  // =========================================================================
  // 5. MATCH MADNESS (60s BLITZ WITH REFILLING 5 SLOTS & COMBO MULTIPLIER)
  // =========================================================================
  const mmState = {
    deckKey: '',
    pool: [],
    poolIdx: 0,
    leftSlots: [null, null, null, null, null],  // { id, text, fresh }
    rightSlots: [null, null, null, null, null], // { id, text, fresh }
    selectedSide: null, // 'L' | 'R'
    selectedSlot: -1,
    wrongPair: null,    // { lIdx, rIdx }
    matchedFlash: null, // Set of ids currently fading out
    timeLeft: 60.0,
    running: false,
    started: false,
    finished: false,
    timerId: null,
    refillTimer: null,
    wrongTimer: null,
    score: 0,
    pairsMatched: 0,
    mistakes: 0,
    combo: 0,
    maxCombo: 0,
    missedCards: [],
    xpAwarded: 0,
    isNewRecord: false
  };

  function clearMatchTimers() {
    if (mmState.timerId) { clearInterval(mmState.timerId); mmState.timerId = null; }
    if (mmState.refillTimer) { clearTimeout(mmState.refillTimer); mmState.refillTimer = null; }
    if (mmState.wrongTimer) { clearTimeout(mmState.wrongTimer); mmState.wrongTimer = null; }
  }

  function getMatchMultiplier(combo) {
    if (combo >= 15) return 4;
    if (combo >= 10) return 3;
    if (combo >= 5) return 2;
    return 1;
  }

  function nextDistinctCardForSlots(activeIds, activeRus) {
    if (!mmState.pool.length) return null;
    for (let tries = 0; tries < mmState.pool.length; tries++) {
      if (mmState.poolIdx >= mmState.pool.length) {
        mmState.pool = shuffle(mmState.pool);
        mmState.poolIdx = 0;
      }
      const cand = mmState.pool[mmState.poolIdx++];
      if (!cand || activeIds.has(cand.id)) continue;
      const ru = cleanRuForQuiz(cand.ru);
      if (activeRus.some((r) => sharesRuMeaning(r, ru))) continue;
      return cand;
    }
    return null;
  }

  function fillMatchSlots(countWanted) {
    const emptyL = [];
    const emptyR = [];
    const activeIds = new Set();
    const activeRus = [];

    for (let i = 0; i < 5; i++) {
      const l = mmState.leftSlots[i];
      if (l) {
        activeIds.add(l.id);
        activeRus.push(l.ruFull);
      } else {
        emptyL.push(i);
      }
      if (!mmState.rightSlots[i]) emptyR.push(i);
    }

    const n = Math.min(countWanted, emptyL.length, emptyR.length);
    if (n <= 0) return false;

    const newCards = [];
    for (let k = 0; k < n; k++) {
      const c = nextDistinctCardForSlots(activeIds, activeRus);
      if (!c) break;
      activeIds.add(c.id);
      activeRus.push(cleanRuForQuiz(c.ru));
      newCards.push(c);
    }
    if (!newCards.length) return false;

    const lOrder = shuffle(emptyL).slice(0, newCards.length);
    const rOrder = shuffle(emptyR).slice(0, newCards.length);
    const rCards = shuffle(newCards);

    for (let i = 0; i < newCards.length; i++) {
      const lc = newCards[i];
      mmState.leftSlots[lOrder[i]] = {
        id: lc.id,
        text: lc.en,
        ruFull: cleanRuForQuiz(lc.ru),
        fresh: true
      };
      const rc = rCards[i];
      mmState.rightSlots[rOrder[i]] = {
        id: rc.id,
        text: shortRuForTile(rc.ru),
        ruFull: cleanRuForQuiz(rc.ru),
        fresh: true
      };
    }
    return true;
  }

  function initMatchMadness(deckId) {
    clearMatchTimers();
    let pool = Store.getStudyCards(deckId);
    if (pool.length < 5) pool = Store.getCardsByDeck(deckId);
    if (pool.length < 5) pool = Store.getAllCards();

    mmState.deckKey = deckId;
    mmState.pool = shuffle(pool);
    mmState.poolIdx = 0;
    mmState.leftSlots = [null, null, null, null, null];
    mmState.rightSlots = [null, null, null, null, null];
    mmState.selectedSide = null;
    mmState.selectedSlot = -1;
    mmState.wrongPair = null;
    mmState.matchedFlash = new Set();
    mmState.timeLeft = 60.0;
    mmState.running = false;
    mmState.started = false;
    mmState.finished = false;
    mmState.score = 0;
    mmState.pairsMatched = 0;
    mmState.mistakes = 0;
    mmState.combo = 0;
    mmState.maxCombo = 0;
    mmState.missedCards = [];
    mmState.xpAwarded = 0;
    mmState.isNewRecord = false;

    fillMatchSlots(5);
  }

  function finishMatchMadness(root, deckId) {
    if (mmState.finished) return;
    clearMatchTimers();
    mmState.running = false;
    mmState.finished = true;

    const xp = Math.max(5, Math.round(mmState.pairsMatched * 1.5 + mmState.score / 40));
    mmState.xpAwarded = xp;
    if (mmState.pairsMatched > 0) {
      Store.recordActivity(true);
      Store.addXp(xp);
    }
    mmState.isNewRecord = Store.updateBestMatchScore(mmState.score);
    playFx('complete', mmState.isNewRecord);
    renderMatchMadness(root, deckId, false);
  }

  function startMatchClock(root, deckId) {
    if (mmState.running || mmState.finished) return;
    mmState.running = true;
    mmState.started = true;
    mmState.timerId = setInterval(() => {
      mmState.timeLeft = Math.max(0, Number((mmState.timeLeft - 0.1).toFixed(1)));
      const tEl = root.querySelector('#mmTimerVal');
      if (tEl) {
        tEl.textContent = `${mmState.timeLeft.toFixed(1)}s`;
        tEl.classList.toggle('urgent', mmState.timeLeft <= 10);
      }
      const trackPct = Math.round((mmState.timeLeft / 60) * 100);
      const fill = document.getElementById('studyProgressFill');
      if (fill) fill.style.width = `${trackPct}%`;
      if (mmState.timeLeft <= 0) {
        finishMatchMadness(root, deckId);
      }
    }, 100);
  }

  function renderMatchMadness(root, deckId, forceReset = false) {
    M().setCleanup('match', () => {
      clearMatchTimers();
      Speech.stop();
      window.onkeydown = null;
    });

    if (forceReset || mmState.deckKey !== deckId || (!mmState.finished && mmState.leftSlots.every((x) => !x))) {
      initMatchMadness(deckId);
    }

    const mult = getMatchMultiplier(mmState.combo);
    const prefs = Store.getState().prefs;

    const settingsHtml = `
      <label class="pop-switch">
        <span>Озвучивать совпавшие пары</span>
        <input type="checkbox" id="mmSpeakToggle" ${prefs.matchSpeak ? 'checked' : ''} />
      </label>
    `;
    const bindSettings = (popEl) => {
      popEl.querySelector('#mmSpeakToggle')?.addEventListener('change', (e) => {
        Store.setPref('matchSpeak', e.target.checked);
      });
    };

    syncChrome({
      progressPct: mmState.finished ? 100 : Math.round((mmState.timeLeft / 60) * 100),
      metaHtml: formatScoreMeta(mmState.pairsMatched, mmState.mistakes, mmState.combo),
      isCombo: mmState.combo >= 2,
      comboCount: mmState.combo,
      settingsHtml,
      bindSettings
    });

    if (mmState.finished) {
      const totalClicks = mmState.pairsMatched + mmState.mistakes;
      const acc = totalClicks ? Math.round((mmState.pairsMatched / totalClicks) * 100) : 100;
      const best = Store.getState().stats.bestMatchScore || mmState.score;
      const uniqueMissed = [];
      const seenMiss = new Set();
      for (const c of mmState.missedCards) {
        if (!seenMiss.has(c.id)) {
          seenMiss.add(c.id);
          uniqueMissed.push(c);
        }
      }

      root.innerHTML = `
        <div class="quiz-card lesson-summary ${mmState.isNewRecord ? 'is-gold' : ''}">
          <div class="summary-trophy">${mmState.isNewRecord ? '🏆' : '⚡'}</div>
          ${mmState.isNewRecord ? '<span class="badge amber" style="margin-bottom:8px;">Новый рекорд!</span>' : '<span class="badge success" style="margin-bottom:8px;">60 секунд вышли</span>'}
          <h2>Безумие пар завершено!</h2>

          <div class="summary-stats-grid">
            <div class="summary-stat xp">
              <strong>${mmState.score}</strong>
              <small>Очков (рекорд: ${best})</small>
            </div>
            <div class="summary-stat">
              <strong>${mmState.pairsMatched}</strong>
              <small>Собрано пар</small>
            </div>
            <div class="summary-stat">
              <strong>${acc}%</strong>
              <small>Точность</small>
            </div>
            <div class="summary-stat">
              <strong>+${mmState.xpAwarded}</strong>
              <small>XP (комбо ×${mmState.maxCombo})</small>
            </div>
          </div>

          ${uniqueMissed.length ? `
            <div class="summary-words-head">Промахи в раунде (${uniqueMissed.length})</div>
            <div class="summary-words-list">
              ${uniqueMissed.map((c) => `
                <div class="summary-word-row">
                  <div class="summary-word-main">
                    <strong>${esc(c.en)}</strong>
                    <small>${esc(cleanRuForQuiz(c.ru))}</small>
                  </div>
                  <button class="icon-btn sm" data-mmspeak="${esc(c.id)}" title="Озвучить">${SPEAKER_SVG}</button>
                </div>
              `).join('')}
            </div>
          ` : ''}

          <div class="summary-actions">
            <button class="btn primary lg" id="mmPlayAgain">Ещё 60 сек ⚡</button>
            <button class="btn tinted" id="mmGoLesson">Смешанный урок</button>
          </div>
        </div>
      `;

      root.querySelectorAll('[data-mmspeak]').forEach((b) => {
        b.addEventListener('click', () => {
          const c = mmState.pool.find((x) => x.id === b.dataset.mmspeak);
          if (c) Speech.speak(c.en, { cardId: c.id, kind: 'word' });
        });
      });
      root.querySelector('#mmPlayAgain')?.addEventListener('click', () => renderMatchMadness(root, deckId, true));
      root.querySelector('#mmGoLesson')?.addEventListener('click', () => App.navigate('lesson', { deck: deckId }));
      return;
    }

    root.innerHTML = `
      <div class="quiz-card mm-card">
        <div class="mm-hud">
          <div class="mm-timer ${mmState.timeLeft <= 10 ? 'urgent' : ''}" id="mmTimerVal">${mmState.timeLeft.toFixed(1)}s</div>
          <div class="mm-hud-mid">
            <span class="mm-score-pill">⚡ <strong>${mmState.score}</strong></span>
            <span class="mm-mult x${mult}">×${mult}</span>
            <span class="badge">${mmState.pairsMatched} пар</span>
          </div>
          <button class="btn sm subtle" id="mmRestartBtn">Заново</button>
        </div>

        <p class="mm-tip">${mmState.started ? 'Собирай пары как можно быстрее — новые подсыпаются пачками!' : 'Нажми на любую плитку — пойдёт отсчёт 60 секунд'}</p>

        <div class="mm-board">
          <div class="mm-col">
            ${mmState.leftSlots.map((item, idx) => {
              if (!item) return '<div class="mm-slot-empty"></div>';
              const isSel = mmState.selectedSide === 'L' && mmState.selectedSlot === idx;
              const isWrong = mmState.wrongPair && mmState.wrongPair.lIdx === idx;
              const isOut = mmState.matchedFlash && mmState.matchedFlash.has(item.id);
              return `<button class="mm-tile ${isSel ? 'selected' : ''} ${isWrong ? 'mm-wrong' : ''} ${isOut ? 'mm-matched-out' : ''} ${item.fresh ? 'mm-pop-in' : ''}" data-mml="${idx}" ${isOut ? 'disabled' : ''}>${esc(item.text)}</button>`;
            }).join('')}
          </div>
          <div class="mm-col">
            ${mmState.rightSlots.map((item, idx) => {
              if (!item) return '<div class="mm-slot-empty"></div>';
              const isSel = mmState.selectedSide === 'R' && mmState.selectedSlot === idx;
              const isWrong = mmState.wrongPair && mmState.wrongPair.rIdx === idx;
              const isOut = mmState.matchedFlash && mmState.matchedFlash.has(item.id);
              return `<button class="mm-tile ${isSel ? 'selected' : ''} ${isWrong ? 'mm-wrong' : ''} ${isOut ? 'mm-matched-out' : ''} ${item.fresh ? 'mm-pop-in' : ''}" data-mmr="${idx}" ${isOut ? 'disabled' : ''}>${esc(item.text)}</button>`;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    // Clear fresh flag after first render so existing tiles don't replay pop-in animation
    for (let i = 0; i < 5; i++) {
      if (mmState.leftSlots[i]) mmState.leftSlots[i].fresh = false;
      if (mmState.rightSlots[i]) mmState.rightSlots[i].fresh = false;
    }

    const handleSlotTap = (side, slotIdx) => {
      if (mmState.finished) return;
      if (!mmState.started) startMatchClock(root, deckId);

      const item = side === 'L' ? mmState.leftSlots[slotIdx] : mmState.rightSlots[slotIdx];
      if (!item || (mmState.matchedFlash && mmState.matchedFlash.has(item.id))) return;

      if (!mmState.selectedSide || mmState.selectedSide === side) {
        playFx('tile');
        mmState.selectedSide = side;
        mmState.selectedSlot = slotIdx;
        mmState.wrongPair = null;
        renderMatchMadness(root, deckId, false);
        return;
      }

      const lIdx = side === 'L' ? slotIdx : mmState.selectedSlot;
      const rIdx = side === 'R' ? slotIdx : mmState.selectedSlot;
      const lItem = mmState.leftSlots[lIdx];
      const rItem = mmState.rightSlots[rIdx];
      mmState.selectedSide = null;
      mmState.selectedSlot = -1;

      if (!lItem || !rItem) return;

      if (lItem.id === rItem.id) {
        mmState.pairsMatched += 1;
        mmState.combo += 1;
        if (mmState.combo > mmState.maxCombo) mmState.maxCombo = mmState.combo;
        Store.updateBestCombo(mmState.combo);
        const curMult = getMatchMultiplier(mmState.combo);
        mmState.score += 10 * curMult;

        if (mmState.combo > 0 && mmState.combo % 5 === 0) playFx('milestone', mmState.combo);
        else playFx('ok', mmState.combo);

        if (Store.getState().prefs.matchSpeak) {
          Speech.speak(lItem.text, { cardId: lItem.id, kind: 'word' });
        }

        mmState.matchedFlash.add(lItem.id);
        renderMatchMadness(root, deckId, false);

        const matchedId = lItem.id;
        setTimeout(() => {
          if (mmState.finished) return;
          if (mmState.leftSlots[lIdx] && mmState.leftSlots[lIdx].id === matchedId) mmState.leftSlots[lIdx] = null;
          if (mmState.rightSlots[rIdx] && mmState.rightSlots[rIdx].id === matchedId) mmState.rightSlots[rIdx] = null;
          mmState.matchedFlash.delete(matchedId);

          const emptyCount = mmState.leftSlots.filter((x) => !x).length;
          if (emptyCount >= 2) {
            if (mmState.refillTimer) clearTimeout(mmState.refillTimer);
            mmState.refillTimer = setTimeout(() => {
              if (mmState.finished) return;
              const avail = mmState.leftSlots.filter((x) => !x).length;
              if (avail >= 2) fillMatchSlots(avail);
              renderMatchMadness(root, deckId, false);
            }, 220);
          }
          renderMatchMadness(root, deckId, false);
        }, 160);
      } else {
        mmState.mistakes += 1;
        mmState.combo = 0;
        mmState.wrongPair = { lIdx, rIdx };
        const missed = mmState.pool.find((c) => c.id === lItem.id);
        if (missed) mmState.missedCards.push(missed);
        playFx('bad');
        renderMatchMadness(root, deckId, false);
        if (mmState.wrongTimer) clearTimeout(mmState.wrongTimer);
        mmState.wrongTimer = setTimeout(() => {
          mmState.wrongPair = null;
          renderMatchMadness(root, deckId, false);
        }, 360);
      }
    };

    root.querySelector('#mmRestartBtn')?.addEventListener('click', () => renderMatchMadness(root, deckId, true));
    root.querySelectorAll('[data-mml]').forEach((b) => b.addEventListener('click', () => handleSlotTap('L', Number(b.dataset.mml))));
    root.querySelectorAll('[data-mmr]').forEach((b) => b.addEventListener('click', () => handleSlotTap('R', Number(b.dataset.mmr))));
    window.onkeydown = null;
  }

  // =========================================================================
  // 6. LEARNING PATH RENDERER (HOME VIEW)
  // =========================================================================
  let expandedNodeId = null;

  function renderLearningPath(container, pathData) {
    if (!container) return;
    const data = pathData || buildLearningPath();
    const offsets = [0, 36, 54, 36, 0, -36, -54, -36];

    container.innerHTML = `
      <div class="unit-jump-bar" id="unitJumpBar">
        ${data.units.map((u) => {
          const hasCrack = u.nodes.some((n) => n.isCracked);
          return `<button type="button" class="unit-jump-pill" data-jump="${esc(u.deck.id)}" style="--u-acc:${esc(u.deck.accent || '#4255FF')}">
            <span class="unit-jump-dot"></span>
            <span>${esc(u.deck.short)}</span>
            ${hasCrack ? '<em class="unit-jump-crack" title="Есть секции к ремонту">🔧</em>' : ''}
            ${u.goldNodes === u.nodes.length ? '<em>🏆</em>' : ''}
          </button>`;
        }).join('')}
      </div>

      <div class="learning-path">
        ${data.units.map((u) => {
          const acc = u.deck.accent || '#4255FF';
          return `
            <section class="unit-section" id="unit-${esc(u.deck.id)}" style="--unit-accent:${esc(acc)};">
              <div class="unit-banner">
                <div class="unit-banner-left">
                  <div class="unit-banner-icon">${App.getDeckIconSvg(u.deck.icon)}</div>
                  <div class="unit-banner-copy">
                    <div class="unit-banner-eyebrow">${esc(u.deck.source || 'Колода')} · ${u.nodes.length} секц.</div>
                    <h3>${esc(u.deck.title)}</h3>
                    <small>${u.learnedCards}/${u.totalCards} слов${u.goldNodes ? ` · 🏆 ${u.goldNodes}/${u.nodes.length}` : ''}${u.dueCards ? ` · 🔧 ${u.dueCards} к повт.` : ''}</small>
                  </div>
                </div>
                <div class="unit-banner-actions">
                  <button type="button" class="unit-action-btn" data-unitmode="match" data-unitdeck="${esc(u.deck.id)}" title="Безумие пар по колоде">⚡ Пары</button>
                  <button type="button" class="unit-action-btn" data-unitmode="flashcards" data-unitdeck="${esc(u.deck.id)}" title="Карточки колоды">Карточки</button>
                </div>
              </div>

              <div class="path-snake">
                ${u.nodes.map((node, idx) => {
                  const xOff = offsets[idx % offsets.length];
                  const r = 34;
                  const circ = (2 * Math.PI * r).toFixed(1);
                  const dashOff = (circ * (1 - node.pct / 100)).toFixed(1);
                  const isExpanded = expandedNodeId === node.nodeId;

                  let stateCls = '';
                  if (node.isGold) stateCls = 'is-gold';
                  else if (node.isCompleted) stateCls = 'is-completed';
                  if (node.isCracked) stateCls += ' is-cracked';
                  if (node.isRecommended) stateCls += ' is-current';

                  const iconHtml = node.isGold
                    ? '<svg viewBox="0 0 24 24"><path d="M3 18h18M5 14l2-8 5 4 5-4 2 8z"/></svg>'
                    : node.isCompleted
                      ? '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>'
                      : '<svg viewBox="0 0 24 24"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/></svg>';

                  const ctaLabel = node.isCracked ? 'РЕМОНТ' : (node.isRecommended ? 'СТАРТ' : '');

                  return `
                    <div class="path-node-item ${isExpanded ? 'is-open' : ''}">
                      <div class="path-node-wrap ${ctaLabel ? 'has-callout' : ''}" style="--node-x:${xOff}px;">
                        ${ctaLabel ? `<div class="path-callout ${node.isCracked ? 'crack' : ''}">${ctaLabel}</div>` : ''}
                        <button type="button" class="path-circle-btn ${stateCls}" data-nodeid="${esc(node.nodeId)}" aria-expanded="${isExpanded}">
                          <svg class="path-ring-svg" viewBox="0 0 78 78" aria-hidden="true">
                            <circle class="path-ring-bg" cx="39" cy="39" r="${r}" />
                            <circle class="path-ring-fg" cx="39" cy="39" r="${r}" stroke-dasharray="${circ}" stroke-dashoffset="${dashOff}" />
                          </svg>
                          <span class="path-circle-core">${iconHtml}</span>
                          ${node.isCracked ? `
                            <svg class="path-crack-svg" viewBox="0 0 64 64" aria-hidden="true">
                              <path d="M35 8 L28 22 L38 30 L26 44 L31 56" />
                            </svg>
                            <span class="path-crack-badge" title="Слов к повторению: ${node.dueCards.length}">🔧 ${node.dueCards.length}</span>
                          ` : ''}
                        </button>
                        <div class="path-node-label">
                          <strong>${esc(node.sectionName)}</strong>
                          <small>${node.learnedCount}/${node.total}${node.isGold ? ' · 🏆' : ''}</small>
                        </div>
                      </div>

                      ${isExpanded ? `
                        <div class="path-popover">
                          <div class="path-pop-head">
                            <div>
                              <strong>${esc(node.sectionName)}</strong>
                              <small>${node.total} слов · освоено ${node.learnedCount}${node.dueCards.length ? ` · к повторению ${node.dueCards.length}` : ''}</small>
                            </div>
                            ${node.isGold ? '<span class="badge amber">🏆 Золото</span>' : (node.isCracked ? '<span class="badge amber">Требует ремонта</span>' : '')}
                          </div>
                          <div class="path-pop-actions">
                            ${node.isCracked ? `
                              <button type="button" class="btn primary sm" data-startlesson="repair" data-node="${esc(node.nodeId)}">🔧 Починить (2 мин)</button>
                            ` : `
                              <button type="button" class="btn primary sm" data-startlesson="standard" data-node="${esc(node.nodeId)}">${node.isCompleted ? 'Повторить урок' : 'Начать урок'}</button>
                            `}
                            <button type="button" class="btn gold sm" data-startlesson="legendary" data-node="${esc(node.nodeId)}">🏆 ${node.isGold ? 'Закрепить золото' : 'Легендарный (3 ❤️)'}</button>
                            <button type="button" class="btn subtle sm" data-nodedict="${esc(node.deckId)}" data-nodesec="${esc(node.sectionName)}">Слова секции</button>
                          </div>
                        </div>
                      ` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            </section>
          `;
        }).join('')}
      </div>
    `;

    container.querySelectorAll('[data-jump]').forEach((b) => {
      b.addEventListener('click', () => {
        const el = container.querySelector(`#unit-${CSS.escape(b.dataset.jump)}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    container.querySelectorAll('[data-unitmode]').forEach((b) => {
      b.addEventListener('click', () => App.navigate(b.dataset.unitmode, { deck: b.dataset.unitdeck }));
    });

    container.querySelectorAll('[data-nodeid]').forEach((b) => {
      b.addEventListener('click', () => {
        playFx('tile');
        const nid = b.dataset.nodeid;
        expandedNodeId = expandedNodeId === nid ? null : nid;
        renderLearningPath(container, data);
      });
    });

    container.querySelectorAll('[data-startlesson]').forEach((b) => {
      b.addEventListener('click', () => {
        const mode = b.dataset.startlesson;
        const nodeId = b.dataset.node;
        expandedNodeId = null;
        App.navigate('lesson', { mode, nodeId });
      });
    });

    container.querySelectorAll('[data-nodedict]').forEach((b) => {
      b.addEventListener('click', () => {
        if (typeof App.openSectionInDictionary === 'function') {
          App.openSectionInDictionary(b.dataset.nodedict, b.dataset.nodesec);
        }
      });
    });
  }

  window.LessonEngine = {
    tokenizeExample,
    normToken,
    buildWordBank,
    shortRuForTile,
    buildLearningPath,
    renderLearningPath,
    startLesson,
    renderLesson,
    renderWordBankMode,
    renderMatchMadness,
    getState: () => lessonState,
    getMatchState: () => mmState,
    getWbState: () => wbState
  };
})();
