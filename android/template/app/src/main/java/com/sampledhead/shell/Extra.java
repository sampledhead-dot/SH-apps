/* 26.12.105 — dos ayudas que la página no puede hacer sola dentro de un WebView (se ven en la web como SHExtra):
 *  · keepScreen(true/false): la pantalla no se apaga mientras suena la música (en un WebView no existe navigator.wakeLock).
 *  · imágenes que se mandan a la app con «Compartir» desde la galería u otra app: se copian a files/compartido, la web las
 *    lista con sharedList(), las lee en /__compartido__/<archivo> y las borra con sharedDone(). */
package com.sampledhead.shell;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceResponse;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

class Extra {
    interface Log { void log(String kind, String msg); }
    static final String PATH = "/__compartido__/";
    static final long MAX = 60L * 1024 * 1024;
    final Activity act; final Log log;
    Extra(Activity a, Log l) { act = a; log = l; }

    @JavascriptInterface public void keepScreen(boolean on) {
        act.runOnUiThread(() -> { if (on) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); });
    }
    /** ["archivo", …] por orden de llegada */
    @JavascriptInterface public String sharedList() {
        StringBuilder b = new StringBuilder("["); File[] fs = dir().listFiles();
        if (fs != null) { Arrays.sort(fs); for (File f : fs) { if (f.getName().endsWith(".tmp")) continue; if (b.length() > 1) b.append(','); b.append('"').append(f.getName()).append('"'); } }
        return b.append("]").toString();
    }
    @JavascriptInterface public void sharedDone(String names) { for (String n : names.split(",")) { n = n.trim(); if (n.isEmpty() || n.contains("/")) continue; new File(dir(), n).delete(); } }

    File dir() { File d = new File(act.getFilesDir(), "compartido"); d.mkdirs(); return d; }
    WebResourceResponse serve(Uri u) {
        String p = u.getPath(); if (p == null || !p.startsWith(PATH)) return null;
        String n = p.substring(PATH.length()); File f = new File(dir(), n);
        if (n.isEmpty() || n.contains("/") || n.contains("..") || !f.isFile()) return null;
        try { WebResourceResponse r = new WebResourceResponse("application/octet-stream", null, new FileInputStream(f));
            Map<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-store"); r.setResponseHeaders(h); return r; } catch (Exception e) { return null; }
    }
    static boolean isShare(Intent in) { return in != null && (Intent.ACTION_SEND.equals(in.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(in.getAction())); }

    /** Copia lo que llega por «Compartir»; al acabar, done.run() en el hilo de la pantalla. Devuelve false si no era eso. */
    @SuppressWarnings("deprecation")
    boolean take(Intent in, Runnable done) {
        if (!isShare(in)) return false;
        final List<Uri> us = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(in.getAction())) { Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) us.add(u); }
        else { ArrayList<Uri> l = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (l != null) us.addAll(l); }
        if (us.isEmpty()) return false;
        new Thread(() -> {
            int n = 0; long t = System.currentTimeMillis();
            for (Uri u : us) {
                if (n >= 12) break;
                if (!"content".equals(u.getScheme())) continue;   // nada de rutas del propio aparato
                if ((act.getPackageName() + ".bandeja").equals(u.getAuthority())) continue;
                File tmp = new File(dir(), t + "-" + n + ".tmp"), dst = new File(dir(), t + "-" + n + "__" + name(u));
                try (InputStream is = act.getContentResolver().openInputStream(u); FileOutputStream os = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[65536]; int r; long k = 0; while ((r = is.read(buf)) > 0) { k += r; if (k > MAX) throw new Exception("pesa demasiado"); os.write(buf, 0, r); }
                } catch (Exception e) { log.log("error", "compartir: " + e); tmp.delete(); continue; }
                if (tmp.renameTo(dst)) n++;
            }
            log.log("paso", "Compartido: " + n + " archivo(s)"); act.runOnUiThread(done);
        }).start();
        return true;
    }
    String name(Uri u) {
        String s = null;
        try (Cursor c = act.getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) { if (c != null && c.moveToFirst()) s = c.getString(0); } catch (Exception ignored) {}
        if (s == null || s.isEmpty()) s = "captura.png";
        s = s.replaceAll("[^A-Za-z0-9._-]+", "_"); return s.length() > 60 ? s.substring(s.length() - 60) : s;
    }
}
