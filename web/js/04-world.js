/* ==================== World, Terrain & Varied Road Spine ==================== */
const DS=4.0;
const ROAD_HW=4.5;
const SHLD_HW=6.2;
const CHUNK_CELLS=16;
const CELL_SZ=10.0;
const CHUNK_SZ=CHUNK_CELLS*CELL_SZ;
const ROAD_CHUNK_SEGS=24;

let posSpine=[], negSpine=[];
let posFinalK=-1, negFinalK=0, lastNearestK=0;
let terrainChunks=new Map(), roadChunks=new Map(), cloudChunks=new Map();

function zoneType(s){
  // Non-uniform organic road zones (noise-warped length so blocks never repeat evenly)
  const n=S.noise;
  const sw=s + (n?n.noise(s*0.0009,S.phases[1])*240:0);
  const z=Math.floor(sw/480);
  const h=Math.abs(Math.sin(z*12.9898+S.seed*78.233)*43758.5453)%1;
  if(h<0.24)return 0;
  if(h<0.54)return 1; // hairpins & S-corners
  if(h<0.80)return 2; // steep mountain climb/descent
  return 3;           // speed bumpers & scenic sweepers
}

function rawTerrainH(x,z){
  const B=BIOMES[S.biomeIdx];
  const n=S.noise;
  const wx=x + n.noise(x*0.00055,z*0.00055)*190;
  const wz=z + n.noise(x*0.00055+19.3,z*0.00055-11.7)*190;
  const regionScale=0.72 + 0.58*(n.noise(x*0.00042-7.1,z*0.00042+5.4)*0.5+0.5);
  if(B.mode===0){
    const big=n.fbm(wx*0.0014,wz*0.0014,4);
    const med=n.fbm(wx*0.0046+13,wz*0.0046-7,3)*0.38;
    return (big+med)*B.amp*regionScale + 6;
  }
  if(B.mode===1){
    const base=n.fbm(wx*0.0014,wz*0.0014,4);
    const t=base*3.6;
    const step=Math.floor(t)+smooth(0.25,0.75,t-Math.floor(t));
    const detail=n.fbm(wx*0.008,wz*0.008,2)*0.16;
    return (step*0.28+detail)*B.amp*regionScale;
  }
  if(B.mode===2){
    const r=n.ridged(wx*0.0016,wz*0.0016,4);
    const v=n.fbm(wx*0.0009+5,wz*0.0009-3,3)*0.45;
    return (r*1.18+v)*B.amp*regionScale + 10;
  }
  if(B.mode===4){ // Highlands steep hills & valleys
    const h1=n.ridged(wx*0.0020+7,wz*0.0020-4,4);
    const h2=n.fbm(wx*0.0044-2,wz*0.0044+9,3)*0.42;
    return (h1*0.95+h2)*B.amp*regionScale + 8;
  }
  const coastBias=Math.sin(wx*0.0011+S.phases[0])*14 + n.fbm(wx*0.0013,wz*0.0013,4)*B.amp*regionScale;
  const shore=n.fbm(wx*0.0042-9,wz*0.0042+11,3)*12;
  return coastBias+shore-4;
}

function roadCurvature(s, angle){
  const p=S.phases;
  const n=S.noise;
  const sw=s + (n?n.fbm(s*0.0013,p[4],2)*160:0);
  const zt=zoneType(s);
  const localPos=(((sw%480)+480)%480)/480;
  const zBlend=Math.sin(localPos*Math.PI);
  const nCurv=n?(n.fbm(s*0.0022,p[0],3)*0.014 + n.noise(s*0.0068,p[2])*0.009):0;
  let c=nCurv + 0.0048*Math.sin(sw*0.0053+p[1]) + 0.0034*Math.cos(sw*0.0137+p[3]);
  // Sharp hairpin & switchback corners in Zone 1 & Zone 2!
  if(zt===1){
    c += zBlend*(0.0175*Math.sin(sw*0.027+p[1]) + 0.0105*Math.cos(sw*0.044+p[2]));
  }else if(zt===2){
    c += zBlend*(0.0125*Math.sin(sw*0.022+p[0]));
  }else if(zt===3){
    c *= 0.55;
  }
  if(Math.abs(angle)>0.96){
    const excess=Math.abs(angle)-0.96;
    c-=Math.sign(angle)*excess*0.048;
  }
  return clamp(c,-0.030,0.030);
}

