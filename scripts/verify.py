#!/usr/bin/env python3
"""LexiLab integrity, PWA cache, Android template, and headless E2E verification suite."""

import argparse
import functools
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def fail(msg):
    print(f"[FAIL] {msg}", file=sys.stderr)
    return msg


def run_static_checks():
    errors = []

    def check(cond, msg):
        if not cond:
            errors.append(fail(msg))

    # 1. Data integrity: vocab-data.js
    vocab_path = ROOT / "data" / "vocab-data.js"
    check(vocab_path.is_file(), "Missing data/vocab-data.js")
    if vocab_path.is_file():
        raw = vocab_path.read_text(encoding="utf-8")
        m = re.search(r"window\.VOCAB_BASE\s*=\s*(\{.*\})\s*;?\s*$", raw, re.S)
        check(m is not None, "Could not parse window.VOCAB_BASE JSON")
        vb = json.loads(m.group(1)) if m else {}
        decks = vb.get("decks", [])
        cards = vb.get("cards", [])
        check(len(decks) >= 1, "No decks in vocab-data.js")
        check(len(cards) >= 1, "No cards in vocab-data.js")

        deck_ids = {d.get("id") for d in decks}
        seen_ids = set()
        for c in cards:
            cid = c.get("id", "")
            check(bool(cid), "Card with empty id")
            check(cid not in seen_ids, f"Duplicate card id: {cid}")
            seen_ids.add(cid)
            check(c.get("deck") in deck_ids, f"Card {cid} references unknown deck {c.get('deck')}")
            check(bool((c.get("en") or "").strip()), f"Card {cid} has empty 'en'")
            check(bool((c.get("ru") or "").strip()), f"Card {cid} has empty 'ru'")
            if c.get("example") and c.get("cloze"):
                check(
                    c["cloze"].lower() in c["example"].lower(),
                    f"Card {cid} cloze '{c['cloze']}' not found in example",
                )

        m3 = vb.get("mode3", {})
        for key in ("matchSets", "edIng", "scales", "traps"):
            check(isinstance(m3.get(key), list) and len(m3[key]) > 0, f"mode3.{key} missing or empty")

        # 2. Distractors integrity
        dist_path = ROOT / "data" / "distractors.js"
        check(dist_path.is_file(), "Missing data/distractors.js")
        if dist_path.is_file():
            draw = dist_path.read_text(encoding="utf-8")
            ru_m = re.search(r"window\.VOCAB_DISTRACTORS\s*=\s*(\{.*?\})\s*;", draw, re.S)
            en_m = re.search(r"window\.VOCAB_EN_DISTRACTORS\s*=\s*(\{.*?\})\s*;", draw, re.S)
            check(ru_m is not None, "Could not parse VOCAB_DISTRACTORS")
            check(en_m is not None, "Could not parse VOCAB_EN_DISTRACTORS")
            if ru_m and en_m:
                ru_d = json.loads(ru_m.group(1))
                en_d = json.loads(en_m.group(1))
                check(set(ru_d.keys()) == seen_ids, f"RU distractors mismatch: missing={seen_ids - set(ru_d)}, extra={set(ru_d) - seen_ids}")
                check(set(en_d.keys()) == seen_ids, f"EN distractors mismatch: missing={seen_ids - set(en_d)}, extra={set(en_d) - seen_ids}")
                for cid in seen_ids:
                    rlist = [x for x in (ru_d.get(cid) or []) if str(x).strip()]
                    elist = [x for x in (en_d.get(cid) or []) if str(x).strip()]
                    check(len(rlist) >= 4, f"Card {cid} has < 4 RU distractors")
                    check(len(elist) >= 4, f"Card {cid} has < 4 EN distractors")

        # 3. Audio coverage
        for sub in ("uk", "us", "ex"):
            adir = ROOT / "audio" / sub
            check(adir.is_dir(), f"Missing audio/{sub} directory")
            if adir.is_dir():
                files = {p.stem: p for p in adir.iterdir() if p.suffix.lower() == ".mp3"}
                check(set(files.keys()) == seen_ids, f"audio/{sub} mismatch: missing={seen_ids - set(files)}, extra={set(files) - seen_ids}")
                for cid, p in files.items():
                    check(p.stat().st_size > 100, f"audio/{sub}/{p.name} looks empty/corrupt")

    # 4. PWA manifest & sw.js ASSETS sync
    index_html = (ROOT / "index.html").read_text(encoding="utf-8")
    manifest_json = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    sw_js = (ROOT / "sw.js").read_text(encoding="utf-8")

    m_assets = re.search(r"const\s+ASSETS\s*=\s*\[(.*?)\];", sw_js, re.S)
    check(m_assets is not None, "Could not parse ASSETS array in sw.js")
    sw_assets = set(re.findall(r"['\"]([^'\"]+)['\"]", m_assets.group(1))) if m_assets else set()

    for asset in sw_assets:
        rel = asset[2:] if asset.startswith("./") else asset
        if rel == "":
            check((ROOT / "index.html").is_file(), "sw.js './' requires index.html")
        else:
            check((ROOT / rel).is_file(), f"sw.js ASSETS entry does not exist on disk: {asset}")

    local_refs = set()
    for href in re.findall(r'<link[^>]+href=["\']([^"\']+)["\']', index_html):
        if not href.startswith("http"):
            local_refs.add("./" + href.lstrip("./"))
    for src in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', index_html):
        if not src.startswith("http"):
            local_refs.add("./" + src.lstrip("./"))
    for icon in manifest_json.get("icons", []):
        if icon.get("src"):
            local_refs.add("./" + icon["src"].lstrip("./"))

    missing_in_sw = local_refs - sw_assets
    check(not missing_in_sw, f"Local assets missing from sw.js ASSETS: {sorted(missing_in_sw)}")

    # 5. DOM element ID cross-check
    js_texts = []
    for p in sorted((ROOT / "js").glob("*.js")):
        js_texts.append(p.read_text(encoding="utf-8"))
    all_code = index_html + "\n" + "\n".join(js_texts)
    ids_defined = set(re.findall(r'\bid=["\']([A-Za-z0-9_-]+)["\']', all_code))
    ids_used = set(re.findall(r'getElementById\(["\']([A-Za-z0-9_-]+)["\']\)', all_code))
    missing_ids = ids_used - ids_defined
    check(not missing_ids, f"getElementById targets not defined anywhere: {sorted(missing_ids)}")

    # 6. Android template & workflow checks
    required_android = [
        "android-template/settings.gradle",
        "android-template/build.gradle",
        "android-template/gradle.properties",
        "android-template/app/build.gradle",
        "android-template/app/src/main/AndroidManifest.xml",
        "android-template/app/src/main/res/values/themes.xml",
        "android-template/app/src/main/res/values-night/themes.xml",
        "android-template/app/src/main/res/drawable/ic_launcher_bg.xml",
        "android-template/app/src/main/res/drawable/ic_launcher_fg.xml",
        "android-template/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml",
        "android-template/app/src/main/java/io/github/opossym0078/lexilab/MainActivity.java",
        "android-template/app/src/main/java/io/github/opossym0078/lexilab/OtaConfig.java",
        "android-template/app/src/main/java/io/github/opossym0078/lexilab/ApkFileProvider.java",
        "scripts/build_ota_manifest.py",
    ]
    for rel in required_android:
        check((ROOT / rel).is_file(), f"Missing {rel}")

    java_files = [
        ROOT / "android-template/app/src/main/java/io/github/opossym0078/lexilab/MainActivity.java",
        ROOT / "android-template/app/src/main/java/io/github/opossym0078/lexilab/OtaConfig.java",
        ROOT / "android-template/app/src/main/java/io/github/opossym0078/lexilab/ApkFileProvider.java",
    ]
    for jf in java_files:
        if jf.is_file():
            java_src = jf.read_text(encoding="utf-8")
            check("androidx." not in java_src, f"{jf.name} must not depend on androidx.*")
            check(java_src.count("{") == java_src.count("}"), f"Unbalanced braces in {jf.name}")

    manifest_xml = ROOT / "android-template/app/src/main/AndroidManifest.xml"
    if manifest_xml.is_file():
        mxml = manifest_xml.read_text(encoding="utf-8")
        check("REQUEST_INSTALL_PACKAGES" in mxml, "AndroidManifest.xml missing REQUEST_INSTALL_PACKAGES permission")
        check("ApkFileProvider" in mxml, "AndroidManifest.xml missing ApkFileProvider registration")

    yml_path = ROOT / ".github/workflows/android.yml"
    check(yml_path.is_file(), "Missing .github/workflows/android.yml")
    if yml_path.is_file():
        yml = yml_path.read_text(encoding="utf-8")
        check("validate:" in yml and "build:" in yml and "deploy-pages:" in yml, "Workflow must define validate, build, and deploy-pages jobs")
        check("android-template" in yml, "Workflow must reference android-template")
        check("build_ota_manifest.py" in yml, "Workflow must run build_ota_manifest.py")

    # 7. OTA manifest generator determinism & exclusion checks
    ota_script = ROOT / "scripts/build_ota_manifest.py"
    if ota_script.is_file():
        sys.path.insert(0, str(ROOT / "scripts"))
        try:
            import build_ota_manifest as bom
            with tempfile.TemporaryDirectory() as tmp:
                site = Path(tmp) / "_site"
                site.mkdir()
                (site / "index.html").write_text("<!doctype html><title>LexiLab</title>", encoding="utf-8")
                (site / "styles.css").write_text("body{margin:0}", encoding="utf-8")
                (site / "sw.js").write_text("const CACHE_NAME = 'lexilab-v0';\n", encoding="utf-8")
                (site / ".nojekyll").write_text("", encoding="utf-8")
                (site / "ota-manifest.json").write_text("{}", encoding="utf-8")
                (site / "apk-latest.json").write_text("{}", encoding="utf-8")

                m1 = bom.build_ota_manifest(site, 10, 1, "lexilab-shell-v1", "abc1234")
                m2 = bom.build_ota_manifest(site, 10, 1, "lexilab-shell-v1", "abc1234")
                check(m1["schema"] == 1, "OTA manifest schema must be 1")
                check("index.html" in m1["files"], "OTA manifest must contain index.html")
                check("sw.js" not in m1["files"], "OTA manifest must exclude sw.js")
                check("ota-manifest.json" not in m1["files"], "OTA manifest must exclude ota-manifest.json")
                check("apk-latest.json" not in m1["files"], "OTA manifest must exclude apk-latest.json")
                check(".nojekyll" not in m1["files"], "OTA manifest must exclude dotfiles")
                check(m1["bundleHash"] == m2["bundleHash"], "OTA bundleHash must be deterministic across identical runs")

                # Mutate 1 byte and verify bundleHash changes
                (site / "styles.css").write_text("body{margin:1}", encoding="utf-8")
                m3 = bom.build_ota_manifest(site, 10, 1, "lexilab-shell-v1", "abc1234")
                check(m3["bundleHash"] != m1["bundleHash"], "OTA bundleHash must change on 1-byte file edit")

                # Verify SW cache stamping uses bundleHash
                bom.stamp_service_worker(site / "sw.js", m3["bundleHash"])
                stamped_sw = (site / "sw.js").read_text(encoding="utf-8")
                check(f"lexilab-{m3['bundleHash'][:12]}" in stamped_sw, "stamp_service_worker must stamp bundleHash into CACHE_NAME")

                # Verify native version parser against committed OtaConfig.java
                nv = bom.read_native_version(ROOT / "android-template/app/src/main/java/io/github/opossym0078/lexilab/OtaConfig.java")
                check(nv >= 1, "OtaConfig.java NATIVE_VERSION must be >= 1")
        except Exception as exc:
            check(False, f"OTA manifest generator self-test failed: {exc}")

    if not errors:
        print("[OK] Static data, audio, PWA cache, DOM ID, OTA manifest, and Android template checks passed.")
    return len(errors) == 0


