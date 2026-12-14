/* ==================== World, Road-First Spine & Unified getGroundHeight ==================== */
const DS=4.0;
const CHUNK_CELLS=20;
const CELL_SZ=8.0;
const CHUNK_SZ=CHUNK_CELLS*CELL_SZ;
const ROAD_CHUNK_SEGS=24;

let posSpine=[], negSpine=[];
let posFinalK=-1, negFinalK=0;
let terrainChunks=new Map(), roadChunks=new Map(), cloudChunks=new Map();

function zoneType(s){
  const n=S.noise, zl=S.trk?S.trk.zoneLen:500;
  const sw=s + (n?n.noise(s*0.0009,S.phases[1])*220:0);
  const z=Math.floor(sw/zl);
  const h=Math.abs(Math.sin(z*12.9898+S.seed*78.233)*43758.5453)%1;
  if(h<0.28)return 0;
  if(h<0.58)return 1; // sweeping hairpins & S-corners
  if(h<0.82)return 2; // scenic hill climbs/descents
  return 3;           // fast sweepers
}

function rawTerrainH(x,z){
  const B=BIOMES[S.biomeIdx];
  const n=S.noise;
  const hm=S.trk?S.trk.hillAmpMul:1.0;
  const wx=x + n.noise(x*0.00055,z*0.00055)*240;
  const wz=z + n.noise(x*0.00055+19.3,z*0.00055-11.7)*240;
  const regionScale=(0.75 + 0.55*(n.noise(x*0.00042-7.1,z*0.00042+5.4)*0.85+0.5))*hm;
  const mf=B.macroFreq;
  // Normalize fbm output (~[-0.45,0.45]) up to ~[-1,1] so slopes & heights match B.amp cleanly
  const macro=n.fbm(wx*mf,wz*mf,3)*2.25;
  const detail=n.fbm(wx*(mf*3.1)+11.4,wz*(mf*3.1)-8.2,2)*2.25*B.detailAmt;
  if(B.shape==="flat"){
    const rim=Math.max(0, n.noise(wx*0.00045+4.2,wz*0.00045-6.1)*2.0-0.45);
    return (macro*0.55 + detail + rim*rim*1.8)*B.amp*regionScale + 4;
  }
  if(B.shape==="mesa"){
    const m=macro*1.65;
    const fl=Math.floor(m);
    const st=fl+smooth(0.24,0.76,m-fl);
    return (st*0.46+detail)*B.amp*regionScale + 6;
  }
  if(B.shape==="mountain"){
    const sabs=Math.sqrt(macro*macro+0.06);
    const ridge=Math.max(0,1.0-sabs*1.12);
    const massif=ridge*ridge*0.95 + macro*0.30;
    return (massif+detail)*B.amp*regionScale + 8;
  }
  if(B.shape==="hilly"){
    const swell=Math.max(0,macro+0.32);
    const broad=swell*swell*0.90 - 0.12 + n.fbm(wx*0.0024+7,wz*0.0024-4,2)*0.45;
    return (broad+detail)*B.amp*regionScale + 8;
  }
  if(B.shape==="coast"){
    const coastBias=Math.sin(wx*0.0009+S.phases[0])*14 + macro*B.amp*regionScale;
    const shore=n.fbm(wx*0.0028-9,wz*0.0028+11,2)*10;
    return coastBias+shore-2;
  }
  const valley=macro+0.20*(macro*macro-0.2);
  return (valley+detail)*B.amp*regionScale + 7;
}

