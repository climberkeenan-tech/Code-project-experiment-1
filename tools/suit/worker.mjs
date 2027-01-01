import {parentPort,workerData} from 'worker_threads'; import {Field,shade} from './field.mjs';
const {variant,bones,decals}=workerData; const F=new Field(variant,bones);
parentPort.on('message',m=>{
 if(m.kind==='grid'){ const {lo,h,nx,ny,nz,z0,z1}=m; const B=8,out=new Float32Array(nx*ny*(z1-z0)).fill(1);
  for(let k=z0;k<z1;k+=B) for(let j=0;j<ny;j+=B) for(let i=0;i<nx;i+=B){ const cx=lo[0]+(i+B/2)*h,cy=lo[1]+(j+B/2)*h,cz=lo[2]+(k+B/2)*h; const d=F.at(cx,cy,cz,false,9); if(Math.abs(d)>B*h*.87*1.9){ const v=Math.sign(d); for(let c=k;c<Math.min(z1,k+B);c++) for(let b=j;b<Math.min(ny,j+B);b++) out.fill(v,((c-z0)*ny+b)*nx+i,((c-z0)*ny+b)*nx+Math.min(nx,i+B)); continue; }
   for(let c=k;c<Math.min(z1,k+B);c++) for(let b=j;b<Math.min(ny,j+B);b++) for(let a=i;a<Math.min(nx,i+B);a++) out[((c-z0)*ny+b)*nx+a]=F.at(lo[0]+a*h,lo[1]+b*h,lo[2]+c*h,false); }
  parentPort.postMessage({z0,out},[out.buffer]); }
 else { const {pos,nrm,start}=m,n=pos.length/3; const maps=new Uint8Array(n*9),normals=new Float32Array(n*3); const o=new Float32Array(9); for(let i=0;i<n;i++){ shade(F,variant.style,decals,pos[i*3],pos[i*3+1],pos[i*3+2],nrm[i*3],nrm[i*3+1],nrm[i*3+2],o); maps.set(o,i*9); normals.set(o.n,i*3); } parentPort.postMessage({start,maps,normals},[maps.buffer,normals.buffer]); }
});
