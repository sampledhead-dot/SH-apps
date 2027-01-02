import com.sampledhead.shell.PadMixer;
public class T {
  static int fails=0; static void ok(String n, boolean c){System.out.println((c?"✔ ":"✘ ")+n); if(!c)fails++;}
  public static void main(String[] a){
    int R=48000,B=256; PadMixer m=new PadMixer(R); short[] out=new short[B*2];
    float[] d=new float[4800]; for(int i=0;i<d.length;i++)d[i]=0.5f; // 0,1 s de DC 0,5
    PadMixer.Sample s=new PadMixer.Sample(new float[][]{d},48000);
    // suena en el siguiente bloque
    m.play(s,0,1,1,0,0.1,0); m.render(out,B);
    ok("suena en el bloque siguiente", out[0]!=0 && Math.abs(out[20]-PadMixer.class.hashCode()*0)>=0 && out[20]>10000);
    // programada en el futuro: frame exacto
    PadMixer m2=new PadMixer(R); m2.render(out,B); // written=256
    double when=(256+100)/(double)R; m2.play(s,when,1,1,0,0.05,0); m2.render(out,B);
    int first=-1; for(int i=0;i<B;i++) if(out[2*i]!=0){first=i;break;}
    ok("empieza en el frame pedido (100)", first==100);
    // duración y apagado final
    PadMixer m3=new PadMixer(R); m3.play(s,0,1,1,0,0.01,0); int nz=0; for(int k=0;k<4;k++){m3.render(out,B); for(int i=0;i<B;i++) if(out[2*i]!=0) nz++;}
    ok("dura lo pedido (480 frames)", nz>=470 && nz<=480);
    ok("voz terminada", m3.voices==0);
    // tono: rate 2 => la muestra de 0,1 s dura 0,05 s
    PadMixer m4=new PadMixer(R); m4.play(s,0,1,2,0,1,0); nz=0; for(int k=0;k<20;k++){m4.render(out,B); for(int i=0;i<B;i++) if(out[2*i]!=0) nz++;}
    ok("tono ×2 dura la mitad", Math.abs(nz-2400)<5);
    // otra frecuencia de muestra: 24000 => dura el doble
    PadMixer.Sample s24=new PadMixer.Sample(new float[][]{d},24000);
    PadMixer m5=new PadMixer(R); m5.play(s24,0,1,1,0,1,0); nz=0; for(int k=0;k<60;k++){m5.render(out,B); for(int i=0;i<B;i++) if(out[2*i]!=0) nz++;}
    ok("muestra a 24 kHz suena a su tono", Math.abs(nz-9598)<5);
    // stop con fundido 25 ms
    PadMixer m6=new PadMixer(R); float[] big=new float[48000]; java.util.Arrays.fill(big,.5f);
    PadMixer.Sample sb=new PadMixer.Sample(new float[][]{big},48000);
    int id=m6.play(sb,0,1,1,0,1,0); m6.render(out,B); m6.stop(id,0); nz=0; for(int k=0;k<20;k++){m6.render(out,B); for(int i=0;i<B;i++) if(out[2*i]!=0) nz++;}
    ok("se para con fundido de 25 ms", nz>1150 && nz<=1200);
    // grupo mono: la nueva corta la anterior
    PadMixer m7=new PadMixer(R); m7.play(sb,0,1,1,0,1,1); m7.render(out,B); m7.play(sb,0,0.5,1,0,1,1);
    for(int k=0;k<10;k++) m7.render(out,B);
    ok("bajo monofónico: queda una voz", m7.voices==1);
    ok("y suena la nueva (0,5·0,5)", Math.abs(out[0]-PadMixer.class.hashCode()*0 - Math.round((1.5f*.25f-.5f*.25f*.25f*.25f)*32767))<3);
    // una nota en directo no borra la siguiente ya programada
    PadMixer m11=new PadMixer(R); m11.render(out,B); double fut=(256+2000)/(double)R; m11.play(sb,fut,1,1,0,1,1); m11.play(sb,0,1,1,0,1,1);
    int a1=0; for(int k=0;k<20;k++){m11.render(out,B); if(k==18) a1=m11.voices;}
    ok("la nota programada sigue (una sola sonando después)", a1==1 && out[0]!=0);
    // bucle: una muestra de 0,1 s en bucle durante 0,5 s
    PadMixer m12=new PadMixer(R); m12.play(s,0,1,1,0,0.5,0,1f,1f,true,0); nz=0; for(int k=0;k<120;k++){m12.render(out,B); for(int i=0;i<B;i++) if(out[2*i]!=0) nz++;}
    ok("bucle suena lo pedido (24000 frames)", Math.abs(nz-24000)<5);
    // panorama
    PadMixer m13=new PadMixer(R); m13.play(s,0,1,1,0,0.05,0,0f,1f,false,0); m13.render(out,B);
    ok("panorama: izquierda callada, derecha suena", out[40]==0 && out[41]!=0);
    // ataque de 2 ms
    PadMixer m14=new PadMixer(R); m14.play(s,0,1,1,0,0.05,0,1f,1f,false,0.002); m14.render(out,B);
    ok("ataque: empieza en 0 y sube en 96 frames", out[0]==0 && out[2*48]>0 && out[2*48]<out[2*120]);
    // tope de voces
    PadMixer m8=new PadMixer(R); for(int k=0;k<40;k++) m8.play(sb,0,0.01,1,0,1,0); m8.render(out,B); for(int k=0;k<4;k++) m8.render(out,B);
    ok("tope de 24 voces", m8.voices<=24);
    // limitador
    PadMixer m9=new PadMixer(R); for(int k=0;k<6;k++) m9.play(sb,0,1,1,0,1,0); m9.render(out,B);
    ok("limitador sin desbordar", out[0]==32767);
    // reloj
    PadMixer m10=new PadMixer(R); for(int k=0;k<10;k++) m10.render(out,B);
    double c=m10.clock(System.nanoTime(),B); ok("reloj = frames escritos", c>=2560.0/R && c<=2816.0/R);
    // rendimiento: 24 voces, 1 s de audio
    PadMixer mp=new PadMixer(R); for(int k=0;k<24;k++) mp.play(sb,0,0.04,1.0+k*0.01,0,1,0);
    long t0=System.nanoTime(); for(int k=0;k<R/B;k++) mp.render(out,B); double ms=(System.nanoTime()-t0)/1e6;
    System.out.println("  24 voces, 1 s de audio: "+String.format("%.1f",ms)+" ms de cálculo");
    System.exit(fails);
  }
}
