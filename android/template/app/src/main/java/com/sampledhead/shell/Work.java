/*
 * Trabajos largos de una página (26.12.83, nacido para el Transcriptor): mientras dura, el móvil no se duerme con la pantalla
 * apagada, la página no se pausa al salir de la app y la notificación de KeepAlive enseña el avance.
 * Lo usan igual las apps sueltas (MainActivity) y la app única (SuiteActivity): en la página es «SHWork».
 */
package com.sampledhead.shell;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.util.HashSet;
import java.util.Set;
import java.util.function.BiConsumer;

class Work {
    static final int REQ_NOTIF = 13; static final long LIMIT = 15 * 60 * 1000L;   // si la página deja de avisar, a los 15 min se suelta solo
    final Activity act; final BiConsumer<String, String> log; final Handler ui = new Handler(Looper.getMainLooper());
    final Set<WebView> on = new HashSet<>(); PowerManager.WakeLock awake; boolean paused = false, asked = false, closed = false;
    Work(Activity a, BiConsumer<String, String> log) { act = a; this.log = log; }

    void attach(WebView w) { w.addJavascriptInterface(new Js(w), "SHWork"); }
    boolean busy(WebView w) { return on.contains(w); }

    public class Js {
        final WebView w; Js(WebView w) { this.w = w; }
        /** La página lo llama cada pocos segundos mientras trabaja; pct de 0 a 100 (o -1 si no se sabe). */
        @JavascriptInterface public void set(String text, int pct) { ui.post(() -> start(w, text, pct)); }
        /** Fin del trabajo; msg (si no está vacío) sale como aviso cuando la app no está a la vista. */
        @JavascriptInterface public void end(String msg) { ui.post(() -> finish(w, msg)); }
        @JavascriptInterface public boolean batteryOk() { try { return ((PowerManager) act.getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(act.getPackageName()); } catch (Throwable t) { return true; } }
        /** Abre la pregunta del sistema para quitarle a la app el ahorro de batería (decide la persona). */
        @JavascriptInterface public void batteryAsk() {
            ui.post(() -> {
                try { act.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + act.getPackageName()))); }
                catch (Exception e) { try { act.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception x) { log.accept("aviso", "batería: " + x); } }
            });
        }
    }

    void start(WebView w, String text, int pct) {
        if (closed) return;
        if (on.add(w)) {
            log.accept("paso", "Trabajo en segundo plano: " + text);
            if (Build.VERSION.SDK_INT >= 33 && !asked && !paused && act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) { asked = true; act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF); }
        }
        try {
            if (awake == null) { awake = ((PowerManager) act.getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SampledHead:trabajo"); awake.setReferenceCounted(false); }
            awake.acquire(LIMIT);
        } catch (Throwable t) { log.accept("aviso", "no dormir: " + t); }
        KeepAlive.update(act, text, pct);
    }
    /** También al cambiar de página o cerrar la vista (msg = null): el trabajo de la anterior ya no sigue. */
    void finish(WebView w, String msg) {
        if (!on.remove(w)) return;
        log.accept("paso", "Trabajo en segundo plano terminado");
        if (on.isEmpty()) { release(); KeepAlive.update(act, null, -1); }
        if (paused && msg != null) { if (!msg.isEmpty()) KeepAlive.done(act, msg); w.onPause(); }
    }
    void release() { try { if (awake != null && awake.isHeld()) awake.release(); } catch (Throwable ignored) {} }

    void pause(WebView w) { if (w != null && !busy(w)) w.onPause(); }
    void close() { closed = true; if (!on.isEmpty()) KeepAlive.update(act, null, -1); on.clear(); release(); }
}
