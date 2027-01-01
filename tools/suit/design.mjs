import {clamp,mix,ss,smin,smax,ell,box,cone,seg,rod,torusY,noise,fbm,groove} from './sdf.mjs';
/** Surface kinds. */
export const M={under:0,cloth:1,hard:2,accent:3,dark:4,metal:5,visor:6,glow:7,rubber:8,lamp:9};
const S=[21.2,143.2,-3],E=[42,123,-2.2],W=[58.6,105.3,7.8],H=[9,90,0],K=[11,50,2],A=[12.2,10,-1];
const torso=(x,y,z)=>{let f=smin(ell(x,y,z,0,93,-1,16.6,12.5,12.2),ell(x,y,z,0,107,-1.5,14.4,13,10.8),6);f=smin(f,ell(x,y,z,0,127,-2.5,18.2,17,12.8),7);return smin(f,cone(x,y,z,[0,141,-4],[14,141.5,-4],8.6,8.2),6);};
const arm1=(x,y,z)=>cone(x,y,z,S,E,6.5,5.3),arm2=(x,y,z)=>cone(x,y,z,E,W,5.3,3.9),leg1=(x,y,z)=>cone(x,y,z,H,K,9.3,6.5),leg2=(x,y,z)=>cone(x,y,z,K,A,6.4,4.7);
const LEN={arm1:Math.hypot(E[0]-S[0],E[1]-S[1],E[2]-S[2]),arm2:Math.hypot(W[0]-E[0],W[1]-E[1],W[2]-E[2]),leg1:40.1,leg2:40.1};
/** Part of a limb from t0 to t1, standing `off` proud of it. */
const sleeve=(limb,len,t0,t1,off,round=1.2)=>(x,y,z)=>{const d=limb(x,y,z)-off;const t=seg.t;return smax(d,(Math.abs(t-(t0+t1)/2)-(t1-t0)/2)*len,round);};
const ribs=(limb,len,pitch=1.5,deep=.32)=>(x,y,z)=>{limb(x,y,z);return deep*(.5-.5*Math.cos(seg.t*len*Math.PI*2/pitch));};
/** Cloth folds: rings near the joints, slack creases between. */
const folds=(limb,len,amp=1)=>(x,y,z)=>{limb(x,y,z);const t=seg.t,s=t*len;const near=Math.max(ss(.42,.08,t),ss(.55,.95,t));const w=fbm(x*.11,y*.11,z*.11)*3.2;
 const ring=Math.pow(.5+.5*Math.sin(s*1.25+w*2.2+noise(x*.2,y*.2,z*.2)*1.5),1.6);return amp*(-.62*near*ring-.3*fbm(x*.16+5,y*.1,z*.16)+.03*noise(x*2.5,y*2.5,z*2.5));};