function roadCurvature(s, angle){
  const B=BIOMES[S.biomeIdx], p=S.phases, n=S.noise, trk=S.trk;
  const fm=(trk?trk.freqMul:1.0)*B.curvFreq, zl=trk?trk.zoneLen:500;
  const sw=s*B.curvFreq + (n?n.fbm(s*0.0011,p[4],2)*220:0);
  const zt=zoneType(s);
  const localPos=(((sw%zl)+zl)%zl)/zl;
  const zBlend=Math.sin(localPos*Math.PI);
  const nCurv=n?(n.fbm(s*0.0020*fm,p[0],3)*0.022 + n.noise(s*0.0058*fm,p[2])*0.011):0;
  const cScale=(B.curvMax/0.020)*(trk?trk.curvMul:1.0);
  let c=(nCurv + 0.0052*Math.sin(sw*0.0051+p[1]) + 0.0034*Math.cos(sw*0.0129+p[3]))*cScale;
  if(zt===1){
    // Sharp hairpins & technical S-turn zones
    c += zBlend*B.hairpinAmt*cScale*(0.018*Math.sin(sw*0.022+p[1]) + 0.009*Math.cos(sw*0.036+p[2]));
  }else if(zt===2){
    c += zBlend*B.hairpinAmt*cScale*(0.011*Math.sin(sw*0.018+p[0]));
  }else if(zt===3){
    c *= 0.45;
  }
  if(B.hairpinAmt<=0.01){
    const dead=B.curvMax*0.28;
    c=(Math.abs(c)<=dead)?0:(c-Math.sign(c)*dead)/0.72;
  }
  if(Math.abs(angle)>1.04){
    const excess=Math.abs(angle)-1.04;
    c-=Math.sign(angle)*excess*0.055;
  }
  return clamp(c,-B.curvMax,B.curvMax);
}

function roadWantGrade(s, curY, dir){
  const B=BIOMES[S.biomeIdx], n=S.noise, trk=S.trk;
  if(B.shape==="flat"){
    const fw=(n?n.fbm(s*0.0008,S.phases[2],2)*2.0:0)*0.4+Math.sin(s*0.0014+S.phases[3])*0.4;
    return B.gradeMax*Math.tanh(fw - 0.04*(curY-6.0)*dir);
  }
  const gm=(trk?trk.gradeMul:0.85)*1.25, fm=(trk?trk.freqMul:1.0)*B.gradeFreq;
  const eo=(trk?trk.elevOff:6.0)*clamp(B.amp/40,0.4,1.3);
  const minRoadY=(B.waterY!==null)?(B.waterY+5.4):2.0;
  const elevSpan=Math.max(24.0, B.amp*1.15);
  const baseCenter=((B.waterY!==null)?(B.waterY+16.0):(6.0+B.amp*0.35))+eo;
  const maxRoadY=baseCenter+elevSpan;
  const zt=zoneType(s), zl=trk?trk.zoneLen:500;
  const sw=s*B.gradeFreq + (n?n.fbm(s*0.0011,S.phases[1],2)*180:0);
  const lp=(((sw%zl)+zl)%zl)/zl;
  const zb=Math.sin(lp*Math.PI);
  const w1=n?n.fbm(s*0.0011*fm,S.phases[2],3)*2.25:0;
  const w2=Math.sin(s*0.0026*fm+S.phases[3])*0.95 + Math.cos(s*0.0052*fm+S.phases[0])*0.45;
  let rawWave=(w1*1.45+w2)*gm;
  if(zt===2){
    const climbSign=(Math.sin(Math.floor(sw/zl)*7.31+S.phases[4])>=0)?1:-1;
    rawWave += zb*climbSign*dir*1.45*gm;
  }else if(zt===1){
    rawWave += zb*Math.sin(sw*0.004+S.phases[0])*0.85*gm;
  }
  const floorBand=minRoadY+Math.min(10.0,elevSpan*0.25);
  const ceilBand=maxRoadY-Math.min(10.0,elevSpan*0.25);
  const lowPush=(curY<floorBand)?((floorBand-curY)*0.50*dir):0;
  const highPush=(curY>ceilBand)?((curY-ceilBand)*0.38*dir):0;
  const centerPull=-0.005*(curY-baseCenter)*dir;
  let wg=B.gradeMax*Math.tanh(rawWave+lowPush-highPush+centerPull);
  if(curY<minRoadY+4.5){
    const urg=clamp((minRoadY+4.5-curY)/3.5,0,1);
    wg=lerp(wg, B.gradeMax*dir, urg);
  }
  return wg;
}

function makeNode(k,x,z,angle,curv,y,grade){
  return{k,s:k*DS,x,z,angle,curv,y,grade,bank:clamp(-curv*10.0,-0.12,0.12),tx:Math.sin(angle),tz:Math.cos(angle),nx:Math.cos(angle),nz:-Math.sin(angle),isBridge:false,hasBumper:false,yReady:true};
}

