package io.github.opossym0078.lexilab;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/**
 * Minimal zero-dependency ContentProvider that exposes only the single
 * SHA-256-verified update APK stored in internal app files for the system installer.
 */
public final class ApkFileProvider extends ContentProvider {
    public static final String APK_DIR = "apk_update";
    public static final String APK_FILENAME = "LexiLab.apk";
    public static final String URI_PATH = "/update.apk";
    public static final String APK_MIME = "application/vnd.android.package-archive";

    public static File getApkFile(Context ctx) {
        return new File(new File(ctx.getFilesDir(), APK_DIR), APK_FILENAME);
    }

    public static Uri getApkUri(Context ctx) {
        return Uri.parse("content://" + ctx.getPackageName() + ".apkprovider" + URI_PATH);
    }

    private static boolean isValidUri(Uri uri) {
        return uri != null && URI_PATH.equals(uri.getPath());
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return isValidUri(uri) ? APK_MIME : null;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        if (!isValidUri(uri)) return null;
        Context ctx = getContext();
        if (ctx == null) return null;
        File file = getApkFile(ctx);
        if (!file.isFile()) return null;

        String[] cols = (projection == null || projection.length == 0)
                ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}
                : projection;
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
                row[i] = APK_FILENAME;
            } else if (OpenableColumns.SIZE.equals(cols[i])) {
                row[i] = file.length();
            } else {
                row[i] = null;
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!isValidUri(uri)) {
            throw new FileNotFoundException("Unsupported URI");
        }
        if (!"r".equals(mode)) {
            throw new SecurityException("Read-only provider");
        }
        Context ctx = getContext();
        if (ctx == null) {
            throw new FileNotFoundException("Missing context");
        }
        File file = getApkFile(ctx);
        if (!file.isFile()) {
            throw new FileNotFoundException("Update APK not found");
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
