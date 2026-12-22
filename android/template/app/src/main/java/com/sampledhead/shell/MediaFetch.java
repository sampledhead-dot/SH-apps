/*
 * SampledHead Android — audio desde YouTube, SoundCloud, Bandcamp y PeerTube con NewPipeExtractor (TeamNewPipe, GPL-3.0):
 * window.SHMedia. Se baja el audio original (m4a, opus/webm o mp3), sin convertir; la página lo decodifica.
 *
 * JS:  id = SHMedia.start(url)   → eventos window.__shMediaEv(id, 'prog', fracción, texto)
 *                                   y al final (id, 'done', '{"name","ext","size"}') o (id, 'error', motivo)
 *      SHMedia.read(id, desde, cuántos) → base64 de ese trozo · SHMedia.free(id) borra el archivo temporal.
 * Regla: en cada actualización de las apps de Android, mirar si hay versión nueva de NewPipeExtractor (build.gradle).
 */
package com.sampledhead.shell;

import android.app.Activity;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.StreamingService;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamInfo;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MediaFetch {
    static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
    static final long MAX = 300L << 20;
    static final ExecutorService EX = Executors.newSingleThreadExecutor();
    static boolean inited = false;
    final Activity act; final WebView web; final UsbSerial.Log log;
    final Map<Integer, File> files = new HashMap<>(); int next = 1;

    public MediaFetch(Activity act, WebView web, UsbSerial.Log log) { this.act = act; this.web = web; this.log = log; }

    /* ---------- Downloader para NewPipeExtractor (HttpURLConnection) ---------- */
    public static class Dl extends Downloader {
        @Override public Response execute(Request req) throws IOException, ReCaptchaException {
            HttpURLConnection c = (HttpURLConnection) new URL(req.url()).openConnection();
            c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setInstanceFollowRedirects(true);
            c.setRequestMethod(req.httpMethod()); c.setRequestProperty("User-Agent", UA);
            for (Map.Entry<String, List<String>> h : req.headers().entrySet())
                for (String v : h.getValue()) c.addRequestProperty(h.getKey(), v);
            byte[] body = req.dataToSend();
            if (body != null) { c.setDoOutput(true); try (OutputStream o = c.getOutputStream()) { o.write(body); } }
            int code = c.getResponseCode();
            if (code == 429) throw new ReCaptchaException("reCaptcha (demasiadas peticiones)", req.url());
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = in == null ? "" : new String(readAll(in), StandardCharsets.UTF_8);
            Map<String, List<String>> hs = new HashMap<>();
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) if (e.getKey() != null) hs.put(e.getKey(), e.getValue());
            String last = c.getURL().toString(), msg = c.getResponseMessage(); c.disconnect();
            return new Response(code, msg, hs, text, last);
        }
    }
    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n); in.close(); return b.toByteArray();
    }

    @JavascriptInterface public synchronized int start(String url) {
        final int id = next++;
        EX.submit(() -> run(id, url));
        return id;
    }
    @JavascriptInterface public String read(int id, long from, int len) {
        File f; synchronized (this) { f = files.get(id); } if (f == null) return null;
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            long n = Math.max(0, Math.min(len, r.length() - from)); byte[] b = new byte[(int) n];
            r.seek(from); r.readFully(b); return Base64.encodeToString(b, Base64.NO_WRAP);
        } catch (Exception e) { return null; }
    }
    @JavascriptInterface public synchronized void free(int id) { File f = files.remove(id); if (f != null) f.delete(); }

    void run(int id, String url) {
        File out = new File(act.getCacheDir(), "media-" + id);
        try {
            if (!inited) { NewPipe.init(new Dl()); inited = true; }
            prog(id, 0.02, "Buscando el audio…");
            StreamingService svc;
            try { svc = NewPipe.getServiceByUrl(url); }
            catch (Exception e) { throw new Exception("En el móvil se puede bajar de YouTube, SoundCloud, Bandcamp y PeerTube (o un enlace directo a un archivo de audio). Para otras webs usa el programa de escritorio."); }
            StreamInfo info = StreamInfo.getInfo(svc, url);
            AudioStream best = pick(info.getAudioStreams());
            if (best == null) throw new Exception("No se encontró audio que se pueda bajar en ese enlace");
            MediaFormat fm = best.getFormat();
            String ext = fm == null ? "m4a" : fm.getSuffix();
            log("media", svc.getServiceInfo().getName() + ": " + info.getName() + " · " + (fm == null ? "?" : fm.getName()) + " " + best.getAverageBitrate() + " kbps · " + best.getDeliveryMethod() + " · pista: " + trackName(best) + " de " + tracks(info.getAudioStreams()));
            if (best.getDeliveryMethod() == DeliveryMethod.HLS) ext = hls(id, best.getContent(), out, ext);
            else download(id, best, out);
            JSONObject j = new JSONObject(); j.put("name", info.getName()); j.put("ext", ext); j.put("size", out.length());
            synchronized (this) { files.put(id, out); }
            log("media", "Listo: " + (out.length() / 1024) + " kB");
            emit(id, "done", j.toString(), null);
        } catch (Throwable e) {
            out.delete();
            String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            if (e instanceof ReCaptchaException) why = "YouTube pide comprobar que no eres un robot: espera un rato y prueba otra vez";
            log("media", "Error: " + e.getClass().getSimpleName() + ": " + why);
            emit(id, "error", why, null);
        }
    }

    /* YouTube añade doblajes automáticos a muchos vídeos: primero siempre la pista original; un doblaje o una audiodescripción, solo si no hay otra. */
    static int trackRank(AudioStream a) {
        AudioTrackType t = a.getAudioTrackType();
        if (t == AudioTrackType.ORIGINAL) return 4;
        if (t == null) return 3;                      // sin marcar: vídeos con una sola pista y las demás webs
        if (t == AudioTrackType.SECONDARY) return 2;
        return t == AudioTrackType.DUBBED ? 1 : 0;
    }
    static String trackName(AudioStream a) { return (a.getAudioTrackName() == null ? "única" : a.getAudioTrackName()) + (a.getAudioTrackType() == null ? "" : " (" + a.getAudioTrackType() + ")"); }
    static int tracks(List<AudioStream> l) { java.util.HashSet<String> h = new java.util.HashSet<>(); for (AudioStream a : l) h.add(String.valueOf(a.getAudioTrackId())); return h.size(); }

    /* El mejor audio que se pueda bajar entero, de la pista original: m4a > opus/webm > mp3 (por calidad dentro de cada uno); HLS si no hay otro. */
    public static AudioStream pick(List<AudioStream> list) {
        AudioStream best = null; int bestScore = -1;
        if (list == null) return null;
        for (AudioStream a : list) {
            if (!a.isUrl()) continue;
            DeliveryMethod d = a.getDeliveryMethod();
            if (d != DeliveryMethod.PROGRESSIVE_HTTP && d != DeliveryMethod.HLS) continue;
            MediaFormat f = a.getFormat();
            int s = trackRank(a) * 1000000 + (d == DeliveryMethod.PROGRESSIVE_HTTP ? 100000 : 0) + (f == MediaFormat.M4A ? 30000 : f == MediaFormat.WEBMA_OPUS || f == MediaFormat.OPUS || f == MediaFormat.WEBMA ? 20000 : f == MediaFormat.MP3 ? 10000 : 0) + Math.max(0, a.getAverageBitrate());
            if (s > bestScore) { bestScore = s; best = a; }
        }
        return best;
    }

    /* Descarga progresiva; en YouTube en trozos de 1 MB (&range=…&rn=…) como NewPipe, para que no la frene. */
    void download(int id, AudioStream a, File out) throws Exception {
        String url = a.getContent();
        boolean yt = url.contains("googlevideo.com/videoplayback");
        boolean webYt = yt && YoutubeParsingHelper.isWebStreamingUrl(url), vis = yt && YoutubeParsingHelper.isVisionOsStreamingUrl(url);
        String ua = vis ? YoutubeParsingHelper.getVisionOsUserAgent(null) : UA;
        long total = -1;
        try { if (a.getItagItem() != null) total = a.getItagItem().getContentLength(); } catch (Throwable ignored) { }
        try (OutputStream o = new FileOutputStream(out)) {
            if (!yt) {
                HttpURLConnection c = open(url, "GET", ua, null, false);
                int code = c.getResponseCode(); if (code >= 400) throw new Exception("El servidor respondió " + code);
                long len = c.getContentLengthLong(); copy(id, c.getInputStream(), o, 0, len > 0 ? len : -1); c.disconnect(); return;
            }
            final int CH = 1 << 20; long got = 0; int rn = 1;
            for (;;) {
                String u = url + "&range=" + got + "-" + (got + CH - 1) + "&rn=" + (rn++);
                HttpURLConnection c = open(u, webYt ? "POST" : "GET", ua, webYt ? new byte[]{0x78, 0} : null, webYt);
                int code = c.getResponseCode();
                if (code == 416) { c.disconnect(); break; }
                if (code >= 400) throw new Exception("YouTube respondió " + code + " al bajar el audio");
                long n = copy(id, c.getInputStream(), o, got, total); c.disconnect();
                got += n;
                if (n < CH || (total > 0 && got >= total)) break;
                if (got > MAX) throw new Exception("El audio es demasiado grande (más de 300 MB)");
            }
            if (got == 0) throw new Exception("YouTube no devolvió audio");
        }
    }
    HttpURLConnection open(String url, String method, String ua, byte[] body, boolean webYt) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setRequestMethod(method); c.setRequestProperty("User-Agent", ua);
        if (webYt) { c.setRequestProperty("Origin", "https://www.youtube.com"); c.setRequestProperty("Referer", "https://www.youtube.com/"); }
        if (body != null) { c.setDoOutput(true); c.setFixedLengthStreamingMode(body.length); try (OutputStream o = c.getOutputStream()) { o.write(body); } }
        return c;
    }
    long copy(int id, InputStream in, OutputStream o, long base, long total) throws IOException {
        byte[] buf = new byte[65536]; int n; long got = 0, last = 0;
        while ((n = in.read(buf)) > 0) {
            o.write(buf, 0, n); got += n;
            if (base + got > MAX) throw new IOException("El audio es demasiado grande (más de 300 MB)");
            long now = System.currentTimeMillis();
            if (now - last > 250) { last = now; double f = total > 0 ? (double) (base + got) / total : 0; prog(id, 0.05 + 0.9 * Math.min(1, f), "Descargando… " + (total > 0 ? Math.round(f * 100) + " %" : ((base + got) >> 10) + " kB")); }
        }
        in.close(); return got;
    }

    /* HLS (SoundCloud): se juntan los trozos en un archivo (con su cabecera EXT-X-MAP si la hay). */
    String hls(int id, String url, File out, String ext) throws Exception {
        String pl = new String(get(url), StandardCharsets.UTF_8);
        if (pl.contains("#EXT-X-STREAM-INF")) {
            String[] L = pl.split("\n"); for (int i = 0; i < L.length; i++) if (L[i].startsWith("#EXT-X-STREAM-INF") && i + 1 < L.length) { url = abs(url, L[i + 1].trim()); break; }
            pl = new String(get(url), StandardCharsets.UTF_8);
        }
        List<String> segs = new ArrayList<>(); String init = null;
        for (String l : pl.split("\n")) {
            l = l.trim();
            if (l.startsWith("#EXT-X-MAP")) { int a = l.indexOf("URI=\""); if (a > 0) init = abs(url, l.substring(a + 5, l.indexOf('"', a + 5))); }
            else if (l.startsWith("#EXT-X-KEY") && !l.contains("METHOD=NONE")) throw new Exception("Este audio está cifrado y no se puede bajar");
            else if (!l.isEmpty() && !l.startsWith("#")) segs.add(abs(url, l));
        }
        if (segs.isEmpty()) throw new Exception("La lista HLS no tiene trozos");
        String s0 = segs.get(0).split("\\?")[0].toLowerCase();
        if (s0.endsWith(".mp3")) ext = "mp3"; else if (s0.endsWith(".m4s") || s0.endsWith(".mp4") || init != null) ext = "m4a"; else if (s0.endsWith(".opus") || s0.endsWith(".ogg")) ext = "opus";
        try (OutputStream o = new FileOutputStream(out)) {
            if (init != null) o.write(get(init));
            for (int i = 0; i < segs.size(); i++) { o.write(get(segs.get(i))); prog(id, 0.05 + 0.9 * (i + 1) / segs.size(), "Descargando… " + Math.round(100.0 * (i + 1) / segs.size()) + " %"); if (out.length() > MAX) throw new Exception("El audio es demasiado grande (más de 300 MB)"); }
        }
        return ext;
    }
    static String abs(String base, String rel) throws Exception { return new URL(new URL(base), rel).toString(); }
    static byte[] get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection(); c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setRequestProperty("User-Agent", UA);
        int code = c.getResponseCode(); if (code >= 400) throw new Exception("El servidor respondió " + code);
        byte[] b = readAll(c.getInputStream()); c.disconnect(); return b;
    }

    void prog(int id, double f, String t) { emit(id, "prog", String.valueOf(f), t); }
    void log(String k, String m) { if (log != null) log.log(k, m); }
    void emit(int id, String kind, String a, String b) {
        if (act == null) { if (!"prog".equals(kind)) System.out.println(kind + " " + a); return; }   // pruebas fuera de Android
        final String js = "try{window.__shMediaEv&&window.__shMediaEv(" + id + "," + JSONObject.quote(kind) + ","
            + ("prog".equals(kind) ? a : ("done".equals(kind) ? a : JSONObject.quote(a))) + "," + (b == null ? "null" : JSONObject.quote(b)) + ")}catch(e){}";
        act.runOnUiThread(() -> { try { web.evaluateJavascript(js, null); } catch (Throwable ignored) { } });
    }
}
