// Downloads the few OpenStreetMap tiles the mock shows, once each.
import fs from 'node:fs';const R=Math.PI/180,d=new URL('./tiles/',import.meta.url);
const t=(la,lo,z)=>[(lo+180)/360*2**z,(1-Math.asinh(Math.tan(la*R))/Math.PI)/2*2**z].map(Math.floor);
let n=0;for(const[z,b]of[[13,[43.8155,-81.795,43.716,-81.627]],[10,[43.93,-81.95,43.39,-80.2]]]){const[x0,y0]=t(b[0],b[1],z),[x1,y1]=t(b[2],b[3],z);
for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const f=new URL(`${z}-${x}-${y}.png`,d);if(fs.existsSync(f))continue;const r=await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`,{headers:{'User-Agent':'vfr-arrival-planner/0.1 (personal preflight tool)'}});if(!r.ok)throw Error(r.status);fs.writeFileSync(f,Buffer.from(await r.arrayBuffer()));n++}}
console.log('tiles fetched',n);
