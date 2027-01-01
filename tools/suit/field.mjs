import {design,gloves,M} from './design.mjs'; import {clamp,ss,mix,noise,fbm} from './sdf.mjs';
/** Evaluates a suit quickly: only shapes whose bounds are near a point are asked. */
export class Field{
 constructor(variant,bones){ this.C=gloves(design(variant),n=>bones[n]); this.cell=4; this.near=new Map();
  for(const c of this.C){const [a,b]=c.bounds; c.lo=c.mirror?[Math.min(0,a[0])<0&&c.mirror?Math.min(a[0],0):a[0],a[1],a[2]]:a; c.hi=b;} }
 list(ax,y,z,x,pad){ const s=this.cell,i=Math.floor((x+120)/s),j=Math.floor((y+20)/s),k=Math.floor((z+60)/s); const key=((i*128+j)*64+k)*4+(pad>4?1:0); let l=this.near.get(key); if(l) return l;
  const cx=(i+.5)*s-120,cy=(j+.5)*s-20,cz=(k+.5)*s-60,h=s/2+pad; l=this.C.filter(c=>{const X=c.mirror?Math.abs(cx):cx; return X+h>c.lo[0]&&X-h<c.hi[0]&&cy+h>c.lo[1]&&cy-h<c.hi[1]&&cz+h>c.lo[2]&&cz-h<c.hi[2];}); this.near.set(key,l); return l; }
 /** Distance; `hit` is the nearest shape. */
 at(x,y,z,fine=false,pad=3){ const ax=Math.abs(x); let d=1e9,hit=null; for(const c of this.list(ax,y,z,x,pad)){ const X=c.mirror?ax:x; let e=c.sdf(X,y,z); if(fine&&c.detail&&e<1.5) e+=c.detail(X,y,z); if(e<d){d=e;hit=c;} } this.hit=hit; return hit?d:pad; }
 grad(x,y,z,e,fine,out){ const f=(a,b,c)=>this.at(a,b,c,fine); const a=f(x+e,y-e,z-e),b=f(x-e,y-e,z+e),c=f(x-e,y+e,z-e),d=f(x+e,y+e,z+e); let gx=a-b-c+d,gy=-a-b+c+d,gz=-a+b-c+d; const l=Math.hypot(gx,gy,gz)||1; out[0]=gx/l;out[1]=gy/l;out[2]=gz/l; return out; }
}
const lin=h=>[(h>>16)&255,(h>>8)&255,h&255];
export const PALETTES={
 explorer:{under:0x2a2d32,cloth:0xcfccc4,hard:0xe6e4de,accent:0x1f78d8,dark:0x3a3e45,metal:0x9aa0a6,visor:0x1b2126,glow:0x7fe3ff,rubber:0x1e2023,lamp:0xf4f8ff},
 raider:{under:0x1f1d1c,cloth:0x4a4138,hard:0x4d4a48,accent:0x9c1c14,dark:0x2b2826,metal:0x77706a,visor:0xff3a1c,glow:0xff4a22,rubber:0x181615,lamp:0xff6a40},
 enforcer:{under:0x1b1f26,cloth:0x2b3648,hard:0xdfe3e8,accent:0x2455d6,dark:0x262b33,metal:0x8e959e,visor:0x10151c,glow:0x58a8ff,rubber:0x17191c,lamp:0xe8f1ff}};
