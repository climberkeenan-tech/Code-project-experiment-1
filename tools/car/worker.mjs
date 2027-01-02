import {parentPort,workerData} from 'worker_threads'; import {DESIGNS,shade} from './design.mjs';
const D=DESIGNS[workerData.kind](); const B=8;
parentPort.on('message',m=>{
 if(m.kind==='grid'){ const {lo,h,nx,ny,z0,z1}=m; const out=new Float32Array(nx*ny*(z1-z0)).fill(9);
  for(let k=z0;k<z1;k+=B) for(let j=0;j<ny;j+=B) for(let i=0;i<nx;i+=B){ const d=D.at(lo[0]+(i+B/2)*h,lo[1]+(j+B/2)*h,lo[2]+(k+B/2)*h,false)[0]; const far=Math.abs(d)>B*h*.87*2.1; for(let c=k;c<Math.min(z1,k+B);c++) for(let b=j;b<Math.min(ny,j+B);b++) for(let a=i;a<Math.min(nx,i+B);a++) out[((c-z0)*ny+b)*nx+a]=far?Math.sign(d)*9:D.at(lo[0]+a*h,lo[1]+b*h,lo[2]+c*h,false)[0]; }
  parentPort.postMessage({z0,out},[out.buffer]); }
 else { const {pos,nrm,start}=m,n=pos.length/3; const maps=new Uint8Array(n*9),normals=new Float32Array(n*3),o=new Float32Array(9); for(let i=0;i<n;i++){ shade(D,pos[i*3],pos[i*3+1],pos[i*3+2],nrm[i*3],nrm[i*3+1],nrm[i*3+2],o); for(let q=0;q<9;q++) maps[i*9+q]=Math.max(0,Math.min(255,o[q])); normals.set(o.n,i*3); } parentPort.postMessage({start,maps,normals},[maps.buffer,normals.buffer]); }
});