def find_browser():
    candidates = [
        shutil.which("msedge"),
        shutil.which("google-chrome"),
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ]
    for c in candidates:
        if c and Path(c).is_file():
            return c
    return None


def build_smoke_html():
    index_html = (ROOT / "index.html").read_text(encoding="utf-8")
    body_m = re.search(r"<body>(.*)</body>", index_html, re.S)
    body_inner = body_m.group(1)
    # Strip existing <script src="..."> inside body so we control test hook order cleanly
    body_no_scripts = re.sub(r'<script\s+src=["\'][^"\']+["\']\s*></script>', "", body_inner)

    smoke_js = r"""
<script>
(function () {
  const results = [];
  const runtimeErrors = [];
  window.addEventListener('error', (e) => {
    runtimeErrors.push('Error: ' + (e.message || e.error));
  });
  window.addEventListener('unhandledrejection', (e) => {
    runtimeErrors.push('Rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
  });

  function assert(cond, label) {
    results.push({ label, ok: Boolean(cond) });
  }

  window.addEventListener('load', () => {
    try {
      localStorage.clear();

      // 1. Store unit tests
      const allCards = Store.getAllCards();
      assert(allCards.length === 468, 'Store.getAllCards returns 468 cards');
      const sample = allCards[0];
      assert(Store.getCardById(sample.id) && Store.getCardById(sample.id).en === sample.en, 'Store.getCardById O(1) lookup');

      Store.rateCard(sample.id, 3);
      assert(Store.getState().srs[sample.id] && Store.getState().srs[sample.id].reps === 1, 'SM-2 rateCard updates SRS');

      // Test resetCardSRS tombstone survives mergeStates
      const remoteSrs = JSON.parse(JSON.stringify(Store.getState()));
      remoteSrs.srs[sample.id] = { reps: 5, interval: 20, ease: 2.5, due: Date.now() + 999999, lapses: 0, lastRated: Date.now() - 5000 };
      Store.resetCardSRS(sample.id);
      const mergedReset = Store._mergeStates(Store.getState(), remoteSrs);
      assert(!mergedReset.srs[sample.id], 'resetCardSRS tombstone prevents old remote SRS resurrection');

      // Test deleteStory tombstone survives mergeStates
      Store.addStory({ words: ['fusion'], text: 'A brief fusion story.' });
      const stId = Store.getState().stories[0].id;
      const remoteStory = JSON.parse(JSON.stringify(Store.getState()));
      Store.deleteStory(stId);
      const mergedStory = Store._mergeStates(Store.getState(), remoteStory);
      assert(!mergedStory.stories.some((s) => s.id === stId), 'deleteStory tombstone prevents remote story resurrection');

      // Test toggleCardKnown + getDeckStats
      const wasKnown = Store.isCardKnown(sample.id);
      Store.toggleCardKnown(sample.id);
      assert(Store.isCardKnown(sample.id) === !wasKnown, 'toggleCardKnown flips status');
      assert(Store.getDeckStats('all').known === (wasKnown ? 0 : 1), 'getDeckStats counts known cards');
      Store.setCardKnown(sample.id, false);

      // Pairing code roundtrip & Gist ID guard
      const code = Store.encodePairingCode('ghp_testToken12345', 'gistABC');
      const decoded = Store.decodePairingCode(code);
      assert(decoded.token === 'ghp_testToken12345' && decoded.gistId === 'gistABC', 'Pairing code encode/decode roundtrip');
      let gistIdErr = '';
      try { Store.decodePairingCode('542f978dd8c74a40c4fd786cb5256633'); } catch (e) { gistIdErr = e.message || ''; }
      assert(gistIdErr.includes('Gist ID'), 'decodePairingCode explains Gist ID vs LL1 pairing code');

      // 2. LexiUtils unit tests
      assert(LexiUtils.matchAnswer('realize', 'realise'), 'matchAnswer handles UK/US -ise/-ize');
      assert(LexiUtils.matchAnswer('skeptical', 'sceptical'), 'matchAnswer handles sceptical/skeptical');
      assert(LexiUtils.matchAnswer('fusion', 'to fusion'), 'matchAnswer strips leading to');

      const qOpts = LexiUtils.buildQuizOptions(sample, allCards, 'en-ru');
      assert(qOpts.options.length === 4 && qOpts.options.includes(qOpts.answer), 'buildQuizOptions returns 4 options with answer');
      assert(new Set(qOpts.options).size === 4, 'buildQuizOptions options are distinct');

      const cOpts = LexiUtils.buildClozeOptions(sample, allCards);
      assert(cOpts.length === 4 && new Set(cOpts).size === 4, 'buildClozeOptions returns 4 distinct options');
      assert(LexiUtils.maskHint('hello world', 1) === 'h···· w····', 'maskHint level 1 works');
      assert(LexiUtils.shortRuForTile('очень длинный перевод, который содержит несколько значений; и ещё одно').length <= 40, 'shortRuForTile shortens long Russian text');

      // 3. UI Navigation & Interaction smoke test
      const root = document.getElementById('viewRoot');
      assert(root && root.innerHTML.includes('Сегодня в фокусе'), 'Initial home screen renders');

      App.navigate('modes-hub');
      assert(root.innerHTML.includes('Выбор режима'), 'Modes hub renders');

      // Lesson
      App.navigate('lesson', { mode: 'standard', deck: 'all' });
      assert(LessonEngine.getState().active && root.innerHTML.length > 50, 'Mixed lesson starts');
      const firstOpt = root.querySelector('[data-lsopt]');
      if (firstOpt) {
        firstOpt.click();
        assert(App.isDrawerOpen(), 'Check drawer opens on lesson answer');
      }

      // Match Madness
      App.navigate('match', { deck: 'all' });
      assert(!App.isDrawerOpen(), 'Check drawer closes on navigate');
      const mTileL = root.querySelector('[data-mml="0"]');
      const mTileR = root.querySelector('[data-mmr="0"]');
      assert(Boolean(mTileL && mTileR), 'Match Madness renders tiles');
      if (mTileL && mTileR) {
        mTileL.click();
        assert(mTileL.classList.contains('selected'), 'Match Madness selects tile in-place');
        mTileR.click();
      }

      // Sprint
      App.navigate('sprint', { deck: 'all' });
      assert(LessonEngine.getMatchState().pendingTimers.size === 0, 'Match Madness cleanup clears pendingTimers on leave');
      const spOpt = root.querySelector('[data-spqopt]');
      assert(Boolean(spOpt), 'Sprint renders options');
      if (spOpt) spOpt.click();

      // Flashcards
      App.navigate('flashcards', { deck: 'all' });
      const fc3d = root.querySelector('#fcCard3d');
      assert(Boolean(fc3d), 'Flashcards renders 3D card');
      if (fc3d) {
        fc3d.click();
        assert(root.querySelector('#fcCard3d').classList.contains('is-flipped'), 'Flashcard flips on click');
        root.querySelector('[data-rate="3"]')?.click();
      }

      // Cloze
      App.navigate('cloze', { deck: 'all' });
      const clOpt = root.querySelector('[data-opt]');
      assert(Boolean(clOpt), 'Cloze renders options');
      if (clOpt) clOpt.click();

      // Nuances (all 4 tabs)
      App.navigate('nuances');
      for (const sub of ['match', 'eding', 'scales', 'traps']) {
        root.querySelector(`[data-sub="${sub}"]`)?.click();
        assert(root.innerHTML.length > 50, `Nuances tab ${sub} renders`);
      }

      // Audio Sprint (choice, dictation, player)
      App.navigate('audio', { deck: 'all' });
      for (const am of ['choice', 'dictation', 'player']) {
        root.querySelector(`[data-am="${am}"]`)?.click();
        assert(root.innerHTML.length > 50, `Audio submode ${am} renders`);
      }

      // Speak mode
      App.navigate('speak', { deck: 'all' });
      assert(Boolean(root.querySelector('#spTextarea')), 'Speak mode renders textarea');

      // Dictionary + live search + modal + known toggle
      App.navigate('dictionary');
      const dictRows = root.querySelectorAll('.dict-row');
      assert(dictRows.length === 80, 'Dictionary renders first progressive batch of 80 rows');
      const toggleBtn = root.querySelector('[data-toggleknown]');
      if (toggleBtn) {
        toggleBtn.click();
        assert(toggleBtn.classList.contains('is-known'), 'Dictionary toggles known in place');
        toggleBtn.click();
      }
      const editBtn = root.querySelector('[data-edit]');
      if (editBtn) {
        editBtn.click();
        assert(!document.getElementById('modalBackdrop').classList.contains('hidden'), 'Card edit modal opens');
        document.getElementById('modalClose').click();
        assert(document.getElementById('modalBackdrop').classList.contains('hidden'), 'Card edit modal closes');
      }

      // Sync & Import
      App.navigate('sync');
      assert(Boolean(root.querySelector('#docxDropzone')), 'Sync & Import renders dropzone');

      // Back to Home
      App.navigate('home');
      assert(root.innerHTML.includes('Сегодня в фокусе'), 'Navigates cleanly back to home');

      // Settings popover includes auto-update control
      document.getElementById('topSettingsBtn')?.click();
      assert(Boolean(document.getElementById('topUpdateActionBtn')), 'Settings popover renders auto-update button');
      assert(Boolean(window.Updater && typeof Updater.check === 'function' && typeof Updater.apply === 'function'), 'Updater API exposed');
      document.getElementById('topSettingsBtn')?.click();

      // Flush recent distractors and verify key exists
      LexiUtils._flushRecentDist();
      assert(Boolean(localStorage.getItem('lexilab_recent_dist_v1')), 'Recent distractors flushed to localStorage');

      assert(runtimeErrors.length === 0, 'Zero uncaught runtime errors or rejections');
    } catch (err) {
      runtimeErrors.push('Smoke exception: ' + (err && err.stack ? err.stack : String(err)));
      assert(false, 'Smoke runner completed without throwing');
    }

    const out = document.getElementById('smoke-result');
    out.textContent = JSON.stringify({
      passed: results.every((r) => r.ok) && runtimeErrors.length === 0,
      total: results.length,
      failed: results.filter((r) => !r.ok),
      runtimeErrors,
      results
    });
  });
})();
</script>
"""

    return f"""<!DOCTYPE html>
<html lang="ru" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <title>LexiLab E2E Smoke</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  {body_no_scripts}
  <pre id="smoke-result">PENDING</pre>
  <script src="data/vocab-data.js"></script>
  <script src="data/distractors.js"></script>
  <script src="js/store.js"></script>
  <script src="js/speech.js"></script>
  <script src="js/docx-importer.js"></script>
  <script src="js/utils.js"></script>
  <script src="js/modes.js"></script>
  <script src="js/lesson.js"></script>
  <script src="js/updater.js"></script>
  <script src="js/app.js"></script>
  {smoke_js}
</body>
</html>
"""


class SmokeHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] == "/__smoke__.html":
            data = build_smoke_html().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

    def log_message(self, format, *args):
        pass


def run_e2e():
    browser = find_browser()
    if not browser:
        print("[SKIP] No headless Edge/Chrome found for E2E smoke test.")
        return True

    handler = functools.partial(SmokeHandler, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()

    try:
        url = f"http://127.0.0.1:{port}/__smoke__.html"
        cmd = [
            browser,
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            "--virtual-time-budget=8000",
            "--dump-dom",
            url,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        m = re.search(r'<pre id="smoke-result">(.*?)</pre>', proc.stdout, re.S)
        if not m or m.group(1).strip() == "PENDING":
            fail(f"Headless E2E did not finish. rc={proc.returncode}, stderr={proc.stderr[:400]}")
            return False
        payload = json.loads(m.group(1).strip())
        if not payload.get("passed"):
            for f in payload.get("failed", []):
                fail(f"E2E assertion failed: {f['label']}")
            for e in payload.get("runtimeErrors", []):
                fail(f"Runtime error: {e}")
            return False
        print(f"[OK] Headless E2E passed ({payload['total']} assertions, 0 runtime errors).")
        return True
    finally:
        httpd.shutdown()
        httpd.server_close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--e2e", action="store_true", help="Run headless Edge/Chrome E2E suite")
    args = parser.parse_args()

    ok = run_static_checks()
    if args.e2e:
        ok = run_e2e() and ok

    if not ok:
        sys.exit(1)
    print("ALL CHECKS PASSED")


if __name__ == "__main__":
    main()
