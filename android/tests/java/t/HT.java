package com.sampledhead.shell;
import android.content.Context;
public class HT {
  static int fails=0; static void ok(String n, boolean c){System.out.println((c?"✔ ":"✘ ")+n); if(!c)fails++;}
  static String inf(PadEngine e){return e.info();}
  static boolean aa(PadEngine e){return inf(e).contains("\"aaudio\":true");}
  static int gen(PadEngine e){String j=inf(e);int k=j.indexOf("\"gen\":");return Integer.parseInt(j.substring(k+6).split("[,}]")[0]);}
  static void waitOpen(PadEngine e) throws Exception { for(int i=0;i<100;i++){ String j=e.info(); if(!j.contains("\"opening\":true") && (j.contains("\"rate\":48000"))) return; Thread.sleep(20);} }
  static String b64(float[] x){java.nio.ByteBuffer b=java.nio.ByteBuffer.allocate(x.length*4).order(java.nio.ByteOrder.LITTLE_ENDIAN);for(float v:x)b.putFloat(v);return java.util.Base64.getEncoder().encodeToString(b.array());}
  static boolean upload(PadEngine e,int slot){float[] d=new float[4800];java.util.Arrays.fill(d,.4f);e.begin(slot,1,d.length,48000);e.chunk(slot,0,0,b64(d));return e.done(slot);}
  public static void main(String[] a) throws Exception {
    Context c=new Context();
    PadEngine A=new PadEngine(c); PadEngine.front(A); A.open(); waitOpen(A);
    ok("A abre por AAudio (exclusivo del AAudio falso)", aa(A) && gen(A)==0);
    ok("A pasa una muestra", upload(A,1) && A.has(1));
    int v0=A.play2(1,0,1,1,0,.5,0,1,1,false,0); ok("A toca (número de voz de la salida 0)", v0>0 && (v0>>>24)==0);
    double c0=A.clock();
    // B se pone delante y abre: se queda con AAudio, A sigue por AudioTrack
    PadEngine B=new PadEngine(c); PadEngine.front(B); Thread.sleep(50); B.open(); waitOpen(B); Thread.sleep(50);
    ok("B (delante) se queda con AAudio", aa(B));
    ok("A cede AAudio y sigue por AudioTrack (gen 1)", !aa(A) && gen(A)==1 && inf(A).contains("\"rate\":48000"));
    ok("A: sus muestras hay que pasarlas otra vez", !A.has(1));
    ok("A: el reloj sigue sin volver atrás", A.clock()>=c0-0.005);
    A.stop(v0,0); ok("A: una orden vieja (otra salida) no rompe nada", true);
    ok("A vuelve a pasar la muestra y toca por AudioTrack", upload(A,1) && A.has(1));
    int v1=A.play2(1,0,1,1,0,.5,0,1,1,false,0); ok("A: voz nueva con la salida 1 en los bits de arriba", v1>0 && (v1>>>24)==1);
    // A vuelve delante: AAudio vuelve a A
    PadEngine.front(A); Thread.sleep(400);
    ok("A vuelve delante: AAudio otra vez para A (gen 2)", aa(A) && gen(A)==2);
    ok("B cede: AudioTrack (gen 1)", !aa(B) && gen(B)==1);
    ok("solo hay una salida de AudioTrack abierta (la de B)", android.media.AudioTrack.OPEN==1);
    // puente en A (AAudio) y paso a B
    ok("puente abre en A", A.sopen(48000,100));
    float[] x=new float[2048]; int f=A.sfeed(b64(x),1024,1.0); ok("A: trozo al puente (C)", f>=1024 && A.sinfo().contains("\"on\":true"));
    PadEngine.front(B); Thread.sleep(400);
    ok("A cede con el puente abierto: el puente sigue por AudioTrack", !aa(A) && A.sinfo().contains("\"on\":true") && A.sfeed(b64(x),1024,1.1)>=1024);
    ok("B: sin puente", B.sinfo().contains("\"on\":false"));
    PadEngine.front(A); Thread.sleep(400);
    ok("A vuelve a AAudio: el puente sigue abierto en C", aa(A) && A.sinfo().contains("\"on\":true") && A.sfeed(b64(x),1024,1.2)>=0);
    A.sclose(); ok("cerrar el puente", A.sinfo().contains("\"on\":false") && A.sfeed(b64(x),1024,1.3)==-2);
    // A se cierra: B (delante después) puede quedarse con AAudio
    A.close(); PadEngine.front(B); Thread.sleep(400);
    ok("A cerrada: B pasa a AAudio", aa(B));
    // teléfono sin salida rápida en AAudio: no se intenta pasar
    java.lang.reflect.Field g=PadEngine.class.getDeclaredField("aaGood"); g.setAccessible(true); g.setInt(null,-1);
    PadEngine C=new PadEngine(c); PadEngine.front(C); C.open(); waitOpen(C); Thread.sleep(100);
    ok("sin AAudio rápido: la nueva va por AudioTrack y B no cede", !aa(C) && aa(B));
    B.close(); C.close();
    System.out.println(fails==0?"FALLOS 0":"FALLOS "+fails); System.exit(fails);
  }
}
