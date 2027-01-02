// Sculpts hover vehicles as distance functions. Centimetres; x = left/right (mirrored), y up from the ground, z forward.
import {clamp,mix,ss,smin,smax,ell,box,rod,cone,fbm,noise} from '../suit/sdf.mjs';
export const M={paint:0,livery:1,glass:2,trim:3,black:4,metal:5,head:6,tail:7,glow:8,seat:9};
/** Smooth curve through [position, value] pairs (monotone cubic). */
export const curve=pts=>{ const n=pts.length,d=[],m=[]; for(let i=0;i+1<n;i++) d.push((pts[i+1][1]-pts[i][1])/(pts[i+1][0]-pts[i][0])); for(let i=0;i<n;i++) m.push(i===0?d[0]:i===n-1?d[n-2]:d[i-1]*d[i]<=0?0:2/(1/d[i-1]+1/d[i]));
 return x=>{ if(x<=pts[0][0]) return pts[0][1]; if(x>=pts[n-1][0]) return pts[n-1][1]; let i=0; while(x>pts[i+1][0]) i++; const h=pts[i+1][0]-pts[i][0],t=(x-pts[i][0])/h,a=t*t*t,b=t*t; return (2*a-3*b+1)*pts[i][1]+(a-2*b+t)*h*m[i]+(-2*a+3*b)*pts[i+1][1]+(a-b)*h*m[i+1]; }; };
const gauss=(x,w)=>Math.exp(-((x/w)**2)); const rect2=(u,v,cu,cv,hu,hv,r)=>{const a=Math.abs(u-cu)-hu+r,b=Math.abs(v-cv)-hv+r;return Math.hypot(Math.max(a,0),Math.max(b,0))+Math.min(Math.max(a,b),0)-r;};
const line=(d,w=.55,h=.75)=>h*(1-ss(w*.5,w*1.7,Math.abs(d)));
/** Turbine in place of a wheel: casing, blades, hub and a ring of light. Returns [distance, material]. */
function turbine(x,y,z,cy,cz,R,x0,x1){ const v=y-cy,w=z-cz,r=Math.hypot(v,w),a=Math.atan2(v,w); let d=Math.max(Math.abs(r-R+3.4)-3.4,Math.abs(x-(x0+x1)/2)-(x1-x0)/2),m=M.trim; d+=.35*(r>R-1.2?(.5+.5*Math.cos(a*44))*.6:0);
 const rim=Math.max(Math.abs(r-R+7.6)-1.1,Math.abs(x-x1+2.2)-1.6); if(rim<d){d=rim;m=M.metal;}
 const k=a*7/(2*Math.PI)+r*.022; const f=(k-Math.floor(k)-.5)*2*Math.PI*r/7; const blade=Math.max(Math.abs(f)-3.2-r*.06,r-R+7,Math.abs(x-(x1-6.5)+f*.34)-1.5); if(blade<d){d=blade;m=M.metal;} const hub=ell(x,y,z,x1-6,cy,cz,5.2,7.4,7.4); if(hub<d){d=hub;m=M.trim;}
 const ring=Math.max(Math.abs(r-R+10.4)-.9,Math.abs(x-x1+4)-1); if(ring<d){d=ring;m=M.glow;} const back=Math.max(r-R+4,Math.abs(x-x0-2)-2); if(back<d){d=back;m=M.black;} return [d,m]; }
