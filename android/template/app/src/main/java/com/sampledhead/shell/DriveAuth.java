/*
 * SampledHead Android — entrar en Google Drive: window.SHDrive (lo usa sh-cloud.js).
 * El móvil ya tiene la cuenta de Google puesta: la primera vez sale la ventana de Google para elegir cuenta y dar permiso
 * (solo drive.file: los archivos que crean las propias apps) y después el permiso se renueva solo, sin preguntar.
 *
 * JS:  SHDrive.token(id, preguntar, permisoQueYaNoVale) → window.__shDriveEv(id, permiso | null, motivo)
 *      motivo «login» = hace falta que la persona entre (y no se pidió preguntar, o canceló) · SHDrive.out() = olvidar la cuenta
 */
package com.sampledhead.shell;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;

import org.json.JSONObject;

import java.util.Collections;

public class DriveAuth {
    static final int REQ = 13;
    static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
    static DriveAuth waiting; static int waitId;      // quién abrió la ventana de Google (solo puede haber una)
    final Activity act; final WebView web; final UsbSerial.Log log;

    public DriveAuth(Activity act, WebView web, UsbSerial.Log log) { this.act = act; this.web = web; this.log = log; }

    @JavascriptInterface public void token(int id, boolean ask, String bad) {
        act.runOnUiThread(() -> {
            try {
                if (bad == null || bad.isEmpty()) { authorize(id, ask); return; }
                Identity.getAuthorizationClient(act).clearToken(ClearTokenRequest.builder().setToken(bad).build()).addOnCompleteListener(t -> authorize(id, ask));
            } catch (Throwable e) { fail(id, e); }
        });
    }
    @JavascriptInterface public void out() {
        act.runOnUiThread(() -> { try { Identity.getSignInClient(act).signOut(); } catch (Throwable e) { log.log("aviso", "Google Drive: " + e); } });
    }

    void authorize(int id, boolean ask) {
        try {
            AuthorizationRequest r = new AuthorizationRequest.Builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).build();
            Identity.getAuthorizationClient(act).authorize(r).addOnSuccessListener(x -> {
                if (!x.hasResolution()) { done(id, x); return; }
                PendingIntent p = x.getPendingIntent(); if (!ask || p == null) { emit(id, null, "login"); return; }
                if (waiting != null) waiting.emit(waitId, null, "login");
                waiting = this; waitId = id;
                try { log.log("paso", "Google Drive: ventana de Google"); act.startIntentSenderForResult(p.getIntentSender(), REQ, null, 0, 0, 0); }
                catch (Exception e) { waiting = null; fail(id, e); }
            }).addOnFailureListener(e -> fail(id, e));
        } catch (Throwable e) { fail(id, e); }
    }
    /** Lo llama la actividad con lo que devuelve la ventana de Google. */
    static boolean onResult(int code, int result, Intent data) {
        if (code != REQ) return false; DriveAuth w = waiting; waiting = null; if (w == null) return true;
        if (result != Activity.RESULT_OK || data == null) { w.emit(waitId, null, "login"); return true; }
        try { w.done(waitId, Identity.getAuthorizationClient(w.act).getAuthorizationResultFromIntent(data)); } catch (Throwable e) { w.fail(waitId, e); }
        return true;
    }
    void done(int id, AuthorizationResult x) {
        if (x.getAccessToken() == null || !x.getGrantedScopes().contains(SCOPE)) emit(id, null, "En la ventana de Google hay que dejar marcado el permiso de Google Drive. Las apps solo ven los archivos que crean ellas."); else emit(id, x.getAccessToken(), null);
    }
    void fail(int id, Throwable e) {
        int c = e instanceof ApiException ? ((ApiException) e).getStatusCode() : -1; log.log("aviso", "Google Drive: " + e);
        emit(id, null, c == CommonStatusCodes.CANCELED || c == CommonStatusCodes.SIGN_IN_REQUIRED ? "login" : c == CommonStatusCodes.NETWORK_ERROR || c == CommonStatusCodes.TIMEOUT ? "No hay conexión con Google. Prueba otra vez." : c == CommonStatusCodes.DEVELOPER_ERROR ? "Google no reconoce esta app. Descárgala de nuevo desde la página de Sampled Head."
            : c == CommonStatusCodes.API_NOT_CONNECTED || c == 1 || c == 2 || c == 3 || c == 9 ? "Este teléfono no tiene los Servicios de Google Play o están sin actualizar. Usa las apps web para guardar en Drive." : "Google ha respondido con un error (" + (c < 0 ? e.getClass().getSimpleName() : String.valueOf(c)) + ").");
    }
    void emit(int id, String tok, String err) {
        String js = "try{window.__shDriveEv&&window.__shDriveEv(" + id + "," + (tok == null ? "null" : JSONObject.quote(tok)) + "," + (err == null ? "null" : JSONObject.quote(err)) + ")}catch(e){}";
        act.runOnUiThread(() -> { try { web.evaluateJavascript(js, null); } catch (Throwable ignored) {} });
    }
}