function makeRawNode(k,x,z,angle,curv){
  const s=k*DS;
  const zt=zoneType(s);
  const localK=((Math.floor(s/DS)%105)+105)%105;
  // Place 3 speed bumpers on Zone 3 straightaways
  const hasBumper=(zt===3 && k>15 && (localK===42||localK===48||localK===54));
  // Add dramatic extra mountain wave on Zone 2 steep climbs
  const hillBoost=(zt===2)?Math.sin(s*0.022+S.phases[2])*9.0:0;
  return{k,s,x,z,angle,curv,rawH:rawTerrainH(x,z)+hillBoost,y:0,bank:0,tx:Math.sin(angle),tz:Math.cos(angle),nx:Math.cos(angle),nz:-Math.sin(angle),isBridge:false,hasBumper,yReady:false};
}

function ensureSpineRange(minK,maxK){
  if(posSpine.length===0){
    const n0=makeRawNode(0,0,0,0,roadCurvature(0,0));
    posSpine.push(n0);
    negSpine[0]=n0;
    posFinalK=-1; negFinalK=0; lastNearestK=0;
  }
  while(posSpine.length-1 < maxK + 28){
    const prev=posSpine[posSpine.length-1];
    const nk=prev.k+1;
    const c=roadCurvature(prev.s+DS*0.5, prev.angle);
    const mid=prev.angle+c*DS*0.5;
    const nx=prev.x+Math.sin(mid)*DS;
    const nz=prev.z+Math.cos(mid)*DS;
    const na=clamp(prev.angle+c*DS,-1.34,1.34);
    posSpine.push(makeRawNode(nk,nx,nz,na,c));
  }
  while(negSpine.length-1 < (-minK) + 28){
    const prev=negSpine[negSpine.length-1];
    const nk=prev.k-1;
    const c=roadCurvature(prev.s-DS*0.5, prev.angle);
    const mid=prev.angle-c*DS*0.5;
    const nx=prev.x-Math.sin(mid)*DS;
    const nz=prev.z-Math.cos(mid)*DS;
    const na=clamp(prev.angle-c*DS,-1.34,1.34);
    negSpine.push(makeRawNode(nk,nx,nz,na,c));
  }
  const B=BIOMES[S.biomeIdx];
  const minRoadY=B.water?B.waterY+3.0:-9999;
  const finalize=(k)=>{
    const nd=k>=0?posSpine[k]:negSpine[-k];
    if(!nd||nd.yReady)return;
    let sum=0, wt=0;
    for(let dk=-10;dk<=10;dk++){
      const kk=k+dk;
      const m=kk>=0?posSpine[kk]:negSpine[-kk];
      if(!m)continue;
      const w=Math.exp(-(dk*dk)/34);
      sum+=m.rawH*w; wt+=w;
    }
    let y=sum/(wt||1);
    if(y<minRoadY)y=minRoadY;
    if(k!==0){
      const prev=k>0?posSpine[k-1]:negSpine[-k-1];
      if(prev&&prev.yReady){
        const maxD=DS*0.175;
        y=clamp(y,prev.y-maxD,prev.y+maxD);
        if(y<minRoadY)y=minRoadY;
      }
    }
    nd.y=y;
    nd.bank=clamp(-nd.curv*11.0,-0.15,0.15);
    nd.isBridge=(y-nd.rawH)>3.2;
    nd.yReady=true;
  };
  for(let k=Math.max(0,posFinalK+1);k<=maxK+10;k++){finalize(k);posFinalK=k;}
  for(let k=Math.min(-1,negFinalK-1);k>=minK-10;k--){finalize(k);negFinalK=k;}
}

function getNode(k){
  if(k>=0){if(k>=posSpine.length-12)ensureSpineRange(0,k+64);return posSpine[k];}
  const ak=-k;
  if(ak>=negSpine.length-12)ensureSpineRange(k-64,0);
  return negSpine[ak];
}

