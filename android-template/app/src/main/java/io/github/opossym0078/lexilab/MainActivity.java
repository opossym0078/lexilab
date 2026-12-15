package io.github.opossym0078.lexilab;

import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";
    static final int REQ_FILE = 101;
    static final int REQ_SAVE_BACKUP = 103;

    WebView wv;
    TextToSpeech tts;
    volatile boolean ttsReady = false;
    volatile int satDp = 24;
    boolean pageLoaded = false;
    String pendingPairUri = null;
    String pendingBackupJson = null;
    ValueCallback<Uri[]> fileCallback = null;

    static final class BoundedInputStream extends FilterInputStream {
        private long remaining;

        BoundedInputStream(InputStream in, long length) {
            super(in);
            this.remaining = Math.max(0L, length);
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = super.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int toRead = (int) Math.min(len, remaining);
            int n = super.read(b, off, toRead);
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            if (remaining <= 0 || n <= 0) return 0;
            long skipped = super.skip(Math.min(n, remaining));
            if (skipped > 0) remaining -= skipped;
            return skipped;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), remaining);
        }
    }

    boolean isNightMode() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    @SuppressWarnings("deprecation")
    void bars(boolean dark) {
        int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
        if (!dark) {
            f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        getWindow().getDecorView().setSystemUiVisibility(f);
        getWindow().setStatusBarColor(0x00000000);
        getWindow().setNavigationBarColor(dark ? 0xFF0A0E1A : 0xFFF6F8FC);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = getWindow().getInsetsController();
            if (ctrl != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(dark ? 0 : mask, mask);
            }
        }
    }

    void initTts() {
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) {}
                    @Override public void onDone(String utteranceId) { notifyTts(utteranceId, true); }
                    @Override public void onError(String utteranceId) { notifyTts(utteranceId, false); }
                    @Override public void onStop(String utteranceId, boolean interrupted) { notifyTts(utteranceId, false); }
                });
            }
        });
    }

    void notifyTts(String tokenStr, boolean ok) {
        if (tokenStr == null) return;
        final int token;
        try { token = Integer.parseInt(tokenStr); } catch (Exception e) { return; }
        runOnUiThread(() -> {
            if (wv != null) {
                wv.evaluateJavascript("window.Speech && Speech._onNativeDone(" + token + "," + ok + ")", null);
            }
        });
    }

    public class Bridge {
        @JavascriptInterface public int insetTop() { return satDp; }
        @JavascriptInterface public void setDark(final boolean d) { runOnUiThread(() -> bars(d)); }
        @JavascriptInterface public void haptic() { hapticKind("tap"); }
        @JavascriptInterface public void hapticKind(final String kind) {
            runOnUiThread(() -> {
                if (wv == null) return;
                int code = HapticFeedbackConstants.KEYBOARD_TAP;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    if ("ok".equals(kind) || "combo".equals(kind) || "complete".equals(kind)) {
                        code = HapticFeedbackConstants.CONFIRM;
                    } else if ("bad".equals(kind)) {
                        code = HapticFeedbackConstants.REJECT;
                    }
                }
                wv.performHapticFeedback(code);
            });
        }
        @JavascriptInterface public boolean hasNativeTts() { return ttsReady; }
        @JavascriptInterface public void stopNative() {
            if (tts != null) {
                try { tts.stop(); } catch (Exception ignored) {}
            }
        }
        @JavascriptInterface public void speakNative(String text, String lang, float rate, int token) {
            if (!ttsReady || tts == null) {
                notifyTts(String.valueOf(token), false);
                return;
            }
            try {
                Locale loc = (lang != null && !lang.isEmpty()) ? Locale.forLanguageTag(lang) : Locale.UK;
                tts.setLanguage(loc);
                tts.setSpeechRate(Math.max(0.5f, Math.min(2.0f, rate)));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, String.valueOf(token));
            } catch (Exception e) {
                notifyTts(String.valueOf(token), false);
            }
        }
        @JavascriptInterface public void shareBackup(final String filename, final String jsonContent) {
            runOnUiThread(() -> {
                pendingBackupJson = jsonContent;
                try {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/json");
                    intent.putExtra(Intent.EXTRA_TITLE, filename != null ? filename : "lexilab-backup.json");
                    startActivityForResult(intent, REQ_SAVE_BACKUP);
                } catch (Exception e) {
                    Intent share = new Intent(Intent.ACTION_SEND);
                    share.setType("text/plain");
                    share.putExtra(Intent.EXTRA_SUBJECT, filename);
                    share.putExtra(Intent.EXTRA_TEXT, jsonContent);
                    startActivity(Intent.createChooser(share, "Сохранить бэкап LexiLab"));
                }
            });
        }
    }

    static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        return "application/octet-stream";
    }

    WebResourceResponse asset(WebResourceRequest r) {
        Uri u = r.getUrl();
        String p = u.getPath();
        if (p == null || p.length() <= 1) p = "/index.html";
        p = p.substring(1);

        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        h.put("Access-Control-Allow-Origin", "*");

        if (p.contains("..") || p.startsWith("/")) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", h, new ByteArrayInputStream(new byte[0]));
        }

        String m = mime(p);
        String enc = (m.startsWith("text/") || m.contains("javascript") || m.contains("json") || m.contains("svg")) ? "utf-8" : null;

        if (p.endsWith(".mp3")) {
            InputStream is = null;
            try {
                AssetFileDescriptor afd = getAssets().openFd("www/" + p);
                long total = afd.getLength();
                afd.close();

                String range = null;
                if (r.getRequestHeaders() != null) {
                    range = r.getRequestHeaders().get("Range");
                    if (range == null) range = r.getRequestHeaders().get("range");
                }

                is = getAssets().open("www/" + p);
                h.put("Accept-Ranges", "bytes");

                if (range != null && range.startsWith("bytes=")) {
                    String spec = range.substring(6).split(",", 2)[0].trim();
                    String[] parts = spec.split("-", 2);
                    long start;
                    long end = total - 1;
                    if (parts[0].isEmpty()) {
                        long suffix = Long.parseLong(parts.length > 1 ? parts[1] : "0");
                        if (suffix <= 0) {
                            is.close();
                            h.put("Content-Range", "bytes */" + total);
                            return new WebResourceResponse("text/plain", "utf-8", 416, "Range Not Satisfiable", h, new ByteArrayInputStream(new byte[0]));
                        }
                        start = Math.max(0L, total - suffix);
                    } else {
                        start = Long.parseLong(parts[0]);
                        if (parts.length > 1 && !parts[1].isEmpty()) {
                            end = Long.parseLong(parts[1]);
                        }
                    }

                    if (start < 0 || start >= total || end < start) {
                        is.close();
                        h.put("Content-Range", "bytes */" + total);
                        return new WebResourceResponse("text/plain", "utf-8", 416, "Range Not Satisfiable", h, new ByteArrayInputStream(new byte[0]));
                    }
                    if (end >= total) end = total - 1;

                    long skipped = 0;
                    while (skipped < start) {
                        long s = is.skip(start - skipped);
                        if (s <= 0) {
                            if (is.read() == -1) break;
                            skipped++;
                        } else {
                            skipped += s;
                        }
                    }

                    long len = Math.max(0L, end - start + 1);
                    h.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
                    h.put("Content-Length", String.valueOf(len));
                    return new WebResourceResponse(m, null, 206, "Partial Content", h, new BoundedInputStream(is, len));
                }

                h.put("Content-Length", String.valueOf(total));
                return new WebResourceResponse(m, null, 200, "OK", h, new BoundedInputStream(is, total));
            } catch (Exception e) {
                if (is != null) {
                    try { is.close(); } catch (IOException ignored) {}
                }
            }
        }

        try {
            InputStream in = getAssets().open("www/" + p);
            return new WebResourceResponse(m, enc, 200, "OK", h, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
        }
    }

    String buildPairJs(String uriStr) {
        return "if(window.App&&App.handlePairingCode){Promise.resolve(App.handlePairingCode("
                + JSONObject.quote(uriStr)
                + ",{silentThrow:true})).catch(function(){});}";
    }

    void deliverPairIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && "lexilab".equals(data.getScheme())) {
            String uriStr = data.toString();
            if (pageLoaded && wv != null) {
                wv.evaluateJavascript(buildPairJs(uriStr), null);
            } else {
                pendingPairUri = uriStr;
            }
        }
    }

    WebView createConfiguredWebView() {
        WebView web = new WebView(this);
        web.setOnApplyWindowInsetsListener((v, ins) -> {
            int topPx;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bars = ins.getInsets(WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout());
                topPx = bars.top;
            } else {
                @SuppressWarnings("deprecation")
                int legacyTop = ins.getSystemWindowInsetTop();
                topPx = legacyTop;
            }
            int dp = Math.round(topPx / getResources().getDisplayMetrics().density);
            if (dp != satDp) {
                satDp = dp;
                web.evaluateJavascript("try{document.documentElement.style.setProperty('--sat','" + dp + "px')}catch(e){}", null);
            }
            return v.onApplyWindowInsets(ins);
        });
        web.addJavascriptInterface(new Bridge(), "LexiLabApp");
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u != null && HOST.equals(u.getHost())) return asset(r);
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u != null && HOST.equals(u.getHost())) return false;
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, u);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageLoaded = true;
                v.evaluateJavascript("try{document.documentElement.style.setProperty('--sat','" + satDp + "px')}catch(e){}", null);
                if (pendingPairUri != null) {
                    String uriStr = pendingPairUri;
                    pendingPairUri = null;
                    v.evaluateJavascript(buildPairJs(uriStr), null);
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                pageLoaded = false;
                if (view != null) {
                    try { view.removeJavascriptInterface("LexiLabApp"); } catch (Exception ignored) {}
                    ViewParent parent = view.getParent();
                    if (parent instanceof ViewGroup) {
                        ((ViewGroup) parent).removeView(view);
                    }
                    try { view.destroy(); } catch (Exception ignored) {}
                }
                wv = createConfiguredWebView();
                setContentView(wv);
                bars(isNightMode());
                wv.loadUrl(START);
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = filePathCallback;
                try {
                    startActivityForResult(fileChooserParams.createIntent(), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(request::deny);
            }
        });

        return web;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        deliverPairIntent(intent);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        initTts();
        wv = createConfiguredWebView();
        setContentView(wv);
        bars(isNightMode());
        deliverPairIntent(getIntent());
        if (state != null) wv.restoreState(state);
        if (wv.getUrl() == null) wv.loadUrl(START);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
                fileCallback = null;
            }
        } else if (req == REQ_SAVE_BACKUP) {
            if (res == RESULT_OK && data != null && data.getData() != null && pendingBackupJson != null) {
                try (OutputStream os = getContentResolver().openOutputStream(data.getData())) {
                    if (os != null) os.write(pendingBackupJson.getBytes(StandardCharsets.UTF_8));
                } catch (Exception ignored) {}
            }
            pendingBackupJson = null;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (wv != null) wv.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (wv == null) {
            finish();
            return;
        }
        wv.evaluateJavascript("(function(){try{return window.App&&App.handleBack()?1:0}catch(e){return 0}})()", v -> {
            if (!"1".equals(v)) finish();
        });
    }

    @Override protected void onPause() { super.onPause(); if (wv != null) wv.onPause(); }
    @Override protected void onResume() { super.onResume(); if (wv != null) wv.onResume(); }

    @Override
    protected void onDestroy() {
        if (wv != null) {
            try { wv.removeJavascriptInterface("LexiLabApp"); } catch (Exception ignored) {}
            ViewParent parent = wv.getParent();
            if (parent instanceof ViewGroup) {
                ((ViewGroup) parent).removeView(wv);
            }
            try { wv.destroy(); } catch (Exception ignored) {}
            wv = null;
        }
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
