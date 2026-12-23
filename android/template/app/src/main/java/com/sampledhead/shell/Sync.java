/*
 * SampledHead Android — sincronía con otras máquinas para la web: window.SHSync.
 *  · MIDI (USB o Bluetooth ya emparejado): el WebView de Android no tiene Web MIDI.
 *  · UDP para Ableton Link: la página lleva el protocolo (dh-sync.js); aquí solo van los paquetes, con la hora exacta en que llegan.
 *
 * JS:  SHSync.now() → ms del reloj del sistema (el mismo de todas las horas de aquí)
 *      SHSync.midiList() → JSON {in:[{id,name}], out:[{id,name}]} · midiIn(id) · midiOut(id) · midiSend(id, base64, hora ms) · midiClose()
 *      SHSync.udpOpen() → JSON [direcciones] · udpSend(host, puerto, base64) · udpClose()
 * Eventos: window.__shSyncEv(tipo, a, b, hora)  —  'midi' (puerto, base64), 'udp' (host:puerto, base64), 'ports', 'error' (texto)
 */
package com.sampledhead.shell;

import android.app.Activity;
import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class Sync {
    static final String GROUP = "224.76.78.75"; static final int PORT = 20808;
    final Activity act; final WebView web; final UsbSerial.Log log;
    final Handler ui = new Handler(Looper.getMainLooper());
    final Map<String, MidiInputPort> outs = new HashMap<>(); final Map<String, MidiOutputPort> ins = new HashMap<>(); final Map<Integer, MidiDevice> devs = new HashMap<>();
    MidiManager.DeviceCallback devCb;
    WifiManager.MulticastLock lock; MulticastSocket multi; final Map<String, DatagramSocket> uni = new HashMap<>(); volatile boolean udp; ExecutorService sender;

    public Sync(Activity act, WebView web, UsbSerial.Log log) { this.act = act; this.web = web; this.log = log; }

    void emit(String type, String a, String b, double t) {
        final String js = "try{window.__shSyncEv&&window.__shSyncEv(" + JSONObject.quote(type) + "," + JSONObject.quote(a == null ? "" : a) + "," + JSONObject.quote(b == null ? "" : b) + "," + t + ")}catch(e){}";
        ui.post(() -> { try { web.evaluateJavascript(js, null); } catch (Throwable ignored) { } });
    }
    static double ms(long nano) { return nano / 1e6; }

    @JavascriptInterface public double now() { return ms(System.nanoTime()); }

    /* ---------- MIDI ---------- */
    MidiManager midi() { return (MidiManager) act.getSystemService(Context.MIDI_SERVICE); }
    static String nameOf(MidiDeviceInfo d) { Bundle p = d.getProperties(); String n = p.getString(MidiDeviceInfo.PROPERTY_NAME); if (n == null) n = p.getString(MidiDeviceInfo.PROPERTY_PRODUCT); return n == null ? "MIDI " + d.getId() : n; }

    @SuppressWarnings("deprecation")
    @JavascriptInterface public String midiList() {
        JSONObject o = new JSONObject();
        try {
            JSONArray in = new JSONArray(), out = new JSONArray(); MidiManager m = midi();
            if (m != null) {
                for (MidiDeviceInfo d : m.getDevices()) for (MidiDeviceInfo.PortInfo p : d.getPorts()) {
                    JSONObject x = new JSONObject(); x.put("id", d.getId() + ":" + p.getPortNumber()); String pn = p.getName(); x.put("name", nameOf(d) + (pn == null || pn.isEmpty() ? "" : " · " + pn));
                    (p.getType() == MidiDeviceInfo.PortInfo.TYPE_OUTPUT ? in : out).put(x);      // «output» del aparato = lo que nos llega
                }
                if (devCb == null) { devCb = new MidiManager.DeviceCallback() { @Override public void onDeviceAdded(MidiDeviceInfo d) { emit("ports", "", "", now()); } @Override public void onDeviceRemoved(MidiDeviceInfo d) { emit("ports", "", "", now()); } }; m.registerDeviceCallback(devCb, ui); }
            }
            o.put("in", in); o.put("out", out);
        } catch (Throwable t) { log.log("aviso", "midi list: " + t); }
        return o.toString();
    }
    interface Got { void dev(MidiDevice d); }
    @SuppressWarnings("deprecation")
    void device(int id, Got g) {
        MidiDevice d = devs.get(id); if (d != null) { g.dev(d); return; }
        for (MidiDeviceInfo i : midi().getDevices()) if (i.getId() == id) { midi().openDevice(i, dd -> { if (dd == null) { emit("error", "No se puede abrir ese aparato MIDI", "", now()); return; } devs.put(id, dd); g.dev(dd); }, ui); return; }
        emit("error", "Ese aparato MIDI ya no está", "", now());
    }
    @JavascriptInterface public void midiIn(String key) { ui.post(() -> { try {
        if (ins.containsKey(key)) return; String[] k = key.split(":");
        device(Integer.parseInt(k[0]), d -> { MidiOutputPort p = d.openOutputPort(Integer.parseInt(k[1])); if (p == null) { emit("error", "La entrada MIDI está ocupada", "", now()); return; } ins.put(key, p);
            p.connect(new MidiReceiver() { @Override public void onSend(byte[] b, int off, int n, long ts) { emit("midi", key, Base64.encodeToString(b, off, n, Base64.NO_WRAP), ms(ts > 0 ? ts : System.nanoTime())); } }); log.log("paso", "MIDI: escuchando " + key); });
    } catch (Throwable t) { emit("error", "MIDI: " + t.getMessage(), "", now()); } }); }
    @JavascriptInterface public void midiOut(String key) { ui.post(() -> { try {
        if (outs.containsKey(key)) return; String[] k = key.split(":");
        device(Integer.parseInt(k[0]), d -> { MidiInputPort p = d.openInputPort(Integer.parseInt(k[1])); if (p == null) { emit("error", "La salida MIDI está ocupada", "", now()); return; } outs.put(key, p); log.log("paso", "MIDI: mandando a " + key); });
    } catch (Throwable t) { emit("error", "MIDI: " + t.getMessage(), "", now()); } }); }
    @JavascriptInterface public boolean midiSend(String key, String b64, double at) {
        MidiInputPort p = outs.get(key); if (p == null) return false;
        try { byte[] b = Base64.decode(b64, Base64.DEFAULT); p.send(b, 0, b.length, at > 0 ? (long) (at * 1e6) : System.nanoTime()); return true; } catch (Throwable t) { return false; }
    }
    @JavascriptInterface public void midiClose() { ui.post(this::closeMidi); }
    void closeMidi() {
        for (MidiInputPort p : outs.values()) try { p.close(); } catch (Throwable ignored) { } for (MidiOutputPort p : ins.values()) try { p.close(); } catch (Throwable ignored) { } for (MidiDevice d : devs.values()) try { d.close(); } catch (Throwable ignored) { }
        outs.clear(); ins.clear(); devs.clear();
    }

    /* ---------- UDP (Ableton Link) ---------- */
    static List<NetworkInterface> nets() {
        List<NetworkInterface> l = new ArrayList<>();
        try { for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback() && !n.isPointToPoint() && n.supportsMulticast() && ip4(n) != null) l.add(n); } catch (Throwable ignored) { }
        return l;
    }
    static Inet4Address ip4(NetworkInterface n) { for (InetAddress a : Collections.list(n.getInetAddresses())) if (a instanceof Inet4Address) return (Inet4Address) a; return null; }

    @JavascriptInterface public String udpOpen() {
        JSONArray r = new JSONArray(); udpClose();
        try {
            WifiManager w = (WifiManager) act.getApplicationContext().getSystemService(Context.WIFI_SERVICE); if (w != null) { lock = w.createMulticastLock("sh-link"); lock.setReferenceCounted(false); lock.acquire(); }
            udp = true; sender = Executors.newSingleThreadExecutor(); multi = new MulticastSocket(null); multi.setReuseAddress(true); multi.bind(new InetSocketAddress(PORT)); InetAddress g = InetAddress.getByName(GROUP);
            for (NetworkInterface n : nets()) {
                try { multi.joinGroup(new InetSocketAddress(g, PORT), n); } catch (Throwable t) { log.log("aviso", "link: " + n.getName() + ": " + t.getMessage()); continue; }
                Inet4Address a = ip4(n); MulticastSocket s = new MulticastSocket(new InetSocketAddress(a, 0)); s.setNetworkInterface(n); s.setTimeToLive(2); uni.put(a.getHostAddress(), s); listen(s, a.getHostAddress()); r.put(new JSONObject().put("ip", a.getHostAddress()).put("port", s.getLocalPort()));
            }
            listen(multi, ""); log.log("paso", "Link: red abierta en " + r);
        } catch (Throwable t) { log.log("error", "link: " + t); emit("error", "No se puede abrir la red para Link: " + t.getMessage(), "", now()); udpClose(); }
        return r.toString();
    }
    void listen(DatagramSocket s, String mine) {
        Thread t = new Thread(() -> { byte[] buf = new byte[2048]; while (udp && !s.isClosed()) try { DatagramPacket p = new DatagramPacket(buf, buf.length); s.receive(p); double at = now(); emit("udp", p.getAddress().getHostAddress() + ":" + p.getPort() + ":" + mine, Base64.encodeToString(p.getData(), p.getOffset(), p.getLength(), Base64.NO_WRAP), at); } catch (Throwable e) { if (udp && !s.isClosed()) try { Thread.sleep(50); } catch (InterruptedException ignored) { } } }, "sh-link"); t.setDaemon(true); t.setPriority(Thread.MAX_PRIORITY); t.start();
    }
    /** from: la dirección propia por la que se manda («» = por todas). */
    @JavascriptInterface public void udpSend(String from, String host, int port, String b64) {
        ExecutorService e = sender; if (!udp || e == null) return; final byte[] d = Base64.decode(b64, Base64.DEFAULT);
        try { e.execute(() -> { for (Map.Entry<String, DatagramSocket> s : new ArrayList<>(uni.entrySet())) if (from == null || from.isEmpty() || from.equals(s.getKey())) try { s.getValue().send(new DatagramPacket(d, d.length, InetAddress.getByName(host), port)); } catch (Throwable ignored) { } }); } catch (Throwable ignored) { }
    }
    @JavascriptInterface public synchronized void udpClose() {
        udp = false; try { if (multi != null) multi.close(); } catch (Throwable ignored) { } multi = null; for (DatagramSocket s : uni.values()) try { s.close(); } catch (Throwable ignored) { } uni.clear(); if (sender != null) sender.shutdown(); sender = null; try { if (lock != null) lock.release(); } catch (Throwable ignored) { } lock = null;
    }

    /** Al cerrar la vista o la actividad. */
    public void destroy() { udpClose(); closeMidi(); try { if (devCb != null) midi().unregisterDeviceCallback(devCb); } catch (Throwable ignored) { } devCb = null; }
}
