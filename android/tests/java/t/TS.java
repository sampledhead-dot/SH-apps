package com.sampledhead.shell;
public class TS {
  static int fails=0; static void ok(String n, boolean c){System.out.println((c?"✔ ":"✘ ")+n); if(!c)fails++;}
  static double ph=0; static long src=0;
  static void feed(PadStream s,int n){float[] x=new float[n*2];for(int i=0;i<n;i++){float v=(float)(.5*Math.sin(ph));ph+=2*Math.PI*441/48000;x[2*i]=v;x[2*i+1]=-v;}s.write(x,n,src/48000.0);src+=n;}
  public static void main(String[] a){
    int R=48000,B=96; PadMixer m=new PadMixer(R); PadStream s=new PadStream(R,R,4800,R*2); m.stream=s; float[] out=new float[B*2];
    feed(s,1024);feed(s,1024); m.renderF(out,B); ok("espera al margen (silencio)", out[0]==0&&out[100]==0);
    feed(s,1024);feed(s,1024);feed(s,1024);
    java.util.Random rnd=new java.util.Random(1); long kk=0; double next=0; int jumps=0,zeros=0; float prev=0; boolean st=false;
    for(int b=0;b<15000;b++){double t=b*96.0; while(next<=t){feed(s,1024);kk++;next=kk*1024.0+(rnd.nextInt(7)-3)*96;} m.renderF(out,B);
      for(int i=0;i<B;i++){float v=out[2*i]; if(v!=0)st=true; if(st){if(Math.abs(v-prev)>.04f)jumps++; if(v==0&&prev==0)zeros++;} prev=v;}}
    System.out.println("   {"+s.json()+"}");
    ok("30 s a golpes: sin saltos ni huecos", jumps==0&&zeros<4&&s.under==0);
    // el puente va después del limitador de los pads y se recorta en ±1
    PadMixer m2=new PadMixer(R); PadStream s2=new PadStream(R,R,512,R); m2.stream=s2; float[] one=new float[4096*2]; java.util.Arrays.fill(one,.8f); s2.write(one,4096,-1);
    float[] d=new float[48000]; java.util.Arrays.fill(d,.9f); m2.play(new PadMixer.Sample(new float[][]{d},48000),0,1,1,0,1,0);
    for(int k=0;k<10;k++)m2.renderF(out,B); ok("pads + puente: se recorta en ±1", out[100]==1f);
    short[] o16=new short[B*2]; m2.renderF(out,B); m2.render(o16,B); ok("también en 16 bits", o16[100]==32767);
    // sin datos: apagado con fundido y margen +20 ms
    int u0=s.under,t0=s.target; prev=out[2*(B-1)]; int big=0; m.renderF(out,B); float p2=out[2*(B-1)];
    for(int b=0;b<160;b++){m.renderF(out,B);for(int i=0;i<B;i++){if(Math.abs(out[2*i]-p2)>.05f)big++;p2=out[2*i];}}
    ok("sin datos: se apaga sin chasquido", big==0&&s.under==u0+1);
    ok("el margen crece 20 ms", s.target==t0+960);
    // llega todo de golpe
    for(int k=0;k<15;k++)feed(s,1024); int d0=s.drops; kk=0; next=0;
    for(int b=0;b<3000;b++){double t=b*96.0; while(next<=t){feed(s,1024);kk++;next=kk*1024.0;} m.renderF(out,B);}
    ok("tras el atasco vuelve cerca del margen", s.fill()<s.target+1500);
    // la hora de la web mezclada avanza con el reloj
    double c1=s.mixCtx,k1=s.mixClk; for(int b=0;b<500;b++){if(b%10==0)feed(s,960); m.renderF(out,B);} double c2=s.mixCtx,k2=s.mixClk;
    ok("la hora mezclada avanza a la par del reloj", Math.abs((c2-c1)/(k2-k1)-1)<.01);
    // volumen 0
    s.gain=0; for(int b=0;b<100;b++){if(b%10==0)feed(s,960); m.renderF(out,B);} float mx=0; for(float v:out)mx=Math.max(mx,Math.abs(v)); ok("volumen 0: calla", mx<1e-3);
    // 44,1 → 48
    PadMixer m3=new PadMixer(R); PadStream s3=new PadStream(R,44100,4410,R*2); m3.stream=s3; float[] z=new float[2048];
    for(int k=0;k<8;k++)s3.write(z,1024,-1); m3.renderF(out,B); double f0=s3.fill(); int n=0; long w0=8*1024;
    for(int b=0;b<200;b++){if(b%12==0){s3.write(z,1024,-1);w0+=1024;} m3.renderF(out,B); n+=B;}
    double used=(w0-s3.fill())-(8*1024-f0); ok("44,1 kHz: se lee a 44100/48000 (±0,6 %)", Math.abs(used/n/(44100.0/48000)-1)<.006);
    // skipAll al volver de una pausa
    for(int k=0;k<20;k++)feed(s,1024); s.skipAll(); m.renderF(out,B); ok("al volver de una pausa descarta lo viejo", s.fill()<10);
    // lleno: -1
    PadStream s4=new PadStream(R,R,512,4096); int r=0; for(int k=0;k<6;k++)r=s4.write(new float[2048],1024,-1); ok("lleno: -1 y cuenta", r==-1&&s4.over>0);
    System.out.println(fails==0?"FALLOS 0":"FALLOS "+fails); System.exit(fails);
  }
}
