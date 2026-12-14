/* ==================== 3D Vehicle + Fully Sealed Driver Cockpit ==================== */
let carBodyMesh=null, carShadowMesh=null, carBrakeMesh=null, carHeadMesh=null, wheelMesh=null;
let carCabinMesh=null, carGlassMesh=null, steerWheelMesh=null;
let peerMeshes={shadow:null,body:null,brake:null,head:null,wheel:null,carIdx:-1,paintIdx:-1};
function delBuf(m){if(m&&m.vbo)gl.deleteBuffer(m.vbo);}

function makeCarMeshes(ci,pi){
  const def=CAR_DEFS[ci], paint=CAR_PAINTS[pi];
  const dk=[0.13,0.14,0.17], gls=[0.18,0.24,0.32], chr=[0.78,0.80,0.84];

  const shb=new MeshBuf(24);
  shb.box(0,0.03,0,def.wid*1.02,0.02,def.len*1.02,0.05,0.05,0.07);
  const shadow=shb.upload();

  const mb=new MeshBuf(512);
  if(ci===0){
    mb.box(0,0.48,0,1.76,0.46,4.2,...paint);
    mb.box(0,0.26,0,1.72,0.14,4.28,...dk);
    mb.box(0,0.88,-0.25,1.42,0.44,1.95,...paint);
    mb.box(0,0.86,-0.25,1.46,0.30,2.04,...gls);
    mb.box(0,0.68,1.08,1.64,0.18,1.55,...paint,-0.08);
    mb.box(0,0.74,-1.96,1.62,0.10,0.32,...dk);
  }else if(ci===1){
    mb.box(0,0.52,0,1.82,0.50,4.45,...paint);
    mb.box(0,0.28,0,1.78,0.14,4.52,...chr);
    mb.box(0,0.98,-0.40,1.58,0.52,2.75,...paint);
    mb.box(0,0.96,-0.40,1.62,0.34,2.82,...gls);
    mb.box(-0.55,1.28,-0.5,0.08,0.08,1.8,...chr);
    mb.box( 0.55,1.28,-0.5,0.08,0.08,1.8,...chr);
    mb.box(0,1.30,-0.5,1.2,0.05,1.4,0.55,0.40,0.24);
  }else if(ci===2){
    mb.box(0,0.60,-0.1,1.66,0.38,3.6,...paint);
    mb.box(0,0.44,1.1,1.30,0.32,1.2,...paint,-0.16);
    mb.box(0,0.96,-0.2,1.35,0.45,1.6,...dk);
    mb.box(0,1.16,-0.25,1.38,0.09,1.7,...chr);
    mb.box(0,0.64,-1.85,1.20,0.42,0.5,...dk);
  }else{
    mb.box(0,0.44,0,1.86,0.38,4.35,...paint);
    mb.box(0,0.24,0,1.88,0.12,4.42,...dk);
    mb.box(0,0.78,-0.15,1.48,0.36,2.30,...gls);
    mb.box(0,0.94,-0.25,1.34,0.14,1.75,...paint);
  }
  const body=mb.upload();

  const tb=new MeshBuf(64);
  if(ci===3) tb.box(0,0.56,-2.19,1.64,0.10,0.06,1.0,0.12,0.10);
  else{tb.box(-0.62,0.56,-def.len*0.5-0.01,0.38,0.12,0.06,1.0,0.12,0.10);tb.box(0.62,0.56,-def.len*0.5-0.01,0.38,0.12,0.06,1.0,0.12,0.10);}
  const brake=tb.upload();

  const hb=new MeshBuf(64);
  if(ci===3) hb.box(0,0.50,2.19,1.62,0.08,0.06,1.0,0.97,0.88);
  else{hb.box(-0.62,0.52,def.len*0.5+0.01,0.34,0.12,0.06,1.0,0.95,0.82);hb.box(0.62,0.52,def.len*0.5+0.01,0.34,0.12,0.06,1.0,0.95,0.82);}
  const head=hb.upload();

  const wb=new MeshBuf(192);
  const wRad=ci===2?0.42:0.34, wWid=ci===2?0.34:0.26;
  wb.cylX(0,0,0,wRad,wWid,10,0.12,0.13,0.15);
  wb.cylX(0,0,0,wRad*0.56,wWid+0.03,8,0.74,0.76,0.80);
  const wheel=wb.upload();
  return{shadow,body,brake,head,wheel,carIdx:ci,paintIdx:pi};
}
function ensurePeerMeshes(ci,pi){
  const c=((ci|0)%CAR_DEFS.length+CAR_DEFS.length)%CAR_DEFS.length;
  const p=((pi|0)%CAR_PAINTS.length+CAR_PAINTS.length)%CAR_PAINTS.length;
  if(peerMeshes.carIdx===c && peerMeshes.paintIdx===p && peerMeshes.body)return;
  [peerMeshes.shadow,peerMeshes.body,peerMeshes.brake,peerMeshes.head,peerMeshes.wheel].forEach(delBuf);
  peerMeshes=makeCarMeshes(c,p);
}