function ensureSpineRange(minK,maxK){
  const B=BIOMES[S.biomeIdx], eo=(S.trk?S.trk.elevOff:6.0)*clamp(B.amp/45,0.22,1.25);
  const minRoadY=(B.waterY!==null)?(B.waterY+5.4):2.0;
  const baseCenter=((B.waterY!==null)?(B.waterY+16.0):(6.0+B.amp*0.35))+eo;
  const gLim=Math.min(B.gradeMax,0.095);
  const maxDGrade=0.0045; // smooth crest/sag transitions, zero kinks

  if(posSpine.length===0){
    const y0=Math.max(minRoadY+6.0,baseCenter);
    const n0=makeNode(0,0,0,0,roadCurvature(0,0),y0,0);
    posSpine.push(n0);
    negSpine[0]=n0;
    posFinalK=0; negFinalK=0;
  }
  while(posSpine.length-1 < maxK + 28){
    const prev=posSpine[posSpine.length-1];
    const nk=prev.k+1;
    const c=roadCurvature(prev.s+DS*0.5, prev.angle);
    const mid=prev.angle+c*DS*0.5;
    const nx=prev.x+Math.sin(mid)*DS;
    const nz=prev.z+Math.cos(mid)*DS;
    const na=clamp(prev.angle+c*DS,-1.25,1.25);
    let g=clamp(roadWantGrade(nk*DS, prev.y, 1), prev.grade-maxDGrade, prev.grade+maxDGrade);
    g=clamp(g,-gLim,gLim);
    let ny=prev.y+g*DS;
    if(ny<minRoadY){ny=minRoadY;g=Math.max(0,g);}
    posSpine.push(makeNode(nk,nx,nz,na,c,ny,g));
    posFinalK=nk;
  }
  while(negSpine.length-1 < (-minK) + 28){
    const prev=negSpine[negSpine.length-1];
    const nk=prev.k-1;
    const c=roadCurvature(prev.s-DS*0.5, prev.angle);
    const mid=prev.angle-c*DS*0.5;
    const nx=prev.x-Math.sin(mid)*DS;
    const nz=prev.z-Math.cos(mid)*DS;
    const na=clamp(prev.angle-c*DS,-1.25,1.25);
    let g=clamp(roadWantGrade(nk*DS, prev.y, -1), prev.grade-maxDGrade, prev.grade+maxDGrade);
    g=clamp(g,-gLim,gLim);
    let ny=prev.y-g*DS;
    if(ny<minRoadY){ny=minRoadY;g=Math.min(0,g);}
    negSpine.push(makeNode(nk,nx,nz,na,c,ny,g));
    negFinalK=nk;
  }
}

function getNode(k){
  if(k>=0){if(k>=posSpine.length-12)ensureSpineRange(0,k+64);return posSpine[k];}
  const ak=-k;
  if(ak>=negSpine.length-12)ensureSpineRange(k-64,0);
  return negSpine[ak];
}

