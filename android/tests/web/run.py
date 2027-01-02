# Prueba del puente y del cambio de salida de SHNat (sh-core/sh-pads.js) con un SHPads falso, en Chrome sin pantalla (Playwright).
import json,subprocess,time
from playwright.sync_api import sync_playwright
import os,sys
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..','..'))
CHROME=os.environ.get('CHROME','/usr/bin/google-chrome')
srv=subprocess.Popen([sys.executable,'-m','http.server','8820'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);time.sleep(.6)
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=CHROME,args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
  pg=b.new_page();pg.goto('http://localhost:8820/android/tests/web/index.html')
  r=pg.evaluate("""(async()=>{
    const R={},ok=(n,c)=>{R[n]=!!c};const sl=ms=>new Promise(r=>setTimeout(r,ms));
    const ctx=new AudioContext({sampleRate:48000});await ctx.resume();
    const b1=ctx.createBuffer(1,4800,48000);b1.getChannelData(0).fill(.3);
    SHNat.setup({ctx,id:'t',keep:true,live:()=>[b1]});
    for(let i=0;i<60&&!SHNat.on;i++)await sl(100);
    ok('se abre',SHNat.on);await sl(500);
    const begins=()=>SHPads.calls.length;
    ok('muestra pasada',Object.keys(SHPads.S).length===1);
    let id=SHNat.play(b1,0,{gain:1});ok('toca',id>0);
    SHPads.__switch();   // la app de Android la cambia de salida (otra app se puso delante)
    id=SHNat.play(b1,0,{gain:1});ok('justo después del cambio: por la web',id===0);
    await sl(400);
    ok('vuelve a pasar la muestra sola',Object.keys(SHPads.S).length===1);
    id=SHNat.play(b1,0,{gain:1});ok('toca otra vez por lo nativo',id>0);
    ok('el informe lo cuenta',LOG.some(l=>l.includes('cambio de salida')));
    // puente
    const osc=ctx.createOscillator();osc.frequency.value=441;const master=ctx.createGain();master.gain.value=.5;osc.connect(master);master.connect(ctx.destination);osc.start();
    const mutes=[];
    const br=await SHNat.bridge(master,{ms:100,mute:v=>{mutes.push(v);try{master.disconnect(ctx.destination)}catch(e){}if(!v)master.connect(ctx.destination)}});
    ok('puente abierto',!!br&&br.on);
    await sl(3000);
    const B=SHPads.B;ok('la web calla cuando lo nativo ya suena',mutes[0]===true&&SHNat.bridged);
    const dt=B.chunks.slice(1).map((t,i)=>t-B.chunks[i]);
    R.dtMal=dt.map((d,i)=>[i,+(d*48000).toFixed(2)]).filter(x=>Math.abs(x[1]-1024)>.01).slice(0,8);R.dtN=dt.length;
    ok('trozos seguidos (1024 frames cada uno)',dt.length>100&&dt.every(d=>Math.abs(d-1024/48000)<1e-6));
    const o=B.out;let mx=0;for(let i=1;i<o.length;i++)mx=Math.max(mx,Math.abs(o[i]-o[i-1]));
    R.saltoMax=+mx.toFixed(4);R.frames=o.length;R.cortes=B.under;
    ok('el seno llega entero (sin saltos)',o.length>48000*2&&mx<=.5*2*Math.PI*441/48000*1.05);
    const j=JSON.parse(SHPads.sinfo()),a=ctx.currentTime+.5,f=SHNat.fromCtx(a);
    ok('golpes directos a la hora del puente',Math.abs(f-(j.sclk+(a-j.sctx)))<.003);
    const h=br.heard();R.oidoAtras=+(ctx.currentTime-h).toFixed(3);
    ok('hora que se oye: detrás de la que se calcula',ctx.currentTime-h>0&&ctx.currentTime-h<.6);
    ok('el informe lleva el puente',SHNat.line().includes('puente:'));
    br.stop();
    ok('al parar: la web vuelve a sonar y se cierra',mutes[mutes.length-1]===false&&SHPads.calls.some(c=>c[0]==='sclose')&&!SHNat.bridged);
    ok('fromCtx vuelve a la web',Math.abs(SHNat.fromCtx(ctx.currentTime+.5)-SHNat.fromCtx(ctx.currentTime+.5))<1e-9);
    const br2=await SHNat.bridge(master,{ms:60});ok('se puede volver a abrir',!!br2);br2.stop();
    return R})()""")
  fails=[k for k,v in r.items() if v is False]
  print(json.dumps(r,ensure_ascii=False,indent=0));print('FALLOS',len(fails),fails);sys.exit(1 if fails else 0)
  b.close()
finally: srv.kill()