function findNearestNode(wx,wz){
  let pLast=posSpine[posSpine.length-1];
  while(pLast.z<wz+450){ensureSpineRange(0,pLast.k+120);pLast=posSpine[posSpine.length-1];}
  let nLast=negSpine[negSpine.length-1];
  while(nLast.z>wz-450){ensureSpineRange(nLast.k-120,0);nLast=negSpine[negSpine.length-1];}
  const minBound=-(negSpine.length-12), maxBound=posSpine.length-12;
  let lo=clamp(lastNearestK,minBound,maxBound);
  const kL=clamp(lo-8,minBound,maxBound), kR=clamp(lo+8,minBound,maxBound);
  const zL=(kL>=0?posSpine[kL]:negSpine[-kL]).z;
  const zR=(kR>=0?posSpine[kR]:negSpine[-kR]).z;
  if(wz>=zL && wz<=zR){
    lo=kL;
    while(lo<kR){
      const nd=lo>=0?posSpine[lo]:negSpine[-lo];
      if(nd.z<wz)lo++; else break;
    }
  }else{
    let l=minBound, h=maxBound;
    while(l<h){
      const mid=(l+h)>>1;
      const nd=mid>=0?posSpine[mid]:negSpine[-mid];
      if(nd.z<wz)l=mid+1; else h=mid;
    }
    lo=l;
  }
  let bestK=lo, bestD2=1e18;
  for(let k=lo-10;k<=lo+10;k++){
    const nd=getNode(k);
    const dx=wx-nd.x, dz=wz-nd.z, d2=dx*dx+dz*dz;
    if(d2<bestD2){bestD2=d2;bestK=k;}
  }
  lastNearestK=bestK;
  return bestK;
}

function projectToRoad(wx,wz){
  const k=findNearestNode(wx,wz);
  const n0=getNode(k), n1=getNode(k+1), nPrev=getNode(k-1);
  const vx=n1.x-n0.x, vz=n1.z-n0.z, vl2=vx*vx+vz*vz||1;
  let t=((wx-n0.x)*vx+(wz-n0.z)*vz)/vl2;
  let a=n0, b=n1;
  if(t<0){
    const ux=n0.x-nPrev.x, uz=n0.z-nPrev.z, ul2=ux*ux+uz*uz||1;
    t=((wx-nPrev.x)*ux+(wz-nPrev.z)*uz)/ul2;
    a=nPrev; b=n0;
  }else if(t>1){
    const n2=getNode(k+2);
    const wx2=n2.x-n1.x, wz2=n2.z-n1.z, wl2=wx2*wx2+wz2*wz2||1;
    t=((wx-n1.x)*wx2+(wz-n1.z)*wz2)/wl2;
    a=n1; b=n2;
  }
  t=clamp(t,0,1);
  const rx=lerp(a.x,b.x,t), rz=lerp(a.z,b.z,t), ry=lerp(a.y,b.y,t);
  const tx=lerp(a.tx,b.tx,t), tz=lerp(a.tz,b.tz,t), tl=Math.hypot(tx,tz)||1;
  const ftx=tx/tl, ftz=tz/tl, fnx=ftz, fnz=-ftx;
  const dx=wx-rx, dz=wz-rz;
  const bump=(a.hasBumper && Math.abs(t-0.5)<0.14)?(0.14*Math.cos((t-0.5)/0.14*Math.PI*0.5)):0;
  return{s:lerp(a.s,b.s,t),k:a.k,rx,ry,rz,tx:ftx,tz:ftz,nx:fnx,nz:fnz,signedLat:dx*fnx+dz*fnz,dist:Math.hypot(dx,dz),bank:lerp(a.bank,b.bank,t),isBridge:a.isBridge||b.isBridge,curv:lerp(a.curv,b.curv,t),bump};
}

// Strict 16m flat road corridor (>14.1m cell diagonal) grading gently out to 46m so mountain triangles NEVER enter the road!
function blendedTerrainH(wx,wz,proj){
  const raw=rawTerrainH(wx,wz);
  const p=proj||projectToRoad(wx,wz);
  const d=p.dist;
  if(d>=46.0)return raw;
  const target=Math.min(raw, p.ry-2.0);
  if(d<=16.0)return target;
  const t=smooth(16.0,46.0,d);
  return lerp(target, raw, t*t);
}

function sampleSurface(wx,wz){
  const p=projectToRoad(wx,wz);
  const ad=Math.abs(p.signedLat);
  const shEdgeY=p.ry+p.bank*clamp(p.signedLat,-ROAD_HW,ROAD_HW)-(ad>ROAD_HW?(Math.min(ad,SHLD_HW)-ROAD_HW)*0.11:0);
  if(ad<=SHLD_HW){
    return{y:shEdgeY,onRoad:ad<=ROAD_HW+0.25,onShld:ad<=SHLD_HW,isBridge:p.isBridge,p};
  }
  if(p.isBridge)return{y:rawTerrainH(wx,wz),onRoad:false,onShld:false,isBridge:false,p};
  const terrY=blendedTerrainH(wx,wz,p);
  // Smooth roadside embankment continuity from 6.2m shoulder out to 14.5m so car never dives at shoulder edge!
  if(ad<=15.0){
    const rawOut=rawTerrainH(p.rx+Math.sign(p.signedLat)*p.nx*14.5, p.rz+Math.sign(p.signedLat)*p.nz*14.5);
    const embOut=Math.min(p.ry-2.3, rawOut-1.1);
    const frac=clamp((ad-SHLD_HW)/(14.5-SHLD_HW),0,1);
    const embY=lerp(shEdgeY, embOut, frac);
    return{y:Math.max(embY, terrY),onRoad:false,onShld:false,isBridge:false,p};
  }
  return{y:terrY,onRoad:false,onShld:false,isBridge:false,p};
}