function buildVehicleMeshes(){
  [carBodyMesh,carShadowMesh,carBrakeMesh,carHeadMesh,wheelMesh,carCabinMesh,carGlassMesh,steerWheelMesh].forEach(delBuf);
  const vCar=(isPassenger()&&peer.active)?peer.carIdx:S.carIdx;
  const vPaint=(isPassenger()&&peer.active)?peer.paintIdx:S.paintIdx;
  const loc=makeCarMeshes(vCar,vPaint);
  carShadowMesh=loc.shadow; carBodyMesh=loc.body; carBrakeMesh=loc.brake; carHeadMesh=loc.head; wheelMesh=loc.wheel;
  const def=CAR_DEFS[vCar], paint=CAR_PAINTS[vPaint];
  const dk=[0.13,0.14,0.17], chr=[0.78,0.80,0.84], dash=[0.16,0.17,0.20];
  const sx=driverSeatX();

  // Fully Sealed First-Person Cabin Shell (zero gaps at high FOV!)
  const cb=new MeshBuf(768);
  // Front hood + side fenders + visible front bumper nose
  cb.box(0,0.69,1.56,def.wid*0.92,0.14,1.66,...paint,-0.05);
  cb.box(0,0.76,1.52,0.14,0.03,1.48,paint[0]*0.86,paint[1]*0.86,paint[2]*0.86,-0.05);
  cb.box(0,0.54,2.36,def.wid*0.90,0.18,0.22,...dk); // front bumper visible lip
  cb.box(-0.78,0.68,1.52,0.20,0.18,1.60,...paint,-0.04);
  cb.box( 0.78,0.68,1.52,0.20,0.18,1.60,...paint,-0.04);

  // Full sealed lower cabin shell (floor, firewall, side doors, rear bulkhead)
  cb.box(0,0.26,0.14,1.66,0.08,1.60,...dk);          // floor pan
  cb.box(0,0.52,0.88,1.66,0.56,0.14,...dash);        // front footwell firewall
  cb.box(0,0.80,-0.62,1.66,1.16,0.12,...dk);         // rear cabin wall
  cb.box(-0.80,0.50,0.14,0.10,0.54,1.56,...dash);    // left inner door panel
  cb.box( 0.80,0.50,0.14,0.10,0.54,1.56,...dash);    // right inner door panel
  cb.box(-0.77,0.76,0.16,0.12,0.10,1.48,...dash);    // left door sill
  cb.box( 0.77,0.76,0.16,0.12,0.10,1.48,...dash);    // right door sill

  // Full sealed roof ceiling panel + header bar (no blue sky gap above header at high FOV!)
  cb.box(0,1.35,-0.12,1.66,0.06,1.06,...dk);
  cb.box(0,1.31,0.34,1.64,0.10,0.22,...dk);
  cb.box(0,1.24,0.38,0.20,0.05,0.025,0.20,0.22,0.26);
  cb.box(0,1.28,0.38,0.02,0.07,0.02,...dk);

  // Dashboard + instrument cowl (aligned to driverSeatX!)
  cb.box(0,0.64,0.68,1.58,0.26,0.44,...dash);
  cb.box(sx,0.79,0.64,0.50,0.12,0.26,0.10,0.11,0.14);
  cb.box(sx,0.77,0.50,0.34,0.04,0.02,0.24,0.78,0.94);

  // Left & right A-pillars + B-pillars
  cb.box(-0.76,1.03,0.59,0.08,0.82,0.09,...dk,-0.74);
  cb.box( 0.76,1.03,0.59,0.08,0.82,0.09,...dk,-0.74);
  cb.box(-0.78,1.05,-0.46,0.10,0.62,0.12,...dk);
  cb.box( 0.78,1.05,-0.46,0.10,0.62,0.12,...dk);

  // Side mirrors & steering column
  cb.box(-0.90,0.84,0.70,0.18,0.09,0.08,...paint);
  cb.box(-0.90,0.84,0.655,0.15,0.07,0.015,0.65,0.78,0.88);
  cb.box( 0.90,0.84,0.70,0.18,0.09,0.08,...paint);
  cb.box( 0.90,0.84,0.655,0.15,0.07,0.015,0.65,0.78,0.88);
  cb.cylZ(sx,0.76,0.52,0.034,0.22,8,...dk,-0.36);
  carCabinMesh=cb.upload();

  // Translucent windshield + side windows
  const gb=new MeshBuf(64);
  gb.quad(-0.73,0.75,0.83, 0.73,0.75,0.83, 0.73,1.30,0.34, -0.73,1.30,0.34, 0.68,0.84,0.96);
  gb.quad(-0.46,0.77,0.81,-0.34,0.77,0.81,-0.10,1.28,0.36,-0.22,1.28,0.36, 0.90,0.96,1.0);
  gb.quad(-0.76,0.78,-0.46,-0.76,0.78,0.76,-0.74,1.30,0.34,-0.74,1.30,-0.46, 0.62,0.78,0.92);
  gb.quad( 0.76,0.78,0.76, 0.76,0.78,-0.46, 0.74,1.30,-0.46, 0.74,1.30,0.34, 0.62,0.78,0.92);
  carGlassMesh=gb.upload();

  // 16-segment 3D steering wheel
  const swb=new MeshBuf(256);
  const rIn=0.145, rOut=0.172, hz=0.015, segs=16;
  for(let i=0;i<segs;i++){
    const a0=i/segs*Math.PI*2, a1=(i+1)/segs*Math.PI*2;
    const c0=Math.cos(a0), s0=Math.sin(a0), c1=Math.cos(a1), s1=Math.sin(a1);
    const ix0=c0*rIn, iy0=s0*rIn, ox0=c0*rOut, oy0=s0*rOut;
    const ix1=c1*rIn, iy1=s1*rIn, ox1=c1*rOut, oy1=s1*rOut;
    swb.quad(ix0,iy0,-hz, ix1,iy1,-hz, ox1,oy1,-hz, ox0,oy0,-hz, 0.14,0.15,0.18);
    swb.quad(ox0,oy0, hz, ox1,oy1, hz, ix1,iy1, hz, ix0,iy0, hz, 0.17,0.18,0.22);
    swb.quad(ox0,oy0,-hz, ox1,oy1,-hz, ox1,oy1, hz, ox0,oy0, hz, 0.15,0.16,0.20);
    swb.quad(ix1,iy1,-hz, ix0,iy0,-hz, ix0,iy0, hz, ix1,iy1, hz, 0.12,0.13,0.16);
  }
  swb.box(0,0,0,0.09,0.075,0.036,0.18,0.19,0.22);
  swb.box(0,0,-0.012,0.035,0.028,0.022,...paint);
  swb.box(-0.085,0,0,0.12,0.024,0.02,...chr);
  swb.box( 0.085,0,0,0.12,0.024,0.02,...chr);
  swb.box(0,-0.085,0,0.026,0.12,0.02,...chr);
  steerWheelMesh=swb.upload();
}