/** A car from its curves. */
function car(o){
 const top=curve(o.top),bot=curve(o.bot),wide=curve(o.wide),roof=curve(o.roof),cw=curve(o.cabin),sec=curve(o.section); const [zf,zr]=o.axles,R=o.wheel,wy=R+3; const L=o.half; const hw=Math.max(...o.wide.map(p=>p[1]));
 const waist=z=>{const t=top(z);return t;};
 const deck=(x,z,w)=>{ const e=Math.abs(x)/w; let t=top(z); t+=o.hump[0]*gauss(z-zf,40)*ss(.45,.86,e)+o.hump[1]*gauss(z-zr,50)*ss(.45,.86,e); if(z>o.cowl) t-=o.dish*(1-ss(.25,.6,e))*ss(o.cowl,o.cowl+30,z)*ss(L,L-60,z); t-=o.crown*e*e; return t; };
 const body=(x,y,z)=>{ let w=wide(z); w*=sec(clamp((y-bot(z))/(top(z)-bot(z)),0,1)); w-=o.scallop*gauss(y-o.scallopY,11)*gauss(z-(zf+zr)/2,82); const ra=Math.min(Math.hypot(y-wy,z-zf),Math.hypot(y-wy,z-zr)); w+=o.flare*gauss(ra-R-4,6);
  const s=1/Math.sqrt(1+((top(z+2)-top(z-2))/4)**2),sw=1/Math.sqrt(1+((wide(z+2)-wide(z-2))/4)**2); let d=smax((y-deck(x,z,w))*s,(x-w)*sw,o.soft); d=smax(d,(bot(z)-y),5); d=smax(d,Math.abs(z)-L,5); return d; };
 const cabin=(x,y,z)=>{ const t=roof(z),w=cw(z)*(1-.3*clamp((y-waist(z))/Math.max(20,t-waist(z)+8),0,1.1)**1.3); const s=1/Math.sqrt(1+((roof(z+2)-roof(z-2))/4)**2); return [smax((y-t+.0028*x*x)*s,(x-w)*.96,o.glassSoft??6),w,t]; };
 const at=(x,y,z,fine)=>{ x=Math.abs(x); let d=body(x,y,z),m=M.paint; let cut=0; const w=wide(z);
  // wheel arches
  for(const cz of [zf,zr]){ const a=Math.max(Math.hypot(y-wy,z-cz)-R-2.6,hw-36-x); if(-a>d){d=-a;m=M.black;} }
  // openings: [cx,cy,cz,hx,hy,hz,round]
  for(const q of o.cuts??[]){ const a=box(x,y-(q.rise??0)*(x-q.at[0])-(q.lean??0)*(z-q.at[2]),z,...q.at,...q.size,q.r??3); if(-a>d){d=smax(d,-a,1.2);m=q.mat??M.black;} }
  // glasshouse
  const [cd,ccw,ct]=cabin(x,y,z); const cz=Math.max(cd,waist(z)-14-y,z-o.cabin.at(-1)[0],o.cabin[0][0]-z); if(cz<d){ d=cz; const edge=ccw-x; m=M.glass; const roofy=z>o.lid[0]&&z<o.lid[1]; const inLid=roofy&&y>ct-.0028*x*x-o.lidDrop; if(inLid) m=o.lidMat??M.paint; else if(z>=o.lid[1]-2&&edge<6.5&&x>10) m=M.paint; else if(z<=o.lid[0]+2&&o.louvre) { m=M.trim; if(fine) d+=1.5*ss(.25,.6,Math.abs(((z+300)%8.5)/8.5-.5)*2); } else if(z<=o.lid[0]+2&&edge<8&&x>10) m=M.paint; for(const p of o.posts??[]) if(Math.abs(z-p-(y-waist(z))*.12)<2.6&&x>cw(z)*.55) m=M.black;
   if(fine&&m===M.glass) d+=.5; }
  else if(m===M.paint){ for(const q of o.marks) if(q.in(x,y,z,w)){ m=q.mat; if(fine&&q.deep) d+=q.deep; break; }
   if(fine&&m===M.paint){ const side=x>w*.72&&y<waist(z)+4; if(side) for(const q of o.doors) { d+=line(rect2(z,y,...q)); d+=line(rect2(z,y,q[0]-q[2]*.72,q[1]+q[3]*.55,8,1.5,1.4),.5,.9); } if(!side&&z>o.cowl) { d+=line(Math.abs(x)-(o.hood-(z-o.cowl)*.1))*ss(L-16,L-26,z); d+=line(z-o.cowl-6)*(x<o.hood?1:0); } if(!side&&z<o.boot) { d+=line(x-o.hood*1.06); d+=line(z-o.boot)*(x<o.hood*1.06?1:0);} d+=line(z-(zf-R-16),.5,.6)*(side&&y<waist(z)?1:0)+line(z-(zr+ -R-14),.5,.6)*(side?1:0); } }
  // add-ons
  const put=(e,mat,k=0)=>{ if(k){ if(e<d) m=mat; d=smin(d,e,k); } else if(e<d){d=e;m=mat;} };
  for(const cz2 of [zf,zr]) if(Math.abs(z-cz2)<R+8&&x>hw-40){ const [e,mm]=turbine(x,y,z,wy,cz2,R,hw-27,hw-4+(cz2===zr?1:0)); put(e,mm); }
  for(const q of o.parts??[]) put(q.sdf(x,y,z),q.mat); return [d,m]; };
 return {at,lo:[-hw-22,-1,-L-14],hi:[hw+22,o.tall+6,L+10],tall:o.tall}; }