/* ==================== Chunk Builders ==================== */
const _tc=new Float32Array(3);
function terrainColorInto(out,y,slope,B,jitter){
  let r,g,b;
  if(B.mode===2){
    if(y>42 && slope<0.45){r=B.peak[0];g=B.peak[1];b=B.peak[2];}
    else if(slope>0.42){r=B.rock[0];g=B.rock[1];b=B.rock[2];}
    else{const t=smooth(8,36,y);r=lerp(B.g1[0],B.g2[0],t);g=lerp(B.g1[1],B.g2[1],t);b=lerp(B.g1[2],B.g2[2],t);}
  }else if(B.mode===1){
    const band=Math.sin(y*0.35)*0.5+0.5;
    if(slope>0.40){r=B.rock[0];g=B.rock[1];b=B.rock[2];}
    else{r=lerp(B.g1[0],B.g2[0],band);g=lerp(B.g1[1],B.g2[1],band);b=lerp(B.g1[2],B.g2[2],band);}
  }else if(B.mode===3){
    if(y<B.waterY+3.0){r=B.g2[0];g=B.g2[1];b=B.g2[2];}
    else if(slope>0.42){r=B.rock[0];g=B.rock[1];b=B.rock[2];}
    else{r=B.g1[0];g=B.g1[1];b=B.g1[2];}
  }else{
    const t=smooth(-5,35,y);
    if(slope>0.44){r=B.rock[0];g=B.rock[1];b=B.rock[2];}
    else{r=lerp(B.g1[0],B.g2[0],t);g=lerp(B.g1[1],B.g2[1],t);b=lerp(B.g1[2],B.g2[2],t);}
  }
  const j=(jitter-0.5)*0.055;
  out[0]=clamp(r+j,0,1); out[1]=clamp(g+j,0,1); out[2]=clamp(b+j,0,1);
  return out;
}
function terrainColor(y,slope,B,jitter){return terrainColorInto([0,0,0],y,slope,B,jitter);}