function findNearestNode(wx,wz){
  // Fully stateless nearest-node search (never depends on player position!)
  let pLast=posSpine[posSpine.length-1];
  while(pLast.z<wz+450){ensureSpineRange(0,pLast.k+120);pLast=posSpine[posSpine.length-1];}
  let nLast=negSpine[negSpine.length-1];
  while(nLast.z>wz-450){ensureSpineRange(nLast.k-120,0);nLast=negSpine[negSpine.length-1];}
  const minBound=-(negSpine.length-12), maxBound=posSpine.length-12;
  let l=minBound, h=maxBound;
  while(l<h){
    const mid=(l+h)>>1;
    const nd=mid>=0?posSpine[mid]:negSpine[-mid];
    if(nd.z<wz)l=mid+1; else h=mid;
  }
  const lo=l;
  let bestK=lo, nd0=getNode(lo);
  let bestD2=(wx-nd0.x)*(wx-nd0.x)+(wz-nd0.z)*(wz-nd0.z);
  for(let k=lo+1;k<=Math.min(maxBound,lo+120);k++){
    const nd=getNode(k), dz=nd.z-wz;
    if(dz*dz>=bestD2)break;
    const dx=wx-nd.x, d2=dx*dx+dz*dz;
    if(d2<bestD2){bestD2=d2;bestK=k;}
  }
  for(let k=lo-1;k>=Math.max(minBound,lo-120);k--){
    const nd=getNode(k), dz=wz-nd.z;
    if(dz*dz>=bestD2)break;
    const dx=wx-nd.x, d2=dx*dx+dz*dz;
    if(d2<bestD2){bestD2=d2;bestK=k;}
  }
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
  return{s:lerp(a.s,b.s,t),k:a.k,rx,ry,rz,tx:ftx,tz:ftz,nx:fnx,nz:fnz,signedLat:dx*fnx+dz*fnz,dist:Math.hypot(dx,dz),bank:lerp(a.bank,b.bank,t),isBridge:false,curv:lerp(a.curv,b.curv,t),bump:0};
}

/* ==================== SINGLE Ground Height Source for Road, Terrain, Physics & Peer ==================== */
function getSurfaceInfo(wx,wz){
  const B=BIOMES[S.biomeIdx];
  const rhw=B.roadHW, shw=rhw+1.7, flatR=shw+12.0, blendR=B.blendW;
  const p=projectToRoad(wx,wz);
  const ad=Math.abs(p.signedLat);
  const roadY=p.ry+p.bank*clamp(p.signedLat,-rhw,rhw);
  const shldDrop=(ad>rhw)?clamp((ad-rhw)/(shw-rhw),0,1)*0.16:0;
  const corrY=roadY-shldDrop;
  if(ad<=shw){
    return{y:corrY,onRoad:ad<=rhw+0.25,onShld:true,isBridge:false,p};
  }
  const flatY=corrY-0.12*smooth(shw,flatR,ad);
  if(ad<=flatR){
    return{y:flatY,onRoad:false,onShld:false,isBridge:false,p};
  }
  const raw=rawTerrainH(wx,wz);
  const distOut=ad-flatR;
  const maxEnv=Math.max(0.5,distOut*B.slopeEnv);
  const diff=raw-flatY;
  const cappedDiff=maxEnv*Math.tanh(diff/maxEnv);
  const tOut=smooth(flatR,blendR,ad);
  return{y:flatY+cappedDiff*tOut,onRoad:false,onShld:false,isBridge:false,p};
}
function getGroundHeight(wx,wz){return getSurfaceInfo(wx,wz).y;}
function sampleSurface(wx,wz){return getSurfaceInfo(wx,wz);}