const mirror=(cx,cy,cz)=>[{mat:M.paint,sdf:(x,y,z)=>smax(ell(x,y,z,cx,cy,cz,11,6.2,9),-(z-cz+5),1.5)},{mat:M.trim,sdf:(x,y,z)=>cone(x,y,z,[cx-20,cy-7,cz+2],[cx-4,cy-2,cz],2.2,1.6)},{mat:M.glass,sdf:(x,y,z)=>ell(x,y,z,cx,cy,cz-3.6,9,4.8,3)}];
const jets=(cx,cy,cz,r)=>[{mat:M.metal,sdf:(x,y,z)=>Math.max(rod(x,y,z,[cx,cy,cz-7],[cx,cy,cz+6],r,1),-(Math.hypot(x-cx,y-cy)-r+2.2))},{mat:M.glow,sdf:(x,y,z)=>rod(x,y,z,[cx,cy,cz-1],[cx,cy,cz+6],r-1.8,.4)}];
export const DESIGNS={
 falcon:()=>car({half:230,tall:118,axles:[142,-138],wheel:30,hump:[13,11],dish:4.5,cowl:78,crown:3,soft:6,flare:2.2,scallop:6,scallopY:46,hood:46,boot:-168,
  top:[[-230,76],[-214,90],[-150,90],[-60,85],[40,78],[110,70],[170,58],[208,46],[230,37]],bot:[[-230,42],[-200,28],[-150,19],[0,16],[170,16],[215,18],[230,23]],wide:[[-230,84],[-216,93],[-150,100],[-60,96],[0,93],[60,94],[132,99],[188,91],[216,76],[230,60]],section:[[0,.9],[.25,.97],[.55,1],[.8,.985],[1,.93]],
  roof:[[-190,86],[-130,101],[-70,112],[-22,114],[20,107],[66,90],[108,70]],cabin:[[-190,34],[-130,58],[-50,73],[30,71],[78,61],[108,44]],lid:[-88,-4],lidDrop:14,lidMat:M.black,louvre:true,posts:[-60],doors:[[0,60,62,31,10]],
  cuts:[{at:[95,56,-88],size:[12,13,17],r:4,lean:.35},{at:[0,29,232],size:[46,6.5,16],r:3},{at:[70,31,220],size:[15,8,16],r:4,rise:.12},{at:[0,57,-236],size:[78,13,10],r:4},{at:[34,86,158],size:[13,10,9],r:2,lean:-.6}],
  marks:[{mat:M.head,deep:.9,in:(x,y,z)=>z>140&&x>44&&x<91&&Math.abs(y-49.5-(x-66)*.2)<2.4},{mat:M.trim,deep:.6,in:(x,y,z)=>z>140&&x>40&&x<95&&Math.abs(y-49.5-(x-66)*.2)<5.2},{mat:M.trim,in:(x,y,z)=>y<26}],
  parts:[...mirror(97,90,54),...jets(26,47,-230,8),{mat:M.tail,sdf:(x,y,z)=>box(x,y+x*.03,z,0,65,-228,76,1.5,2,.8)},{mat:M.trim,sdf:(x,y,z)=>box(x,y,z,0,17,150,86-Math.max(0,z-190)*.7,1.3,82,1)},{mat:M.trim,sdf:(x,y,z)=>Math.min(box(x,y,z,17,30,-216,1.2,9,20,.8),box(x,y,z,46,30,-214,1.2,9,20,.8),box(x,y,z,0,38,-214,70,1.4,18,1))},
   {mat:M.black,sdf:(x,y,z)=>box(x,y-(z+214)*-.16-x*x*.0006,z,0,109,-214,88,1.5,13,1.2)},{mat:M.trim,sdf:(x,y,z)=>box(x,y,z,58,98,-208,1.4,13,7,1)},{mat:M.paint,sdf:(x,y,z)=>box(x,y,z,88.5,105,-213,1.6,9,15,1.4)}]}),
 vesta:()=>car({half:245,tall:150,axles:[150,-146],wheel:33,hump:[4,5],dish:1.5,cowl:96,crown:3.5,soft:7,flare:2,scallop:3.5,scallopY:50,hood:60,boot:-176,
  top:[[-245,86],[-232,100],[-170,103],[-60,99],[60,96],[140,90],[200,78],[232,66],[245,58]],bot:[[-245,42],[-215,30],[-150,22],[0,20],[170,20],[225,24],[245,30]],wide:[[-245,84],[-230,91],[-150,97],[0,95],[120,97],[190,92],[230,78],[245,64]],section:[[0,.92],[.25,.98],[.55,1],[.8,.985],[1,.92]],
  roof:[[-214,98],[-150,124],[-90,140],[-20,146],[30,140],[86,116],[132,90]],cabin:[[-214,56],[-150,76],[-60,83],[20,82],[86,76],[132,60]],lid:[-118,22],lidDrop:10,posts:[-38],doors:[[38,66,48,37,9],[-62,66,48,37,9]],
  cuts:[{at:[0,40,250],size:[52,9,12],r:3},{at:[73,36,238],size:[11,7,14],r:3},{at:[0,46,-250],size:[62,8,9],r:3}],
  marks:[{mat:M.head,deep:.8,in:(x,y,z)=>z>170&&x>42&&x<94&&Math.abs(y-69-(x-66)*.1)<2.6},{mat:M.trim,deep:.5,in:(x,y,z)=>z>170&&x<95&&Math.abs(y-67.5-(x-66)*.1)<5.4},{mat:M.tail,deep:.8,in:(x,y,z)=>z<-232&&x<84&&Math.abs(y-80)<2},{mat:M.trim,deep:.5,in:(x,y,z)=>z<-230&&x<88&&Math.abs(y-79)<5.5},{mat:M.trim,in:(x,y,z)=>y<29},{mat:M.livery,in:(x,y,z)=>z>-112&&z<88&&y>34&&y<86&&x>70}],
  parts:[...mirror(99,106,74),{mat:M.trim,sdf:(x,y,z)=>box(x,y,z,0,21,168,78-Math.max(0,z-215)*.8,1.3,76,1)},{mat:M.glow,sdf:(x,y,z)=>box(x,y,z,62,36,-243,12,2,3,1)}]}),
 ridge:()=>car({half:250,tall:190,axles:[156,-150],wheel:39,hump:[3,3],dish:1,cowl:104,crown:3,soft:6,flare:4,scallop:3,scallopY:70,hood:66,boot:-400,glassSoft:5,
  top:[[-250,112],[-240,122],[0,122],[110,120],[190,112],[232,100],[250,90]],bot:[[-250,54],[-220,40],[-150,34],[0,32],[180,33],[232,38],[250,46]],wide:[[-250,92],[-238,99],[0,102],[150,104],[212,97],[242,84],[250,74]],section:[[0,.93],[.2,.99],[.55,1],[.85,.99],[1,.95]],
  roof:[[-246,120],[-234,158],[-206,178],[-120,184],[0,184],[36,176],[84,148],[128,114]],cabin:[[-246,84],[-206,91],[0,92],[60,88],[128,76]],lid:[-222,34],lidDrop:11,posts:[-32,-122],doors:[[42,86,48,42,8],[-64,86,52,42,8]],
  cuts:[{at:[0,62,256],size:[60,14,12],r:4},{at:[76,54,246],size:[12,9,14],r:3},{at:[0,64,-256],size:[70,9,9],r:3}],
  marks:[{mat:M.head,deep:.8,in:(x,y,z)=>z>170&&x>46&&x<101&&Math.abs(y-97)<3.4},{mat:M.trim,deep:.5,in:(x,y,z)=>z>170&&x<102&&Math.abs(y-95.5)<6.8},{mat:M.tail,deep:.8,in:(x,y,z)=>z<-226&&x>66&&y>76&&y<112&&x<99},{mat:M.trim,in:(x,y,z)=>y<46}],
  parts:[...mirror(107,130,76),{mat:M.trim,sdf:(x,y,z)=>box(x,y,z,74,173,-90,1.8,2.6,104,1.4)},{mat:M.trim,sdf:(x,y,z)=>{const q=y+.0028*x*x;return Math.min(box(x,q,z,0,189,-20,74,1.6,2.4,1.2),box(x,q,z,0,189,-150,74,1.6,2.4,1.2));}},{mat:M.metal,sdf:(x,y,z)=>box(x,y,z,0,42,250,58,5,5,3)}]}),
 wasp:()=>{ const spine=curve([[-122,92],[-90,84],[-50,76],[-8,80],[18,97],[46,104],[78,92],[112,62],[124,48]]),under=curve([[-122,84],[-80,58],[-30,44],[30,42],[80,46],[124,44]]),wide=curve([[-122,7],[-80,17],[-40,15],[0,17],[30,25],[70,23],[112,11],[124,4]]);
  const at=(x0,y,z,fine)=>{ const x=Math.abs(x0); const t=spine(z),b=under(z),w=wide(z)*(1-.45*Math.abs((y-(t+b)/2)/((t-b)/2+1))**2.4); let d=smax((y-t)*.8,(x-w)*.9,7); d=smax(d,(b-y)*.9,6); d=smax(d,Math.abs(z)-123,3); let m=M.paint; if(fine){ d+=line(y-(t+b)/2-4-z*.02,.5,.8)*(Math.abs(z)<100?1:0)+line(z-16,.5,.7)+line(z-62,.5,.7); }
   if(z<8&&z>-96&&y>t-7){ m=M.seat; if(fine) d+=.35*(.5+.5*Math.cos(z*.9)); } if(y<b+9) m=M.trim; if(z>84&&Math.abs(y-62-(z-100)*-.4)<2.6) m=M.head; if(z<-104&&Math.abs(y-88)<2.4) m=M.tail;
   const put=(e,mat)=>{ if(e<d){d=e;m=mat;} };
   for(const cz of [96,-92]){ const r=Math.hypot(x,z-cz); put(Math.hypot(Math.max(Math.abs(r-27)-5,0),Math.max(Math.abs(y-30)-5,0))-2,M.trim); put(Math.max(Math.abs(r-27)-3.4,Math.abs(y-22.6)-1.2),M.glow); put(Math.max(Math.abs(r-27)-7.4,Math.abs(y-30)-1),M.metal); const a=Math.atan2(x,z-cz)*3; put(Math.max(Math.abs(Math.sin(a)*r/3)-1.8,r-24,Math.abs(y-31)-1.3),M.metal); put(ell(x,y,z,0,32,cz,7,6,7),M.trim); }
   put(cone(x,y,z,[13,86,40],[11,36,88],3.6,3),M.metal); put(cone(x,y,z,[12,62,-50],[11,34,-80],3.6,3),M.metal); put(rod(x,y,z,[0,108,24],[40,110,10],1.7,.6),M.trim); put(rod(x,y,z,[27,109.2,15],[42,110,9],2.3,1),M.seat);
   put(box(x,y,z,19,58,2,8,12,22,3),M.trim); if(fine&&m===M.trim&&x>20&&y>46&&y<70&&Math.abs(z-2)<22) d+=.7*(.5+.5*Math.cos(y*1.4)); put(rod(x,y,z,[17,40,-6],[31,39,-9],2,.8),M.metal); put(Math.max(rod(x,y,z,[10,70,-126],[10,69,-96],6,1),-(Math.hypot(x-10,y-70)-4.4)),M.metal); put(rod(x,y,z,[10,70,-118],[10,69.5,-98],4.6,.4),M.glow);
   put(Math.max(Math.abs(ell(x,y,z,0,92,40,20,34,30))-.7,-(y-103),-(z-34)),M.glass); return [d,m]; }; return {at,lo:[-48,-1,-130],hi:[48,128,128],tall:126}; },
};
const COLOR={paint:[20,20,22],livery:[20,20,22],glass:[9,11,14],trim:[30,31,34],black:[9,9,10],metal:[150,153,158],head:[255,246,226],tail:[255,24,14],glow:[92,190,255],seat:[24,20,18]}; const SURF={paint:[.17,0],livery:[.17,0],glass:[.04,0],trim:[.48,.15],black:[.6,0],metal:[.26,.95],head:[.12,0],tail:[.12,0],glow:[.3,0],seat:[.72,0]}; const NAMES=Object.keys(M);
/** Everything the textures need at a point of the skin: colour, AO, roughness, metalness, masks and the fine normal. */
export function shade(D,x,y,z,nx,ny,nz,out){ const at=D.at,f=(a,b,c,q)=>at(a,b,c,q)[0]; const g=[0,0,0]; const grad=(x,y,z,e,q)=>{const a=f(x+e,y-e,z-e,q),b=f(x-e,y-e,z+e,q),c=f(x-e,y+e,z-e,q),d=f(x+e,y+e,z+e,q);g[0]=a-b-c+d;g[1]=-a-b+c+d;g[2]=-a+b-c+d;const l=Math.hypot(...g)||1;g[0]/=l;g[1]/=l;g[2]/=l;};
 let p=[x,y,z]; for(let i=0;i<3;i++){const d=f(...p,true);grad(...p,.3,false);const s=clamp(d,-1.5,1.5);p[0]-=g[0]*s;p[1]-=g[1]*s;p[2]-=g[2]*s;if(Math.abs(d)<.02)break;} const [,mat]=at(...p,true); const name=NAMES[mat]; grad(...p,.22,true); const n=g[0]*nx+g[1]*ny+g[2]*nz<.05?[nx,ny,nz]:[...g]; const [X,Y,Z]=p;
 let ao=1; for(const [h,w] of [[1.5,.35],[4,.35],[9,.3],[18,.22],[32,.14]]) ao-=Math.max(0,h-f(X+nx*h,Y+ny*h,Z+nz*h,false))/h*w*.6; ao*=mix(.55,1,ss(-1,.35,ny)); ao=clamp(ao,.08,1); const cav=clamp((.8-f(X+nx*.8,Y+ny*.8,Z+nz*.8,true))/.8,0,1); let [r,gr,b]=COLOR[name]; let [rough,metal]=SURF[name]; let k=1-cav*.7; const dirt=ss(40,8,Y)*.35*ss(-.3,.5,fbm(X*.05,Y*.05,Z*.05)); rough=mix(rough,.8,dirt); if(name==='paint'||name==='livery') k*=1-dirt*.35; const lit=name==='head'||name==='tail'||name==='glow'; if(name==='head'){k=.55+.45*ss(.2,.5,Math.abs(((X*.32)%1+1)%1-.5)*2);} if(!lit&&name!=='paint'&&name!=='livery'&&name!=='glass') k*=mix(.55,1,ao);
 if(name==='paint'||name==='livery') ao*=(1-cav*.75)*(1-dirt*.3);
 out.set([r*k,gr*k,b*k,ao*255,clamp(rough,.03,1)*255,metal*255,name==='paint'||name==='livery'?255:0,name==='livery'?255:0,lit?255:0]); out.n=n; }