function addTreeProp(mb,x,y,z,type,rng){
  const s=0.85+rng()*0.65, night=S.biomeIdx===4;
  if(type==="pineOak"||type==="autumn"){
    if(type==="pineOak" && rng()<0.55){
      mb.taperCyl(x,y,z,0.26*s,0.14*s,1.8*s,5,0.34,0.23,0.16);
      const tc=night?[0.08,0.16,0.14]:[0.16,0.38,0.20];
      mb.cone(x,y+1.2*s,z,1.9*s,2.8*s,7,tc[0],tc[1],tc[2],rng);
      mb.cone(x,y+2.5*s,z,1.45*s,2.5*s,7,tc[0]*1.08,tc[1]*1.08,tc[2]*1.08,rng);
      mb.cone(x,y+3.8*s,z,0.95*s,2.0*s,7,tc[0]*1.16,tc[1]*1.16,tc[2]*1.16,rng);
    }else{
      const lean=(rng()-0.5)*0.3*s;
      mb.taperCyl(x,y,z,0.28*s,0.16*s,2.5*s,5,0.36,0.24,0.16,lean,0);
      const oc=type==="autumn"?(rng()<0.5?[0.85,0.44,0.16]:[0.78,0.24,0.16]):(night?[0.10,0.19,0.15]:[0.27,0.48,0.21]);
      mb.foliage(x+lean,y+3.3*s,z, 1.75*s,1.45*s,1.70*s, oc[0],oc[1],oc[2], rng);
      mb.foliage(x+lean+0.9*s,y+2.9*s,z-0.6*s, 1.15*s,1.05*s,1.15*s, oc[0]*0.92,oc[1]*0.95,oc[2]*0.90, rng);
      mb.foliage(x+lean-0.8*s,y+3.1*s,z+0.5*s, 1.05*s,0.95*s,1.05*s, oc[0]*1.06,oc[1]*1.04,oc[2]*0.95, rng);
    }
  }else if(type==="cactus"){
    const gc=[0.27,0.48,0.24];
    mb.taperCyl(x,y,z,0.28*s,0.22*s,3.4*s,6,...gc);
    mb.taperCyl(x+0.2*s,y+1.6*s,z,0.17*s,0.15*s,0.4*s,5,...gc,0.55*s,0);
    mb.taperCyl(x+0.75*s,y+1.9*s,z,0.18*s,0.14*s,1.3*s,6,...gc);
    if(rng()>0.32){
      mb.taperCyl(x-0.2*s,y+1.2*s,z,0.16*s,0.14*s,0.35*s,5,...gc,-0.5*s,0);
      mb.taperCyl(x-0.7*s,y+1.5*s,z,0.17*s,0.13*s,1.1*s,6,...gc);
    }
  }else if(type==="spruce"){
    mb.taperCyl(x,y,z,0.24*s,0.12*s,1.9*s,5,0.28,0.20,0.16);
    mb.cone(x,y+1.2*s,z,1.8*s,2.9*s,7,0.12,0.24,0.20,rng);
    mb.cone(x,y+2.7*s,z,1.35*s,2.5*s,7,0.15,0.29,0.25,rng);
    mb.cone(x,y+4.0*s,z,0.88*s,1.9*s,7,S.biomeIdx===2?0.86:0.18,S.biomeIdx===2?0.91:0.32,S.biomeIdx===2?0.96:0.24,rng);
  }else if(type==="palm"){
    const leanX=(rng()-0.5)*0.9*s, leanZ=(rng()-0.5)*0.9*s;
    mb.taperCyl(x,y,z,0.24*s,0.18*s,2.4*s,6,0.42,0.31,0.22,leanX*0.4,leanZ*0.4);
    mb.taperCyl(x+leanX*0.4,y+2.35*s,z+leanZ*0.4,0.18*s,0.12*s,2.5*s,6,0.46,0.34,0.24,leanX*0.6,leanZ*0.6);
    const tx=x+leanX, ty=y+4.8*s, tz=z+leanZ;
    for(let f=0;f<6;f++){
      const a=f/6*Math.PI*2+rng()*0.3, fx=Math.cos(a)*2.2*s, fz=Math.sin(a)*2.2*s;
      mb.tri(tx,ty,tz, tx+fx*0.55,ty+0.4*s,tz+fz*0.55-0.25*s, tx+fx,ty-0.45*s,tz+fz, 0.24,0.47,0.22);
      mb.tri(tx,ty,tz, tx+fx,ty-0.45*s,tz+fz, tx+fx*0.55,ty+0.4*s,tz+fz*0.55+0.25*s, 0.20,0.41,0.18);
    }
  }
}

const _terrH=new Float32Array((CHUNK_CELLS+1)*(CHUNK_CELLS+1));
function _addTerrTri(mb,x1,y1,z1,x2,y2,z2,x3,y3,z3,B,jit){
  const ux=x2-x1,uy=y2-y1,uz=z2-z1, vx=x3-x1,vy=y3-y1,vz=z3-z1;
  let nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
  const l=Math.hypot(nx,ny,nz)||1; nx/=l; ny/=l; nz/=l;
  terrainColorInto(_tc,(y1+y2+y3)*(1/3),1-Math.abs(ny),B,jit);
  mb.tri(x1,y1,z1,x2,y2,z2,x3,y3,z3,_tc[0],_tc[1],_tc[2],nx,ny,nz);
}