const slack=(x,y,z)=>-.36*fbm(x*.13,y*.09,z*.13)-.22*Math.pow(.5+.5*Math.sin(y*.75+fbm(x*.12,y*.12,z*.12)*6),2)+.03*noise(x*2.5,y*2.5,z*2.5);
const B=(a,b)=>[a,b];
export function design(v={}){
 const style=v.style??'explorer'; const raider=style==='raider',cop=style==='enforcer';
 const C=[]; const add=(name,mat,sdf,bounds,o={})=>C.push({name,mat,sdf,bounds,mirror:o.mirror!==false,detail:o.detail??null,rigid:o.rigid??null});
 // --- soft layer under everything ---
 add('core',M.under,torso,B([-32,78,-22],[32,152,16]),{detail:(x,y,z)=>.3*(.5-.5*Math.cos(y*Math.PI*2/1.7))});
 add('armUp',M.under,arm1,B([12,116,-12],[50,152,8]),{detail:ribs(arm1,LEN.arm1)});
 add('armLo',M.under,arm2,B([35,98,-10],[66,131,16]),{detail:ribs(arm2,LEN.arm2)});
 add('legUp',M.under,leg1,B([-2,42,-12],[22,102,12]),{detail:ribs(leg1,40.1)});
 add('legLo',M.under,leg2,B([3,4,-8],[21,58,10]),{detail:ribs(leg2,40.1)});
 // --- cloth ---
 const jacket=(x,y,z)=>smax(torso(x,y,z)-1.0,113-y,1.4);
 add('jacket',M.cloth,jacket,B([-32,111,-20],[32,153,14]),{detail:(x,y,z)=>slack(x,y,z)+groove(Math.abs(x)-11.5-(y-113)*.08,.14,.3)});
 add('shorts',M.cloth,(x,y,z)=>smax(torso(x,y,z)-1.0,y-100,1.4),B([-22,76,-17],[22,102,15]),{detail:(x,y,z)=>slack(x,y,z)+groove(Math.abs(x)-7-(100-y)*.3,.14,.3)});
 const sl=(limb,key,t0,t1,off)=>({sdf:sleeve(limb,LEN[key],t0,t1,off),detail:folds(limb,LEN[key])});
 const s1=sl(arm1,'arm1',-.25,.78,1.15),s2=sl(arm2,'arm2',.17,.5,1.05),s3=sl(leg1,'leg1',-.15,.8,1.2),s4=sl(leg2,'leg2',.17,.62,1.05);
 add('sleeveUp',M.cloth,s1.sdf,B([8,117,-13],[46,154,8]),{detail:(x,y,z)=>{const d=s1.detail(x,y,z);return d+groove((seg.t-.62)*LEN.arm1,.14,.28);}});
 add('sleeveLo',M.cloth,s2.sdf,B([40,108,-9],[58,126,12]),{detail:s2.detail});
 add('thigh',M.cloth,s3.sdf,B([-3,52,-14],[24,104,14]),{detail:(x,y,z)=>{const d=s3.detail(x,y,z);const a=Math.atan2(z,x-10);return d+groove((a-.35)*9,.14,.3)+groove((seg.t-.7)*40,.14,.25);}});
 add('calf',M.cloth,s4.sdf,B([2,20,-9],[22,48,12]),{detail:s4.detail});
 // --- hard shell: chest, collar, belt ---
 const breast=(x,y,z)=>{let r=box(x,y,z,0,131.5,9,15-Math.max(0,126-y)*.45,12.5,13,5);r=smax(r,-(Math.hypot(x,(y-149)*1.05)-10.5),2);return smax(torso(x,y,z)-3.3,r,1.5);};
 add('breast',M.hard,breast,B([-19,116,-5],[19,146,18]),{rigid:{Bip01_Spine2:1},detail:(x,y,z)=>{const ax=Math.abs(x);return groove(ax-4.4-(y-128)*.16)*(y>126?1:0)+groove(y-126+ax*.34)+groove(Math.hypot(ax-10.3,y-137)-1.5,.12,.2)*(z>0?1:0);}});
 add('breastTrim',M.accent,(x,y,z)=>smax(breast(x,y,z)-.35,box(x,y,z,10.2,133.2,12,1.0,5.2,12,.5),.3),B([8,126,0],[13,140,18]),{rigid:{Bip01_Spine2:1}});
 add('unit',M.dark,(x,y,z)=>smin(box(x,y,z,0,119.8,11.5,7.4,4.4,3.6,1.2),box(x,y,z,0,118.3,11,9.4,2.4,2.6,.9),.8),B([-11,114,6],[11,126,17]),{rigid:{Bip01_Spine2:.55,Bip01_Spine1:.45},detail:(x,y,z)=>groove(Math.abs(x)-2.6)*(z>13?1:0)+groove(y-121.5)*(z>13?1:0)});
 add('unitLights',M.glow,(x,y,z)=>Math.min(box(x,y,z,0,122.3,15.05,1.9,.75,.35,.2),box(x,y,z,4.9,119.7,15.05,1.3,.45,.3,.15),box(x,y,z,4.9,118,15.05,1.3,.35,.3,.15)),B([-8,116,13],[8,125,17]),{rigid:{Bip01_Spine2:.55,Bip01_Spine1:.45}});
 add('collar',M.dark,(x,y,z)=>smax(Math.abs(Math.hypot(x,z+1.8)-11.6+(y-148)*.09)-1.3,Math.abs(y-149.3)-3.6,1),B([-14,144,-16],[14,155,12]),{rigid:{Bip01_Neck:.4,Bip01_Spine2:.6},detail:(x,y,z)=>groove(y-149.5)});
 add('ring',M.metal,(x,y,z)=>torusY(x,y,z,0,153.4,-.8,11.6,1.5),B([-14,151,-15],[14,156,13]),{rigid:{Bip01_Neck:.7,Bip01_Head:.3}});
 add('belt',M.dark,(x,y,z)=>smax(torso(x,y,z)-2.2,Math.abs(y-100.2)-2.6,.9),B([-20,96,-17],[20,104,14]),{rigid:{Bip01_Pelvis:1},detail:(x,y,z)=>groove(Math.abs(y-100.2)-1.5,.12,.2)});
 add('buckle',M.metal,(x,y,z)=>box(x,y,z,0,100.2,12.4,3.4,2.3,1.5,.6),B([-5,96,9],[5,104,16]),{rigid:{Bip01_Pelvis:1},detail:(x,y)=>groove(Math.max(Math.abs(x)-2.2,Math.abs(y-100.2)-1.2),.12,.25)});
 const pouch=(cx,cy,cz,hx,hy,hz)=>(x,y,z)=>smin(box(x,y,z,cx,cy,cz,hx,hy,hz,1.1),box(x,y,z,cx,cy+hy*.55,cz,hx+.35,hy*.5,hz+.35,.9),.5);
 add('pouchF',M.dark,pouch(10.6,96.4,8.6,3.2,4,2.6),B([6,90,4],[16,103,14]),{rigid:{Bip01_Pelvis:1}});
 add('pouchS',M.dark,pouch(18,95.5,-2,2.5,4.8,4.4),B([13,88,-8],[23,103,5]),{rigid:{Bip01_Pelvis:1}});
 // --- shoulders, arms ---
 const capAxis=(x,y)=>(x-21)*.52+(y-139.5)*.854;
 const cap=(x,y,z)=>smax(Math.max(ell(x,y,z,22.2,143,-3,9.6,8.9,9.9),-ell(x,y,z,22.2,142,-3,7.6,7,7.8)),-capAxis(x,y),1.2);
 add('cap',M.hard,cap,B([10,134,-15],[34,154,9]),{rigid:{L_UpperArm:.6,L_Clavicle:.4},detail:(x,y,z)=>{const q=(x-21)*.854-(y-143)*.52;return groove(q-4.2)+groove(Math.hypot(q+1,z+3)-3.1,.14,.22)*(capAxis(x,y)>4?1:0);}});
 add('capTrim',M.accent,(x,y,z)=>{const q=(x-21)*.854-(y-143)*.52;return smax(cap(x,y,z)-.35,Math.abs(q-5.9)-.75,.3);},B([14,132,-15],[35,154,9]),{rigid:{L_UpperArm:.6,L_Clavicle:.4}});
 if(raider) add('spike',M.metal,(x,y,z)=>Math.min(cone(x,y,z,[24,150,-3],[29,160,-4],2.2,.25),cone(x,y,z,[28.5,146,-3],[36,153,-4],1.9,.25)),B([19,143,-8],[40,163,2]),{rigid:{L_UpperArm:.6,L_Clavicle:.4}});
 add('elbow',M.dark,(x,y,z)=>smax(ell(x,y,z,43.3,123.6,-5.2,4.9,5.2,3.6),-ell(x,y,z,42,123,-1.5,4.2,4.2,4.6),.5),B([36,116,-11],[51,131,1]),{rigid:{L_UpperArm:.5,L_Forearm:.5}});
 const gaunt=sleeve(arm2,LEN.arm2,.46,.95,1.75,1.1);
 add('gauntlet',M.hard,gaunt,B([44,100,-5],[67,122,16]),{rigid:{L_Forearm:1},detail:(x,y,z)=>{arm2(x,y,z);const t=seg.t*LEN.arm2;const a=Math.atan2(z-2.5,(x-50)*.69+(y-114)*.72);return groove(t-13.6)+groove(t-22.3)+groove((a+.4)*5)*(t>13.6&&t<22.3?1:0);}});
 add('wrist',M.metal,sleeve(arm2,LEN.arm2,.93,1.03,1.35,.5),B([52,98,0],[66,112,15]),{rigid:{L_Forearm:.6,L_Hand:.4}});
 // --- legs ---
 const pad=(x,y,z)=>smax(ell(x,y,z,11.1,51,5.6,6.2,8.6,5.2),-(z-3),1);
 add('knee',M.hard,pad,B([3,41,0],[19,61,13]),{rigid:{L_Thigh:.45,L_Calf:.55},detail:(x,y)=>groove(Math.hypot(x-11.1,(y-51)*.8)-3.6)+groove(y-44.8-Math.abs(x-11.1)*.25)});
 add('kneeStrap',M.dark,sleeve(leg2,40.1,.005,.075,1.9,.6),B([2,44,-8],[21,52,11]),{rigid:{L_Thigh:.3,L_Calf:.7}});
 add('shin',M.hard,(x,y,z)=>smax(leg2(x,y,z)-2.5,box(x,y,z,11.8,32.5,9,4.9-Math.max(0,31-y)*.06,10.5,7.5,2.6),1),B([5,20,0],[19,45,13]),{rigid:{L_Calf:1},detail:(x,y)=>groove(x-11.8)*(y<38?1:0)+groove(y-38-Math.abs(x-11.8)*.5)});
 add('thighBand',M.dark,sleeve(leg1,40.1,.34,.44,1.85,.5),B([-1,70,-13],[23,80,13]),{rigid:{L_Thigh:1},detail:()=>0});
 add('thighCase',M.dark,(x,y,z)=>{const d=box(x,y,z,20.6,72,0,2.3,7.6,4.4,1.2);return smin(d,box(x,y,z,21.2,76.4,0,2.4,2.4,4.7,.8),.5);},B([16,62,-6],[26,82,6]),{rigid:{L_Thigh:1},detail:(x,y,z)=>groove(y-73.2)+groove(Math.abs(z)-2.6,.12,.2)*(y<73?1:0)});
 const shaft=sleeve(leg2,40.1,.6,1.02,1.9,1); const foot=(x,y,z)=>{let f=smin(ell(x,y,z,12.3,6.2,-2.4,5.3,7.2,6.6),ell(x,y,z,13.6,5.2,8,5.3,5.2,10),4);f=smin(f,ell(x,y,z,14.5,4,15.5,5.3,3.9,6.6),3);return smax(f,1.6-y,.6);};
 add('boot',M.dark,(x,y,z)=>smin(shaft(x,y,z),foot(x,y,z),3),B([4,1,-11],[22,29,24]),{detail:(x,y,z)=>groove(y-20.5)+groove(z-4.5-(y-6)*.55)*(y<17?1:0)+groove(y-13-(z+1)*.3)*(y>9?.8:0)});
 add('bootCuff',M.metal,sleeve(leg2,40.1,.6,.645,2.35,.5),B([4,21,-8],[21,28,10]),{rigid:{L_Calf:1}});
 add('toe',M.hard,(x,y,z)=>smax(foot(x,y,z)-.55,smax(12.5+(y-2)*.35-z,2.6-y,.5),.6),B([8,2,9],[22,10,24]),{rigid:{L_Foot:.45,L_Toe0:.55}});
 add('sole',M.rubber,(x,y,z)=>smax(foot(x,Math.max(y,3.2),z)-.75,Math.abs(y-1.35)-1.35,.5),B([4,-1,-11],[22,4,25]),{detail:(x,y,z)=>.45*(y<1.2?ss(.35,.65,.5+.5*Math.sin(z*1.7)):0)});
 // --- helmet ---
 const shell=(x,y,z)=>{let d=ell(x,y,z,0,169.4,1,14,15.6,16);d=smin(d,rod(x,y,z,[0,150,-.6],[0,163,.2],10.9,1),5);d=smin(d,box(x,y,z,0,159.5,6.6,7.6,3.4,7.2,2.6),5);return smax(d,153.9-y,.8);};
 const face=raider?(x,y,z)=>Math.min(box(x,y,z,0,170.5,14,11,1.7,12,.8),box(x,y,z,0,165,14,1.5,6,12,.8)):cop?(x,y,z)=>ell(x,y,z,0,170.2,9,14.8,5.9,13):(x,y,z)=>smax(ell(x,y,z,0,169.4,8.5,15,9.4,13.6),(160.6-y),2.5);
 add('helmet',M.hard,(x,y,z)=>smax(shell(x,y,z),-face(x,y,z),.6),B([-15,153,-16],[15,187,19]),{rigid:{Bip01_Head:1},detail:(x,y,z)=>{const ax=Math.abs(x);return groove(ax-3.7)*(z<9&&y>166?1:0)+groove(y-164-(z<0?0:z*.12))*(z<6?1:0)+groove(z+6.5)*(ax>3.7?1:0)+(z>11&&y<160?groove(ax-2.2)+groove(ax-4.2):0);}});
 add('crest',M.accent,(x,y,z)=>smax(shell(x,y,z)-.45,smax(Math.abs(x)-1.5,smax(168-y,z-9.5,.5),.3),.3),B([-3,166,-17],[3,188,12]),{rigid:{Bip01_Head:1}});
 add('visor',M.visor,(x,y,z)=>smax(ell(x,y,z,0,169.3,1,13.3,14.8,15.3),face(x,y,z)-.3,.3),B([-15,157,0],[15,182,18]),{rigid:{Bip01_Head:1}});
 add('rim',M.dark,(x,y,z)=>smax(Math.abs(shell(x,y,z)+.2)-.95,Math.abs(face(x,y,z)-.15)-.8,.5),B([-16,156,-6],[16,182,19]),{rigid:{Bip01_Head:1}});
 add('ear',M.dark,(x,y,z)=>rod(x,y,z,[11.5,168,-1.8],[15.8,168,-1.8],4.5,.7),B([10,162,-8],[17,174,4]),{rigid:{Bip01_Head:1},detail:(x,y,z)=>groove(Math.hypot(y-168,z+1.8)-3.2,.14,.3)});
 add('earDisc',M.accent,(x,y,z)=>rod(x,y,z,[14,168,-1.8],[16.3,168,-1.8],2.2,.4),B([13,164,-6],[17,172,2]),{rigid:{Bip01_Head:1}});
 if(!raider){ add('helmLamp',M.lamp,(x,y,z)=>box(x,y,z,12.1,175.4,5.6,1.15,1.1,2.1,.5),B([9,172,2],[15,179,9]),{rigid:{Bip01_Head:1}});
  add('helmLampBox',M.dark,(x,y,z)=>box(x,y,z,11.6,175.4,4.3,1.6,1.8,2.9,.7),B([8,172,0],[15,179,9]),{rigid:{Bip01_Head:1}});
  add('aerial',M.dark,(x,y,z)=>smin(cone(x,y,z,[-15.6,169,-4],[-15.9,188,-7.5],.42,.22),box(x,y,z,-15.6,170,-4,.8,2,1.1,.4),.5),B([-18,166,-10],[-13,190,-1]),{mirror:false,rigid:{Bip01_Head:1}}); }
 // --- life-support pack with two thrusters ---
 if(!raider){ const big=!cop; const pz=-20.5,hz=big?6.4:4.2;
  add('pack',M.hard,(x,y,z)=>{let d=box(x,y,z,0,130,pz,big?11.2:9.5,big?16.5:11,hz,2.8);d=smax(d,-box(x,y,z,0,133,pz-hz-.4,4.2,8.5,1.2,.5),.4);return d;},B([-14,111,-30],[14,149,-11]),{rigid:{Bip01_Spine2:1},detail:(x,y,z)=>{const ax=Math.abs(x);return groove(ax-7.4)+groove(y-121.4)+groove(y-139.5)*(ax>7.4?1:0);}});
  add('packCore',M.dark,(x,y,z)=>Math.min(box(x,y,z,0,133,pz-hz+.6,3.9,8.1,1,.4),box(x,y,z,0,big?147:141.5,pz+.5,7.4,3.4,4.4,1.4)),B([-9,122,-29],[9,152,-14]),{rigid:{Bip01_Spine2:1},detail:(x,y,z)=>.35*(y<142?ss(.4,.6,.5+.5*Math.sin(y*2.4)):0)+groove(Math.abs(x)-4.5)*(y>142?1:0)});
  add('packGlow',M.glow,(x,y,z)=>Math.min(box(x,y,z,9.3,130,pz-hz+.1,.5,6.2,.5,.2),box(x,y,z,0,117.2,pz-hz+.05,3,.5,.45,.2)),B([-11,114,-30],[11,138,-22]),{rigid:{Bip01_Spine2:1}});
  if(big){ add('pod',M.hard,(x,y,z)=>cone(x,y,z,[15.2,141,-20.5],[15.8,119,-21],4.3,5),B([9,112,-28],[22,147,-14]),{rigid:{Bip01_Spine2:1},detail:(x,y,z)=>groove(y-137)+groove(y-123.5)+groove(Math.abs(Math.atan2(z+20.7,x-15.5)-.2)*5-.7)*(y>123.5&&y<137?1:0)});
   add('podBand',M.accent,(x,y,z)=>smax(cone(x,y,z,[15.2,141,-20.5],[15.8,119,-21],4.3,5)-.35,Math.abs(y-134.4)-.9,.3),B([9,131,-28],[22,138,-14]),{rigid:{Bip01_Spine2:1}});
   add('nozzle',M.metal,(x,y,z)=>{const d=cone(x,y,z,[15.8,116.5,-21],[16,108.5,-21],3.1,4.6);return smax(smax(d,Math.abs(y-112)-4,.4),-(cone(x,y,z,[15.8,115,-21],[16,106,-21],2.2,4.1)),.3);},B([9,106,-28],[23,118,-14]),{rigid:{Bip01_Spine2:1},detail:(x,y,z)=>groove(y-113.5)}); }
  const hose=[[6.6,118.5,13],[12.5,113.5,11.5],[17.2,112.5,3],[16.6,116,-8],[10.5,118.5,-16]];
  add('hose',M.rubber,(x,y,z)=>{let d=1e9,run=0,at=0;for(let i=0;i<4;i++){const e=cone(x,y,z,hose[i],hose[i+1],1.15,1.15);if(e<d){d=e;at=run+clamp(seg.t,0,1)*12;}run+=12;}seg.t=at;return d;},B([4,110,-19],[20,122,16]),{rigid:{Bip01_Spine1:1},detail:()=>.2*(.5-.5*Math.cos(seg.t*Math.PI*2/.9))});
  add('hoseEnd',M.metal,(x,y,z)=>Math.min(rod(x,y,z,[6.2,118.8,13],[8.6,116.8,12.8],1.7,.3),rod(x,y,z,[12.6,118,-13],[10.2,118.6,-16.5],1.8,.3)),B([3,114,-19],[16,122,16]),{rigid:{Bip01_Spine1:.5,Bip01_Spine2:.5}}); }
 else { add('pack',M.dark,(x,y,z)=>smin(rod(x,y,z,[5.5,116,-18.5],[5.5,143,-18.5],4.3,1.4),box(x,y,z,0,130,-16.5,9,9,3,1.5),1),B([-11,113,-25],[11,146,-11]),{rigid:{Bip01_Spine2:1},detail:(x,y)=>groove(y-121)+groove(y-138)});
  add('packGlow',M.glow,(x,y,z)=>box(x,y,z,0,130,-19.8,.7,5,.5,.2),B([-2,123,-22],[2,137,-18]),{rigid:{Bip01_Spine2:1}});
  add('mouth',M.dark,(x,y,z)=>smin(rod(x,y,z,[4.6,160.5,8],[6.8,157.5,15.5],2.6,.6),box(x,y,z,0,160,13,3.4,3,3.4,1),1),B([-10,154,4],[10,166,20]),{rigid:{Bip01_Head:1},detail:(x,y,z)=>groove(z-12)}); }
 // --- hands, filled in from the real finger bones ---
 return C;
}
/** Gloves need the skeleton: fingers are chains along its bones. */
export function gloves(C,bone){
 const P=n=>bone('Bip01_L_'+n); const add=(name,mat,sdf,bounds,o={})=>C.push({name,mat,sdf,bounds,mirror:true,detail:o.detail??null,rigid:o.rigid??null});
 const chain=n=>{const a=P('Finger'+n),b=P(`Finger${n}1`),c=P(`Finger${n}2`);const k=.9;return [a,b,c,[c[0]+(c[0]-b[0])*k,c[1]+(c[1]-b[1])*k,c[2]+(c[2]-b[2])*k]];};
 const F=[1,2,3,4].map(chain),T=chain(0); const w=P('Hand'); const k=[0,1,2].map(i=>(F[1][0][i]+F[2][0][i])/2);
 const finger=(c,r)=>(x,y,z)=>Math.min(cone(x,y,z,c[0],c[1],r*1.08,r),cone(x,y,z,c[1],c[2],r,r*.95),cone(x,y,z,c[2],c[3],r*.95,r*.82));
 const palm=(x,y,z)=>{let d=cone(x,y,z,w,[(F[0][0][0]+w[0])/2*.3+F[0][0][0]*.7,(F[0][0][1]+w[1])/2*.3+F[0][0][1]*.7,(F[0][0][2]+w[2])/2*.3+F[0][0][2]*.7],2.5,2.0);d=smin(d,cone(x,y,z,w,k,2.6,2.1),1.6);d=smin(d,cone(x,y,z,w,F[3][0],2.4,1.75),1.6);return smin(d,cone(x,y,z,w,T[0],2.3,1.7),1.4);};
 const bounds=B([54,84,0],[72,109,20]);
 add('palm',M.rubber,palm,bounds,{detail:(x,y,z)=>-.05*noise(x*2,y*2,z*2)});
 F.concat([T]).forEach((c,i)=>{const f=finger(c,i===4?1.42:i===3?1.15:1.28);add('finger'+i,M.rubber,(x,y,z)=>f(x,y,z),bounds,{detail:(x,y,z)=>{const d=Math.hypot(x-c[1][0],y-c[1][1],z-c[1][2]);return groove(d-.5,.14,.2);}});});
 // Plate on the back of the hand.
 const mid=[(w[0]+k[0])/2+1.9,(w[1]+k[1])/2+.9,(w[2]+k[2])/2-.3];
 add('handPlate',M.dark,(x,y,z)=>smax(palm(x,y,z)-.6,Math.hypot(x-mid[0],y-mid[1],z-mid[2])-3,.5),bounds,{rigid:{L_Hand:1}});
 return C;
}
