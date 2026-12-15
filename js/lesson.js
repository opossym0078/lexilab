// LexiLab: Mixed Lesson Engine & Match Madness
(function () {
  const U = window.LexiUtils;
  const {
    SPEAKER_SVG,
    esc,
    shuffle,
    cleanRuForQuiz,
    matchAnswer,
    highlightInSentence,
    sharesRuMeaning,
    maskHint,
    buildQuizOptions,
    formatScoreMeta,
    formatDurationMMSS,
    normalizeEn,
    buildClozeOptions,
    hasCloze,
    speakEnOption,
    playFx,
    syncChrome,
    getDeckTitle,
    shouldIgnoreKey,
    shortRuForTile,
    setCleanup,
    setKeyHandler,
    clearKeyHandler
  } = U;

  // =========================================================================
  // 1. MIXED LESSON ENGINE (STANDARD / MISTAKES)
  // =========================================================================
  const lessonState = {
    active: false,
    mode: 'standard', // 'standard' | 'mistakes'
    title: 'Смешанный урок',
    deckId: 'all',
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
    startTime: 0,
    elapsedSec: 0,
    cardErrors: {},
    finished: false,
    summaryData: null,
    stepState: null,
    wrongTimer: null
  };

  function clearLessonWrongTimer() {
    if (lessonState.wrongTimer) {
      clearTimeout(lessonState.wrongTimer);
      lessonState.wrongTimer = null;
    }
  }

  function selectLessonCards(opts) {
    const mode = opts.mode === 'mistakes' ? 'mistakes' : 'standard';
    const deckId = opts.deckId || 'all';
    const srs = Store.getState().srs || {};
    const now = Date.now();

    if (mode === 'mistakes') {
      const mistakes = Store.getMistakeCards(deckId);
      return {
        cards: mistakes.slice(0, 6),
        title: 'Работа над ошибками',
        deckId
      };
    }

    let pool = Store.getStudyCards(deckId);
    if (!pool.length) pool = Store.getCardsByDeck(deckId);

    const due = shuffle(pool.filter((c) => srs[c.id] && srs[c.id].due <= now));
    const fresh = shuffle(pool.filter((c) => !srs[c.id]));
    const rest = pool
      .filter((c) => srs[c.id] && srs[c.id].due > now)
      .sort((a, b) => (srs[a.id].interval || 0) - (srs[b.id].interval || 0));
    const picked = [...due, ...fresh, ...rest].slice(0, Math.min(6, pool.length));

    const deckObj = deckId !== 'all' ? Store.getAllDecks().find((d) => d.id === deckId) : null;
    const title = deckObj ? (deckObj.title || deckObj.short) : 'Смешанный урок';

    return {
      cards: picked,
      title,
      deckId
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

  function makeRetryStep(step, allCards) {
    if (!step) return step;
    const card = step.card;

    if (step.kind === 'cloze_type') {
      return {
        stepKey: `retry:clzc:${card.id}`,
        kind: 'cloze_choice',
        card,
        target: card.cloze || card.en,
        options: buildClozeOptions(card, allCards),
        isRetry: true
      };
    }

    if (step.kind === 'dictation') {
      const built = buildQuizOptions(card, allCards, 'en-ru');
      return {
        stepKey: `retry:audc:${card.id}`,
        kind: 'audio_choice',
        card,
        answer: built.answer,
        options: built.options,
        isRetry: true
      };
    }

    if (step.kind === 'type_en') {
      const hadRuEn = lessonState.steps.some(
        (s) => s.kind === 'recognize' && s.dir === 'ru-en' && s.card && s.card.id === card.id
      );
      if (hadRuEn && hasCloze(card) && !lessonState.retryQueue.some((q) => q.stepKey === `retry:clzc:${card.id}`)) {
        return {
          stepKey: `retry:clzc:${card.id}`,
          kind: 'cloze_choice',
          card,
          target: card.cloze || card.en,
          options: buildClozeOptions(card, allCards),
          isRetry: true
        };
      }
      const built = buildQuizOptions(card, allCards, 'ru-en');
      return {
        stepKey: `retry:rec:ru-en:${card.id}`,
        kind: 'recognize',
        card,
        dir: 'ru-en',
        answer: built.answer,
        options: built.options,
        isRetry: true
      };
    }

    return {
      ...step,
      options: Array.isArray(step.options) ? shuffle(step.options) : step.options,
      isRetry: true
    };
  }

  function buildLessonSteps(cards, allCards) {
    if (!cards.length) return [];
    const steps = [];
    const n = cards.length;
    const at = (i) => cards[i % n];

    // 1. Recognition (EN->RU / RU->EN)
    const recCount = n === 1 ? 2 : Math.min(4, Math.max(2, n - 1));
    for (let i = 0; i < recCount; i++) {
      steps.push(makeStepForCard('recognize', at(i), allCards, { dir: i % 2 === 0 ? 'en-ru' : 'ru-en' }));
    }

    // 2. Pairs matching
    const pairs = makePairsStep(cards, allCards);
    if (pairs) steps.push(pairs);

    // 3. Dictation (listen & type)
    if (n >= 2) {
      const dicCount = Math.min(2, Math.floor(n / 2));
      for (let i = 0; i < dicCount; i++) {
        steps.push(makeStepForCard('dictation', at(i + 1), allCards));
      }
    }

    // 4. Cloze & typing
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
      return { answered: false, isCorrect: false, picked: '', _autoPlayed: false };
    }
    if (step.kind === 'cloze_choice') {
      return { answered: false, isCorrect: false, picked: '' };
    }
    if (step.kind === 'audio_choice') {
      return { answered: false, isCorrect: false, picked: '', _autoPlayed: false };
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
    return {
      userAnswer: '',
      answered: false,
      isCorrect: false,
      hintLevel: 0
    };
  }

  function startLesson(root, opts = {}) {
    clearLessonWrongTimer();
    const mode = opts.mode === 'mistakes' ? 'mistakes' : 'standard';
    const sel = selectLessonCards(opts);
    const allCards = Store.getAllCards();
    const steps = buildLessonSteps(sel.cards, allCards);

    lessonState.active = true;
    lessonState.mode = mode;
    lessonState.title = sel.title;
    lessonState.deckId = sel.deckId;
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

    const outcomes = lessonState.cards.map((c) =>
      Store.recordLessonOutcome(c.id, {
        errors: lessonState.cardErrors[c.id] || 0,
        mode
      })
    );

    let xp = 20 + Math.min(15, lessonState.maxCombo * 2) + (accuracy === 100 ? 10 : 0);
    if (mode === 'mistakes') xp += 10;

    Store.addXp(xp, { lessonDone: true });
    playFx('complete', accuracy === 100);

    lessonState.summaryData = { xp, accuracy, outcomes };
    renderLesson(root);
  }

  function advanceLessonStep(root) {
    clearLessonWrongTimer();
    if (window.App && typeof window.App.hideCheckDrawer === 'function') App.hideCheckDrawer();

    if (lessonState.inRetryPhase) {
      const current = lessonState.retryQueue.shift();
      if (current && current._failedLastTry) {
        current._failedLastTry = false;
        if (Array.isArray(current.options)) {
          current.options = shuffle(current.options);
        }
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

  function renderLesson(root) {
    clearKeyHandler();
    setCleanup('lesson', () => {
      clearLessonWrongTimer();
      Speech.stop();
      if (window.App && typeof window.App.hideCheckDrawer === 'function') App.hideCheckDrawer();
      clearKeyHandler();
    });

    if (!lessonState.active) {
      startLesson(root, { mode: 'standard' });
      return;
    }

    if (!lessonState.cards.length || !lessonState.steps.length) {
      syncChrome({ progressPct: 100, metaText: 'Готово', modeTitle: lessonState.title, comboCount: 0 });
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <span class="badge success" style="margin-bottom:10px;">Чисто!</span>
          <h2 style="margin:0 0 8px;">${lessonState.mode === 'mistakes' ? 'Ошибок к исправлению пока нет' : 'Нет слов для урока'}</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">Отлично! Можно выбрать другой режим или колоду.</p>
          <button class="btn primary" id="lsBackHome">На главную</button>
        </div>
      `;
      root.querySelector('#lsBackHome')?.addEventListener('click', () => App.navigate('home'));
      return;
    }

    // Lesson Summary Screen
    if (lessonState.finished && lessonState.summaryData) {
      const { xp, accuracy, outcomes } = lessonState.summaryData;
      const mode = lessonState.mode;
      const hasMoreMistakes = mode === 'mistakes' && Store.getMistakeCards('all').length > 0;

      const heading = mode === 'mistakes' ? 'Ошибки исправлены!' : 'Урок пройден!';
      const trophy = mode === 'mistakes' ? '✨' : '🎉';

      syncChrome({
        progressPct: 100,
        metaHtml: `<span class="meta-ok">+${xp} XP</span>`,
        modeTitle: lessonState.title,
        comboCount: lessonState.maxCombo
      });

      root.innerHTML = `
        <div class="quiz-card lesson-summary">
          <div class="summary-trophy">${trophy}</div>
          <span class="badge success" style="margin-bottom:8px;">${esc(lessonState.title)}</span>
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
            <button class="btn primary lg" id="lsDoneHome">На главную</button>
            ${mode !== 'mistakes'
              ? '<button class="btn tinted" id="lsNextLesson">Ещё урок →</button>'
              : (hasMoreMistakes ? '<button class="btn tinted" id="lsNextLesson">Ещё ошибки →</button>' : '')}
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
      root.querySelector('#lsNextLesson')?.addEventListener('click', () => {
        if (mode === 'mistakes') startLesson(root, { mode: 'mistakes' });
        else startLesson(root, { mode: 'standard', deckId: lessonState.deckId });
      });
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
    }

    const modeBadgeLabel = step.isRetry
      ? 'Закрепление'
      : (lessonState.mode === 'mistakes' ? '🩹 Работа над ошибками' : 'Урок');

    const metaHtml = lessonState.combo >= 2
      ? `<span class="meta-combo">🔥×${lessonState.combo}</span>`
      : `<span>${Math.min(doneSteps + 1, Math.max(1, totalNeeded))} / ${Math.max(1, totalNeeded)}</span>`;

    syncChrome({
      progressPct,
      metaHtml,
      isCombo: lessonState.combo >= 2,
      comboCount: lessonState.combo,
      modeTitle: lessonState.title
    });

    const retryBanner = lessonState.inRetryPhase
      ? `<div class="retry-phase-pill">🔧 Закрепление ошибок · осталось ${lessonState.retryQueue.length}</div>`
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
        playFx('bad');
        if (lessonState.inRetryPhase) {
          step._failedLastTry = true;
        } else {
          const retryStep = makeRetryStep(step, Store.getAllCards());
          if (!lessonState.retryQueue.some((q) => q.stepKey === retryStep.stepKey)) {
            lessonState.retryQueue.push(retryStep);
          }
        }
      }

      const nextMetaHtml = lessonState.combo >= 2
        ? `<span class="meta-combo">🔥×${lessonState.combo}</span>`
        : `<span>${Math.min(doneSteps + 1, Math.max(1, totalNeeded))} / ${Math.max(1, totalNeeded)}</span>`;
      syncChrome({
        progressPct,
        metaHtml: nextMetaHtml,
        isCombo: lessonState.combo >= 2,
        comboCount: lessonState.combo,
        modeTitle: lessonState.title
      });

      App.showCheckDrawer({
        ...drawerCfg,
        ok: isCorrect,
        btnText: 'Продолжить',
        onContinue: () => advanceLessonStep(root)
      });
    };

    if (step.kind === 'recognize') {
      const card = step.card;
      const isEnRu = step.dir === 'en-ru';
      const expectedAnswer = step.answer;

      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row">
            <div class="card-top-badges">
              <span class="badge primary">${esc(modeBadgeLabel)}</span>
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
                if (!isEnRu) cls += ' opt-answered';
              }
              const disAttr = (st.answered && isEnRu) ? 'disabled' : '';
              const titleAttr = (st.answered && !isEnRu) ? 'title="Нажми, чтобы озвучить"' : '';
              return `<button class="${cls}" data-lsopt="${esc(opt)}" ${disAttr} ${titleAttr}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;

      if (isEnRu && !st.answered && !st._autoPlayed) {
        st._autoPlayed = true;
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }
      root.querySelector('#lsRecSpeak')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));

      const pickRec = (opt) => {
        if (st.answered) return;
        if (!isEnRu) speakEnOption(opt, card);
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

      root.querySelectorAll('[data-lsopt]').forEach((b) => {
        b.addEventListener('click', () => {
          const opt = b.dataset.lsopt;
          if (st.answered) {
            if (!isEnRu) speakEnOption(opt, card);
            return;
          }
          pickRec(opt);
        });
      });
      setKeyHandler((e) => {
        if (shouldIgnoreKey(e)) return;
        if (!st.answered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = step.options[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickRec(opt); }
        } else if (e.key.toLowerCase() === 'r' && (isEnRu || st.answered)) {
          Speech.speak(card.en, { cardId: card.id, kind: 'word' });
        }
      });
      return;
    }

    if (step.kind === 'cloze_choice') {
      const card = step.card;
      const target = step.target || card.cloze || card.en;
      const blankHtml = st.answered
        ? `<span class="cloze-blank ${st.isCorrect ? 'ok' : 'bad'}">${esc(target)}</span>`
        : '<span class="cloze-blank">_______</span>';
      const sentenceHtml = esc(card.example || '').replace(
        new RegExp(esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        blankHtml
      );

      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row">
            <div class="card-top-badges">
              <span class="badge primary">${esc(modeBadgeLabel)}</span>
              <span class="badge">Пропуск · выбор</span>
            </div>
            <span class="badge">${esc(getDeckTitle(card.deck))}</span>
          </div>

          <div class="cloze-ru-hint">
            <span class="badge amber">${esc(cleanRuForQuiz(card.ru))}</span>
          </div>
          <div class="cloze-sentence">${sentenceHtml}</div>

          <div class="options-grid">
            ${step.options.map((opt, i) => {
              let cls = 'opt-btn';
              if (st.answered) {
                if (normalizeEn(opt) === normalizeEn(target)) cls += ' correct';
                else if (normalizeEn(opt) === normalizeEn(st.picked)) cls += ' wrong';
                cls += ' opt-answered';
              }
              const titleAttr = st.answered ? 'title="Нажми, чтобы озвучить"' : '';
              return `<button class="${cls}" data-lsclzopt="${esc(opt)}" ${titleAttr}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;

      const pickCloze = (opt) => {
        if (st.answered) return;
        speakEnOption(opt, card);
        st.picked = opt;
        st.answered = true;
        st.isCorrect = normalizeEn(opt) === normalizeEn(target);
        renderLesson(root);
        handleStepResult(st.isCorrect, card, {
          title: st.isCorrect ? (lessonState.combo + 1 >= 3 ? `Точно! Серия ×${lessonState.combo + 1}` : 'Верно!') : `Правильный ответ: ${target}`,
          detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}`,
          audioText: card.example || card.en,
          audioOpts: card.example ? { cardId: card.id, kind: 'example', raw: true } : { cardId: card.id, kind: 'word' }
        });
      };

      root.querySelectorAll('[data-lsclzopt]').forEach((b) => {
        b.addEventListener('click', () => {
          const opt = b.dataset.lsclzopt;
          if (st.answered) {
            speakEnOption(opt, card);
            return;
          }
          pickCloze(opt);
        });
      });

      setKeyHandler((e) => {
        if (shouldIgnoreKey(e)) return;
        if (!st.answered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = step.options[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickCloze(opt); }
        } else if (st.answered && e.key.toLowerCase() === 'r') {
          if (card.example) Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true });
          else Speech.speak(card.en, { cardId: card.id, kind: 'word' });
        }
      });
      return;
    }

    if (step.kind === 'audio_choice') {
      const card = step.card;
      const expectedAnswer = step.answer;

      root.innerHTML = `
        ${retryBanner}
        <div class="quiz-card">
          <div class="card-top-row">
            <div class="card-top-badges">
              <span class="badge primary">${esc(modeBadgeLabel)}</span>
              <span class="badge">На слух · выбор</span>
            </div>
            <span class="badge">${esc(getDeckTitle(card.deck))}</span>
          </div>

          <div class="audio-orb-wrap" style="padding:10px 0 14px;">
            <button class="audio-orb" id="lsAudPlay" title="Прослушать">
              <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>
            </button>
            <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
              <button class="btn sm subtle" id="lsAudSlow">🐢 0.7×</button>
              ${card.example ? '<button class="btn sm subtle" id="lsAudCtx">В контексте</button>' : ''}
            </div>
          </div>

          <div class="options-grid">
            ${step.options.map((opt, i) => {
              let cls = 'opt-btn';
              if (st.answered) {
                if (opt === expectedAnswer) cls += ' correct';
                else if (opt === st.picked) cls += ' wrong';
              }
              return `<button class="${cls}" data-lsaudopt="${esc(opt)}" ${st.answered ? 'disabled' : ''}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;

      if (!st.answered && !st._autoPlayed) {
        st._autoPlayed = true;
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }

      root.querySelector('#lsAudPlay')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));
      root.querySelector('#lsAudSlow')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word', rate: 0.7 }));
      root.querySelector('#lsAudCtx')?.addEventListener('click', () => Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true }));

      const pickAud = (opt) => {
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

      root.querySelectorAll('[data-lsaudopt]').forEach((b) => b.addEventListener('click', () => pickAud(b.dataset.lsaudopt)));
      setKeyHandler((e) => {
        if (shouldIgnoreKey(e)) return;
        if (!st.answered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = step.options[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickAud(opt); }
        } else if (e.key.toLowerCase() === 'r') {
          Speech.speak(card.en, { cardId: card.id, kind: 'word' });
        }
      });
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
          if (st.matchedIds.size === step.cards.length) {
            st.finished = true;
            renderLesson(root);
            handleStepResult(true, null, {
              title: st.mistakes === 0 ? 'Идеально! Все пары без ошибок' : `Все пары собраны (ошибок: ${st.mistakes})`,
              detailHtml: 'Отличная разминка перед диктантом и вводом.'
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
          clearLessonWrongTimer();
          lessonState.wrongTimer = setTimeout(() => {
            lessonState.wrongTimer = null;
            if (lessonState.active && lessonState.stepState === st) {
              st.wrongPair = null;
              renderLesson(root);
            }
          }, 400);
        }
      };

      root.querySelectorAll('[data-lspairl]').forEach((b) => {
        b.addEventListener('click', () => {
          playFx('tile');
          const id = b.dataset.lspairl;
          const cardObj = step.cards.find((c) => c.id === id);
          if (cardObj) Speech.speak(cardObj.en, { cardId: cardObj.id, kind: 'word' });
          st.selectedLeft = id;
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
      return;
    }

    // Typing / Cloze / Dictation steps
    const card = step.card;
    const isCloze = step.kind === 'cloze_type';
    const isDict = step.kind === 'dictation';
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
          </div>
          <span class="badge">${esc(getDeckTitle(card.deck))}</span>
        </div>

        ${bodyPromptHtml}

        <div class="input-row">
          <input class="text-input" id="lsTypeInput" placeholder="Введи по-английски..." value="${esc(st.userAnswer)}" ${st.answered ? 'disabled' : ''} autocomplete="off" autocapitalize="off" spellcheck="false" />
          ${!st.answered ? `
            <button class="btn subtle" id="lsHintBtn" type="button">Подсказка</button>
            <button class="btn primary" id="lsCheckType" type="button">Проверить</button>
          ` : ''}
        </div>
      </div>
    `;

    if (isDict && !st.answered && !st._autoPlayed) {
      st._autoPlayed = true;
      Speech.speak(card.en, { cardId: card.id, kind: 'word' });
    }

    root.querySelector('#lsDicPlay')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));
    root.querySelector('#lsDicSlow')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word', rate: 0.7 }));
    root.querySelector('#lsDicCtx')?.addEventListener('click', () => Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true }));

    const inp = root.querySelector('#lsTypeInput');
    if (inp) {
      inp.addEventListener('input', () => {
        st.userAnswer = inp.value;
      });
      if (!st.answered && window.innerWidth > 760) {
        inp.focus();
      }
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
    setKeyHandler((e) => {
      if (shouldIgnoreKey(e)) return;
      if (isDict && e.key.toLowerCase() === 'r') {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }
    });
  }

  // =========================================================================
  // 2. MATCH MADNESS (60s BLITZ WITH DYNAMIC FULL-SCREEN SLOTS & COMBO)
  // =========================================================================
  const mmState = {
    deckKey: '',
    pool: [],
    poolIdx: 0,
    slotCount: 5,
    leftSlots: [null, null, null, null, null],  // { id, text, ruFull, fresh }
    rightSlots: [null, null, null, null, null], // { id, text, ruFull, fresh }
    selectedSide: null, // 'L' | 'R'
    selectedSlot: -1,
    wrongPair: null,    // { lIdx, rIdx }
    matchedFlash: null, // Set of ids currently fading out
    timeLeft: 60.0,
    endTime: 0,
    roundId: 0,
    running: false,
    started: false,
    finished: false,
    timerId: null,
    refillTimer: null,
    wrongTimer: null,
    resizeTimer: null,
    resizeHandler: null,
    pendingTimers: new Set(),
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
    mmState.roundId += 1;
    if (mmState.timerId) { clearInterval(mmState.timerId); mmState.timerId = null; }
    if (mmState.refillTimer) { clearTimeout(mmState.refillTimer); mmState.refillTimer = null; }
    if (mmState.wrongTimer) { clearTimeout(mmState.wrongTimer); mmState.wrongTimer = null; }
    if (mmState.resizeTimer) { clearTimeout(mmState.resizeTimer); mmState.resizeTimer = null; }
    mmState.pendingTimers.forEach((id) => clearTimeout(id));
    mmState.pendingTimers.clear();
    if (mmState.resizeHandler) {
      window.removeEventListener('resize', mmState.resizeHandler);
      mmState.resizeHandler = null;
    }
  }

  function scheduleMatchTimeout(fn, ms) {
    const myRoundId = mmState.roundId;
    const id = setTimeout(() => {
      mmState.pendingTimers.delete(id);
      if (myRoundId !== mmState.roundId || mmState.finished) return;
      fn();
    }, ms);
    mmState.pendingTimers.add(id);
    return id;
  }

  function computeAutoMatchPairs() {
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1024;
    const isMobile = vw <= 759;
    const isNarrow = vw <= 560;
    const overhead = isNarrow ? 302 : (isMobile ? 285 : 250);
    const rowHeight = isNarrow ? 61 : (isMobile ? 55 : 52);
    const fit = Math.floor((vh - overhead) / rowHeight);
    return Math.max(5, Math.min(12, fit));
  }

  function resolveMatchSlotCount(poolLen) {
    const pref = Store.getState().prefs.matchPairs;
    const desired = (pref && pref !== 'auto' && Number(pref) >= 5)
      ? Math.min(12, Math.max(5, Number(pref)))
      : computeAutoMatchPairs();
    return Math.max(3, Math.min(desired, poolLen || desired));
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

    for (let i = 0; i < mmState.slotCount; i++) {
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
    const pref = Store.getState().prefs.matchPairs;
    const desired = (pref && pref !== 'auto' && Number(pref) >= 5)
      ? Math.min(12, Math.max(5, Number(pref)))
      : computeAutoMatchPairs();

    let pool = Store.getStudyCards(deckId);
    if (pool.length < desired) {
      const deckAll = Store.getCardsByDeck(deckId);
      if (deckAll.length > pool.length) pool = deckAll;
    }
    if (pool.length < 5) pool = Store.getAllCards();

    mmState.deckKey = deckId;
    mmState.pool = shuffle(pool);
    mmState.poolIdx = 0;
    mmState.slotCount = resolveMatchSlotCount(pool.length);
    mmState.leftSlots = new Array(mmState.slotCount).fill(null);
    mmState.rightSlots = new Array(mmState.slotCount).fill(null);
    mmState.selectedSide = null;
    mmState.selectedSlot = -1;
    mmState.wrongPair = null;
    mmState.matchedFlash = new Set();
    mmState.timeLeft = 60.0;
    mmState.endTime = 0;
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

    fillMatchSlots(mmState.slotCount);
    const filledL = mmState.leftSlots.filter(Boolean);
    const filledR = mmState.rightSlots.filter(Boolean);
    if (filledL.length < mmState.slotCount && filledL.length === filledR.length && filledL.length > 0) {
      mmState.leftSlots = filledL;
      mmState.rightSlots = filledR;
      mmState.slotCount = filledL.length;
    }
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
    mmState.endTime = Date.now() + mmState.timeLeft * 1000;
    const tipEl = root.querySelector('.mm-tip');
    if (tipEl) tipEl.textContent = 'Собирай пары как можно быстрее — новые подсыпаются пачками!';

    mmState.timerId = setInterval(() => {
      mmState.timeLeft = Math.max(0, (mmState.endTime - Date.now()) / 1000);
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

  function syncMatchTileClasses(root) {
    root.querySelectorAll('[data-mml]').forEach((btn) => {
      const idx = Number(btn.dataset.mml);
      const item = mmState.leftSlots[idx];
      if (!item) return;
      const isSel = mmState.selectedSide === 'L' && mmState.selectedSlot === idx;
      const isWrong = Boolean(mmState.wrongPair && mmState.wrongPair.lIdx === idx);
      const isOut = Boolean(mmState.matchedFlash && mmState.matchedFlash.has(item.id));
      btn.classList.toggle('selected', isSel);
      btn.classList.toggle('mm-wrong', isWrong);
      btn.classList.toggle('mm-matched-out', isOut);
      btn.disabled = isOut;
    });
    root.querySelectorAll('[data-mmr]').forEach((btn) => {
      const idx = Number(btn.dataset.mmr);
      const item = mmState.rightSlots[idx];
      if (!item) return;
      const isSel = mmState.selectedSide === 'R' && mmState.selectedSlot === idx;
      const isWrong = Boolean(mmState.wrongPair && mmState.wrongPair.rIdx === idx);
      const isOut = Boolean(mmState.matchedFlash && mmState.matchedFlash.has(item.id));
      btn.classList.toggle('selected', isSel);
      btn.classList.toggle('mm-wrong', isWrong);
      btn.classList.toggle('mm-matched-out', isOut);
      btn.disabled = isOut;
    });
  }

  function syncMatchHud(root) {
    const mult = getMatchMultiplier(mmState.combo);
    const scoreEl = root.querySelector('.mm-score-pill strong');
    if (scoreEl) scoreEl.textContent = String(mmState.score);
    const multEl = root.querySelector('.mm-mult');
    if (multEl) {
      multEl.className = `mm-mult x${mult}`;
      multEl.textContent = `×${mult}`;
    }
    const pairsEl = root.querySelector('.mm-hud-mid .badge');
    if (pairsEl) pairsEl.textContent = `${mmState.pairsMatched} пар`;
    const meta = document.getElementById('studyMetaPill');
    if (meta) {
      meta.innerHTML = formatScoreMeta(mmState.pairsMatched, mmState.mistakes, mmState.combo);
      meta.classList.toggle('combo', mmState.combo >= 2);
    }
    const fill = document.getElementById('studyProgressFill');
    const track = fill && fill.parentElement;
    const isHot = mmState.combo >= 5 && mmState.combo < 10;
    const isBlazing = mmState.combo >= 10;
    if (fill) {
      fill.classList.toggle('streak-hot', isHot);
      fill.classList.toggle('streak-blazing', isBlazing);
    }
    if (track) {
      track.classList.toggle('streak-hot', isHot);
      track.classList.toggle('streak-blazing', isBlazing);
    }
  }

  function renderMatchMadness(root, deckId, forceReset = false) {
    clearKeyHandler();
    setCleanup('match', () => {
      clearMatchTimers();
      Speech.stop();
      clearKeyHandler();
    });

    if (forceReset || mmState.deckKey !== deckId || (!mmState.finished && mmState.leftSlots.every((x) => !x))) {
      initMatchMadness(deckId);
    }

    const mult = getMatchMultiplier(mmState.combo);
    const prefs = Store.getState().prefs;
    const matchPref = (prefs.matchPairs && prefs.matchPairs !== 'auto') ? String(prefs.matchPairs) : 'auto';
    const autoCount = computeAutoMatchPairs();

    const pairsOptions = [
      { val: 'auto', label: `Авто (${autoCount})` },
      { val: '5', label: '5' },
      { val: '7', label: '7' },
      { val: '9', label: '9' },
      { val: '12', label: '12' }
    ];

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Пар на экране</span>
        <div class="segmented" id="mmPairsSegPop">
          ${pairsOptions.map((o) => `<button type="button" class="seg-btn ${matchPref === o.val ? 'active' : ''}" data-mmpairs="${o.val}">${o.val === 'auto' ? 'Авто' : o.label}</button>`).join('')}
        </div>
      </div>
      <label class="pop-switch">
        <span>Озвучивать совпавшие пары</span>
        <input type="checkbox" id="mmSpeakToggle" ${prefs.matchSpeak ? 'checked' : ''} />
      </label>
    `;
    const applyPairsChoice = (rawVal) => {
      const nextVal = rawVal === 'auto' ? 'auto' : Number(rawVal);
      Store.setPref('matchPairs', nextVal);
      renderMatchMadness(root, deckId, true);
    };
    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#mmPairsSegPop [data-mmpairs]').forEach((b) => {
        b.addEventListener('click', () => applyPairsChoice(b.dataset.mmpairs));
      });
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

    const isDense = mmState.slotCount >= 7;

    root.innerHTML = `
      <div class="study-inline-bar">
        <div class="segmented" id="mmPairsSeg">
          ${pairsOptions.map((o) => `<button type="button" class="seg-btn ${matchPref === o.val ? 'active' : ''}" data-mmpairs="${o.val}">${o.label}</button>`).join('')}
        </div>
        <span class="badge">${mmState.slotCount} пар на экране</span>
      </div>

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

        <div class="mm-board ${isDense ? 'is-dense' : ''}" style="--mm-rows:${mmState.slotCount};">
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
    for (let i = 0; i < mmState.slotCount; i++) {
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
        syncMatchTileClasses(root);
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
        syncMatchTileClasses(root);
        syncMatchHud(root);

        const matchedId = lItem.id;
        scheduleMatchTimeout(() => {
          if (mmState.leftSlots[lIdx] && mmState.leftSlots[lIdx].id === matchedId) mmState.leftSlots[lIdx] = null;
          if (mmState.rightSlots[rIdx] && mmState.rightSlots[rIdx].id === matchedId) mmState.rightSlots[rIdx] = null;
          mmState.matchedFlash.delete(matchedId);

          const emptyCount = mmState.leftSlots.filter((x) => !x).length;
          if (emptyCount >= 2 || emptyCount === mmState.slotCount) {
            if (mmState.refillTimer) clearTimeout(mmState.refillTimer);
            mmState.refillTimer = scheduleMatchTimeout(() => {
              mmState.refillTimer = null;
              const avail = mmState.leftSlots.filter((x) => !x).length;
              if (avail >= 2 || avail === mmState.slotCount) fillMatchSlots(avail);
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
        syncMatchTileClasses(root);
        syncMatchHud(root);
        if (mmState.wrongTimer) clearTimeout(mmState.wrongTimer);
        mmState.wrongTimer = scheduleMatchTimeout(() => {
          mmState.wrongTimer = null;
          mmState.wrongPair = null;
          syncMatchTileClasses(root);
        }, 360);
      }
    };

    root.querySelectorAll('#mmPairsSeg [data-mmpairs]').forEach((b) => {
      b.addEventListener('click', () => applyPairsChoice(b.dataset.mmpairs));
    });
    root.querySelector('#mmRestartBtn')?.addEventListener('click', () => renderMatchMadness(root, deckId, true));
    root.querySelectorAll('[data-mml]').forEach((b) => b.addEventListener('click', () => handleSlotTap('L', Number(b.dataset.mml))));
    root.querySelectorAll('[data-mmr]').forEach((b) => b.addEventListener('click', () => handleSlotTap('R', Number(b.dataset.mmr))));

    if (!mmState.resizeHandler) {
      mmState.resizeHandler = () => {
        if (mmState.resizeTimer) clearTimeout(mmState.resizeTimer);
        mmState.resizeTimer = setTimeout(() => {
          const curPref = Store.getState().prefs.matchPairs;
          const isAuto = !curPref || curPref === 'auto';
          if (isAuto && !mmState.started && !mmState.finished) {
            const nextAuto = resolveMatchSlotCount(mmState.pool.length);
            if (nextAuto !== mmState.slotCount) {
              renderMatchMadness(root, deckId, true);
            }
          }
        }, 200);
      };
      window.addEventListener('resize', mmState.resizeHandler);
    }
  }

  window.LessonEngine = {
    shortRuForTile,
    startLesson,
    renderLesson,
    renderMatchMadness,
    getState: () => lessonState,
    getMatchState: () => mmState
  };
})();
