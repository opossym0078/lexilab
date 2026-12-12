// LexiLab: All 5 Training Modes
(function () {
  const esc = (s) => String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  function normalizeEn(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[’'`]/g, "'")
      .replace(/—|–/g, '-')
      .replace(/[.,!?;:"()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchAnswer(input, target, fullEn) {
    const u = normalizeEn(input);
    if (!u) return false;
    const variants = new Set();
    const addVariants = (raw) => {
      if (!raw) return;
      const n = normalizeEn(raw);
      variants.add(n);
      variants.add(n.replace(/^to\s+/, ''));
      variants.add(n.replace(/ise\b/g, 'ize'));
      variants.add(n.replace(/ize\b/g, 'ise'));
      variants.add(n.replace(/ised\b/g, 'ized'));
      variants.add(n.replace(/ized\b/g, 'ised'));
      variants.add(n.replace(/our\b/g, 'or'));
      variants.add(n.replace(/sceptical/g, 'skeptical'));
      variants.add(n.replace(/skeptical/g, 'sceptical'));
    };
    addVariants(target);
    if (fullEn) {
      fullEn.split('/').forEach((p) => addVariants(p.replace(/\([^)]*\)/g, '')));
    }
    return variants.has(u);
  }

  function highlightInSentence(sentence, target) {
    if (!sentence || !target) return esc(sentence || '');
    const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escapedTarget})`, 'i');
    if (!re.test(sentence)) return esc(sentence);
    return esc(sentence).replace(
      new RegExp(`(${esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'),
      '<mark>$1</mark>'
    );
  }

  function getDeckTitle(deckId) {
    const d = Store.getAllDecks().find((x) => x.id === deckId);
    return d ? d.short : deckId;
  }

  // Cleanup hook when leaving a view (stops audio player & timers)
  let activeCleanup = null;
  function setCleanup(fn) {
    if (activeCleanup) {
      try { activeCleanup(); } catch (_) {}
    }
    activeCleanup = fn;
  }

  // =========================================================================
  // MODE 1: FLASHCARDS (SRS)
  // =========================================================================
  const fcState = {
    scope: 'queue', // 'queue' | 'all' | 'hard'
    queue: [],
    idx: 0,
    flipped: false,
    resolvedDir: 'en-ru',
    typedVal: '',
    typedResult: null,
    doneCount: 0,
    deckKey: ''
  };

  function buildFlashcardQueue(deckId, scope) {
    const cards = Store.getCardsByDeck(deckId);
    const srs = Store.getState().srs;
    const now = Date.now();

    if (scope === 'hard') {
      const hard = cards.filter((c) => srs[c.id] && (srs[c.id].lapses > 0 || srs[c.id].ease < 2.2));
      return shuffle(hard.length ? hard : cards.slice(0, 15));
    }
    if (scope === 'all') {
      return shuffle(cards);
    }
    // Smart daily queue: due first (oldest due first), then up to 15 new cards
    const due = cards
      .filter((c) => srs[c.id] && srs[c.id].due <= now)
      .sort((a, b) => srs[a.id].due - srs[b.id].due);
    const fresh = shuffle(cards.filter((c) => !srs[c.id])).slice(0, 15);
    return [...due, ...fresh];
  }

  function pickDirection(prefDir) {
    if (prefDir === 'mixed') return Math.random() < 0.5 ? 'en-ru' : 'ru-en';
    return prefDir;
  }

  function renderFlashcards(root, deckId, forceReset = false) {
    setCleanup(() => {
      Speech.stop();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    const key = `${deckId}::${fcState.scope}`;
    if (forceReset || fcState.deckKey !== key || fcState.queue.length === 0) {
      fcState.deckKey = key;
      fcState.queue = buildFlashcardQueue(deckId, fcState.scope);
      fcState.idx = 0;
      fcState.flipped = false;
      fcState.typedVal = '';
      fcState.typedResult = null;
      fcState.doneCount = 0;
      fcState.resolvedDir = pickDirection(prefs.fcDirection);
    }

    const total = fcState.queue.length;
    const card = fcState.queue[fcState.idx];

    const toolbarHtml = `
      <div class="study-toolbar">
        <div class="segmented" id="fcScopeSeg">
          <button class="seg-btn ${fcState.scope === 'queue' ? 'active' : ''}" data-scope="queue">На сегодня</button>
          <button class="seg-btn ${fcState.scope === 'all' ? 'active' : ''}" data-scope="all">Вся колода</button>
          <button class="seg-btn ${fcState.scope === 'hard' ? 'active' : ''}" data-scope="hard">Сложные</button>
        </div>
        <div class="segmented" id="fcDirSeg">
          <button class="seg-btn ${prefs.fcDirection === 'en-ru' ? 'active' : ''}" data-dir="en-ru">EN → RU</button>
          <button class="seg-btn ${prefs.fcDirection === 'ru-en' ? 'active' : ''}" data-dir="ru-en">RU → EN</button>
          <button class="seg-btn ${prefs.fcDirection === 'mixed' ? 'active' : ''}" data-dir="mixed">Микс</button>
        </div>
      </div>
    `;

    if (!card) {
      root.innerHTML = `
        <div class="page-head">
          <div><h1>1. Карточки SRS</h1><p>Интервальное повторение по алгоритму SM-2</p></div>
        </div>
        ${toolbarHtml}
        <div class="card" style="text-align:center; padding: 38px 20px;">
          <h2 style="margin:0 0 8px;">Очередь на сегодня закрыта!</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">Отличная работа. Пройдено за сессию: <strong>${fcState.doneCount}</strong>.</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button class="btn primary" id="fcContinueAll">Крутить всю колоду</button>
            <button class="btn" id="fcGoCloze">Перейти к пропускам</button>
          </div>
        </div>
      `;
      bindFcToolbar(root, deckId);
      root.querySelector('#fcContinueAll')?.addEventListener('click', () => {
        fcState.scope = 'all';
        renderFlashcards(root, deckId, true);
      });
      root.querySelector('#fcGoCloze')?.addEventListener('click', () => App.navigate('cloze'));
      return;
    }

    const dir = fcState.resolvedDir;
    const intervals = Store.previewIntervals(card.id);
    const status = Store.getCardStatus(card.id);
    const statusLabels = { new: 'Новое', learning: 'В работе', hard: 'Сложное', mastered: 'Выучено' };
    const statusClass = { new: '', learning: 'primary', hard: 'danger', mastered: 'success' }[status];
    const progressPct = Math.round(((fcState.idx) / Math.max(1, total)) * 100);

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>1. Карточки SRS</h1>
          <p>Карточка ${fcState.idx + 1} из ${total} · Пройдено: ${fcState.doneCount}</p>
        </div>
        <label style="display:inline-flex; align-items:center; gap:7px; font-size:13px; color:var(--text-muted); cursor:pointer;">
          <input type="checkbox" id="fcTypingToggle" ${prefs.fcTyping ? 'checked' : ''} />
          Ввод с клавиатуры (RU→EN)
        </label>
      </div>
      ${toolbarHtml}
      <div class="progress-bar" style="margin-bottom:16px;"><div class="progress-fill" style="width:${progressPct}%"></div></div>

      <div class="flashcard-wrap">
        <div class="flashcard">
          <div class="fc-top">
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
              <span class="badge">${esc(card.section)}</span>
              ${card.fix ? '<span class="badge amber">Есть поправка</span>' : ''}
            </div>
            <span class="badge ${statusClass}">${statusLabels[status]}</span>
          </div>

          <div class="fc-center">
            ${dir === 'en-ru' ? `
              <h2 class="fc-word">${esc(card.en)}</h2>
              ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
              <div class="fc-audio-row">
                <button class="btn sm subtle" id="fcSpeakWord">
                  <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>
                  Озвучить
                </button>
              </div>
            ` : `
              <div style="font-size:12.5px; color:var(--text-soft); margin-bottom:8px;">Вспомни английский эквивалент:</div>
              <h2 class="fc-word" style="font-family:var(--font-sans); font-size:clamp(20px,3.2vw,26px);">${esc(card.ru)}</h2>
              ${prefs.fcTyping && !fcState.flipped ? `
                <div class="input-row" style="max-width:420px; margin:16px auto 0;">
                  <input class="text-input" id="fcTypeInput" placeholder="Введи слово по-английски..." value="${esc(fcState.typedVal)}" autocomplete="off" />
                  <button class="btn primary" id="fcCheckType">Проверить</button>
                </div>
              ` : ''}
            `}
          </div>

          ${!fcState.flipped ? `
            <div style="text-align:center;">
              <button class="btn primary lg" id="fcFlipBtn" style="width:100%; max-width:340px;">Показать ответ</button>
            </div>
          ` : `
            <div class="fc-answer">
              <div class="fc-divider"></div>
              ${dir === 'en-ru' ? `
                <p class="fc-ru">${esc(card.ru)}</p>
              ` : `
                <div style="text-align:center; margin-bottom:12px;">
                  <div style="font-family:var(--font-serif); font-size:24px; font-weight:700; color:var(--primary);">${esc(card.en)}</div>
                  ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
                  ${fcState.typedResult !== null ? `
                    <div style="margin-top:6px;">
                      <span class="badge ${fcState.typedResult ? 'success' : 'danger'}">
                        ${fcState.typedResult ? 'Точное попадание!' : `Твой ввод: «${esc(fcState.typedVal)}»`}
                      </span>
                    </div>
                  ` : ''}
                  <div class="fc-audio-row">
                    <button class="btn sm subtle" id="fcSpeakWord">
                      <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
                      Озвучить слово
                    </button>
                  </div>
                </div>
              `}

              ${card.example ? `
                <div class="example-box">
                  <span>${highlightInSentence(card.example, card.cloze || card.en)}</span>
                  <button class="icon-btn sm" id="fcSpeakEx" title="Озвучить пример">
                    <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
                  </button>
                </div>
              ` : ''}

              ${card.note ? `<div class="note-box">${esc(card.note)}</div>` : ''}

              <div class="srs-grid">
                <button class="srs-btn again" data-rate="1"><strong>1 · Снова</strong><small>${intervals[1]}</small></button>
                <button class="srs-btn hard" data-rate="2"><strong>2 · Трудно</strong><small>${intervals[2]}</small></button>
                <button class="srs-btn good" data-rate="3"><strong>3 · Хорошо</strong><small>${intervals[3]}</small></button>
                <button class="srs-btn easy" data-rate="4"><strong>4 · Легко</strong><small>${intervals[4]}</small></button>
              </div>
            </div>
          `}
        </div>
        <div class="kbd-hint">Клавиши: <kbd>Space</kbd> перевернуть · <kbd>A</kbd> озвучить · <kbd>1</kbd>–<kbd>4</kbd> оценка</div>
      </div>
    `;

    bindFcToolbar(root, deckId);

    root.querySelector('#fcTypingToggle')?.addEventListener('change', (e) => {
      Store.setPref('fcTyping', e.target.checked);
      renderFlashcards(root, deckId, false);
    });

    root.querySelector('#fcSpeakWord')?.addEventListener('click', () => Speech.speak(card.en));
    root.querySelector('#fcSpeakEx')?.addEventListener('click', () => Speech.speak(card.example, { raw: true }));

    const doFlip = () => {
      fcState.flipped = true;
      renderFlashcards(root, deckId, false);
      if (dir === 'ru-en') Speech.speak(card.en);
    };

    root.querySelector('#fcFlipBtn')?.addEventListener('click', doFlip);

    const typeInput = root.querySelector('#fcTypeInput');
    if (typeInput) {
      typeInput.focus();
      const checkTyped = () => {
        fcState.typedVal = typeInput.value;
        fcState.typedResult = matchAnswer(typeInput.value, card.cloze, card.en);
        doFlip();
      };
      root.querySelector('#fcCheckType')?.addEventListener('click', checkTyped);
      typeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); checkTyped(); }
      });
    }

    const doRate = (rating) => {
      Store.rateCard(card.id, rating);
      fcState.doneCount += 1;
      if (rating === 1) {
        // Re-insert card 3 positions ahead in current session
        const insertAt = Math.min(fcState.queue.length, fcState.idx + 4);
        fcState.queue.splice(insertAt, 0, card);
      }
      fcState.idx += 1;
      fcState.flipped = false;
      fcState.typedVal = '';
      fcState.typedResult = null;
      fcState.resolvedDir = pickDirection(Store.getState().prefs.fcDirection);
      renderFlashcards(root, deckId, false);
    };

    root.querySelectorAll('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => doRate(Number(btn.dataset.rate)));
    });

    window.onkeydown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!fcState.flipped) doFlip();
      } else if (e.key.toLowerCase() === 'a') {
        Speech.speak(card.en);
      } else if (fcState.flipped && ['1', '2', '3', '4'].includes(e.key)) {
        doRate(Number(e.key));
      }
    };
  }

  function bindFcToolbar(root, deckId) {
    root.querySelectorAll('#fcScopeSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        fcState.scope = btn.dataset.scope;
        renderFlashcards(root, deckId, true);
      });
    });
    root.querySelectorAll('#fcDirSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Store.setPref('fcDirection', btn.dataset.dir);
        fcState.resolvedDir = pickDirection(btn.dataset.dir);
        fcState.flipped = false;
        renderFlashcards(root, deckId, false);
      });
    });
  }

  // =========================================================================
  // MODE 2: CLOZE (USE OF ENGLISH)
  // =========================================================================
  const clState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    answered: false,
    isCorrect: false,
    userAnswer: '',
    hintLevel: 0,
    options: []
  };

  function buildClozeOptions(card, allCards) {
    const target = card.cloze || card.en;
    const sameDeck = allCards.filter((c) => c.id !== card.id && c.deck === card.deck && (c.cloze || c.en));
    const samePos = sameDeck.filter((c) => c.pos === card.pos);
    const pool = samePos.length >= 3 ? samePos : (sameDeck.length >= 3 ? sameDeck : allCards.filter((c) => c.id !== card.id));
    const distractors = [];
    const seen = new Set([normalizeEn(target)]);
    for (const c of shuffle(pool)) {
      const val = c.cloze || c.en;
      const norm = normalizeEn(val);
      if (!seen.has(norm)) {
        seen.add(norm);
        distractors.push(val);
        if (distractors.length === 3) break;
      }
    }
    return shuffle([target, ...distractors]);
  }

  function maskHint(target, level) {
    if (level <= 0) return '';
    return target.split(' ').map((word) => {
      if (word.length <= 2) return word[0] + '_'.repeat(Math.max(0, word.length - 1));
      const reveal = level === 1 ? 1 : Math.ceil(word.length / 2);
      return word.slice(0, reveal) + '·'.repeat(word.length - reveal);
    }).join(' ');
  }

  function renderCloze(root, deckId, forceReset = false) {
    setCleanup(() => {
      Speech.stop();
      window.onkeydown = null;
    });

    const mode = Store.getState().prefs.clozeMode || 'choice';
    const allDeckCards = Store.getCardsByDeck(deckId).filter((c) => c.example && c.cloze && c.example.toLowerCase().includes(c.cloze.toLowerCase()));

    if (forceReset || clState.deckKey !== deckId || clState.queue.length === 0) {
      clState.deckKey = deckId;
      clState.queue = shuffle(allDeckCards);
      clState.idx = 0;
      clState.score = 0;
      clState.answered = false;
      clState.isCorrect = false;
      clState.userAnswer = '';
      clState.hintLevel = 0;
      clState.options = clState.queue[0] ? buildClozeOptions(clState.queue[0], Store.getAllCards()) : [];
    }

    const card = clState.queue[clState.idx];
    if (!card) {
      root.innerHTML = `
        <div class="page-head"><div><h1>2. Пропуски в контексте</h1><p>Режим Use of English по твоим примерам</p></div></div>
        <div class="card" style="text-align:center; padding:34px 20px;">
          <h2 style="margin:0 0 8px;">${clState.queue.length ? 'Раунд завершён!' : 'Нет примеров с пропусками в этой выборке'}</h2>
          ${clState.queue.length ? `<p style="color:var(--text-muted);">Точность: <strong>${clState.score} из ${clState.queue.length}</strong></p>` : ''}
          <button class="btn primary" id="clRestart" style="margin-top:12px;">Новый раунд</button>
        </div>
      `;
      root.querySelector('#clRestart')?.addEventListener('click', () => renderCloze(root, deckId, true));
      return;
    }

    const target = card.cloze;
    const re = new RegExp(target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const blankHtml = clState.answered
      ? `<span class="cloze-blank ${clState.isCorrect ? 'ok' : 'bad'}">${esc(target)}</span>`
      : `<span class="cloze-blank">${clState.hintLevel > 0 ? esc(maskHint(target, clState.hintLevel)) : '_______'}</span>`;

    const sentenceHtml = esc(card.example).replace(
      new RegExp(esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      blankHtml
    );

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>2. Пропуски в контексте</h1>
          <p>Предложение ${clState.idx + 1} из ${clState.queue.length} · Верно: ${clState.score}</p>
        </div>
        <div class="segmented" id="clModeSeg">
          <button class="seg-btn ${mode === 'choice' ? 'active' : ''}" data-cm="choice">4 варианта</button>
          <button class="seg-btn ${mode === 'type' ? 'active' : ''}" data-cm="type">Ввод с клавиатуры</button>
        </div>
      </div>

      <div class="card" style="max-width:720px; margin:0 auto;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
            <span class="badge">${esc(card.section)}</span>
          </div>
          <span class="badge amber">Смысл: ${esc(card.ru)}</span>
        </div>

        <div class="cloze-sentence">${sentenceHtml}</div>

        ${mode === 'choice' ? `
          <div class="options-grid">
            ${clState.options.map((opt) => {
              let cls = 'opt-btn';
              if (clState.answered) {
                if (normalizeEn(opt) === normalizeEn(target)) cls += ' correct';
                else if (normalizeEn(opt) === normalizeEn(clState.userAnswer)) cls += ' wrong';
              }
              return `<button class="${cls}" data-opt="${esc(opt)}" ${clState.answered ? 'disabled' : ''}>${esc(opt)}</button>`;
            }).join('')}
          </div>
        ` : `
          <div class="input-row">
            <input class="text-input" id="clInput" placeholder="Впиши пропущенное слово или фразу..." value="${esc(clState.userAnswer)}" ${clState.answered ? 'disabled' : ''} autocomplete="off" />
            ${!clState.answered ? `
              <button class="btn subtle" id="clHintBtn">Подсказка</button>
              <button class="btn primary" id="clSubmitBtn">Проверить</button>
            ` : ''}
          </div>
        `}

        ${clState.answered ? `
          <div class="feedback-banner ${clState.isCorrect ? 'ok' : 'bad'}">
            <strong>${clState.isCorrect ? 'Верно!' : `Правильный ответ: ${esc(target)}`}</strong>
            <div style="margin-top:4px; color:var(--text);">
              <strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}
            </div>
            ${card.note ? `<div style="margin-top:6px; font-size:12.5px; opacity:0.9;">${esc(card.note)}</div>` : ''}
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px; gap:10px; flex-wrap:wrap;">
            <button class="btn sm subtle" id="clSpeak">
              <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
              Озвучить предложение
            </button>
            <button class="btn primary" id="clNextBtn">Дальше →</button>
          </div>
        ` : ''}
      </div>
    `;

    root.querySelectorAll('#clModeSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Store.setPref('clozeMode', btn.dataset.cm);
        renderCloze(root, deckId, false);
      });
    });

    const submit = (val) => {
      if (clState.answered) return;
      clState.userAnswer = val;
      clState.isCorrect = matchAnswer(val, target, card.en);
      clState.answered = true;
      if (clState.isCorrect) {
        clState.score += 1;
        Store.recordActivity(true);
      } else {
        // Record mistake & pull card into hard/review queue
        Store.rateCard(card.id, 1);
      }
      renderCloze(root, deckId, false);
    };

    const next = () => {
      clState.idx += 1;
      clState.answered = false;
      clState.isCorrect = false;
      clState.userAnswer = '';
      clState.hintLevel = 0;
      const nextCard = clState.queue[clState.idx];
      clState.options = nextCard ? buildClozeOptions(nextCard, Store.getAllCards()) : [];
      renderCloze(root, deckId, false);
    };

    root.querySelectorAll('[data-opt]').forEach((b) => {
      b.addEventListener('click', () => submit(b.dataset.opt));
    });

    const inp = root.querySelector('#clInput');
    if (inp && !clState.answered) {
      inp.focus();
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(inp.value); }
      });
    }
    root.querySelector('#clSubmitBtn')?.addEventListener('click', () => submit(inp ? inp.value : ''));
    root.querySelector('#clHintBtn')?.addEventListener('click', () => {
      clState.hintLevel = Math.min(2, clState.hintLevel + 1);
      renderCloze(root, deckId, false);
    });
    root.querySelector('#clSpeak')?.addEventListener('click', () => Speech.speak(card.example, { raw: true }));
    root.querySelector('#clNextBtn')?.addEventListener('click', next);

    window.onkeydown = (e) => {
      if (clState.answered && e.key === 'Enter') {
        e.preventDefault();
        next();
      }
    };
  }

  // =========================================================================
  // MODE 3: C2 NUANCES (MATCHING, -ED/-ING, EMOTION SCALES, TRAPS)
  // =========================================================================
  const nState = {
    sub: 'match', // 'match' | 'eding' | 'scales' | 'traps'
    matchSetIdx: 0,
    leftOrder: [],
    rightOrder: [],
    selectedLeft: null,
    matchedIds: new Set(),
    wrongPair: null,
    mistakes: 0,
    edIdx: 0,
    edScore: 0,
    edAnswered: null,
    scaleIdx: 0,
    scalePool: [],
    scaleSlots: [null, null, null, null],
    scaleChecked: false,
    trapIdx: 0,
    trapScore: 0,
    trapAnswered: null
  };

  function initMatchBoard(setIdx) {
    const sets = window.VOCAB_BASE.mode3.matchSets;
    const set = sets[setIdx % sets.length];
    nState.matchSetIdx = setIdx % sets.length;
    nState.leftOrder = shuffle(set.pairs.map((p, i) => ({ idx: i, text: p.left, ru: p.ru })));
    nState.rightOrder = shuffle(set.pairs.map((p, i) => ({ idx: i, text: p.right, ru: p.ru })));
    nState.selectedLeft = null;
    nState.matchedIds = new Set();
    nState.wrongPair = null;
    nState.mistakes = 0;
  }

  function initScale(idx) {
    const scales = window.VOCAB_BASE.mode3.scales;
    const sc = scales[idx % scales.length];
    nState.scaleIdx = idx % scales.length;
    nState.scalePool = shuffle(sc.items.map((x, i) => ({ ...x, origIdx: i })));
    nState.scaleSlots = [null, null, null, null];
    nState.scaleChecked = false;
  }

  function renderNuances(root) {
    setCleanup(() => {
      Speech.stop();
      window.onkeydown = null;
    });

    const m3 = window.VOCAB_BASE.mode3;
    if (!nState.leftOrder.length) initMatchBoard(0);
    if (!nState.scalePool.length) initScale(0);

    const tabs = `
      <div class="study-toolbar">
        <div class="segmented" id="nuanceSubSeg">
          <button class="seg-btn ${nState.sub === 'match' ? 'active' : ''}" data-sub="match">Пары и идиомы</button>
          <button class="seg-btn ${nState.sub === 'eding' ? 'active' : ''}" data-sub="eding">-ed vs -ing</button>
          <button class="seg-btn ${nState.sub === 'scales' ? 'active' : ''}" data-sub="scales">Шкала эмоций</button>
          <button class="seg-btn ${nState.sub === 'traps' ? 'active' : ''}" data-sub="traps">Ловушки и лаба</button>
        </div>
      </div>
    `;

    let bodyHtml = '';

    if (nState.sub === 'match') {
      const set = m3.matchSets[nState.matchSetIdx];
      const allDone = nState.matchedIds.size === set.pairs.length;
      bodyHtml = `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <div>
              <h3 style="margin:0;">${esc(set.title)}</h3>
              <small style="color:var(--text-muted);">${esc(set.desc)}</small>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${m3.matchSets.map((s, i) => `
                <button class="btn sm ${i === nState.matchSetIdx ? 'primary' : 'subtle'}" data-mset="${i}">Набор ${i + 1}</button>
              `).join('')}
            </div>
          </div>

          <div class="match-board">
            <div class="match-col">
              ${nState.leftOrder.map((item) => {
                const matched = nState.matchedIds.has(item.idx);
                const sel = nState.selectedLeft === item.idx;
                const shake = nState.wrongPair && nState.wrongPair.l === item.idx;
                return `<button class="match-item ${matched ? 'matched' : ''} ${sel ? 'selected' : ''} ${shake ? 'shake' : ''}" data-left="${item.idx}" ${matched ? 'disabled' : ''}>
                  <div>${esc(item.text)}</div>
                  ${matched ? `<small style="display:block; font-size:11.5px; opacity:0.85;">${esc(item.ru)}</small>` : ''}
                </button>`;
              }).join('')}
            </div>
            <div class="match-col">
              ${nState.rightOrder.map((item) => {
                const matched = nState.matchedIds.has(item.idx);
                const shake = nState.wrongPair && nState.wrongPair.r === item.idx;
                return `<button class="match-item ${matched ? 'matched' : ''} ${shake ? 'shake' : ''}" data-right="${item.idx}" ${matched ? 'disabled' : ''}>${esc(item.text)}</button>`;
              }).join('')}
            </div>
          </div>

          ${allDone ? `
            <div class="feedback-banner ok" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
              <span><strong>Отлично!</strong> Все пары собраны (ошибок: ${nState.mistakes}).</span>
              <button class="btn sm primary" id="mNextSet">Следующий набор →</button>
            </div>
          ` : ''}
        </div>
      `;
    } else if (nState.sub === 'eding') {
      const list = m3.edIng;
      const item = list[nState.edIdx % list.length];
      const ans = nState.edAnswered;
      const sentence = esc(item.prompt).replace('___', `<span class="cloze-blank ${ans ? (ans === item.answer ? 'ok' : 'bad') : ''}">${ans ? esc(item.answer) : '_______'}</span>`);
      bodyHtml = `
        <div class="card" style="max-width:700px; margin:0 auto;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span class="badge primary">Вопрос ${(nState.edIdx % list.length) + 1} / ${list.length}</span>
            <span class="badge amber">Смысл: ${esc(item.ru)}</span>
          </div>
          <div class="cloze-sentence">${sentence}</div>
          <div class="options-grid">
            ${item.options.map((opt) => {
              let cls = 'opt-btn';
              if (ans) {
                if (opt === item.answer) cls += ' correct';
                else if (opt === ans) cls += ' wrong';
              }
              return `<button class="${cls}" data-edopt="${esc(opt)}" ${ans ? 'disabled' : ''}>${esc(opt)}</button>`;
            }).join('')}
          </div>
          ${ans ? `
            <div class="feedback-banner ${ans === item.answer ? 'ok' : 'bad'}">
              <strong>${ans === item.answer ? 'Точно!' : `Верно: ${esc(item.answer)}`}</strong> — ${esc(item.explain)}
            </div>
            <div style="text-align:right; margin-top:12px;">
              <button class="btn primary" id="edNextBtn">Следующий →</button>
            </div>
          ` : ''}
        </div>
      `;
    } else if (nState.sub === 'scales') {
      const sc = m3.scales[nState.scaleIdx];
      const usedSet = new Set(nState.scaleSlots.filter(Boolean).map((x) => x.en));
      const allFilled = nState.scaleSlots.every(Boolean);
      const isPerfect = nState.scaleChecked && nState.scaleSlots.every((x, i) => x && x.origIdx === i);

      bodyHtml = `
        <div class="card" style="max-width:720px; margin:0 auto;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <h3 style="margin:0;">${esc(sc.title)}</h3>
              <small style="color:var(--text-muted);">Нажимай слова снизу, чтобы расставить их от 1 (слабее) до 4 (сильнее). Нажми на слот, чтобы убрать.</small>
            </div>
            <span class="badge primary">Шкала ${nState.scaleIdx + 1} / ${m3.scales.length}</span>
          </div>

          <div class="scale-slots">
            ${nState.scaleSlots.map((slot, i) => {
              let cls = 'scale-slot';
              if (slot) cls += ' filled';
              if (nState.scaleChecked && slot) cls += slot.origIdx === i ? ' ok' : ' bad';
              return `<div class="${cls}" data-slot="${i}">
                <small>${i + 1}${i === 0 ? ' · слабее' : i === 3 ? ' · пик' : ''}</small>
                <strong>${slot ? esc(slot.en) : '—'}</strong>
                ${nState.scaleChecked && slot ? `<small>${esc(slot.ru)}</small>` : ''}
              </div>`;
            }).join('')}
          </div>

          <div class="scale-pool">
            ${nState.scalePool.map((item) => {
              const used = usedSet.has(item.en);
              return `<button class="btn ${used ? 'subtle' : ''}" data-pool="${esc(item.en)}" ${used || nState.scaleChecked ? 'disabled' : ''}>${esc(item.en)}</button>`;
            }).join('')}
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:16px; gap:10px; flex-wrap:wrap;">
            <button class="btn sm subtle" id="scaleReset">Сбросить</button>
            ${!nState.scaleChecked ? `
              <button class="btn primary" id="scaleCheck" ${allFilled ? '' : 'disabled'}>Проверить порядок</button>
            ` : `
              <button class="btn primary" id="scaleNext">Следующая шкала →</button>
            `}
          </div>

          ${nState.scaleChecked ? `
            <div class="feedback-banner ${isPerfect ? 'ok' : 'bad'}">
              <strong>${isPerfect ? 'Идеальная градация!' : 'Эталонная шкала:'}</strong>
              <div style="margin-top:4px;">${sc.items.map((x, i) => `${i + 1}. <b>${esc(x.en)}</b> (${esc(x.ru)})`).join(' → ')}</div>
            </div>
          ` : ''}
        </div>
      `;
    } else if (nState.sub === 'traps') {
      const list = m3.traps;
      const item = list[nState.trapIdx % list.length];
      const ans = nState.trapAnswered;
      bodyHtml = `
        <div class="card" style="max-width:720px; margin:0 auto;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <span class="badge violet">${esc(item.tag)}</span>
            <span class="badge">Вопрос ${(nState.trapIdx % list.length) + 1} / ${list.length} · Верно: ${nState.trapScore}</span>
          </div>
          <div class="cloze-sentence">${esc(item.prompt)}</div>
          <div class="options-grid">
            ${item.options.map((opt) => {
              let cls = 'opt-btn';
              if (ans) {
                if (opt === item.answer) cls += ' correct';
                else if (opt === ans) cls += ' wrong';
              }
              return `<button class="${cls}" data-topt="${esc(opt)}" ${ans ? 'disabled' : ''}>${esc(opt)}</button>`;
            }).join('')}
          </div>
          ${ans ? `
            <div class="feedback-banner ${ans === item.answer ? 'ok' : 'bad'}">
              <strong>${ans === item.answer ? 'Точно!' : `Правильно: ${esc(item.answer)}`}</strong>
              <div style="margin-top:4px; color:var(--text);">${esc(item.explain)}</div>
            </div>
            <div style="text-align:right; margin-top:12px;">
              <button class="btn primary" id="trapNextBtn">Следующая ловушка →</button>
            </div>
          ` : ''}
        </div>
      `;
    }

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>3. Оттенки C2, идиомы и ловушки</h1>
          <p>Спец-тренажёр по твоим парам синонимов, идиомам, -ed/-ing и предлогам лабы</p>
        </div>
      </div>
      ${tabs}
      ${bodyHtml}
    `;

    root.querySelectorAll('#nuanceSubSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        nState.sub = btn.dataset.sub;
        renderNuances(root);
      });
    });

    // Bindings for match
    root.querySelectorAll('[data-mset]').forEach((b) => {
      b.addEventListener('click', () => { initMatchBoard(Number(b.dataset.mset)); renderNuances(root); });
    });
    root.querySelectorAll('[data-left]').forEach((b) => {
      b.addEventListener('click', () => {
        nState.selectedLeft = Number(b.dataset.left);
        nState.wrongPair = null;
        renderNuances(root);
      });
    });
    root.querySelectorAll('[data-right]').forEach((b) => {
      b.addEventListener('click', () => {
        if (nState.selectedLeft === null) return;
        const r = Number(b.dataset.right);
        if (r === nState.selectedLeft) {
          nState.matchedIds.add(r);
          nState.selectedLeft = null;
          nState.wrongPair = null;
          Store.recordActivity(true);
        } else {
          nState.mistakes += 1;
          nState.wrongPair = { l: nState.selectedLeft, r };
          Store.recordActivity(false);
          setTimeout(() => { nState.wrongPair = null; renderNuances(root); }, 420);
        }
        renderNuances(root);
      });
    });
    root.querySelector('#mNextSet')?.addEventListener('click', () => {
      initMatchBoard(nState.matchSetIdx + 1);
      renderNuances(root);
    });

    // Bindings for -ed/-ing
    root.querySelectorAll('[data-edopt]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = m3.edIng[nState.edIdx % m3.edIng.length];
        nState.edAnswered = b.dataset.edopt;
        const ok = nState.edAnswered === item.answer;
        if (ok) nState.edScore += 1;
        Store.recordActivity(ok);
        renderNuances(root);
      });
    });
    root.querySelector('#edNextBtn')?.addEventListener('click', () => {
      nState.edIdx += 1;
      nState.edAnswered = null;
      renderNuances(root);
    });

    // Bindings for scales
    root.querySelectorAll('[data-pool]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = nState.scalePool.find((x) => x.en === b.dataset.pool);
        const emptyIdx = nState.scaleSlots.findIndex((s) => s === null);
        if (item && emptyIdx >= 0) {
          nState.scaleSlots[emptyIdx] = item;
          renderNuances(root);
        }
      });
    });
    root.querySelectorAll('[data-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        if (nState.scaleChecked) return;
        nState.scaleSlots[Number(el.dataset.slot)] = null;
        renderNuances(root);
      });
    });
    root.querySelector('#scaleReset')?.addEventListener('click', () => {
      nState.scaleSlots = [null, null, null, null];
      nState.scaleChecked = false;
      renderNuances(root);
    });
    root.querySelector('#scaleCheck')?.addEventListener('click', () => {
      nState.scaleChecked = true;
      const ok = nState.scaleSlots.every((x, i) => x && x.origIdx === i);
      Store.recordActivity(ok);
      renderNuances(root);
    });
    root.querySelector('#scaleNext')?.addEventListener('click', () => {
      initScale(nState.scaleIdx + 1);
      renderNuances(root);
    });

    // Bindings for traps
    root.querySelectorAll('[data-topt]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = m3.traps[nState.trapIdx % m3.traps.length];
        nState.trapAnswered = b.dataset.topt;
        const ok = nState.trapAnswered === item.answer;
        if (ok) nState.trapScore += 1;
        Store.recordActivity(ok);
        renderNuances(root);
      });
    });
    root.querySelector('#trapNextBtn')?.addEventListener('click', () => {
      nState.trapIdx += 1;
      nState.trapAnswered = null;
      renderNuances(root);
    });
  }

  // =========================================================================
  // MODE 4: AUDIO SPRINT & HANDS-FREE ROAD PLAYER
  // =========================================================================
  const auState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    answered: false,
    isCorrect: false,
    userAnswer: '',
    options: [],
    playerRunning: false,
    playerStep: 'idle', // 'en' | 'ru' | 'ex'
    playerTimer: null
  };

  function buildRuOptions(card, allCards) {
    const distractors = [];
    const seen = new Set([card.ru.toLowerCase()]);
    const pool = shuffle(allCards.filter((c) => c.id !== card.id));
    for (const c of pool) {
      const k = c.ru.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        distractors.push(c.ru);
        if (distractors.length === 3) break;
      }
    }
    return shuffle([card.ru, ...distractors]);
  }

  function stopRoadPlayer() {
    auState.playerRunning = false;
    auState.playerStep = 'idle';
    if (auState.playerTimer) {
      clearTimeout(auState.playerTimer);
      auState.playerTimer = null;
    }
    Speech.stop();
  }

  function renderAudioSprint(root, deckId, forceReset = false) {
    setCleanup(() => {
      stopRoadPlayer();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    const mode = prefs.audioMode || 'choice'; // 'choice' | 'dictation' | 'player'
    const cards = Store.getCardsByDeck(deckId);

    if (forceReset || auState.deckKey !== deckId || auState.queue.length === 0) {
      stopRoadPlayer();
      auState.deckKey = deckId;
      auState.queue = shuffle(cards);
      auState.idx = 0;
      auState.score = 0;
      auState.answered = false;
      auState.isCorrect = false;
      auState.userAnswer = '';
      auState.options = auState.queue[0] ? buildRuOptions(auState.queue[0], Store.getAllCards()) : [];
    }

    const card = auState.queue[auState.idx];
    const rateBtns = [0.75, 0.95, 1.1].map((r) =>
      `<button class="seg-btn ${prefs.rate === r ? 'active' : ''}" data-rateval="${r}">${r}x</button>`
    ).join('');

    const headerHtml = `
      <div class="page-head">
        <div>
          <h1>4. На слух (Аудио-спринт)</h1>
          <p>Тренировка восприятия на слух и произношения · Удобно в наушниках</p>
        </div>
        <div class="segmented" id="auRateSeg">${rateBtns}</div>
      </div>
      <div class="study-toolbar">
        <div class="segmented" id="auModeSeg">
          <button class="seg-btn ${mode === 'choice' ? 'active' : ''}" data-am="choice">4 перевода</button>
          <button class="seg-btn ${mode === 'dictation' ? 'active' : ''}" data-am="dictation">Диктант</button>
          <button class="seg-btn ${mode === 'player' ? 'active' : ''}" data-am="player">Плеер в дорогу</button>
        </div>
        ${!Speech.isSupported() ? '<span class="badge danger">Браузер не поддерживает SpeechSynthesis</span>' : ''}
      </div>
    `;

    if (!card) {
      root.innerHTML = `${headerHtml}<div class="card" style="text-align:center; padding:32px;"><h2>Раунд завершён!</h2><p>Верно: ${auState.score} из ${auState.queue.length}</p><button class="btn primary" id="auRestart">Ещё раз</button></div>`;
      bindAuToolbar(root, deckId);
      root.querySelector('#auRestart')?.addEventListener('click', () => renderAudioSprint(root, deckId, true));
      return;
    }

    if (mode === 'player') {
      root.innerHTML = `
        ${headerHtml}
        <div class="card" style="max-width:680px; margin:0 auto; text-align:center;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
            <span class="badge">${auState.idx + 1} / ${auState.queue.length}</span>
          </div>
          <div class="audio-orb-wrap">
            <button class="audio-orb ${auState.playerRunning ? 'playing' : ''}" id="auPlayerToggle" aria-label="Старт/Пауза">
              ${auState.playerRunning
                ? '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
                : '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>'}
            </button>
            <small style="color:var(--text-muted);">${auState.playerRunning ? 'Идёт цикл: EN слово → RU перевод → EN пример' : 'Нажми Play — плеер будет сам листать слова'}</small>
          </div>
          <h2 class="fc-word" style="margin-top:8px;">${esc(card.en)}</h2>
          ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
          <p class="fc-ru" style="margin-top:10px;">${esc(card.ru)}</p>
          ${card.example ? `<div class="example-box" style="text-align:left; margin-top:12px;"><span>${highlightInSentence(card.example, card.cloze || card.en)}</span></div>` : ''}
          <div style="display:flex; justify-content:center; gap:10px; margin-top:16px;">
            <button class="btn subtle" id="auPrev">← Предыдущее</button>
            <button class="btn subtle" id="auNext">Следующее →</button>
          </div>
        </div>
      `;
      bindAuToolbar(root, deckId);

      const runCycle = async () => {
        if (!auState.playerRunning) return;
        const c = auState.queue[auState.idx];
        if (!c) { stopRoadPlayer(); renderAudioSprint(root, deckId, false); return; }
        await Speech.speak(c.en);
        if (!auState.playerRunning) return;
        await new Promise((r) => { auState.playerTimer = setTimeout(r, 700); });
        if (!auState.playerRunning) return;
        await Speech.speak(c.ru, { lang: 'ru-RU', rate: 1.05 });
        if (!auState.playerRunning) return;
        if (c.example) {
          await new Promise((r) => { auState.playerTimer = setTimeout(r, 500); });
          if (!auState.playerRunning) return;
          await Speech.speak(c.example, { raw: true });
        }
        if (!auState.playerRunning) return;
        auState.playerTimer = setTimeout(() => {
          if (!auState.playerRunning) return;
          auState.idx = (auState.idx + 1) % auState.queue.length;
          renderAudioSprint(root, deckId, false);
          runCycle();
        }, 1200);
      };

      root.querySelector('#auPlayerToggle')?.addEventListener('click', () => {
        if (auState.playerRunning) {
          stopRoadPlayer();
          renderAudioSprint(root, deckId, false);
        } else {
          auState.playerRunning = true;
          renderAudioSprint(root, deckId, false);
          runCycle();
        }
      });
      root.querySelector('#auPrev')?.addEventListener('click', () => {
        const was = auState.playerRunning;
        stopRoadPlayer();
        auState.idx = (auState.idx - 1 + auState.queue.length) % auState.queue.length;
        auState.playerRunning = was;
        renderAudioSprint(root, deckId, false);
        if (was) runCycle();
      });
      root.querySelector('#auNext')?.addEventListener('click', () => {
        const was = auState.playerRunning;
        stopRoadPlayer();
        auState.idx = (auState.idx + 1) % auState.queue.length;
        auState.playerRunning = was;
        renderAudioSprint(root, deckId, false);
        if (was) runCycle();
      });
      return;
    }

    // Choice or Dictation mode
    root.innerHTML = `
      ${headerHtml}
      <div class="card" style="max-width:680px; margin:0 auto;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
          <span class="badge">${auState.idx + 1} / ${auState.queue.length} · Верно: ${auState.score}</span>
        </div>

        <div class="audio-orb-wrap">
          <button class="audio-orb" id="auPlayBtn" title="Прослушать">
            <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>
          </button>
          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <button class="btn sm subtle" id="auPlaySlow">Медленно (0.7x)</button>
            ${card.example ? '<button class="btn sm subtle" id="auPlayCtx">Услышать в предложении</button>' : ''}
          </div>
        </div>

        ${mode === 'choice' ? `
          <div class="options-grid">
            ${auState.options.map((opt) => {
              let cls = 'opt-btn';
              if (auState.answered) {
                if (opt === card.ru) cls += ' correct';
                else if (opt === auState.userAnswer) cls += ' wrong';
              }
              return `<button class="${cls}" data-auopt="${esc(opt)}" ${auState.answered ? 'disabled' : ''}>${esc(opt)}</button>`;
            }).join('')}
          </div>
        ` : `
          <div class="input-row" style="margin-top:10px;">
            <input class="text-input" id="auDictInput" placeholder="Набери услышанное слово по-английски..." value="${esc(auState.userAnswer)}" ${auState.answered ? 'disabled' : ''} autocomplete="off" />
            ${!auState.answered ? '<button class="btn primary" id="auDictCheck">Проверить</button>' : ''}
          </div>
        `}

        ${auState.answered ? `
          <div class="feedback-banner ${auState.isCorrect ? 'ok' : 'bad'}">
            <strong>${auState.isCorrect ? 'Верно!' : 'Запомни это слово:'}</strong>
            <div style="margin-top:5px; color:var(--text);">
              <strong style="font-family:var(--font-serif); font-size:18px;">${esc(card.en)}</strong>
              ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}
            </div>
            ${card.example ? `<div style="margin-top:6px; font-size:13px; color:var(--text-muted);">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}
          </div>
          <div style="text-align:right; margin-top:12px;">
            <button class="btn primary" id="auNextQ">Следующее →</button>
          </div>
        ` : ''}
      </div>
    `;

    bindAuToolbar(root, deckId);

    // Auto-speak on fresh card
    if (!auState.answered) {
      Speech.speak(card.en);
    }

    root.querySelector('#auPlayBtn')?.addEventListener('click', () => Speech.speak(card.en));
    root.querySelector('#auPlaySlow')?.addEventListener('click', () => Speech.speak(card.en, { rate: 0.7 }));
    root.querySelector('#auPlayCtx')?.addEventListener('click', () => Speech.speak(card.example, { raw: true }));

    const answer = (val, isDict = false) => {
      if (auState.answered) return;
      auState.userAnswer = val;
      auState.isCorrect = isDict ? matchAnswer(val, card.cloze, card.en) : val === card.ru;
      auState.answered = true;
      if (auState.isCorrect) {
        auState.score += 1;
        Store.recordActivity(true);
      } else {
        Store.rateCard(card.id, 1);
      }
      renderAudioSprint(root, deckId, false);
    };

    const nextQ = () => {
      auState.idx += 1;
      auState.answered = false;
      auState.isCorrect = false;
      auState.userAnswer = '';
      const nc = auState.queue[auState.idx];
      auState.options = nc ? buildRuOptions(nc, Store.getAllCards()) : [];
      renderAudioSprint(root, deckId, false);
    };

    root.querySelectorAll('[data-auopt]').forEach((b) => {
      b.addEventListener('click', () => answer(b.dataset.auopt, false));
    });

    const dinp = root.querySelector('#auDictInput');
    if (dinp && !auState.answered) {
      dinp.focus();
      dinp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); answer(dinp.value, true); }
      });
    }
    root.querySelector('#auDictCheck')?.addEventListener('click', () => answer(dinp ? dinp.value : '', true));
    root.querySelector('#auNextQ')?.addEventListener('click', nextQ);

    window.onkeydown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key.toLowerCase() === 'r') Speech.speak(card.en);
      if (auState.answered && e.key === 'Enter') nextQ();
    };
  }

  function bindAuToolbar(root, deckId) {
    root.querySelectorAll('#auModeSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopRoadPlayer();
        Store.setPref('audioMode', btn.dataset.am);
        renderAudioSprint(root, deckId, false);
      });
    });
    root.querySelectorAll('#auRateSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Store.setPref('rate', Number(btn.dataset.rateval));
        renderAudioSprint(root, deckId, false);
      });
    });
  }

  // =========================================================================
  // MODE 5: SPEAK & WRITE (MINI-STORY OUTPUT)
  // =========================================================================
  const spState = {
    deckKey: '',
    count: 4,
    oralMode: false,
    targets: [],
    text: '',
    manualUsed: new Set(),
    inspectedId: null,
    timerSec: 60,
    timerId: null
  };

  function pickTargetWords(deckId, count) {
    const cards = Store.getCardsByDeck(deckId);
    const srs = Store.getState().srs;
    // Prioritize learning/hard cards first, then fresh, then mastered
    const scored = cards.map((c) => {
      const s = srs[c.id];
      let weight = Math.random();
      if (s && s.lapses > 0) weight += 2.2;
      else if (s && s.interval < 14) weight += 1.5;
      else if (!s) weight += 1.0;
      return { c, weight };
    }).sort((a, b) => b.weight - a.weight);
    return scored.slice(0, Math.min(count, scored.length)).map((x) => x.c);
  }

  function isWordUsedInText(card, text) {
    if (!text) return false;
    const t = normalizeEn(text);
    const rawPieces = card.en
      .replace(/\([^)]*\)/g, '')
      .split('/')
      .map((p) => normalizeEn(p).replace(/^to\s+/, '').trim())
      .filter(Boolean);

    for (const phrase of rawPieces) {
      if (t.includes(phrase)) return true;
      const words = phrase.split(' ').filter((w) => w.length >= 3 && !['the', 'one', 'ones', 'somebody', 'someone', 'something', 'with', 'from', 'into'].includes(w));
      if (words.length === 1) {
        const stem = words[0].length >= 5 ? words[0].slice(0, Math.max(4, words[0].length - 2)) : words[0];
        if (new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t)) return true;
      } else if (words.length >= 2) {
        const matchedAll = words.every((w) => {
          const stem = w.length >= 5 ? w.slice(0, w.length - 1) : w;
          return new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t);
        });
        if (matchedAll) return true;
      }
    }
    return false;
  }

  function stopSpeakTimer() {
    if (spState.timerId) {
      clearInterval(spState.timerId);
      spState.timerId = null;
    }
  }

  function renderSpeakMode(root, deckId, forceNew = false) {
    setCleanup(() => {
      stopSpeakTimer();
      Speech.stop();
      window.onkeydown = null;
    });

    if (forceNew || spState.deckKey !== deckId || !spState.targets.length) {
      stopSpeakTimer();
      spState.deckKey = deckId;
      spState.targets = pickTargetWords(deckId, spState.count);
      spState.text = '';
      spState.manualUsed = new Set();
      spState.inspectedId = null;
      spState.timerSec = 60;
    }

    const usedMap = new Map();
    spState.targets.forEach((c) => {
      const used = spState.oralMode ? spState.manualUsed.has(c.id) : isWordUsedInText(c, spState.text);
      usedMap.set(c.id, used);
    });
    const usedCount = [...usedMap.values()].filter(Boolean).length;
    const inspected = spState.targets.find((c) => c.id === spState.inspectedId);
    const stories = Store.getState().stories || [];

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>5. Вывод в речь (Мини-история)</h1>
          <p>Свяжи 3–5 новых слов в короткую ситуацию — так они быстрее переходят в актив</p>
        </div>
        <div class="segmented" id="spCountSeg">
          ${[3, 4, 5].map((n) => `<button class="seg-btn ${spState.count === n ? 'active' : ''}" data-cnt="${n}">${n} слов</button>`).join('')}
        </div>
      </div>

      <div class="study-toolbar">
        <div class="segmented" id="spTypeSeg">
          <button class="seg-btn ${!spState.oralMode ? 'active' : ''}" data-oral="0">Письменно (автопроверка слов)</button>
          <button class="seg-btn ${spState.oralMode ? 'active' : ''}" data-oral="1">Устно (таймер 60 сек)</button>
        </div>
        <button class="btn sm" id="spRefresh">Другие слова</button>
      </div>

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong id="spUsedCounter">Используй эти слова (${usedCount}/${spState.targets.length}):</strong>
          <small style="color:var(--text-soft);">Нажми на слово для подсказки и озвучки${spState.oralMode ? ' (повторно — отметить)' : ''}</small>
        </div>

        <div class="target-chips" id="spChips">
          ${spState.targets.map((c) => {
            const used = usedMap.get(c.id);
            return `<button class="word-chip ${used ? 'used' : ''}" data-chip="${esc(c.id)}">
              <strong>${used ? '✓ ' : ''}${esc(c.en)}</strong>
              <small>${esc(c.ru)}</small>
            </button>`;
          }).join('')}
        </div>

        ${inspected ? `
          <div class="example-box" style="margin-bottom:14px;">
            <div>
              <strong>${esc(inspected.en)}</strong> ${inspected.ipa ? `<span class="dict-ipa">${esc(inspected.ipa)}</span>` : ''} — ${esc(inspected.ru)}
              ${inspected.example ? `<div style="margin-top:4px; color:var(--text-muted); font-size:13.5px;">${highlightInSentence(inspected.example, inspected.cloze || inspected.en)}</div>` : ''}
            </div>
            <button class="icon-btn sm" id="spSpeakInsp"><svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg></button>
          </div>
        ` : ''}

        ${!spState.oralMode ? `
          <textarea class="story-area" id="spTextarea" placeholder="Напиши 2–5 предложений на английском, стараясь естественно вплести все слова выше...">${esc(spState.text)}</textarea>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn primary" id="spSaveStory" ${!spState.text.trim() ? 'disabled' : ''}>Сохранить и засчитать в SRS</button>
              <button class="btn subtle" id="spCopyPrompt" ${!spState.text.trim() ? 'disabled' : ''}>Скопировать для проверки</button>
            </div>
            <small style="color:var(--text-soft);">Слова подсвечиваются зелёным по мере ввода</small>
          </div>
        ` : `
          <div style="text-align:center; padding:18px 10px; background:var(--bg); border-radius:14px; border:1px solid var(--border);">
            <div style="font-size:38px; font-weight:800; font-family:var(--font-mono); color:var(--primary);" id="spTimerDisp">${spState.timerSec}s</div>
            <p style="margin:6px 0 14px; color:var(--text-muted); font-size:13.5px;">Расскажи короткую историю вслух и отмечай использованные слова</p>
            <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
              <button class="btn primary" id="spTimerToggle">${spState.timerId ? 'Пауза' : 'Старт таймера'}</button>
              <button class="btn subtle" id="spTimerReset">Сброс 60с</button>
              <button class="btn" id="spOralCredit" ${usedCount === 0 ? 'disabled' : ''}>Засчитать отмеченные (${usedCount})</button>
            </div>
          </div>
        `}
      </div>

      ${stories.length ? `
        <div class="section-label">Журнал твоих мини-историй (${stories.length})</div>
        <div class="card">
          ${stories.slice(0, 8).map((st) => `
            <div class="story-history-item">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                <div style="display:flex; gap:5px; flex-wrap:wrap;">
                  ${(st.words || []).map((w) => `<span class="badge primary">${esc(w)}</span>`).join('')}
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <small style="color:var(--text-soft);">${new Date(st.date).toLocaleDateString('ru-RU')}</small>
                  <button class="icon-btn sm" data-delstory="${esc(st.id)}" title="Удалить">
                    <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>
                  </button>
                </div>
              </div>
              <div style="font-size:14px; white-space:pre-wrap;">${esc(st.text)}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;

    root.querySelectorAll('#spCountSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        spState.count = Number(b.dataset.cnt);
        renderSpeakMode(root, deckId, true);
      });
    });
    root.querySelectorAll('#spTypeSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        stopSpeakTimer();
        spState.oralMode = b.dataset.oral === '1';
        renderSpeakMode(root, deckId, false);
      });
    });
    root.querySelector('#spRefresh')?.addEventListener('click', () => renderSpeakMode(root, deckId, true));

    root.querySelectorAll('[data-chip]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const id = chip.dataset.chip;
        const card = spState.targets.find((c) => c.id === id);
        if (card) Speech.speak(card.en);
        if (spState.oralMode) {
          if (spState.manualUsed.has(id)) spState.manualUsed.delete(id);
          else spState.manualUsed.add(id);
        }
        spState.inspectedId = spState.inspectedId === id ? null : id;
        renderSpeakMode(root, deckId, false);
      });
    });

    root.querySelector('#spSpeakInsp')?.addEventListener('click', () => {
      if (inspected) Speech.speak(inspected.example || inspected.en, { raw: Boolean(inspected.example) });
    });

    const ta = root.querySelector('#spTextarea');
    if (ta) {
      ta.addEventListener('input', () => {
        spState.text = ta.value;
        // Live update chips without losing focus
        let cnt = 0;
        spState.targets.forEach((c) => {
          const used = isWordUsedInText(c, spState.text);
          if (used) cnt++;
          const el = root.querySelector(`[data-chip="${CSS.escape(c.id)}"]`);
          if (el) {
            el.classList.toggle('used', used);
            const strong = el.querySelector('strong');
            if (strong) strong.textContent = (used ? '✓ ' : '') + c.en;
          }
        });
        const cntEl = root.querySelector('#spUsedCounter');
        if (cntEl) cntEl.textContent = `Используй эти слова (${cnt}/${spState.targets.length}):`;
        const saveBtn = root.querySelector('#spSaveStory');
        const copyBtn = root.querySelector('#spCopyPrompt');
        if (saveBtn) saveBtn.disabled = !spState.text.trim();
        if (copyBtn) copyBtn.disabled = !spState.text.trim();
      });
    }

    root.querySelector('#spSaveStory')?.addEventListener('click', () => {
      const usedCards = spState.targets.filter((c) => isWordUsedInText(c, spState.text));
      Store.addStory({
        words: spState.targets.map((c) => c.en),
        text: spState.text.trim()
      });
      usedCards.forEach((c) => Store.rateCard(c.id, 3));
      App.toast(`Сохранено! Засчитано слов в SRS: ${usedCards.length}`);
      renderSpeakMode(root, deckId, true);
    });

    root.querySelector('#spCopyPrompt')?.addEventListener('click', async () => {
      const wordsList = spState.targets.map((c) => c.en).join(', ');
      const payload = `Проверь естественность, грамматику и точность употребления целевых слов (${wordsList}) в этом коротком тексте:\n\n${spState.text.trim()}`;
      try {
        await navigator.clipboard.writeText(payload);
        App.toast('Текст с подсказкой скопирован в буфер');
      } catch {
        App.toast('Не удалось скопировать — выдели текст вручную');
      }
    });

    root.querySelector('#spTimerToggle')?.addEventListener('click', () => {
      if (spState.timerId) {
        stopSpeakTimer();
        renderSpeakMode(root, deckId, false);
      } else {
        if (spState.timerSec <= 0) spState.timerSec = 60;
        spState.timerId = setInterval(() => {
          spState.timerSec -= 1;
          const el = root.querySelector('#spTimerDisp');
          if (el) el.textContent = `${spState.timerSec}s`;
          if (spState.timerSec <= 0) {
            stopSpeakTimer();
            App.toast('Время вышло! Отметь слова, которые успел использовать.');
            renderSpeakMode(root, deckId, false);
          }
        }, 1000);
        renderSpeakMode(root, deckId, false);
      }
    });

    root.querySelector('#spTimerReset')?.addEventListener('click', () => {
      stopSpeakTimer();
      spState.timerSec = 60;
      renderSpeakMode(root, deckId, false);
    });

    root.querySelector('#spOralCredit')?.addEventListener('click', () => {
      spState.targets.filter((c) => spState.manualUsed.has(c.id)).forEach((c) => Store.rateCard(c.id, 3));
      App.toast(`Засчитано в SRS: ${usedCount} слов`);
      renderSpeakMode(root, deckId, true);
    });

    root.querySelectorAll('[data-delstory]').forEach((b) => {
      b.addEventListener('click', () => {
        Store.deleteStory(b.dataset.delstory);
        renderSpeakMode(root, deckId, false);
      });
    });
  }

  window.Modes = {
    renderFlashcards,
    renderCloze,
    renderNuances,
    renderAudioSprint,
    renderSpeakMode,
    cleanup: () => setCleanup(null),
    esc,
    highlightInSentence
  };
})();