const SURF={under:[.85,0],cloth:[.88,0],hard:[.38,.05],accent:[.4,.05],dark:[.5,.2],metal:[.3,.95],visor:[.07,.85],glow:[.3,0],rubber:[.7,0],lamp:[.15,0]};
const NAMES=Object.keys(M);
export function shade(F,style,decals,x,y,z,nx,ny,nz,out){
 const P=PALETTES[style]; const g=[0,0,0]; let p=[x,y,z];
 for(let i=0;i<4;i++){ const d=F.at(p[0],p[1],p[2],true); F.grad(p[0],p[1],p[2],.12,false,g); const s=clamp(d,-.8,.8); p[0]-=g[0]*s; p[1]-=g[1]*s; p[2]-=g[2]*s; if(Math.abs(d)<.01) break; }
 F.at(p[0],p[1],p[2],true); const hit=F.hit; const name=NAMES[hit.mat]; const n=[0,0,0]; F.grad(p[0],p[1],p[2],.07,true,n); if(n[0]*nx+n[1]*ny+n[2]*nz<.1){n[0]=nx;n[1]=ny;n[2]=nz;}
 const X=p[0],Y=p[1],Z=p[2]; let ao=1; for(const [h,w] of [[.5,.5],[1.3,.42],[2.8,.3],[5,.2],[8,.12]]){ const d=F.at(X+nx*h,Y+ny*h,Z+nz*h,false,9); ao-=Math.max(0,h-d)/h*w*.55; } ao=clamp(ao,.12,1);
 const cav=clamp((.3-F.at(X+nx*.3,Y+ny*.3,Z+nz*.3,true))/.3,0,1); const edge=ss(.16,.5,F.at(X-nx*.8,Y-ny*.8,Z-nz*.8,false)+.8);
 const c=lin(P[name]); let [rough,metal]=SURF[name]; const big=fbm(X*.07,Y*.07,Z*.07),fine=noise(X*1.7,Y*1.7,Z*1.7); let k=1+big*.06+fine*.025;
 const mask=[0,0,0]; if(name==='hard'||name==='cloth') mask[0]=255; if(name==='accent') mask[1]=255; if(name==='glow'||name==='lamp'||(name==='visor'&&style==='raider')) mask[2]=255;
 let r=c[0],gr=c[1],b=c[2];
 if(name==='cloth'){ const w=(Math.sin(X*19+Y*7)*Math.sin(Y*19-Z*11))*.02; k+=w-cav*.28; rough=.9; }
 else if(name==='hard'||name==='dark'||name==='accent'){ k-=cav*.62; const wear=edge*ss(-.05,.5,fbm(X*.55+3,Y*.55,Z*.55)+.15*fine); if(name==='hard'){ r=mix(r,118,wear*.75);gr=mix(gr,120,wear*.75);b=mix(b,124,wear*.75);} else {r=mix(r,150,wear*.55);gr=mix(gr,152,wear*.55);b=mix(b,156,wear*.55);} metal=mix(metal,.7,wear*.7); rough+=fbm(X*.3,Y*.3,Z*.3)*.1+cav*.2;
  const scratch=ss(.72,.8,noise(X*.35+Y*2.2,Y*.35-X*.6,Z*2.4))*ss(.2,.6,noise(X*.2,Y*.2+9,Z*.2)); k-=scratch*.14; }
 else if(name==='metal') k-=cav*.5; else if(name==='under') k-=cav*.35;
 // Dust from the ground up, and grime in the creases.
 const dirt=clamp(ss(34,2,Y)*.5*ss(-.35,.5,fbm(X*.2,Y*.16,Z*.2)+.25)+(1-ao)*.06,0,1)*(name==='glow'||name==='visor'?0:1); const D=style==='raider'?[70,58,46]:[128,112,92]; r=mix(r,D[0],dirt*.5);gr=mix(gr,D[1],dirt*.5);b=mix(b,D[2],dirt*.5); rough=mix(rough,.95,dirt*.6);
 for(const q of decals??[]){ if(q.comp!==hit.name||(q.side&&Math.sign(X)!==q.side)) continue; const u=q.axis==='x'?(Z-q.cx)*(X>0?-1:1):(X-q.cx)*(q.back?-1:1),v=Y-q.cy; if((q.back?Z>q.z:q.axis!=='x'&&Z<(q.z??0))) continue; const i=Math.floor((u/q.w+.5)*q.img.w),j=Math.floor((.5-v/q.h)*q.img.h); if(i<0||j<0||i>=q.img.w||j>=q.img.h) continue; const o=(j*q.img.w+i)*4,a=q.img.data[o+3]/255*(1-.35*ss(.1,.6,fbm(X*.9,Y*.9,Z*.9))); if(a>0){ r=mix(r,q.img.data[o],a);gr=mix(gr,q.img.data[o+1],a);b=mix(b,q.img.data[o+2],a); mask[0]*=1-a; } }
 const s=k*mix(1,ao,.35); out.set([clamp(r*s,0,255),clamp(gr*s,0,255),clamp(b*s,0,255), ao*255*(1-cav*.4), clamp(rough,.04,1)*255, clamp(metal,0,1)*255, mask[0],mask[1],mask[2]]); out.n=n; return hit;
}