/* ==================== Particles ==================== */
const MAX_PART=64, MAX_WX=110;
const parts=[];
for(let i=0;i<MAX_PART;i++)parts.push({life:0,x:0,y:0,z:0,vx:0,vy:0,vz:0,sz:0.3,boost:false});
const wxDrops=[];
for(let i=0;i<MAX_WX;i++)wxDrops.push({x:(Math.random()-0.5)*36,y:Math.random()*16,z:(Math.random()-0.5)*36});
const partVbo=gl.createBuffer();
const partMesh=new MeshBuf(MAX_PART*12 + MAX_WX*12);

function spawnDust(x,y,z,vx,vz,sz=0.35,boost=false){
  for(let i=0;i<MAX_PART;i++){
    const p=parts[i];
    if(p.life<=0){
      p.life=1.0; p.x=x; p.y=y; p.z=z;
      p.vx=vx+(Math.random()-0.5)*1.8;
      p.vy=boost?0.6+Math.random()*0.6:1.2+Math.random()*1.4;
      p.vz=vz+(Math.random()-0.5)*1.8;
      p.sz=sz; p.boost=boost;
      return;
    }
  }
}

/* ==================== Car Physics & Camera ==================== */
const car={
  x:2.1,y:0,z:0,vx:0,vy:0,vz:0,
  yaw:0,speed:0,acc:0,yawRate:0,steer:0,wheelRot:0,
  pitch:0,roll:0,onRoad:true,isBridge:false,
  grounded:true,s:0,boosting:false,prevGY:0,bumpSusp:0
};
const cam={x:2.1,y:3.5,z:-9,tx:2.1,ty:1.5,tz:6};