function buildTerrainChunk(cx,cz){
  const B=BIOMES[S.biomeIdx];
  const x0=cx*CHUNK_SZ, z0=cz*CHUNK_SZ, N=CHUNK_CELLS, row=N+1;
  for(let i=0;i<=N;i++){
    const wx=x0+i*CELL_SZ, base=i*row;
    for(let j=0;j<=N;j++)_terrH[base+j]=blendedTerrainH(wx,z0+j*CELL_SZ);
  }
  const mb=new MeshBuf(N*N*6+360);
  const hash=((cx*73856093)^(cz*19349663)^(S.seed*83492791))>>>0;
  const rng=mulberry32(hash||1);

  for(let i=0;i<N;i++){
    const ax=x0+i*CELL_SZ, bx=ax+CELL_SZ, i0=i*row, i1=(i+1)*row;
    for(let j=0;j<N;j++){
      const az=z0+j*CELL_SZ, dz=az+CELL_SZ;
      const ay=_terrH[i0+j], by=_terrH[i1+j], cyp=_terrH[i1+j+1], dy=_terrH[i0+j+1];
      if((i+j)&1){
        _addTerrTri(mb,ax,ay,az,ax,dy,dz,bx,by,az,B,rng());
        _addTerrTri(mb,bx,by,az,ax,dy,dz,bx,cyp,dz,B,rng());
      }else{
        _addTerrTri(mb,ax,ay,az,ax,dy,dz,bx,cyp,dz,B,rng());
        _addTerrTri(mb,ax,ay,az,bx,cyp,dz,bx,by,az,B,rng());
      }
    }
  }

  const obs=[];
  const propCount=Math.floor((S.qual===0?8:S.qual===1?14:20)*B.density);
  for(let p=0;p<propCount;p++){
    const px=x0+rng()*CHUNK_SZ, pz=z0+rng()*CHUNK_SZ;
    const pr=projectToRoad(px,pz);
    if(pr.dist<15.0)continue;
    const py=blendedTerrainH(px,pz,pr);
    if(B.water && py<B.waterY+0.8)continue;
    if(rng()<0.22){
      const bs=0.8+rng()*1.4;
      mb.foliage(px,py+bs*0.28,pz,bs*1.1,bs*0.65,bs*0.95,B.rock[0],B.rock[1],B.rock[2],rng);
      obs.push({x:px,z:pz,r:bs*0.85});
    }else{
      addTreeProp(mb,px,py-0.25,pz,B.tree,rng);
      obs.push({x:px,z:pz,r:B.tree===1?0.55:0.7});
    }
  }
  const res=mb.upload();
  return res?{vbo:res.vbo,count:res.count,obs}:null;
}

function _roadStrip(mb,a,b,l0,l1,y0,y1,c,shade){
  const bl0=clamp(l0,-ROAD_HW,ROAD_HW), bl1=clamp(l1,-ROAD_HW,ROAD_HW);
  mb.quad(
    a.x+a.nx*l0, a.y+a.bank*bl0+y0, a.z+a.nz*l0,
    b.x+b.nx*l0, b.y+b.bank*bl0+y0, b.z+b.nz*l0,
    b.x+b.nx*l1, b.y+b.bank*bl1+y1, b.z+b.nz*l1,
    a.x+a.nx*l1, a.y+a.bank*bl1+y1, a.z+a.nz*l1,
    c[0]*shade, c[1]*shade, c[2]*shade
  );
}
const _SHARP_COL=[0.96,0.74,0.22];

