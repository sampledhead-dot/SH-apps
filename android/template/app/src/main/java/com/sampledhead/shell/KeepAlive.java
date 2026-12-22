/*
 * Mantiene la app viva mientras está abierta aunque pases a otra app (antes Android la cerraba en segundo plano y al volver
 * se recargaba desde cero). Es un servicio en primer plano de tipo «reproducción» con una notificación discreta; se para
 * al cerrar la app. Desde la notificación se vuelve a la app.
 * 26.12.82: mientras la web hace un trabajo largo (SHWork, clase Work) la notificación enseña qué es y cuánto lleva.
 */
package com.sampledhead.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

public class KeepAlive extends Service {
    static final String CH = "abierta", CH_WORK = "trabajo", CH_DONE = "terminado";
    static final int ID = 7, ID_DONE = 8;
    static volatile boolean running = false; static volatile String text = null; static volatile int pct = -1;
    @Override public IBinder onBind(Intent i) { return null; }

    static void channel(NotificationManager nm, String id, String name, int level, String about) {
        if (nm.getNotificationChannel(id) != null) return;
        NotificationChannel c = new NotificationChannel(id, name, level); c.setDescription(about); c.setShowBadge(false); nm.createNotificationChannel(c);
    }
    static Notification build(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class); String t = text; int p = pct;
        channel(nm, CH, "App abierta", NotificationManager.IMPORTANCE_MIN, "Mantiene la app abierta en segundo plano para que no se pierda lo que estás haciendo");
        channel(nm, CH_WORK, "Trabajo en marcha", NotificationManager.IMPORTANCE_LOW, "Avance de los trabajos largos, como las transcripciones");
        Notification.Builder b = new Notification.Builder(c, t == null ? CH : CH_WORK)
            .setSmallIcon(t == null ? android.R.drawable.ic_media_play : android.R.drawable.stat_sys_download)
            .setContentTitle(t == null ? c.getString(R.string.app_name) : "Transcribiendo" + (p >= 0 ? " · " + p + " %" : ""))
            .setContentText(t == null ? "Abierta en segundo plano · toca para volver" : t)
            .setContentIntent(open(c)).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false);
        if (t != null) b.setProgress(100, Math.max(0, p), p < 0);
        return b.build();
    }
    static PendingIntent open(Context c) {
        Intent o = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName()); if (o == null) o = new Intent();
        o.setPackage(c.getPackageName()).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        return PendingIntent.getActivity(c, 0, o, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    /** Cambia la notificación: t = null → la discreta de siempre. */
    static void update(Context c, String t, int p) {
        text = t; pct = p; if (!running) return;
        try { c.getSystemService(NotificationManager.class).notify(ID, build(c)); } catch (Throwable e) { android.util.Log.w("SampledHead", "notificación: " + e); }
    }
    /** Aviso de que ha terminado (solo si la app no está a la vista). */
    static void done(Context c, String msg) {
        try {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            channel(nm, CH_DONE, "Trabajo terminado", NotificationManager.IMPORTANCE_DEFAULT, "Avisa cuando termina un trabajo largo");
            nm.notify(ID_DONE, new Notification.Builder(c, CH_DONE).setSmallIcon(android.R.drawable.stat_sys_download_done).setContentTitle(c.getString(R.string.app_name)).setContentText(msg).setContentIntent(open(c)).setAutoCancel(true).build());
        } catch (Throwable e) { android.util.Log.w("SampledHead", "aviso final: " + e); }
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        try {
            Notification n = build(this);
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(ID, n);
            running = true;
        } catch (Throwable t) { android.util.Log.w("SampledHead", "KeepAlive: " + t); stopSelf(); }
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() { running = false; super.onDestroy(); }
    @Override public void onTaskRemoved(Intent root) { stopSelf(); }
}
