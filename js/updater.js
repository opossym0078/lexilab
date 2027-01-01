// LexiLab Auto-Updater: Android WebView Differential OTA / APK Bridge + PWA Service Worker Refresh
(function () {
  const CHECK_THROTTLE_MS = 15 * 60 * 1000;
  const listeners = new Set();

  const state = {
    mode: 'web',
    pending: null,
    status: 'idle',
    message: '',
    progress: -1,
    version: null
  };

  let initialized = false;
  let swReg = null;
  let hadSwController = false;
  let lastSwCheckMs = 0;
  let manualSwCheck = false;
  let shownReadyKey = '';

  function hasNativeOtaBridge() {
    return Boolean(
      window.LexiLabApp &&
      typeof window.LexiLabApp.getPendingUpdate === 'function' &&
      typeof window.LexiLabApp.applyUpdate === 'function'
    );
  }

  function notify() {
    const snap = getState();
    listeners.forEach((fn) => {
      try { fn(snap); } catch (_) {}
    });
  }

  function showToast(msg, opts) {
    if (window.App && typeof window.App.toast === 'function') {
      window.App.toast(msg, opts);
    }
  }

  function readNativeVersion() {
    if (!window.LexiLabApp || typeof window.LexiLabApp.getAppVersion !== 'function') return null;
    try {
      const parsed = JSON.parse(window.LexiLabApp.getAppVersion() || '{}');
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function handleReadyPayload(payload, forceToast = false) {
    if (!payload || typeof payload !== 'object') return;
    state.pending = payload;
    state.status = 'ready';
    state.progress = -1;
    state.message = payload.type === 'apk'
      ? 'Доступна новая версия APK'
      : 'Обновление загружено и готово';

    const readyKey = `${payload.type}:${payload.bundleHash || payload.buildNumber || 'pwa'}`;
    notify();

    if (forceToast || shownReadyKey !== readyKey) {
      shownReadyKey = readyKey;
      if (payload.type === 'apk') {
        showToast('Доступна новая версия APK', {
          actionLabel: 'Установить',
          duration: 12000,
          onAction: () => apply()
        });
      } else {
        const label = payload.buildNumber ? `Доступно обновление (сборка ${payload.buildNumber})` : 'Доступно обновление';
        showToast(label, {
          actionLabel: 'Обновить',
          duration: 10000,
          onAction: () => apply()
        });
      }
    }
  }

  function handleNativeStatus(detail) {
    if (!detail || typeof detail !== 'object') return;
    state.status = detail.state || 'idle';
    state.message = detail.message || '';
    state.progress = typeof detail.progress === 'number' ? detail.progress : -1;
    notify();

    if (detail.state === 'up-to-date') {
      showToast(detail.message || 'Установлена последняя версия');
    } else if (detail.state === 'offline') {
      showToast(detail.message || 'Нет подключения к интернету');
    } else if (detail.state === 'need-install-permission') {
      showToast(detail.message || 'Разреши установку для LexiLab и вернись назад', { duration: 7000 });
    } else if (detail.state === 'installing-apk') {
      showToast(detail.message || 'Запускаю установщик Android...', { duration: 5000 });
    } else if (detail.state === 'error' || detail.state === 'apk-error') {
      showToast(detail.message || 'Не удалось проверить обновления', { duration: 5000 });
    }
  }

  function initNative() {
    state.mode = 'native';
    state.version = readNativeVersion();

    // Unregister any legacy WebView Service Worker so CacheStorage never shadows OTA releases
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
    }

    window.addEventListener('lexilab-update-ready', (e) => {
      handleReadyPayload(e.detail, true);
    });
    window.addEventListener('lexilab-update-status', (e) => {
      handleNativeStatus(e.detail);
    });

    // Catch updates that finished downloading before JS listeners attached
    try {
      const raw = window.LexiLabApp.getPendingUpdate();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.type) {
          handleReadyPayload(parsed, false);
        }
      }
    } catch (_) {}

    notify();
  }

  function triggerSwUpdate(manual) {
    if (!swReg) {
      if (manual) showToast('Обновления недоступны в этом режиме');
      return;
    }
    if (navigator.onLine === false) {
      if (manual) showToast('Нет подключения к интернету');
      return;
    }
    const now = Date.now();
    if (!manual && (now - lastSwCheckMs) < CHECK_THROTTLE_MS) return;
    lastSwCheckMs = now;

    if (manual) {
      manualSwCheck = true;
      state.status = 'checking';
      state.message = 'Проверяю обновления...';
      notify();
    }

    swReg.update()
      .then(() => {
        if (!manual) return;
        setTimeout(() => {
          if (!manualSwCheck) return;
          if (!swReg.installing && !swReg.waiting && !state.pending) {
            manualSwCheck = false;
            state.status = 'up-to-date';
            state.message = 'Установлена последняя версия';
            notify();
            showToast('Установлена последняя версия');
          }
        }, 1200);
      })
      .catch(() => {
        if (!manual) return;
        manualSwCheck = false;
        state.status = 'error';
        state.message = 'Не удалось проверить обновления';
        notify();
        showToast('Не удалось проверить обновления');
      });
  }

  function initPwa() {
    if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http') || window.LexiLabApp) {
      state.mode = window.LexiLabApp ? 'native-legacy' : 'web';
      notify();
      return;
    }

    state.mode = 'pwa';
    hadSwController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadSwController) {
        hadSwController = true;
        return;
      }
      manualSwCheck = false;
      handleReadyPayload({ type: 'pwa' }, true);
    });

    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swReg = reg;
        lastSwCheckMs = Date.now();
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          if (hadSwController) {
            state.status = 'downloading';
            state.message = 'Загружаю обновление...';
            notify();
          }
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && hadSwController) {
              manualSwCheck = false;
              handleReadyPayload({ type: 'pwa' }, true);
            }
          });
        });
        notify();
      })
      .catch(() => {});

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') triggerSwUpdate(false);
    });
    window.addEventListener('online', () => triggerSwUpdate(false));
    notify();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    if (hasNativeOtaBridge()) {
      initNative();
    } else {
      initPwa();
    }
  }

  function check() {
    if (hasNativeOtaBridge() && typeof window.LexiLabApp.checkUpdate === 'function') {
      try {
        window.LexiLabApp.checkUpdate();
      } catch (_) {
        showToast('Не удалось проверить обновления');
      }
      return;
    }
    if (state.mode === 'pwa') {
      triggerSwUpdate(true);
      return;
    }
    showToast('Автообновление доступно в PWA и Android-приложении');
  }

  function apply() {
    const p = state.pending;
    if (!p) return;

    if (p.type === 'ota' && hasNativeOtaBridge()) {
      try {
        window.LexiLabApp.applyUpdate();
      } catch (_) {
        location.reload();
      }
      return;
    }

    if (p.type === 'apk' && window.LexiLabApp) {
      if (p.canDirectInstall && typeof window.LexiLabApp.installPendingApk === 'function') {
        try {
          window.LexiLabApp.installPendingApk();
          return;
        } catch (_) {}
      }
      if (p.url && typeof window.LexiLabApp.openExternalUrl === 'function') {
        try {
          window.LexiLabApp.openExternalUrl(p.url);
          return;
        } catch (_) {}
      }
      if (p.url) {
        window.open(p.url, '_blank', 'noopener');
      }
      return;
    }

    if (p.type === 'pwa') {
      location.reload();
    }
  }

  function getState() {
    return {
      mode: state.mode,
      pending: state.pending ? Object.assign({}, state.pending) : null,
      status: state.status,
      message: state.message,
      progress: state.progress,
      version: state.version ? Object.assign({}, state.version) : null
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  window.Updater = {
    init,
    check,
    apply,
    getState,
    subscribe
  };
})();