function resetToRoad(){
  const pr=projectToRoad(car.x,car.z), lo=laneOffset();
  car.x=pr.rx+pr.nx*lo;
  car.z=pr.rz+pr.nz*lo;
  car.yaw=Math.atan2(pr.tx,pr.tz);
  const def=CAR_DEFS[S.carIdx], nfx=Math.sin(car.yaw), nfz=Math.cos(car.yaw), nrx=Math.cos(car.yaw), nrz=-Math.sin(car.yaw);
  const hw=def.wid*0.42, hl=def.len*0.36;
  const hFL=getGroundHeight(car.x+nfx*hl-nrx*hw, car.z+nfz*hl-nrz*hw);
  const hFR=getGroundHeight(car.x+nfx*hl+nrx*hw, car.z+nfz*hl+nrz*hw);
  const hRL=getGroundHeight(car.x-nfx*hl-nrx*hw, car.z-nfz*hl-nrz*hw);
  const hRR=getGroundHeight(car.x-nfx*hl+nrx*hw, car.z-nfz*hl+nrz*hw);
  car.y=(hFL+hFR+hRL+hRR)*0.25;
  car.prevGY=car.y;
  car.pitch=-Math.atan2((hFL+hFR)*0.5-(hRL+hRR)*0.5, hl*2);
  car.roll=Math.atan2((hFR+hRR)*0.5-(hFL+hRL)*0.5, hw*2);
  car.vx=0; car.vy=0; car.vz=0; car.speed=0; car.steer=0; car.grounded=true; car.bumpSusp=0;
  car.s=pr.s; car.onRoad=true; car.isBridge=false;
  cam.x=car.x-nfx*8.5;
  cam.z=car.z-nfz*8.5;
  cam.y=car.y+3.2;
  cam.tx=car.x+nfx*7.5; cam.ty=car.y+1.0; cam.tz=car.z+nfz*7.5;
  if(typeof savePrevPose==="function")savePrevPose();
}

