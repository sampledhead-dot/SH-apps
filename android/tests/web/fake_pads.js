window.SHPads=(()=>{const S={},U={};let t0=performance.now(),vid=1,op=0;const calls=[];const F=Object.assign({fast:true,lat:.012,delay:300},window.FAKEOPT||{});
 const o={calls,S,open(){if(!op)op=performance.now();return o.info()},close(){calls.push(['close']);op=-1},pause(){calls.push(['pause'])},resume(){calls.push(['resume'])},
 begin(s,nc,n,r){U[s]={ch:Array.from({length:nc},()=>new Float32Array(n)),r}},
 chunk(s,c,off,b64){const bin=atob(b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);U[s].ch[c].set(new Float32Array(u.buffer).subarray(0,U[s].ch[c].length-off),off)},
 done(s){S[s]=U[s];delete U[s];return true},has:s=>!!S[s],drop(s){delete S[s];calls.push(['drop',s])},
 play(s,w,g,r,st,len,grp){if(!S[s])return 0;calls.push(['play',s,w,g,r,st,len,grp,o.clock()]);return vid++},
 play2(s,w,g,r,st,len,grp,gl,gr,loop,att){if(!S[s])return 0;calls.push(['play2',s,w,g,r,st,len,grp,gl,gr,loop,att,o.clock()]);return vid++},
 play3(s,w,g,r,st,len,grp,gl,gr,loop,att,cut,q){if(!S[s])return 0;calls.push(['play2',s,w,g,r,st,len,grp,gl,gr,loop,att,o.clock(),cut,q]);return vid++},
 stop(v,w){calls.push(['stop',v,w])},stopAll(){},clock:()=>(performance.now()-t0)/1000+3,
 info(){const ready=op>0&&performance.now()-op>F.delay,lat=ready&&(F.fast||performance.now()-op>F.delay+400)?F.lat:0;return JSON.stringify({opening:op>0&&!ready,tries:'float/juego:'+(F.fast?'rápida':'normal'),rate:ready?48000:0,burst:256,buffer:512,fast:F.fast,dead:false,under:0,lat,voices:0,gen:o.gen,clock:o.clock()})},
 gen:0,__switch(){o.gen++;for(const k in S)delete S[k];calls.push(['switch',o.gen])},
 /* puente (27.01.10): anillo en JS consumido al ritmo del reloj */
 B:null,
 sopen(src,ms){const B=o.B={src,target:Math.round(src*ms/1000),buf:[],fill:0,primed:false,under:0,out:[],outT:[],sctx:-1,sclk:0,chunks:[],last:performance.now(),gain:1};
  clearInterval(o.BT);o.BT=setInterval(()=>{const B=o.B;if(!B)return;const p=performance.now();let need=Math.round((p-B.last)/1000*B.src);B.last=p;
   if(!B.primed){if(B.fill>=B.target)B.primed=true;else return}
   while(need>0){if(!B.buf.length){B.under++;B.primed=false;break}const c=B.buf[0];
    if(c.p===0&&c.t>=0){B.sctx=c.t;B.sclk=o.clock()}
    const k=Math.min(need,c.n-c.p);for(let i=0;i<k;i++)B.out.push(c.x[2*(c.p+i)]*B.gain);c.p+=k;need-=k;B.fill-=k;if(c.p>=c.n)B.buf.shift()}},5);return true},
 sfeed(b64,frames,t){const B=o.B;if(!B)return -2;const bin=atob(b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
  B.buf.push({x:new Float32Array(u.buffer),n:frames,p:0,t});B.fill+=frames;B.chunks.push(t);return B.fill},
 sgain(g){if(o.B)o.B.gain=g},sclose(){calls.push(['sclose']);clearInterval(o.BT);o.B=null},
 sinfo(){const B=o.B;if(!B)return '{"on":false}';return JSON.stringify({on:true,fill:B.fill,target:B.target,primed:B.primed,under:B.under,src:B.src,sctx:B.sctx,sclk:B.sclk})}};return o})();