/* ==================== Chunk Builders (Smooth Vertex Normals & Continuous Slopes) ==================== */
const _tc=new Float32Array(3);
function terrainColorInto(out,y,grade,wx,wz,B){
  const n=S.noise;
  const patch=n?(n.fbm(wx*0.011+3.7,wz*0.011-5.1,2)*0.036):0;
  const rockT=smooth(B.cliffSlope, B.cliffSlope+0.16, grade);
  let r,g,b;
  if(B.shape==="mountain"){
    const elev=smooth(4,34,y);
    r=lerp(B.g1[0],B.g2[0],elev); g=lerp(B.g1[1],B.g2[1],elev); b=lerp(B.g1[2],B.g2[2],elev);
    r=lerp(r,B.rock[0],rockT); g=lerp(g,B.rock[1],rockT); b=lerp(b,B.rock[2],rockT);
    if(B.snowY!==null && B.peak){
      const snowT=smooth(B.snowY-8,B.snowY+14,y)*(1.0-smooth(B.cliffSlope-0.06,B.cliffSlope+0.18,grade));
      r=lerp(r,B.peak[0],snowT); g=lerp(g,B.peak[1],snowT); b=lerp(b,B.peak[2],snowT);
    }
  }else if(B.shape==="mesa"){
    const band=Math.sin(y*0.26)*0.5+0.5;
    r=lerp(B.g1[0],B.g2[0],band); g=lerp(B.g1[1],B.g2[1],band); b=lerp(B.g1[2],B.g2[2],band);
    r=lerp(r,B.rock[0],rockT); g=lerp(g,B.rock[1],rockT); b=lerp(b,B.rock[2],rockT);
  }else if(B.shape==="coast" && B.waterY!==null){
    const grassT=smooth(B.waterY+1.4,B.waterY+5.5,y);
    r=lerp(B.g2[0],B.g1[0],grassT); g=lerp(B.g2[1],B.g1[1],grassT); b=lerp(B.g2[2],B.g1[2],grassT);
    r=lerp(r,B.rock[0],rockT); g=lerp(g,B.rock[1],rockT); b=lerp(b,B.rock[2],rockT);
  }else if(B.shape==="flat"){
    const crust=clamp(patch*4.5+0.5,0,1);
    r=lerp(B.g1[0],B.g2[0],crust); g=lerp(B.g1[1],B.g2[1],crust); b=lerp(B.g1[2],B.g2[2],crust);
    r=lerp(r,B.rock[0],rockT); g=lerp(g,B.rock[1],rockT); b=lerp(b,B.rock[2],rockT);
  }else{
    const t=smooth(-4,38,y);
    r=lerp(B.g1[0],B.g2[0],t); g=lerp(B.g1[1],B.g2[1],t); b=lerp(B.g1[2],B.g2[2],t);
    r=lerp(r,B.rock[0],rockT); g=lerp(g,B.rock[1],rockT); b=lerp(b,B.rock[2],rockT);
  }
  out[0]=clamp(r+patch,0,1); out[1]=clamp(g+patch,0,1); out[2]=clamp(b+patch,0,1);
  return out;
}

function addTreeProp(mb,x,y,z,B,rng){
  const s=0.85+rng()*0.65, night=!!B.night, snowTrees=!!B.snowTrees, type=B.tree;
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
    mb.cone(x,y+4.0*s,z,0.88*s,1.9*s,7,snowTrees?0.86:0.18,snowTrees?0.91:0.32,snowTrees?0.96:0.24,rng);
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
  }else if(type==="rock"){
    const h=0.8+rng()*1.4, rc=B.rock;
    mb.foliage(x,y+h*0.45,z, 1.3*s,h*0.75,1.1*s, rc[0],rc[1],rc[2], rng);
    if(rng()>0.45)mb.foliage(x+0.8*s,y+h*0.25,z-0.5*s, 0.75*s,h*0.42,0.70*s, B.g2[0]*0.9,B.g2[1]*0.9,B.g2[2]*0.9, rng);
  }
}

const _TC_G=CHUNK_CELLS+3, _TC_V=CHUNK_CELLS+1;
const _terrH=new Float32Array(_TC_G*_TC_G);
const _terrAd=new Float32Array(_TC_G*_TC_G);
const _tvx=new Float32Array(_TC_V*_TC_V), _tvy=new Float32Array(_TC_V*_TC_V), _tvz=new Float32Array(_TC_V*_TC_V);
const _tnx=new Float32Array(_TC_V*_TC_V), _tny=new Float32Array(_TC_V*_TC_V), _tnz=new Float32Array(_TC_V*_TC_V);
const _tcr=new Float32Array(_TC_V*_TC_V), _tcg=new Float32Array(_TC_V*_TC_V), _tcb=new Float32Array(_TC_V*_TC_V);
function _emitSmoothTri(mb,ia,ib,ic){
  mb.smoothTri(
    _tvx[ia],_tvy[ia],_tvz[ia],_tnx[ia],_tny[ia],_tnz[ia],_tcr[ia],_tcg[ia],_tcb[ia],
    _tvx[ib],_tvy[ib],_tvz[ib],_tnx[ib],_tny[ib],_tnz[ib],_tcr[ib],_tcg[ib],_tcb[ib],
    _tvx[ic],_tvy[ic],_tvz[ic],_tnx[ic],_tny[ic],_tnz[ic],_tcr[ic],_tcg[ic],_tcb[ic]
  );
}

