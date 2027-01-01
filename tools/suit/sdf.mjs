// Distance functions in centimetres. x = the wearer's left, y up, z forward.
export const clamp=(x,a,b)=>x<a?a:x>b?b:x; export const mix=(a,b,t)=>a+(b-a)*t;
export const ss=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
export const smin=(a,b,k)=>{const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25;};
export const smax=(a,b,k)=>-smin(-a,-b,k);
export const ell=(x,y,z,cx,cy,cz,rx,ry,rz)=>{x-=cx;y-=cy;z-=cz;const a=x/rx,b=y/ry,c=z/rz;const k0=Math.sqrt(a*a+b*b+c*c);const d=a/rx,e=b/ry,f=c/rz;const k1=Math.sqrt(d*d+e*e+f*f);return k1<1e-6?-Math.min(rx,ry,rz):k0*(k0-1)/k1;};
export const box=(x,y,z,cx,cy,cz,hx,hy,hz,r=0)=>{const a=Math.abs(x-cx)-hx+r,b=Math.abs(y-cy)-hy+r,c=Math.abs(z-cz)-hz+r;const m=Math.max(a,0),n=Math.max(b,0),o=Math.max(c,0);return Math.sqrt(m*m+n*n+o*o)+Math.min(Math.max(a,b,c),0)-r;};
/** Distance to a tapered limb and how far along it we are (in `seg.t`, 0..1 and beyond). */
export const seg={t:0};
export const cone=(x,y,z,a,b,r1,r2)=>{const bx=b[0]-a[0],by=b[1]-a[1],bz=b[2]-a[2],px=x-a[0],py=y-a[1],pz=z-a[2];const t=(px*bx+py*by+pz*bz)/(bx*bx+by*by+bz*bz);seg.t=t;const c=clamp(t,0,1);const dx=px-bx*c,dy=py-by*c,dz=pz-bz*c;return Math.sqrt(dx*dx+dy*dy+dz*dz)-mix(r1,r2,c);};
/** Cylinder between two points with rounded rims. */
export const rod=(x,y,z,a,b,r,round=0.3)=>{const bx=b[0]-a[0],by=b[1]-a[1],bz=b[2]-a[2],L=Math.hypot(bx,by,bz),px=x-a[0],py=y-a[1],pz=z-a[2];const s=(px*bx+py*by+pz*bz)/L;const q=Math.sqrt(Math.max(0,px*px+py*py+pz*pz-s*s));const d1=q-r+round,d2=Math.abs(s-L/2)-L/2+round;return Math.min(Math.max(d1,d2),0)+Math.hypot(Math.max(d1,0),Math.max(d2,0))-round;};
export const torusY=(x,y,z,cx,cy,cz,R,r)=>{const q=Math.hypot(x-cx,z-cz)-R;return Math.hypot(q,y-cy)-r;};
const hash=(i,j,k)=>{let h=Math.imul(i,374761393)+Math.imul(j,668265263)+Math.imul(k,2147483647%1274126177);h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;};
export const noise=(x,y,z)=>{const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z);let u=x-i,v=y-j,w=z-k;u=u*u*(3-2*u);v=v*v*(3-2*v);w=w*w*(3-2*w);
 const a=mix(mix(hash(i,j,k),hash(i+1,j,k),u),mix(hash(i,j+1,k),hash(i+1,j+1,k),u),v),b=mix(mix(hash(i,j,k+1),hash(i+1,j,k+1),u),mix(hash(i,j+1,k+1),hash(i+1,j+1,k+1),u),v);return mix(a,b,w)*2-1;};
export const fbm=(x,y,z)=>noise(x,y,z)*.57+noise(x*2.1+7,y*2.1,z*2.1)*.29+noise(x*4.3,y*4.3+3,z*4.3)*.14;
/** A carved line of half-width w and depth h around d=0. */
export const groove=(d,w=.16,h=.28)=>h*(1-ss(w*.5,w*1.6,Math.abs(d)));
