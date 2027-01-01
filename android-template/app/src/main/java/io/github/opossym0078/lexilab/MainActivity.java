package io.github.opossym0078.lexilab;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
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
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";
    static final int REQ_FILE = 101;
    static final int REQ_SAVE_BACKUP = 103;
    static final int REQ_INSTALL_PERM = 104;

    static final String PREFS_OTA = "lexilab_ota";
    static final String OTA_DIR_NAME = "www_ota";
    static final long OTA_CHECK_THROTTLE_MS = 15L * 60L * 1000L;
    static final long OTA_START_DELAY_MS = 2500L;
    static final int MAX_OTA_FILES = 5000;
    static final long MAX_SINGLE_FILE_BYTES = 25L * 1024L * 1024L;
    static final long MAX_TOTAL_DOWNLOAD_BYTES = 150L * 1024L * 1024L;
    static final long MAX_MANIFEST_BYTES = 2L * 1024L * 1024L;
    static final long MAX_APK_BYTES = 150L * 1024L * 1024L;
    static final long MIN_APK_BYTES = 1024L * 1024L;

    static final String SW_UNREGISTER_STUB =
            "self.addEventListener('install',function(){self.skipWaiting();});"
                    + "self.addEventListener('activate',function(e){e.waitUntil("
                    + "caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));})"
                    + ".then(function(){return self.registration.unregister();})"
                    + ".then(function(){return self.clients.claim();})"
                    + ");});";

    WebView wv;
    TextToSpeech tts;
    volatile boolean ttsReady = false;
    volatile int satDp = 24;
    boolean pageLoaded = false;
    String pendingPairUri = null;
    String pendingBackupJson = null;
    ValueCallback<Uri[]> fileCallback = null;

    // OTA & APK update state
    String bundledHash = "";
    int bundledBuild = 0;
    Map<String, FileMeta> bundledFiles = Collections.emptyMap();

    volatile File servingOtaDir = null;
    volatile String servingOtaHash = "";
    volatile int servingBuild = 0;
    volatile Map<String, FileMeta> servingFiles = Collections.emptyMap();

    volatile String latestOtaHash = "";
    volatile int latestOtaBuild = 0;
    volatile String pendingUpdateJson = null;
    volatile ApkManifestInfo pendingApkInfo = null;
    volatile long lastOtaCheckMs = 0L;
    volatile boolean pendingApkInstallAfterPerm = false;
    boolean firstResumePending = true;

    final AtomicBoolean otaCheckInFlight = new AtomicBoolean(false);
    final AtomicBoolean apkDownloadInFlight = new AtomicBoolean(false);
    final Handler mainHandler = new Handler(Looper.getMainLooper());
    final ExecutorService otaExecutor = Executors.newSingleThreadExecutor();
    final ExecutorService apkExecutor = Executors.newSingleThreadExecutor();
    Runnable scheduledOtaCheck = null;

    static final class FileMeta {
        final String sha256;
        final long size;

        FileMeta(String sha256, long size) {
            this.sha256 = sha256;
            this.size = size;
        }
    }

    static final class ManifestInfo {
        final String bundleHash;
        final int buildNumber;
        final int nativeVersion;
        final String commit;
        final Map<String, FileMeta> files;

        ManifestInfo(String bundleHash, int buildNumber, int nativeVersion, String commit, Map<String, FileMeta> files) {
            this.bundleHash = bundleHash;
            this.buildNumber = buildNumber;
            this.nativeVersion = nativeVersion;
            this.commit = commit;
            this.files = files;
        }
    }

    static final class ApkManifestInfo {
        final long versionCode;
        final String versionName;
        final int nativeVersion;
        final String apkUrl;
        final String sha256;
        final long size;

        ApkManifestInfo(long versionCode, String versionName, int nativeVersion, String apkUrl, String sha256, long size) {
            this.versionCode = versionCode;
            this.versionName = versionName;
            this.nativeVersion = nativeVersion;
            this.apkUrl = apkUrl;
            this.sha256 = sha256;
            this.size = size;
        }
    }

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

    static boolean isHex64(String s) {
        if (s == null || s.length() != 64) return false;
        for (int i = 0; i < 64; i++) {
            char c = s.charAt(i);
            boolean ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
            if (!ok) return false;
        }
        return true;
    }

    static String toHex(byte[] bytes) {
        char[] hex = new char[bytes.length * 2];
        final char[] digits = "0123456789abcdef".toCharArray();
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            hex[i * 2] = digits[v >>> 4];
            hex[i * 2 + 1] = digits[v & 0x0F];
        }
        return new String(hex);
    }

    static boolean isSafeRelPath(String p) {
        if (p == null || p.isEmpty() || p.length() > 260) return false;
        if (p.startsWith("/") || p.endsWith("/") || p.contains("..") || p.contains("//") || p.indexOf('\\') >= 0) {
            return false;
        }
        for (int i = 0; i < p.length(); i++) {
            char c = p.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9')
                    || c == '.' || c == '_' || c == '/' || c == '-';
            if (!ok) return false;
        }
        String[] segs = p.split("/");
        for (String seg : segs) {
            if (seg.isEmpty() || ".".equals(seg) || "..".equals(seg)) return false;
        }
        return true;
    }

    static boolean isManifestAssetPath(String p) {
        if (!isSafeRelPath(p)) return false;
        return !"sw.js".equals(p) && !"ota-manifest.json".equals(p) && !"apk-latest.json".equals(p);
    }

    static File resolveSafeFile(File baseDir, String rel) {
        if (baseDir == null || !isSafeRelPath(rel)) return null;
        try {
            String baseCanon = baseDir.getCanonicalPath();
            File target = new File(baseDir, rel);
            String targetCanon = target.getCanonicalPath();
            if (!targetCanon.startsWith(baseCanon + File.separator)) {
                return null;
            }
            return target;
        } catch (IOException e) {
            return null;
        }
    }

    static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        try {
            f.delete();
        } catch (Exception ignored) {}
    }

    static String readStreamUtf8(InputStream in, long maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        long total = 0L;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("Stream exceeds maxBytes");
            }
            out.write(buf, 0, n);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    static String readFileUtf8(File f, long maxBytes) throws IOException {
        if (f == null || !f.isFile() || f.length() > maxBytes) {
            throw new IOException("Invalid file");
        }
        try (InputStream in = new BufferedInputStream(new FileInputStream(f))) {
            return readStreamUtf8(in, maxBytes);
        }
    }

    static ManifestInfo parseManifest(String rawJson) {
        if (rawJson == null || rawJson.isEmpty()) return null;
        try {
            JSONObject obj = new JSONObject(rawJson);
            if (obj.optInt("schema", 0) != 1) return null;
            String bundleHash = obj.optString("bundleHash", "").toLowerCase(Locale.ROOT);
            if (!isHex64(bundleHash)) return null;
            int buildNumber = obj.optInt("buildNumber", -1);
            int nativeVersion = obj.optInt("nativeVersion", 0);
            if (buildNumber < 0 || nativeVersion < 1) return null;
            String commit = obj.optString("commit", "");

            JSONObject filesObj = obj.optJSONObject("files");
            if (filesObj == null) return null;
            int count = filesObj.length();
            if (count < 1 || count > MAX_OTA_FILES) return null;

            TreeMap<String, FileMeta> map = new TreeMap<>();
            Iterator<String> keys = filesObj.keys();
            while (keys.hasNext()) {
                String rel = keys.next();
                if (!isManifestAssetPath(rel)) return null;
                JSONObject meta = filesObj.optJSONObject(rel);
                if (meta == null) return null;
                String sha = meta.optString("sha256", "").toLowerCase(Locale.ROOT);
                long size = meta.optLong("size", -1L);
                if (!isHex64(sha) || size < 0L || size > MAX_SINGLE_FILE_BYTES) return null;
                map.put(rel, new FileMeta(sha, size));
            }
            if (!map.containsKey("index.html")) return null;

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (Map.Entry<String, FileMeta> entry : map.entrySet()) {
                String line = entry.getKey() + ":" + entry.getValue().sha256 + "\n";
                md.update(line.getBytes(StandardCharsets.UTF_8));
            }
            String computed = toHex(md.digest());
            if (!bundleHash.equals(computed)) return null;

            return new ManifestInfo(bundleHash, buildNumber, nativeVersion, commit, Collections.unmodifiableMap(map));
        } catch (Exception e) {
            return null;
        }
    }

    static ApkManifestInfo parseApkManifest(String rawJson) {
        if (rawJson == null || rawJson.isEmpty()) return null;
        try {
            JSONObject obj = new JSONObject(rawJson);
            if (obj.optInt("schema", 0) != 1) return null;
            long versionCode = obj.optLong("versionCode", 0L);
            String versionName = obj.optString("versionName", "");
            int nativeVersion = obj.optInt("nativeVersion", 0);
            String apkUrl = obj.optString("apkUrl", "");
            String sha = obj.optString("sha256", "").toLowerCase(Locale.ROOT);
            long size = obj.optLong("size", 0L);

            if (versionCode <= 0L || nativeVersion < 1) return null;
            if (!apkUrl.startsWith(OtaConfig.APK_DOWNLOAD_PREFIX)) return null;
            if (!isHex64(sha)) return null;
            if (size < MIN_APK_BYTES || size > MAX_APK_BYTES) return null;

            return new ApkManifestInfo(versionCode, versionName, nativeVersion, apkUrl, sha, size);
        } catch (Exception e) {
            return null;
        }
    }

    long getCurrentApkVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return pi.getLongVersionCode();
            }
            @SuppressWarnings("deprecation")
            long legacyVc = pi.versionCode;
            return legacyVc;
        } catch (Exception e) {
            return OtaConfig.BUILD_NUMBER;
        }
    }

    String getCurrentApkVersionName() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : ("2.4." + OtaConfig.BUILD_NUMBER);
        } catch (Exception e) {
            return "2.4." + OtaConfig.BUILD_NUMBER;
        }
    }

    boolean isOnline() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network net = cm.getActiveNetwork();
            if (net == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(net);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return false;
        }
    }

    boolean verifyReleaseOverlay(File relDir, ManifestInfo manifest) {
        if (relDir == null || !relDir.isDirectory() || manifest == null) return false;
        if (manifest.nativeVersion > OtaConfig.NATIVE_VERSION) return false;
        for (Map.Entry<String, FileMeta> entry : manifest.files.entrySet()) {
            String rel = entry.getKey();
            FileMeta expected = entry.getValue();
            FileMeta bundled = bundledFiles.get(rel);
            boolean matchesBundled = bundled != null
                    && bundled.sha256.equals(expected.sha256)
                    && bundled.size == expected.size;
            if (matchesBundled) continue;
            File f = resolveSafeFile(relDir, rel);
            if (f == null || !f.isFile() || f.length() != expected.size) {
                return false;
            }
        }
        return true;
    }

    void cleanupObsoleteOtaDirs(final String keepHashA, final String keepHashB) {
        otaExecutor.execute(() -> {
            File otaRoot = new File(getFilesDir(), OTA_DIR_NAME);
            if (!otaRoot.isDirectory()) return;
            File[] top = otaRoot.listFiles();
            if (top != null) {
                for (File f : top) {
                    if (f.getName().startsWith("staging_")) {
                        deleteRecursive(f);
                    }
                }
            }
            File releasesRoot = new File(otaRoot, "releases");
            if (releasesRoot.isDirectory()) {
                File[] rels = releasesRoot.listFiles();
                if (rels != null) {
                    for (File rel : rels) {
                        String name = rel.getName();
                        if (name.equals(keepHashA) || name.equals(keepHashB)) continue;
                        deleteRecursive(rel);
                    }
                }
            }
        });
    }

    void initOtaOnStart() {
        long currentApkVc = getCurrentApkVersionCode();
        ManifestInfo bundled = null;
        try (InputStream in = getAssets().open("www/ota-manifest.json")) {
            bundled = parseManifest(readStreamUtf8(in, MAX_MANIFEST_BYTES));
        } catch (Exception ignored) {}

        if (bundled != null) {
            bundledHash = bundled.bundleHash;
            bundledBuild = Math.max(bundled.buildNumber, OtaConfig.BUILD_NUMBER);
            bundledFiles = bundled.files;
        } else {
            bundledHash = "";
            bundledBuild = OtaConfig.BUILD_NUMBER;
            bundledFiles = Collections.emptyMap();
        }

        servingOtaDir = null;
        servingOtaHash = bundledHash;
        servingBuild = bundledBuild;
        servingFiles = bundledFiles;
        latestOtaHash = bundledHash;
        latestOtaBuild = bundledBuild;
        pendingUpdateJson = null;
        pendingApkInfo = null;

        SharedPreferences prefs = getSharedPreferences(PREFS_OTA, MODE_PRIVATE);
        String savedHash = prefs.getString("active_hash", "");
        int savedBuild = prefs.getInt("active_build", 0);
        long savedApkVc = prefs.getLong("apk_vc", 0L);

        boolean apkUpgraded = (savedApkVc > 0L && currentApkVc > savedApkVc)
                || (savedBuild > 0 && bundledBuild >= savedBuild);
        if (apkUpgraded) {
            prefs.edit()
                    .putString("active_hash", "")
                    .putInt("active_build", 0)
                    .putLong("apk_vc", currentApkVc)
                    .commit();
            deleteRecursive(new File(getFilesDir(), OTA_DIR_NAME));
            deleteRecursive(new File(getFilesDir(), ApkFileProvider.APK_DIR));
            return;
        }

        if (savedApkVc != currentApkVc) {
            prefs.edit().putLong("apk_vc", currentApkVc).apply();
        }

        if (isHex64(savedHash) && savedBuild > bundledBuild) {
            File relDir = new File(new File(new File(getFilesDir(), OTA_DIR_NAME), "releases"), savedHash);
            File manifestFile = new File(relDir, "ota-manifest.json");
            ManifestInfo active = null;
            try {
                active = parseManifest(readFileUtf8(manifestFile, MAX_MANIFEST_BYTES));
            } catch (Exception ignored) {}

            if (active != null && savedHash.equals(active.bundleHash) && verifyReleaseOverlay(relDir, active)) {
                servingOtaDir = relDir;
                servingOtaHash = savedHash;
                servingBuild = active.buildNumber;
                servingFiles = active.files;
                latestOtaHash = savedHash;
                latestOtaBuild = active.buildNumber;
                cleanupObsoleteOtaDirs(savedHash, null);
                return;
            }

            prefs.edit()
                    .putString("active_hash", "")
                    .putInt("active_build", 0)
                    .commit();
        }

        cleanupObsoleteOtaDirs(null, null);
    }

    static HttpURLConnection openHttps(String urlStr, int connectMs, int readMs) throws IOException {
        String current = urlStr;
        for (int hop = 0; hop < 6; hop++) {
            if (current == null || !current.startsWith("https://")) {
                throw new IOException("Non-HTTPS URL blocked");
            }
            URL url = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(connectMs);
                conn.setReadTimeout(readMs);
                conn.setRequestProperty("Cache-Control", "no-cache");
                conn.setRequestProperty("Pragma", "no-cache");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) {
                        throw new IOException("Empty redirect location");
                    }
                    current = new URL(url, loc).toString();
                    continue;
                }
                return conn;
            } catch (IOException e) {
                conn.disconnect();
                throw e;
            }
        }
        throw new IOException("Too many redirects");
    }

    static String fetchUtf8(String urlStr, long maxBytes) throws IOException {
        HttpURLConnection conn = openHttps(urlStr, 10000, 15000);
        try {
            if (conn.getResponseCode() != 200) {
                throw new IOException("HTTP " + conn.getResponseCode());
            }
            try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
                return readStreamUtf8(in, maxBytes);
            }
        } finally {
            conn.disconnect();
        }
    }

    static boolean copyAndVerifyFile(File src, File dst, FileMeta expected) {
        if (src == null || !src.isFile() || src.length() != expected.size) return false;
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) return false;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long copied = 0L;
            byte[] buf = new byte[16384];
            try (InputStream in = new BufferedInputStream(new FileInputStream(src));
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(dst))) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    copied += n;
                    if (copied > expected.size) return false;
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            }
            if (copied != expected.size || !expected.sha256.equals(toHex(md.digest()))) {
                dst.delete();
                return false;
            }
            return true;
        } catch (Exception e) {
            dst.delete();
            return false;
        }
    }

    static void downloadAndVerifyFile(String urlStr, File dst, FileMeta expected) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Cannot create staging subdir");
        }
        HttpURLConnection conn = openHttps(urlStr, 10000, 20000);
        try {
            if (conn.getResponseCode() != 200) {
                throw new IOException("HTTP " + conn.getResponseCode() + " for " + urlStr);
            }
            MessageDigest md;
            try {
                md = MessageDigest.getInstance("SHA-256");
            } catch (Exception e) {
                throw new IOException("SHA-256 unavailable", e);
            }
            long total = 0L;
            byte[] buf = new byte[16384];
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(dst))) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > expected.size) {
                        throw new IOException("Downloaded file larger than expected");
                    }
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            }
            if (total != expected.size) {
                throw new IOException("Downloaded size mismatch");
            }
            String actualHash = toHex(md.digest());
            if (!expected.sha256.equals(actualHash)) {
                throw new IOException("Downloaded SHA-256 mismatch");
            }
        } catch (IOException e) {
            dst.delete();
            throw e;
        } finally {
            conn.disconnect();
        }
    }

    void dispatchJsEvent(final String eventName, final String jsonPayload) {
        if (eventName == null || jsonPayload == null) return;
        runOnUiThread(() -> {
            if (wv == null) return;
            String js = "(function(){try{window.dispatchEvent(new CustomEvent("
                    + JSONObject.quote(eventName)
                    + ",{detail:JSON.parse("
                    + JSONObject.quote(jsonPayload)
                    + ")}));}catch(e){}})()";
            wv.evaluateJavascript(js, null);
        });
    }

    void emitUpdateStatus(String state, String message, int progress, int buildNumber) {
        try {
            JSONObject o = new JSONObject();
            o.put("state", state);
            if (message != null && !message.isEmpty()) o.put("message", message);
            if (progress >= 0) o.put("progress", progress);
            if (buildNumber > 0) o.put("buildNumber", buildNumber);
            dispatchJsEvent("lexilab-update-status", o.toString());
        } catch (Exception ignored) {}
    }

    void scheduleInitialOtaCheck() {
        if (scheduledOtaCheck != null) {
            mainHandler.removeCallbacks(scheduledOtaCheck);
        }
        scheduledOtaCheck = () -> checkForUpdates(false);
        mainHandler.postDelayed(scheduledOtaCheck, OTA_START_DELAY_MS);
    }

    void checkForUpdates(final boolean manual) {
        if (!isOnline()) {
            if (manual) emitUpdateStatus("offline", "Нет подключения к интернету", -1, 0);
            return;
        }
        long now = System.currentTimeMillis();
        if (!manual && (now - lastOtaCheckMs) < OTA_CHECK_THROTTLE_MS) {
            return;
        }
        if (!otaCheckInFlight.compareAndSet(false, true)) {
            return;
        }

        otaExecutor.execute(() -> {
            try {
                if (manual) emitUpdateStatus("checking", null, -1, 0);

                String manifestUrl = OtaConfig.BASE_URL + "ota-manifest.json?t=" + System.currentTimeMillis();
                String rawRemote = fetchUtf8(manifestUrl, MAX_MANIFEST_BYTES);
                lastOtaCheckMs = System.currentTimeMillis();

                ManifestInfo remote = parseManifest(rawRemote);
                if (remote == null) {
                    if (manual) emitUpdateStatus("error", "Некорректный манифест обновления", -1, 0);
                    return;
                }

                // Native shell update required -> do not apply web OTA
                if (remote.nativeVersion > OtaConfig.NATIVE_VERSION) {
                    ApkManifestInfo apkInfo = null;
                    try {
                        String rawApk = fetchUtf8(OtaConfig.BASE_URL + "apk-latest.json?t=" + System.currentTimeMillis(), 65536);
                        ApkManifestInfo parsed = parseApkManifest(rawApk);
                        if (parsed != null
                                && parsed.versionCode > getCurrentApkVersionCode()
                                && parsed.nativeVersion >= remote.nativeVersion) {
                            apkInfo = parsed;
                        }
                    } catch (Exception ignored) {}

                    pendingApkInfo = apkInfo;
                    JSONObject payload = new JSONObject();
                    payload.put("type", "apk");
                    payload.put("buildNumber", remote.buildNumber);
                    payload.put("nativeVersion", remote.nativeVersion);
                    payload.put("url", OtaConfig.APK_RELEASES_URL);
                    payload.put("canDirectInstall", apkInfo != null);
                    if (apkInfo != null) {
                        payload.put("versionName", apkInfo.versionName);
                        payload.put("apkSize", apkInfo.size);
                    }
                    String json = payload.toString();
                    pendingUpdateJson = json;
                    dispatchJsEvent("lexilab-update-ready", json);
                    return;
                }

                String curLatestHash = latestOtaHash;
                int curLatestBuild = latestOtaBuild;

                if (remote.buildNumber <= curLatestBuild || remote.bundleHash.equalsIgnoreCase(curLatestHash)) {
                    if (manual) {
                        if (pendingUpdateJson != null && !servingOtaHash.equalsIgnoreCase(latestOtaHash)) {
                            dispatchJsEvent("lexilab-update-ready", pendingUpdateJson);
                        } else {
                            emitUpdateStatus("up-to-date", "Установлена последняя версия", -1, curLatestBuild);
                        }
                    }
                    return;
                }

                if (manual) emitUpdateStatus("downloading", "Загружаю обновление...", -1, remote.buildNumber);

                String shortHash = remote.bundleHash.substring(0, 12);
                File otaRoot = new File(getFilesDir(), OTA_DIR_NAME);
                File releasesRoot = new File(otaRoot, "releases");
                File targetDir = new File(releasesRoot, remote.bundleHash);
                File stagingDir = new File(otaRoot, "staging_" + shortHash + "_" + System.currentTimeMillis());

                File prevServingDir = servingOtaDir;
                File prevLatestDir = isHex64(curLatestHash) ? new File(releasesRoot, curLatestHash) : null;

                long downloadedBytes = 0L;
                int downloadedFiles = 0;

                try {
                    if (!stagingDir.mkdirs() && !stagingDir.isDirectory()) {
                        throw new IOException("Cannot create staging dir");
                    }
                    if (!releasesRoot.exists() && !releasesRoot.mkdirs()) {
                        throw new IOException("Cannot create releases dir");
                    }

                    for (Map.Entry<String, FileMeta> entry : remote.files.entrySet()) {
                        String rel = entry.getKey();
                        FileMeta expected = entry.getValue();

                        // Unchanged from bundled APK -> served zero-copy from assets/www/
                        FileMeta bMeta = bundledFiles.get(rel);
                        if (bMeta != null && bMeta.sha256.equals(expected.sha256) && bMeta.size == expected.size) {
                            continue;
                        }

                        File destFile = resolveSafeFile(stagingDir, rel);
                        if (destFile == null) {
                            throw new IOException("Unsafe destination path: " + rel);
                        }

                        // Reuse verified unchanged file from previous OTA snapshot if available
                        boolean reused = false;
                        if (prevLatestDir != null && prevLatestDir.isDirectory()) {
                            File src = resolveSafeFile(prevLatestDir, rel);
                            reused = copyAndVerifyFile(src, destFile, expected);
                        }
                        if (!reused && prevServingDir != null && prevServingDir.isDirectory() && !prevServingDir.equals(prevLatestDir)) {
                            File src = resolveSafeFile(prevServingDir, rel);
                            reused = copyAndVerifyFile(src, destFile, expected);
                        }
                        if (reused) continue;

                        if (downloadedBytes + expected.size > MAX_TOTAL_DOWNLOAD_BYTES) {
                            throw new IOException("OTA download exceeds size cap");
                        }
                        String fileUrl = OtaConfig.BASE_URL + rel + "?v=" + shortHash;
                        downloadAndVerifyFile(fileUrl, destFile, expected);
                        downloadedBytes += expected.size;
                        downloadedFiles++;
                    }

                    // Write verified manifest last before atomic rename
                    File stagedManifest = new File(stagingDir, "ota-manifest.json");
                    try (OutputStream out = new BufferedOutputStream(new FileOutputStream(stagedManifest))) {
                        out.write(rawRemote.getBytes(StandardCharsets.UTF_8));
                    }

                    if (targetDir.exists()) {
                        deleteRecursive(targetDir);
                    }
                    if (!stagingDir.renameTo(targetDir)) {
                        throw new IOException("Atomic staging rename failed");
                    }

                    boolean committed = getSharedPreferences(PREFS_OTA, MODE_PRIVATE).edit()
                            .putString("active_hash", remote.bundleHash)
                            .putInt("active_build", remote.buildNumber)
                            .putLong("apk_vc", getCurrentApkVersionCode())
                            .commit();
                    if (!committed) {
                        throw new IOException("SharedPreferences commit failed");
                    }

                    latestOtaHash = remote.bundleHash;
                    latestOtaBuild = remote.buildNumber;

                    // Keep both currently pinned session and newly staged release
                    cleanupObsoleteOtaDirs(servingOtaHash, remote.bundleHash);

                    JSONObject payload = new JSONObject();
                    payload.put("type", "ota");
                    payload.put("buildNumber", remote.buildNumber);
                    payload.put("bundleHash", remote.bundleHash);
                    payload.put("commit", remote.commit);
                    payload.put("downloadedFiles", downloadedFiles);
                    payload.put("downloadedBytes", downloadedBytes);
                    String json = payload.toString();
                    pendingUpdateJson = json;
                    dispatchJsEvent("lexilab-update-ready", json);
                } finally {
                    if (stagingDir.exists()) {
                        deleteRecursive(stagingDir);
                    }
                }
            } catch (Exception e) {
                if (manual) {
                    emitUpdateStatus("error", "Не удалось проверить обновления", -1, 0);
                }
            } finally {
                otaCheckInFlight.set(false);
            }
        });
    }

    boolean activateStagedOtaIfReady() {
        String targetHash = latestOtaHash;
        if (!isHex64(targetHash) || targetHash.equalsIgnoreCase(servingOtaHash)) {
            return false;
        }
        File relDir = new File(new File(new File(getFilesDir(), OTA_DIR_NAME), "releases"), targetHash);
        File manifestFile = new File(relDir, "ota-manifest.json");
        ManifestInfo info;
        try {
            info = parseManifest(readFileUtf8(manifestFile, MAX_MANIFEST_BYTES));
        } catch (Exception e) {
            return false;
        }
        if (info == null || !targetHash.equals(info.bundleHash) || !verifyReleaseOverlay(relDir, info)) {
            return false;
        }
        servingOtaDir = relDir;
        servingOtaHash = targetHash;
        servingBuild = info.buildNumber;
        servingFiles = info.files;
        pendingUpdateJson = null;
        cleanupObsoleteOtaDirs(targetHash, null);
        return true;
    }

    void downloadAndInstallApk() {
        final ApkManifestInfo info = pendingApkInfo;
        if (info == null) {
            openSafeExternalUrl(OtaConfig.APK_RELEASES_URL);
            return;
        }
        if (!apkDownloadInFlight.compareAndSet(false, true)) {
            return;
        }

        apkExecutor.execute(() -> {
            File apkDir = new File(getFilesDir(), ApkFileProvider.APK_DIR);
            File stagingApk = new File(apkDir, "staging.apk");
            File finalApk = ApkFileProvider.getApkFile(MainActivity.this);
            try {
                if (!apkDir.exists() && !apkDir.mkdirs()) {
                    throw new IOException("Cannot create apk_update dir");
                }
                emitUpdateStatus("downloading-apk", "Загружаю APK...", 0, (int) info.versionCode);

                HttpURLConnection conn = openHttps(info.apkUrl, 15000, 30000);
                try {
                    if (conn.getResponseCode() != 200) {
                        throw new IOException("HTTP " + conn.getResponseCode());
                    }
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    long total = 0L;
                    int lastPct = 0;
                    byte[] buf = new byte[32768];
                    try (InputStream in = new BufferedInputStream(conn.getInputStream());
                         OutputStream out = new BufferedOutputStream(new FileOutputStream(stagingApk))) {
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            total += n;
                            if (total > info.size) {
                                throw new IOException("APK exceeds expected size");
                            }
                            md.update(buf, 0, n);
                            out.write(buf, 0, n);
                            int pct = (int) ((total * 100L) / info.size);
                            if (pct >= lastPct + 5 || pct == 100) {
                                lastPct = pct;
                                emitUpdateStatus("downloading-apk", "Загружаю APK: " + pct + "%", pct, (int) info.versionCode);
                            }
                        }
                    }
                    if (total != info.size) {
                        throw new IOException("APK size mismatch");
                    }
                    if (!info.sha256.equals(toHex(md.digest()))) {
                        throw new IOException("APK SHA-256 mismatch");
                    }
                } finally {
                    conn.disconnect();
                }

                if (finalApk.exists()) {
                    finalApk.delete();
                }
                if (!stagingApk.renameTo(finalApk)) {
                    throw new IOException("APK atomic rename failed");
                }

                runOnUiThread(this::launchApkInstaller);
            } catch (Exception e) {
                if (stagingApk.exists()) stagingApk.delete();
                emitUpdateStatus("apk-error", "Не удалось загрузить APK, открываю страницу релиза", -1, 0);
                openSafeExternalUrl(OtaConfig.APK_RELEASES_URL);
            } finally {
                apkDownloadInFlight.set(false);
            }
        });
    }

    void launchApkInstaller() {
        File apkFile = ApkFileProvider.getApkFile(this);
        if (!apkFile.isFile()) {
            openSafeExternalUrl(OtaConfig.APK_RELEASES_URL);
            return;
        }
        try {
            if (!getPackageManager().canRequestPackageInstalls()) {
                pendingApkInstallAfterPerm = true;
                emitUpdateStatus("need-install-permission", "Разреши установку для LexiLab и вернись назад", -1, 0);
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                );
                startActivityForResult(permIntent, REQ_INSTALL_PERM);
                return;
            }
            Uri apkUri = ApkFileProvider.getApkUri(this);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, ApkFileProvider.APK_MIME);
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            emitUpdateStatus("installing-apk", "Запускаю установщик Android...", 100, 0);
        } catch (Exception e) {
            openSafeExternalUrl(OtaConfig.APK_RELEASES_URL);
        }
    }

    void openSafeExternalUrl(final String url) {
        if (url == null || !url.startsWith("https://")) return;
        runOnUiThread(() -> {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception ignored) {}
        });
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
        @JavascriptInterface public String getAppVersion() {
            try {
                JSONObject o = new JSONObject();
                o.put("buildNumber", servingBuild);
                o.put("bundledBuild", bundledBuild);
                o.put("nativeVersion", OtaConfig.NATIVE_VERSION);
                o.put("versionName", getCurrentApkVersionName());
                o.put("isOta", servingOtaDir != null);
                String h = servingOtaHash;
                o.put("hash", (h != null && h.length() >= 8) ? h.substring(0, 8) : "");
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
        @JavascriptInterface public String getPendingUpdate() {
            String json = pendingUpdateJson;
            return json != null ? json : "";
        }
        @JavascriptInterface public void applyUpdate() {
            runOnUiThread(() -> {
                if (activateStagedOtaIfReady() && wv != null) {
                    pageLoaded = false;
                    wv.clearCache(true);
                    wv.loadUrl(START);
                }
            });
        }
        @JavascriptInterface public void checkUpdate() {
            checkForUpdates(true);
        }
        @JavascriptInterface public void installPendingApk() {
            downloadAndInstallApk();
        }
        @JavascriptInterface public void openExternalUrl(final String url) {
            openSafeExternalUrl(url);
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

    static WebResourceResponse serveRangeStream(InputStream is, long total, String m, Map<String, String> h, WebResourceRequest r) throws IOException {
        String range = null;
        if (r.getRequestHeaders() != null) {
            range = r.getRequestHeaders().get("Range");
            if (range == null) range = r.getRequestHeaders().get("range");
        }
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
    }

    WebResourceResponse asset(WebResourceRequest r) {
        Uri u = r.getUrl();
        String p = u.getPath();
        if (p == null || p.length() <= 1) p = "/index.html";
        p = p.substring(1);

        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "*");

        // Serve a self-unregistering SW stub so legacy WebView SW caches never shadow OTA files
        if ("sw.js".equals(p)) {
            return new WebResourceResponse(
                    "application/javascript",
                    "utf-8",
                    200,
                    "OK",
                    h,
                    new ByteArrayInputStream(SW_UNREGISTER_STUB.getBytes(StandardCharsets.UTF_8))
            );
        }

        if (!isSafeRelPath(p)) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", h, new ByteArrayInputStream(new byte[0]));
        }

        String m = mime(p);
        String enc = (m.startsWith("text/") || m.contains("javascript") || m.contains("json") || m.contains("svg")) ? "utf-8" : null;

        File otaDir = servingOtaDir;
        Map<String, FileMeta> activeFiles = servingFiles;
        File diskFile = null;
        boolean allowBundledFallback = true;

        if (otaDir != null) {
            FileMeta expected = activeFiles.get(p);
            if (expected == null) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
            }
            File candidate = resolveSafeFile(otaDir, p);
            if (candidate != null && candidate.isFile()) {
                diskFile = candidate;
                allowBundledFallback = false;
            } else {
                FileMeta bMeta = bundledFiles.get(p);
                if (bMeta == null || !bMeta.sha256.equals(expected.sha256)) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
                }
                allowBundledFallback = true;
            }
        }

        if (p.endsWith(".mp3")) {
            InputStream is = null;
            try {
                if (diskFile != null) {
                    long total = diskFile.length();
                    is = new FileInputStream(diskFile);
                    return serveRangeStream(is, total, m, h, r);
                } else if (allowBundledFallback) {
                    AssetFileDescriptor afd = getAssets().openFd("www/" + p);
                    long total = afd.getLength();
                    afd.close();
                    is = getAssets().open("www/" + p);
                    return serveRangeStream(is, total, m, h, r);
                }
            } catch (Exception e) {
                if (is != null) {
                    try { is.close(); } catch (IOException ignored) {}
                }
            }
        }

        try {
            if (diskFile != null) {
                return new WebResourceResponse(m, enc, 200, "OK", h, new FileInputStream(diskFile));
            }
            if (allowBundledFallback) {
                InputStream in = getAssets().open("www/" + p);
                return new WebResourceResponse(m, enc, 200, "OK", h, in);
            }
        } catch (IOException ignored) {}

        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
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
                activateStagedOtaIfReady();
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
        initOtaOnStart();
        initTts();
        wv = createConfiguredWebView();
        setContentView(wv);
        bars(isNightMode());
        deliverPairIntent(getIntent());
        if (state != null) wv.restoreState(state);
        if (wv.getUrl() == null) wv.loadUrl(START);
        scheduleInitialOtaCheck();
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
        } else if (req == REQ_INSTALL_PERM) {
            if (pendingApkInstallAfterPerm) {
                pendingApkInstallAfterPerm = false;
                if (getPackageManager().canRequestPackageInstalls()) {
                    launchApkInstaller();
                } else {
                    emitUpdateStatus("apk-error", "Разрешение не выдано — можно скачать APK вручную", -1, 0);
                }
            }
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

    @Override
    protected void onPause() {
        super.onPause();
        if (wv != null) wv.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (wv != null) wv.onResume();
        if (firstResumePending) {
            firstResumePending = false;
        } else {
            checkForUpdates(false);
        }
    }

    @Override
    protected void onDestroy() {
        if (scheduledOtaCheck != null) {
            mainHandler.removeCallbacks(scheduledOtaCheck);
            scheduledOtaCheck = null;
        }
        otaExecutor.shutdownNow();
        apkExecutor.shutdownNow();
        if (wv != null) {
            try { wv.removeJavascriptInterface("LexiLabApp"); } catch (Exception ignored) {}
            ViewParent parent = viewParentOrNull(wv);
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

    private static ViewParent viewParentOrNull(View v) {
        return v != null ? v.getParent() : null;
    }
}