function buildTerrainChunk(cx,cz){
  const B=BIOMES[S.biomeIdx], shw=B.roadHW+1.7;
  const x0=cx*CHUNK_SZ, z0=cz*CHUNK_SZ, N=CHUNK_CELLS;
  for(let i=-1;i<=N+1;i++){
    const wx=x0+i*CELL_SZ, base=(i+1)*_TC_G;
    for(let j=-1;j<=N+1;j++){
      const si=getSurfaceInfo(wx,z0+j*CELL_SZ), hi=base+(j+1);
      _terrH[hi]=si.y;
      _terrAd[hi]=Math.abs(si.p.signedLat);
    }
  }
  const invSpan=1.0/(2.0*CELL_SZ);
  for(let i=0;i<=N;i++){
    const wx=x0+i*CELL_SZ, hb=(i+1)*_TC_G, vb=i*_TC_V;
    for(let j=0;j<=N;j++){
      const wz=z0+j*CELL_SZ, hi=hb+(j+1), vi=vb+j;
      const wy=_terrH[hi];
      const dhdx=(_terrH[hi+_TC_G]-_terrH[hi-_TC_G])*invSpan;
      const dhdz=(_terrH[hi+1]-_terrH[hi-1])*invSpan;
      let nx=-dhdx, ny=1.0, nz=-dhdz;
      const l=Math.hypot(nx,ny,nz)||1; nx/=l; ny/=l; nz/=l;
      const grade=Math.hypot(dhdx,dhdz);
      // Depress terrain mesh strictly underneath road corridor so 8m triangles never clip snow/sand onto asphalt
      const under=smooth(shw+2.5,shw-1.0,_terrAd[hi])*0.35;
      _tvx[vi]=wx; _tvy[vi]=wy-under; _tvz[vi]=wz;
      _tnx[vi]=nx; _tny[vi]=ny; _tnz[vi]=nz;
      terrainColorInto(_tc,wy,grade,wx,wz,B);
      _tcr[vi]=_tc[0]; _tcg[vi]=_tc[1]; _tcb[vi]=_tc[2];
    }
  }
  const mb=new MeshBuf(N*N*6+360);
  const hash=((cx*73856093)^(cz*19349663)^(S.seed*83492791))>>>0;
  const rng=mulberry32(hash||1);

  for(let i=0;i<N;i++){
    const i0=i*_TC_V, i1=(i+1)*_TC_V;
    for(let j=0;j<N;j++){
      const i00=i0+j, i01=i0+j+1, i10=i1+j, i11=i1+j+1;
      if((i+j)&1){
        _emitSmoothTri(mb,i00,i01,i10);
        _emitSmoothTri(mb,i10,i01,i11);
      }else{
        _emitSmoothTri(mb,i00,i01,i11);
        _emitSmoothTri(mb,i00,i11,i10);
      }
    }
  }

  const obs=[];
  const clearDist=shldHW()+10.0;
  const propCount=Math.floor((S.qual===0?8:S.qual===1?14:20)*B.density);
  for(let p=0;p<propCount;p++){
    const px=x0+rng()*CHUNK_SZ, pz=z0+rng()*CHUNK_SZ;
    const pr=projectToRoad(px,pz);
    if(pr.dist<clearDist)continue;
    const py=getGroundHeight(px,pz);
    if(B.waterY!==null && py<B.waterY+1.0)continue;
    if(rng()<0.22 || B.tree==="rock"){
      if(B.tree==="rock" && rng()<0.55){
        addTreeProp(mb,px,py-0.20,pz,B,rng);
        obs.push({x:px,z:pz,r:1.05});
      }else{
        const bs=0.8+rng()*1.4;
        mb.foliage(px,py+bs*0.28,pz,bs*1.1,bs*0.65,bs*0.95,B.rock[0],B.rock[1],B.rock[2],rng);
        obs.push({x:px,z:pz,r:bs*0.85});
      }
    }else{
      addTreeProp(mb,px,py-0.25,pz,B,rng);
      obs.push({x:px,z:pz,r:B.tree==="cactus"?0.55:0.7});
    }
  }
  const res=mb.upload();
  return res?{vbo:res.vbo,count:res.count,obs}:null;
}