function buildRoadChunk(rcIdx){
  const B=BIOMES[S.biomeIdx];
  const kStart=rcIdx*ROAD_CHUNK_SEGS, kEnd=kStart+ROAD_CHUNK_SEGS;
  const mb=new MeshBuf(ROAD_CHUNK_SEGS*64);
  const pt=(nd,lat,yOff)=>[nd.x+nd.nx*lat, nd.y+nd.bank*clamp(lat,-ROAD_HW,ROAD_HW)+yOff, nd.z+nd.nz*lat];

  for(let k=kStart;k<kEnd;k++){
    const a=getNode(k), b=getNode(k+1);
    const dash=((Math.abs(k)%6)<3);
    const midCol=dash?B.mid:B.road;
    const sharp=Math.abs(a.curv)>0.016;
    const edgeCol=sharp?_SHARP_COL:B.line; // Yellow alert edge stripes on sharp corners!
    const shade=(k&1)?1.0:0.97;
    _roadStrip(mb,a,b,-SHLD_HW,-ROAD_HW,-0.18,0.0,B.shld,shade);
    _roadStrip(mb,a,b,-ROAD_HW,-4.22,0.025,0.025,edgeCol,shade);
    _roadStrip(mb,a,b,-4.22,-0.14,0.0,0.0,B.road,shade);
    _roadStrip(mb,a,b,-0.14, 0.14,0.024,0.024,midCol,shade);
    _roadStrip(mb,a,b, 0.14, 4.22,0.0,0.0,B.road,shade);
    _roadStrip(mb,a,b, 4.22,ROAD_HW,0.025,0.025,edgeCol,shade);
    _roadStrip(mb,a,b, ROAD_HW,SHLD_HW,0.0,-0.18,B.shld,shade);

    // Raised Speed Bumpers on Zone 3 approaches
    if(a.hasBumper){
      const b0=pt(a,-4.2,0.025), b1=pt(a,4.2,0.025);
      const my=(b0[1]+b1[1])*0.5 + 0.15;
      for(let s=-3;s<=3;s++){
        const pL=pt(a,s*1.1-0.5,0.025), pR=pt(a,s*1.1+0.5,0.025);
        const col=(s&1)?[0.96,0.76,0.16]:[0.14,0.15,0.18];
        mb.quad(pL[0],pL[1],pL[2], pR[0],pR[1],pR[2], pR[0]+a.tx*0.9,my,pR[2]+a.tz*0.9, pL[0]+a.tx*0.9,my,pL[2]+a.tz*0.9, ...col);
        mb.quad(pL[0]+a.tx*0.9,my,pL[2]+a.tz*0.9, pR[0]+a.tx*0.9,my,pR[2]+a.tz*0.9, pR[0]+a.tx*1.8,pR[1],pR[2]+a.tz*1.8, pL[0]+a.tx*1.8,pL[1],pL[2]+a.tz*1.8, ...col);
      }
    }

    if(a.isBridge||b.isBridge){
      const pL0=pt(a,-SHLD_HW,-0.18), pL1=pt(b,-SHLD_HW,-0.18);
      const pR0=pt(a, SHLD_HW,-0.18), pR1=pt(b, SHLD_HW,-0.18);
      mb.quad(pL0[0],pL0[1],pL0[2], pL1[0],pL1[1],pL1[2], pL1[0],pL1[1]-1.2,pL1[2], pL0[0],pL0[1]-1.2,pL0[2], 0.44,0.45,0.48);
      mb.quad(pR1[0],pR1[1],pR1[2], pR0[0],pR0[1],pR0[2], pR0[0],pR0[1]-1.2,pR0[2], pR1[0],pR1[1]-1.2,pR1[2], 0.44,0.45,0.48);
      mb.quad(pL0[0],pL0[1]-1.2,pL0[2], pL1[0],pL1[1]-1.2,pL1[2], pR1[0],pR1[1]-1.2,pR1[2], pR0[0],pR0[1]-1.2,pR0[2], 0.36,0.37,0.40);
      for(const side of [-1,1]){
        const gl=side*4.85, ga=pt(a,gl,0.65), gb=pt(b,gl,0.65);
        mb.quad(ga[0],ga[1]-0.24,ga[2], gb[0],gb[1]-0.24,gb[2], gb[0],gb[1],gb[2], ga[0],ga[1],ga[2], 0.78,0.80,0.84);
        if((k&1)===0){const post=pt(a,gl,0.35);mb.box(post[0],post[1],post[2],0.16,0.9,0.16,0.52,0.54,0.58);}
      }
      if(((k%6)+6)%6===0){
        const ph=Math.max(4,a.y-a.rawH+2.0);
        for(const pxOff of [-3.4,3.4]){const pc=pt(a,pxOff,-ph*0.5-0.8);mb.box(pc[0],pc[1],pc[2],0.95,ph,0.95,0.48,0.49,0.52);}
      }
    }else{
      const eL0=pt(a,-SHLD_HW,-0.18), eL1=pt(b,-SHLD_HW,-0.18);
      const eR0=pt(a, SHLD_HW,-0.18), eR1=pt(b, SHLD_HW,-0.18);
      const oL0=[a.x-a.nx*14.5, Math.min(a.y-2.3,rawTerrainH(a.x-a.nx*14.5,a.z-a.nz*14.5)-1.1), a.z-a.nz*14.5];
      const oL1=[b.x-b.nx*14.5, Math.min(b.y-2.3,rawTerrainH(b.x-b.nx*14.5,b.z-b.nz*14.5)-1.1), b.z-b.nz*14.5];
      const oR0=[a.x+a.nx*14.5, Math.min(a.y-2.3,rawTerrainH(a.x+a.nx*14.5,a.z+a.nz*14.5)-1.1), a.z+a.nz*14.5];
      const oR1=[b.x+b.nx*14.5, Math.min(b.y-2.3,rawTerrainH(b.x+b.nx*14.5,b.z+b.nz*14.5)-1.1), b.z+b.nz*14.5];
      mb.quad(...oL0,...oL1,...eL1,...eL0,B.shld[0]*0.82,B.shld[1]*0.82,B.shld[2]*0.82);
      mb.quad(...eR0,...eR1,...oR1,...oR0,B.shld[0]*0.82,B.shld[1]*0.82,B.shld[2]*0.82);

      // Solid 3D double-sided curve warning chevron signboards (non-overlapping layers -> zero z-fighting)
      if(sharp && ((k%4)+4)%4===0){
        const outSide=-Math.sign(a.curv);
        const cp=pt(a,outSide*5.65,0);
        mb.taperCyl(cp[0],cp[1]-0.85,cp[2],0.06,0.05,2.05,5,0.48,0.50,0.54);
        const sx0=cp[0], sy0=cp[1]+1.48, sz0=cp[2];
        const sg=(u,v,w)=>[sx0+a.nx*u+a.tx*w, sy0+v, sz0+a.nz*u+a.tz*w];
        const sBox=(u0,u1,v0,v1,w0,w1,r,g,b)=>{
          const p=[sg(u0,v0,w0),sg(u1,v0,w0),sg(u1,v1,w0),sg(u0,v1,w0),
                   sg(u0,v0,w1),sg(u1,v0,w1),sg(u1,v1,w1),sg(u0,v1,w1)];
          mb.quad(...p[0],...p[1],...p[2],...p[3],r,g,b);
          mb.quad(...p[5],...p[4],...p[7],...p[6],r*0.92,g*0.92,b*0.92);
          mb.quad(...p[4],...p[0],...p[3],...p[7],r*0.86,g*0.86,b*0.86);
          mb.quad(...p[1],...p[5],...p[6],...p[2],r*0.86,g*0.86,b*0.86);
          mb.quad(...p[3],...p[2],...p[6],...p[7],r*1.04,g*1.04,b*1.04);
          mb.quad(...p[4],...p[5],...p[1],...p[0],r*0.76,g*0.76,b*0.76);
        };
        sBox(-0.54,0.54,-0.37,0.37,-0.03, 0.03,0.12,0.13,0.16);
        sBox(-0.46,0.46,-0.30,0.30,-0.08,-0.03,0.98,0.80,0.14);
        sBox(-0.46,0.46,-0.30,0.30, 0.03, 0.08,0.98,0.80,0.14);
        const sgn=Math.sign(a.curv);
        const chvFace=(wF,wB)=>{
          const arm=(uA,vA,uB,vB,uC,vC,uD,vD)=>{
            const F=[sg(uA,vA,wF),sg(uB,vB,wF),sg(uC,vC,wF),sg(uD,vD,wF)];
            const B=[sg(uA,vA,wB),sg(uB,vB,wB),sg(uC,vC,wB),sg(uD,vD,wB)];
            mb.quad(...F[0],...F[1],...F[2],...F[3],0.09,0.10,0.12);
            for(let e=0;e<4;e++){const ne=(e+1)&3;mb.quad(...B[e],...B[ne],...F[ne],...F[e],0.07,0.08,0.10);}
          };
          arm(-sgn*0.28, 0.22, -sgn*0.10, 0.22,  sgn*0.22, 0.0,   sgn*0.04, 0.0);
          arm( sgn*0.04, 0.0,   sgn*0.22, 0.0,  -sgn*0.10,-0.22, -sgn*0.28,-0.22);
        };
        chvFace(-0.13,-0.08);
        chvFace( 0.13, 0.08);
      }else if(((k%8)+8)%8===0){
        for(const side of [-1,1]){
          const bp=pt(a,side*5.25,0.35);
          mb.taperCyl(bp[0],bp[1]-0.42,bp[2],0.06,0.05,0.85,5,0.88,0.88,0.90);
          const tip=S.biomeIdx===4?[1.0,0.58,0.15]:[0.95,0.35,0.18];
          mb.taperCyl(bp[0],bp[1]+0.32,bp[2],0.065,0.065,0.14,5,...tip);
        }
      }
    }
  }
  return mb.upload();
}

function buildCloudChunk(cx,cz){
  const hash=((cx*49979687)^(cz*67867967)^(S.seed*15485863))>>>0;
  const rng=mulberry32(hash||7);
  if(rng()<0.28)return null;
  const mb=new MeshBuf(260);
  const count=1+((rng()*2)|0);
  const baseCol=S.biomeIdx===4?[0.16,0.19,0.30]:S.biomeIdx===1||S.biomeIdx===3?[0.98,0.86,0.78]:[0.97,0.98,1.0];
  const W=WEATHERS[S.weatherIdx];
  const cCol=baseCol.map(c=>lerp(c,0.48,W.cloudTint));
  for(let i=0;i<count;i++){
    const bx=(cx+rng())*CHUNK_SZ, bz=(cz+rng())*CHUNK_SZ, by=145+rng()*50;
    const puffs=2+((rng()*2)|0);
    for(let p=0;p<puffs;p++)mb.foliage(bx+(rng()-0.5)*34,by+(rng()-0.5)*5,bz+(rng()-0.5)*26, 16+rng()*18, 5+rng()*5, 13+rng()*14, cCol[0],cCol[1],cCol[2], rng);
  }
  return mb.upload();
}