function _roadStrip(mb,a,b,l0,l1,y0,y1,c,shade){
  const ax0=a.x+a.nx*l0, az0=a.z+a.nz*l0;
  const bx0=b.x+b.nx*l0, bz0=b.z+b.nz*l0;
  const bx1=b.x+b.nx*l1, bz1=b.z+b.nz*l1;
  const ax1=a.x+a.nx*l1, az1=a.z+a.nz*l1;
  mb.quad(
    ax0, getGroundHeight(ax0,az0)+y0, az0,
    bx0, getGroundHeight(bx0,bz0)+y0, bz0,
    bx1, getGroundHeight(bx1,bz1)+y1, bz1,
    ax1, getGroundHeight(ax1,az1)+y1, az1,
    c[0]*shade, c[1]*shade, c[2]*shade
  );
}
const _SHARP_COL=[0.96,0.74,0.22];

function buildRoadChunk(rcIdx){
  const B=BIOMES[S.biomeIdx], rhw=B.roadHW, shw=rhw+1.7, innerW=rhw-0.28;
  const kStart=rcIdx*ROAD_CHUNK_SEGS, kEnd=kStart+ROAD_CHUNK_SEGS;
  const mb=new MeshBuf(ROAD_CHUNK_SEGS*64);
  const pt=(nd,lat,yOff)=>{
    const wx=nd.x+nd.nx*lat, wz=nd.z+nd.nz*lat;
    return[wx, getGroundHeight(wx,wz)+yOff, wz];
  };

  for(let k=kStart;k<kEnd;k++){
    const a=getNode(k), b=getNode(k+1);
    const dash=((Math.abs(k)%6)<3);
    const midCol=dash?B.mid:B.road;
    const sharp=Math.abs(a.curv)>0.014;
    const edgeCol=sharp?_SHARP_COL:B.line;
    const shade=(k&1)?1.0:0.97;
    _roadStrip(mb,a,b,-shw-1.2,-shw,-0.22,0.02,B.shld,shade*0.92);
    _roadStrip(mb,a,b,-shw,-rhw,0.02,0.032,B.shld,shade);
    _roadStrip(mb,a,b,-rhw,-innerW,0.055,0.055,edgeCol,shade);
    _roadStrip(mb,a,b,-innerW,-0.14,0.038,0.038,B.road,shade);
    _roadStrip(mb,a,b,-0.14, 0.14,0.055,0.055,midCol,shade);
    _roadStrip(mb,a,b, 0.14, innerW,0.038,0.038,B.road,shade);
    _roadStrip(mb,a,b, innerW,rhw,0.055,0.055,edgeCol,shade);
    _roadStrip(mb,a,b, rhw,shw,0.032,0.02,B.shld,shade);
    _roadStrip(mb,a,b, shw,shw+1.2,0.02,-0.22,B.shld,shade*0.92);

    if(sharp && ((k%4)+4)%4===0){
      const outSide=-Math.sign(a.curv);
      const cp=pt(a,outSide*(rhw+1.15),0);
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
        const bp=pt(a,side*(rhw+0.75),0.35);
        mb.taperCyl(bp[0],bp[1]-0.42,bp[2],0.06,0.05,0.85,5,0.88,0.88,0.90);
        const tip=B.tipCol;
        mb.taperCyl(bp[0],bp[1]+0.32,bp[2],0.065,0.065,0.14,5,...tip);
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
  const baseCol=BIOMES[S.biomeIdx].cloudCol;
  const W=WEATHERS[S.weatherIdx];
  const cCol=baseCol.map(c=>lerp(c,0.48,W.cloudTint));
  for(let i=0;i<count;i++){
    const bx=(cx+rng())*CHUNK_SZ, bz=(cz+rng())*CHUNK_SZ, by=145+rng()*50;
    const puffs=2+((rng()*2)|0);
    for(let p=0;p<puffs;p++)mb.foliage(bx+(rng()-0.5)*34,by+(rng()-0.5)*5,bz+(rng()-0.5)*26, 16+rng()*18, 5+rng()*5, 13+rng()*14, cCol[0],cCol[1],cCol[2], rng);
  }
  return mb.upload();
}

