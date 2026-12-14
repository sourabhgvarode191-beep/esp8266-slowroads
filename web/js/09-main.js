/* ==================== Resize & Main Loop ==================== */
let viewW=1,viewH=1;
function resize(){
  const scale=S.qual===0?0.75:S.qual===1?1.25:2.0;
  const dpr=Math.min(window.devicePixelRatio||1, scale);
  viewW=Math.max(1,(innerWidth*dpr)|0);
  viewH=Math.max(1,(innerHeight*dpr)|0);
  canvas.width=viewW; canvas.height=viewH;
  gl.viewport(0,0,viewW,viewH);
}
addEventListener("resize",resize);

const mProj=makeMat4(), mView=makeMat4(), mVP=makeMat4(), mModel=makeMat4(), mIdent=makeMat4(), mW1=makeMat4(), mW2=makeMat4();
mIdent[0]=mIdent[5]=mIdent[10]=mIdent[15]=1;

function bindWorldVbo(vbo){
  gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
  gl.enableVertexAttribArray(wLoc.aPos);
  gl.enableVertexAttribArray(wLoc.aNorm);
  gl.enableVertexAttribArray(wLoc.aCol);
  gl.vertexAttribPointer(wLoc.aPos,3,gl.FLOAT,false,36,0);
  gl.vertexAttribPointer(wLoc.aNorm,3,gl.FLOAT,false,36,12);
  gl.vertexAttribPointer(wLoc.aCol,3,gl.FLOAT,false,36,24);
}

let lastT=performance.now(), fpsAcc=0, fpsCnt=0, hudAcc=0, lsAcc=0, brakingNow=false;
let physAccum=0;
const FIXED_DT=1/60;
const prevPose={x:2.1,y:0,z:0,yaw:0,pitch:0,roll:0,steer:0,wheelRot:0};
const renPose={x:2.1,y:0,z:0,yaw:0,pitch:0,roll:0,steer:0,wheelRot:0};
function savePrevPose(){
  prevPose.x=car.x; prevPose.y=car.y; prevPose.z=car.z; prevPose.yaw=car.yaw;
  prevPose.pitch=car.pitch; prevPose.roll=car.roll; prevPose.steer=car.steer; prevPose.wheelRot=car.wheelRot;
}

const pinW=document.getElementById("pinW"), pinA=document.getElementById("pinA"), pinD=document.getElementById("pinD");
const pinS=document.getElementById("pinS"), pinBrk=document.getElementById("pinBrk"), pinBst=document.getElementById("pinBst");

function angLerp(a,b,t){
  let d=b-a;
  while(d>Math.PI)d-=Math.PI*2;
  while(d<-Math.PI)d+=Math.PI*2;
  return a+d*t;
}

/* ==================== Browser-Cached Online AI Predictor (Zero ESP Load) ==================== */
const PEER_AI_KEY="sr_peer_ai_v1";
const peerAi={wCurv:1.0,wHead:1.8,wAcc:0.85,samples:0,emaErr:0,saveTick:0};
try{
  const rawAi=localStorage.getItem(PEER_AI_KEY);
  if(rawAi){
    const d=JSON.parse(rawAi);
    if(d&&typeof d.wCurv==="number"){
      peerAi.wCurv=clamp(d.wCurv,0.3,1.8);
      peerAi.wHead=clamp(d.wHead,0.4,3.5);
      peerAi.wAcc=clamp(d.wAcc,0.2,1.3);
      peerAi.samples=d.samples|0;
      peerAi.emaErr=d.emaErr||0;
    }
  }
}catch(_){}
function savePeerAi(){
  try{localStorage.setItem(PEER_AI_KEY,JSON.stringify({wCurv:peerAi.wCurv,wHead:peerAi.wHead,wAcc:peerAi.wAcc,samples:peerAi.samples,emaErr:peerAi.emaErr}));}catch(_){}
}
function resetPeerAi(){
  peerAi.wCurv=1.0; peerAi.wHead=1.8; peerAi.wAcc=0.85; peerAi.samples=0; peerAi.emaErr=0;
  try{localStorage.removeItem(PEER_AI_KEY);}catch(_){}
  toast("Browser AI Predictor Reset");
}
function learnPeerAi(prev,curr){
  const dt=(curr.senderTs-prev.senderTs)*0.001;
  if(dt<0.015||dt>0.25||Math.abs(prev.speed)<2.5)return;
  const pr=projectToRoad(prev.x,prev.z);
  if(pr.dist>roadHW()+3.0)return;
  let hErr=Math.atan2(pr.tx,pr.tz)-prev.yaw;
  while(hErr>Math.PI)hErr-=Math.PI*2;
  while(hErr<-Math.PI)hErr+=Math.PI*2;
  const cTerm=prev.speed*pr.curv;
  const predYr=cTerm*peerAi.wCurv + hErr*peerAi.wHead;
  const eYr=clamp(curr.yawRate-predYr,-1.5,1.5);
  const norm=1.0+cTerm*cTerm+hErr*hErr;
  const lr=0.035;
  peerAi.wCurv=clamp(peerAi.wCurv+lr*eYr*cTerm/norm,0.3,1.8);
  peerAi.wHead=clamp(peerAi.wHead+lr*eYr*hErr/norm,0.4,3.5);
  const predSpd=clamp(prev.speed+prev.acc*peerAi.wAcc*dt,-15,51.67);
  const eSpd=clamp(curr.speed-predSpd,-5,5);
  peerAi.wAcc=clamp(peerAi.wAcc+0.02*eSpd*prev.acc*dt,0.2,1.3);
  peerAi.samples++;
  peerAi.emaErr=lerp(peerAi.emaErr,Math.abs(eYr)*57.3,0.1);
  if((++peerAi.saveTick%40)===0)savePeerAi();
}
if(typeof addEventListener==="function")addEventListener("pagehide",savePeerAi);

/* ==================== Stage 4: Adaptive Snapshot Interpolation + Bounded Extrapolation ==================== */
function placePeerOnGround(){
  const ci=((peer.carIdx|0)%CAR_DEFS.length+CAR_DEFS.length)%CAR_DEFS.length;
  const pDef=CAR_DEFS[ci], hw=pDef.wid*0.42, hl=pDef.len*0.36;
  const nfx=Math.sin(peer.yaw), nfz=Math.cos(peer.yaw), nrx=Math.cos(peer.yaw), nrz=-Math.sin(peer.yaw);
  const hFL=getGroundHeight(peer.x+nfx*hl-nrx*hw, peer.z+nfz*hl-nrz*hw);
  const hFR=getGroundHeight(peer.x+nfx*hl+nrx*hw, peer.z+nfz*hl+nrz*hw);
  const hRL=getGroundHeight(peer.x-nfx*hl-nrx*hw, peer.z-nfz*hl-nrz*hw);
  const hRR=getGroundHeight(peer.x-nfx*hl+nrx*hw, peer.z-nfz*hl+nrz*hw);
  peer.y=(hFL+hFR+hRL+hRR)*0.25;
  peer.pitch=-Math.atan2((hFL+hFR)*0.5-(hRL+hRR)*0.5, hl*2);
  peer.roll=Math.atan2((hFR+hRR)*0.5-(hFL+hRL)*0.5, hw*2);
}

function updatePeer(now,dt){
  if(!peer.active||peerBuf.length===0)return;
  const renderTime=(dbgNet.clockInit?(now-dbgNet.clockOffset):now)-dbgNet.bufDepthMs;

  while(peerBuf.length>2 && peerBuf[1].senderTs<renderTime-350){
    peerBuf.shift();
  }

  let tgtX=peerBuf[0].x, tgtZ=peerBuf[0].z, tgtYaw=peerBuf[0].yaw, tgtSpd=peerBuf[0].speed, tgtSteer=peerBuf[0].steer;
  const last=peerBuf[peerBuf.length-1];

  if(peerBuf.length>=2 && renderTime<=last.senderTs){
    dbgNet.inGap=false;
    let i=0;
    while(i<peerBuf.length-2 && peerBuf[i+1].senderTs<renderTime)i++;
    const s0=peerBuf[i], s1=peerBuf[i+1];
    const span=Math.max(0.005,(s1.senderTs-s0.senderTs)*0.001);
    const u=clamp((renderTime-s0.senderTs)*0.001/span,0,1);
    const u2=u*u, u3=u2*u;
    const h00=2*u3-3*u2+1, h10=u3-2*u2+u, h01=-2*u3+3*u2, h11=u3-u2;
    const v0x=Math.sin(s0.yaw)*s0.speed, v0z=Math.cos(s0.yaw)*s0.speed;
    const v1x=Math.sin(s1.yaw)*s1.speed, v1z=Math.cos(s1.yaw)*s1.speed;
    tgtX=h00*s0.x + h10*span*v0x + h01*s1.x + h11*span*v1x;
    tgtZ=h00*s0.z + h10*span*v0z + h01*s1.z + h11*span*v1z;
    tgtYaw=angLerp(s0.yaw,s1.yaw,u);
    tgtSpd=lerp(s0.speed,s1.speed,u);
    tgtSteer=lerp(s0.steer,s1.steer,u);
  }else if(renderTime<=peerBuf[0].senderTs){
    dbgNet.inGap=false;
  }else{
    // Emergency extrapolation only when buffer is empty, capped at 200ms then eased out
    if(!dbgNet.inGap){dbgNet.inGap=true;dbgNet.extrapCount++;}
    const extra=Math.max(0,(renderTime-last.senderTs)*0.001);
    const simExtra=Math.min(extra,0.200);
    let px=last.x, pz=last.z, pyaw=last.yaw, pspd=last.speed;
    const steps=Math.max(1,Math.ceil(simExtra/0.025));
    const sdt=simExtra/steps;
    for(let k=0;k<steps;k++){
      let yr=last.yawRate;
      if(Math.abs(pspd)>2.5){
        const pr=projectToRoad(px,pz);
        if(pr.dist<roadHW()+3.0){
          let hErr=Math.atan2(pr.tx,pr.tz)-pyaw;
          while(hErr>Math.PI)hErr-=Math.PI*2;
          while(hErr<-Math.PI)hErr+=Math.PI*2;
          const aiYr=pspd*pr.curv*peerAi.wCurv + hErr*peerAi.wHead;
          yr=lerp(last.yawRate,aiYr,0.65);
        }
      }
      pspd=clamp(pspd+last.acc*peerAi.wAcc*sdt,-15,51.67);
      const mid=pyaw+yr*sdt*0.5;
      px+=Math.sin(mid)*pspd*sdt;
      pz+=Math.cos(mid)*pspd*sdt;
      pyaw+=yr*sdt;
    }
    if(extra>0.200)pspd*=Math.exp(-(extra-0.200)*6.0);
    tgtX=px; tgtZ=pz; tgtYaw=pyaw; tgtSpd=pspd; tgtSteer=last.steer;
  }

  const errDist=Math.hypot(tgtX-peer.x,tgtZ-peer.z);
  dbgNet.errM=errDist;
  if(!peer.poseInit||errDist>10.0){
    if(peer.poseInit&&errDist>10.0)dbgNet.snapCount++;
    peer.x=tgtX; peer.z=tgtZ; peer.yaw=tgtYaw; peer.spd=tgtSpd; peer.steer=tgtSteer;
    peer.poseInit=true;
  }else{
    const blend=1-Math.exp(-dt/0.12);
    peer.x=lerp(peer.x,tgtX,blend);
    peer.z=lerp(peer.z,tgtZ,blend);
    peer.yaw=angLerp(peer.yaw,tgtYaw,blend);
    peer.spd=lerp(peer.spd,tgtSpd,clamp(dt*12,0,1));
    peer.steer=lerp(peer.steer,tgtSteer,clamp(dt*12,0,1));
  }
  peer.vx=Math.sin(peer.yaw)*peer.spd;
  peer.vz=Math.cos(peer.yaw)*peer.spd;

  const peerDist=Math.hypot(peer.x-car.x,peer.z-car.z);
  peer.culled=!isPassenger() && (peerDist>effDrawRad()*CHUNK_SZ);
  if(!peer.culled){
    placePeerOnGround();
    const wRad=peer.carIdx===2?0.42:0.34;
    peer.wheelRot+=peer.spd*dt/wRad;
  }
}
function stepEffects(dt,throttle,spdAbs,vLat,halfW,halfL,nfx,nfz,nrx,nrz,W){
  if(S.fxLevel>0 && car.grounded && ((spdAbs>4.5 && (!car.onRoad || Math.abs(vLat)>3.6)) || car.boosting)){
    if(Math.random()<(car.boosting?0.85:0.55)){
      const side=Math.random()<0.5?-halfW:halfW;
      spawnDust(car.x-nfx*halfL+nrx*side, car.y+0.25, car.z-nfz*halfL+nrz*side, -car.vx*0.18, -car.vz*0.18, car.boosting?0.24:0.38, car.boosting);
    }
  }
  for(let i=0;i<MAX_PART;i++){
    const p=parts[i];
    if(p.life>0){p.life-=dt*(p.boost?2.6:1.35);p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;p.vy*=0.96;}
  }
  if(S.fxLevel>0 && (W.rain||W.snow)){
    const fallSpd=W.rain?22.0:3.2;
    for(let i=0;i<MAX_WX;i++){
      const d=wxDrops[i]; d.y-=fallSpd*dt;
      if(W.snow)d.x+=Math.sin(lastT*0.002+i)*0.7*dt;
      if(d.y<0){d.y=14+Math.random()*5;d.x=(Math.random()-0.5)*36;d.z=(Math.random()-0.5)*36;}
    }
  }

  const distStep=Math.hypot(car.vx,car.vz)*dt;
  S.tripM+=distStep; S.totalM+=distStep;
  lsAcc+=dt;
  if(lsAcc>=5.0 && distStep>0.001){lsAcc=0;localStorage.setItem("sr_total_m",String(S.totalM));}
  updateAudio(spdAbs, Math.max(0,throttle), car.onRoad, car.boosting, W.rain>0);
}

function updateCam(dt,p){
  const spdAbs=Math.abs(car.speed), spdRatio=clamp(spdAbs/51.67,0,1);
  const shake=spdAbs>36?((Math.random()-0.5)*0.015*spdRatio):0;
  const nfx=Math.sin(p.yaw), nfz=Math.cos(p.yaw);
  if(S.camIdx===1){
    const pass=isPassenger();
    const sx=pass?-driverSeatX():driverSeatX();
    const eye=carLocalToWorldInto(_camEye,sx, 1.08+car.bumpSusp*0.2+shake, -0.05, p.x, p.y+0.04, p.z, p.yaw, p.pitch, p.roll);
    const gaze=carLocalToWorldInto(_camGaze,sx + (pass?0:p.steer*4.8), 0.96, 26.0, p.x, p.y+0.04, p.z, p.yaw, p.pitch, p.roll);
    cam.x=eye[0]; cam.y=eye[1]; cam.z=eye[2];
    cam.tx=gaze[0]; cam.ty=gaze[1]; cam.tz=gaze[2];
  }else if(S.camIdx===3){
    const eye=carLocalToWorldInto(_camEye,0, 1.24, 0.45, p.x, p.y+0.04, p.z, p.yaw, p.pitch, p.roll);
    const gaze=carLocalToWorldInto(_camGaze,0, 1.05, 25.0, p.x, p.y+0.04, p.z, p.yaw, p.pitch, p.roll);
    cam.x=eye[0]; cam.y=eye[1]; cam.z=eye[2]; cam.tx=gaze[0]; cam.ty=gaze[1]; cam.tz=gaze[2];
  }else{
    const dist=S.camIdx===0?(7.8+spdRatio*1.9):S.camIdx===2?5.4:15.5;
    const h=S.camIdx===0?2.75:S.camIdx===2?1.85:6.4;
    const aimAhead=S.camIdx===4?12.0:7.5;
    const wantX=p.x-nfx*dist, wantZ=p.z-nfz*dist;
    const camGround=getGroundHeight(wantX,wantZ)+1.1;
    const wantY=Math.max(p.y+h,camGround);
    const sm=clamp(dt*(S.camIdx===2?10:6.5),0,1);
    cam.x=lerp(cam.x,wantX,sm); cam.y=lerp(cam.y,wantY,sm)+shake; cam.z=lerp(cam.z,wantZ,sm);
    cam.tx=lerp(cam.tx,p.x+nfx*aimAhead,clamp(dt*11,0,1));
    cam.ty=lerp(cam.ty,p.y+1.0,clamp(dt*11,0,1));
    cam.tz=lerp(cam.tz,p.z+nfz*aimAhead,clamp(dt*11,0,1));
  }
}

function stepPhysics(dt){
  const W=WEATHERS[S.weatherIdx];
  if(isPassenger()){
    const vDef=CAR_DEFS[peer.active?peer.carIdx:S.carIdx];
    if(peer.active){
      car.x=peer.x; car.y=peer.y; car.z=peer.z; car.prevGY=peer.y;
      car.yaw=peer.yaw; car.pitch=peer.pitch; car.roll=peer.roll; car.steer=peer.steer;
      car.vx=peer.vx; car.vz=peer.vz; car.speed=peer.spd; car.wheelRot=peer.wheelRot;
      car.grounded=true; car.boosting=false; brakingNow=!!peer.brk;
      const sSurf=sampleSurface(car.x,car.z);
      car.onRoad=sSurf.onRoad; car.isBridge=sSurf.isBridge; car.s=sSurf.p.s;
    }
    const nfx=Math.sin(car.yaw), nfz=Math.cos(car.yaw), nrx=Math.cos(car.yaw), nrz=-Math.sin(car.yaw);
    const spdAbs=Math.abs(car.speed);
    stepEffects(dt,spdAbs>2?0.35:0,spdAbs,0,vDef.wid*0.42,vDef.len*0.36,nfx,nfz,nrx,nrz,W);
    return;
  }

  const def=CAR_DEFS[S.carIdx], lo=laneOffset();
  const fwdIn=(keys.KeyW||keys.ArrowUp||touch.g||hw.w)?1:0;
  const revIn=(keys.KeyS||keys.ArrowDown)?1:0;
  const spaceBrk=(keys.Space && !musicWantsSpace())?1:0;
  const brkIn=(spaceBrk||touch.b)?1:0;
  const leftIn=(keys.KeyA||keys.ArrowLeft||touch.l||hw.a)?1:0;
  const rightIn=(keys.KeyD||keys.ArrowRight||touch.r||hw.d)?1:0;
  const stIn=(rightIn?-1:0)+(leftIn?1:0);
  const boostIn=!!(keys.ShiftLeft||keys.ShiftRight);

  let throttle=fwdIn - revIn;
  let steerTarget=stIn*S.steerSens;
  car.boosting=boostIn && fwdIn>0 && !brkIn;
  brakingNow=brkIn>0;
  let autoBrake=0;

  // Assist modes: 1 Auto-Steer, 2 Cruise Control, 3 Full Autopilot
  if(S.assist===1 || S.assist===3){
    if(stIn===0){
      const pr=projectToRoad(car.x,car.z);
      const roadYaw=Math.atan2(pr.tx,pr.tz);
      let headingErr=roadYaw-car.yaw;
      while(headingErr>Math.PI)headingErr-=Math.PI*2;
      while(headingErr<-Math.PI)headingErr+=Math.PI*2;
      const cte=pr.signedLat-lo;
      const dSgn=car.speed>=-0.5?1:-1;
      const spdRef=Math.max(5.5,Math.abs(car.speed));
      const aheadCurv=getNode(Math.round(pr.s/DS)+2*dSgn).curv;
      const stanley=headingErr*1.45 - Math.atan2(2.1*cte,spdRef)*dSgn + (pr.curv*0.5+aheadCurv*0.5)*13.5*dSgn;
      steerTarget=clamp(stanley, -1, 1);
    }
  }
  if(S.assist===2 && !fwdIn && !revIn && !brkIn){
    if(car.speed<S.cruiseSpd-0.6)throttle=clamp((S.cruiseSpd-car.speed)*0.25,0.12,0.72);
    else if(car.speed>S.cruiseSpd+0.7){throttle=0;autoBrake=clamp((car.speed-S.cruiseSpd)/7.0,0.05,0.65);brakingNow=autoBrake>0.12;}
    else throttle=0.14;
  }else if(S.assist===3 && !fwdIn && !revIn && !brkIn){
    const pr=projectToRoad(car.x,car.z);
    const kBase=Math.round(pr.s/DS), dSgn=car.speed>=-0.5?1:-1;
    const latMax=W.wet>0.5?6.8:8.5;
    let targetSpd=def.topSpd*0.94;
    for(let i=1;i<=36;i++){
      const nd=getNode(kBase+i*dSgn);
      const vSafe=Math.min(targetSpd, Math.sqrt(latMax/Math.max(Math.abs(nd.curv),0.002)));
      const vAllow=Math.sqrt(vSafe*vSafe + 12.0*Math.max(0,i*DS-8.0));
      if(vAllow<targetSpd)targetSpd=vAllow;
    }
    const cteAbs=Math.abs(pr.signedLat-lo);
    if(cteAbs>2.8) targetSpd=Math.min(targetSpd, Math.abs(pr.signedLat)<=roadHW()?21.0:12.0);
    if(car.speed<targetSpd-0.5)throttle=clamp((targetSpd-car.speed)*0.32,0.12,0.85);
    else if(car.speed>targetSpd+0.6){throttle=0;autoBrake=clamp((car.speed-targetSpd)/9.0,0.04,0.80);brakingNow=autoBrake>0.10;}
    else throttle=0.10;
  }

  if(elDrawer.classList.contains("open")){
    pinW.classList.toggle("on",!!fwdIn); pinA.classList.toggle("on",!!leftIn);
    pinD.classList.toggle("on",!!rightIn); pinS.classList.toggle("on",!!revIn);
    pinBrk.classList.toggle("on",brakingNow); pinBst.classList.toggle("on",car.boosting);
  }

  const sSurf=getSurfaceInfo(car.x,car.z);
  car.onRoad=sSurf.onRoad; car.isBridge=false; car.s=sSurf.p.s;

  let slopeGx=0, slopeGz=0, slopeGrade=0, offTrac=1.0;
  if(!car.onRoad){
    slopeGx=(getGroundHeight(car.x+0.75,car.z)-getGroundHeight(car.x-0.75,car.z))/1.5;
    slopeGz=(getGroundHeight(car.x,car.z+0.75)-getGroundHeight(car.x,car.z-0.75))/1.5;
    slopeGrade=Math.hypot(slopeGx,slopeGz);
    if(slopeGrade>0.28) offTrac=clamp(1.0-(slopeGrade-0.28)/0.18,0,1);
  }

  const fx=Math.sin(car.yaw), fz=Math.cos(car.yaw);
  const rx=Math.cos(car.yaw), rz=-Math.sin(car.yaw);
  let vFwd=car.vx*fx + car.vz*fz;
  let vLat=car.vx*rx + car.vz*rz;

  // Speed caps: 120 km/h (33.33 m/s) normal, 186 km/h (51.67 m/s) boosted!
  const topNormal=def.topSpd;
  const topBoost=51.67;
  const maxSpd=(car.boosting?topBoost:topNormal)*(car.onRoad?1.0:(0.58*Math.max(0.25,offTrac)));
  const drag=car.onRoad?(0.045+0.0018*Math.abs(vFwd)):(0.95+0.018*Math.abs(vFwd));
  let acc=0;

  if(brkIn>0){
    if(Math.abs(vFwd)>0.5) acc=-Math.sign(vFwd)*32.0;
    else{vFwd=0; acc=0;}
  }else if(autoBrake>0){
    if(Math.abs(vFwd)>0.35) acc=-Math.sign(vFwd)*autoBrake*21.0;
    else{vFwd=0; acc=0;}
  }else if(throttle>0){
    const pull=clamp((maxSpd-vFwd)/7.5,0,1);
    acc=throttle*offTrac*(def.accel*(car.boosting?1.95:1.0)*pull + drag*clamp(vFwd,0,maxSpd));
    if(vFwd>maxSpd) acc=(maxSpd-vFwd)*3.5;
  }else if(throttle<0){
    if(vFwd>1.2){acc=-26.0; brakingNow=true;}
    else acc=throttle*offTrac*12.5;
  }

  // Gravity along slope + in-gear compression hold (gentle slopes hold steady; steeper hills roll naturally)
  const prevVFwd=vFwd;
  const slopeSin=-Math.sin(car.pitch);
  const brkHold=(brkIn>0 || (autoBrake>0 && Math.abs(vFwd)<=0.4));
  const gravAcc=(car.grounded && !brkHold)?(-18.5*slopeSin):0;
  const gearHold=(!throttle && !brkHold && !autoBrake && car.grounded)?(car.onRoad?1.85:2.2):0;

  if(gearHold>0 && Math.abs(vFwd)<0.22 && Math.abs(gravAcc)<=gearHold){
    vFwd=0;
  }else{
    let netAcc=acc+gravAcc;
    if(gearHold>0){
      if(Math.abs(vFwd)>=0.22) netAcc-=Math.sign(vFwd)*gearHold;
      else netAcc-=Math.sign(gravAcc)*gearHold;
    }
    const nextV=vFwd+netAcc*dt;
    if(gearHold>0 && Math.abs(gravAcc)<=gearHold && vFwd*nextV<0) vFwd=0;
    else vFwd=nextV;
  }
  vFwd-=vFwd*Math.min(0.95,drag*dt);
  if(brkIn>0 && Math.abs(vFwd)<=0.55) vFwd=0;
  if(!throttle && !brkIn && !autoBrake && Math.abs(gravAcc)<=gearHold && Math.abs(vFwd)<0.14) vFwd=0;
  vFwd=clamp(vFwd,-15,51.67);
  car.acc=clamp((vFwd-prevVFwd)/Math.max(dt,0.005),-40,40);

  // Speed-dependent steering control & realistic high-speed slip difficulty!
  const spdAbs=Math.abs(vFwd);
  const slipPenalty=1.0 - 0.34*smooth(26.0, 51.67, spdAbs);
  car.steer=lerp(car.steer, steerTarget*(0.58 - 0.10*smooth(28,51.67,spdAbs)), clamp(dt*9.0,0,1));
  const spdFactor=clamp(spdAbs/5.5,0,1)*(1/(1+spdAbs*0.012));
  const turnSign=vFwd>=0?1:-1;
  const yawRate=car.steer*def.steer*2.55*spdFactor*turnSign;
  car.yawRate=yawRate;
  car.yaw+=yawRate*dt;

  const wetGrip=W.wet>0.5?0.80:1.0;
  const latGrip=(brakingNow&&spdAbs>12?4.0:(car.onRoad?def.grip:def.grip*0.58))*wetGrip*slipPenalty;
  vLat-=vLat*Math.min(0.96,latGrip*dt);
  if(!throttle && !brkIn && !autoBrake && Math.abs(vFwd)<0.2 && Math.abs(vLat)<0.12) vLat=0;

  const nfx=Math.sin(car.yaw), nfz=Math.cos(car.yaw);
  const nrx=Math.cos(car.yaw), nrz=-Math.sin(car.yaw);
  car.vx=nfx*vFwd + nrx*vLat;
  car.vz=nfz*vFwd + nrz*vLat;

  // Prevent climbing very steep off-road slopes (> ~22 deg) and prevent entering deep water
  if(!car.onRoad && slopeGrade>0.40){
    const ux=slopeGx/slopeGrade, uz=slopeGz/slopeGrade;
    const vUp=car.vx*ux+car.vz*uz;
    if(vUp>0){car.vx-=ux*vUp*1.12;car.vz-=uz*vUp*1.12;}
    car.vx-=ux*8.0*dt; car.vz-=uz*8.0*dt;
  }
  const B=BIOMES[S.biomeIdx];
  const nextX=car.x+car.vx*dt, nextZ=car.z+car.vz*dt;
  if(B.water){
    const nextH=getGroundHeight(nextX,nextZ);
    if(nextH<B.waterY+0.65){
      const prW=projectToRoad(nextX,nextZ);
      const tx=(prW.rx-nextX), tz=(prW.rz-nextZ), tl=Math.hypot(tx,tz)||1;
      const wx=tx/tl, wz=tz/tl;
      const vOut=car.vx*wx+car.vz*wz;
      if(vOut<0){car.vx-=wx*vOut*1.2;car.vz-=wz*vOut*1.2;}
      car.vx+=wx*4.0*dt; car.vz+=wz*4.0*dt;
    }
  }

  car.x+=car.vx*dt; car.z+=car.vz*dt;
  car.speed=car.vx*nfx+car.vz*nfz;
  car.wheelRot+=car.speed*dt/0.34;
  if(S.obsCol){
    const carR=def.wid*0.48;
    const cx0=Math.floor(car.x/CHUNK_SZ), cz0=Math.floor(car.z/CHUNK_SZ);
    for(let dx=-1;dx<=1;dx++){
      for(let dz=-1;dz<=1;dz++){
        const ch=terrainChunks.get((cx0+dx)+","+(cz0+dz));
        if(!ch||!ch.obs)continue;
        for(let i=0;i<ch.obs.length;i++){
          const ob=ch.obs[i];
          const ox=car.x-ob.x, oz=car.z-ob.z, minD=carR+ob.r, d2=ox*ox+oz*oz;
          if(d2<minD*minD && d2>1e-5){
            const d=Math.sqrt(d2), nx=ox/d, nz=oz/d;
            car.x=ob.x+nx*minD; car.z=ob.z+nz*minD;
            const vn=car.vx*nx+car.vz*nz;
            if(vn<0){car.vx-=nx*vn*1.25;car.vz-=nz*vn*1.25;}
            car.vx*=0.68; car.vz*=0.68;
            car.speed=car.vx*nfx+car.vz*nfz;
          }
        }
      }
    }
  }

  // 4-wheel surface contact using the SINGLE getGroundHeight(x,z)
  const halfW=def.wid*0.42, halfL=def.len*0.36;
  const hFL=getGroundHeight(car.x+nfx*halfL-nrx*halfW, car.z+nfz*halfL-nrz*halfW);
  const hFR=getGroundHeight(car.x+nfx*halfL+nrx*halfW, car.z+nfz*halfL+nrz*halfW);
  const hRL=getGroundHeight(car.x-nfx*halfL-nrx*halfW, car.z-nfz*halfL-nrz*halfW);
  const hRR=getGroundHeight(car.x-nfx*halfL+nrx*halfW, car.z-nfz*halfL+nrz*halfW);
  const gY=(hFL+hFR+hRL+hRR)*0.25;
  const gPitch=-Math.atan2((hFL+hFR)*0.5-(hRL+hRR)*0.5, halfL*2);
  const gRoll=Math.atan2((hFR+hRR)*0.5-(hFL+hRL)*0.5, halfW*2);

  const slopeVy=clamp((gY-car.prevGY)/Math.max(dt,0.005),-26,26);
  car.prevGY=gY;

  if(car.grounded){
    if((car.y-gY)>0.36 && (car.vy-slopeVy)>2.5){
      car.grounded=false;
    }else{
      car.y=gY; car.vy=slopeVy; car.grounded=true;
    }
  }
  if(!car.grounded){
    car.vy-=22.0*dt;
    car.y+=car.vy*dt;
    if(car.y<=gY){car.y=gY;car.vy=slopeVy;car.grounded=true;}
  }
  if(B.water && car.y<B.waterY+0.25){
    car.y=B.waterY+0.25;
    if(car.vy<0)car.vy=0;
  }

  // Speed bumper feedback kick
  if(sSurf.p.bump>0.04 && spdAbs>6) car.bumpSusp=lerp(car.bumpSusp, sSurf.p.bump*0.6, 0.5);
  else car.bumpSusp*=Math.max(0,1-dt*12);

  const dynPitch=clamp(-acc*0.0038 - car.bumpSusp*0.25,-0.08,0.08);
  const dynRoll=clamp(yawRate*vFwd*0.0052,-0.10,0.10);
  car.pitch=lerp(car.pitch, gPitch+dynPitch, clamp(dt*12,0,1));
  car.roll=lerp(car.roll, gRoll+dynRoll, clamp(dt*12,0,1));
  stepEffects(dt,throttle,spdAbs,vLat,halfW,halfL,nfx,nfz,nrx,nrz,W);
}

const _camEye=new Float32Array(3), _camGaze=new Float32Array(3), _wPt=new Float32Array(3);
const _skyZen=new Float32Array(3), _skyMid=new Float32Array(3), _fogCol=new Float32Array(3);
const _sunCol=new Float32Array(3), _skyAmb=new Float32Array(3), _gndAmb=new Float32Array(3);
const _DUST_SNOW=[0.9,0.94,0.98], _DUST_SAND=[0.82,0.60,0.42], _DUST_DIRT=[0.72,0.68,0.58];
function _mixGreyInto(out,c,t){const g=(c[0]+c[1]+c[2])*(1/3);out[0]=lerp(c[0],g*0.92,t);out[1]=lerp(c[1],g*0.95,t);out[2]=lerp(c[2],g*1.02,t);}
function _scaleV3Into(out,c,s){out[0]=c[0]*s;out[1]=c[1]*s;out[2]=c[2]*s;}

function _pruneGridChunks(map,ccx,ccz,lim){
  for(const [key,ch] of map){
    const c=key.indexOf(","), x=+key.slice(0,c), z=+key.slice(c+1);
    if(Math.abs(x-ccx)>lim||Math.abs(z-ccz)>lim){delBuf(ch);map.delete(key);}
  }
}

function updateChunks(){
  const ccx=Math.floor(car.x/CHUNK_SZ), ccz=Math.floor(car.z/CHUNK_SZ), rad=effDrawRad();
  _pruneGridChunks(terrainChunks,ccx,ccz,rad+1);
  _pruneGridChunks(cloudChunks,ccx,ccz,rad+2);

  const bootMode=terrainChunks.size<9 || roadChunks.size<3;
  const terrCap=bootMode?9:1;
  let builtTerr=0, builtCloud=0;
  const cloudCap=bootMode?9:1;
  for(let r=0;r<=rad&&(builtTerr<terrCap||(S.fxLevel>0&&builtCloud<cloudCap));r++){
    for(let dx=-r;dx<=r&&(builtTerr<terrCap||(S.fxLevel>0&&builtCloud<cloudCap));dx++){
      for(let dz=-r;dz<=r&&(builtTerr<terrCap||(S.fxLevel>0&&builtCloud<cloudCap));dz++){
        if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
        const gx=ccx+dx, gz=ccz+dz, k=gx+","+gz;
        if(builtTerr<terrCap && !terrainChunks.has(k)){terrainChunks.set(k,buildTerrainChunk(gx,gz));builtTerr++;}
        if(S.fxLevel>0 && (bootMode||builtTerr===0) && builtCloud<cloudCap && !cloudChunks.has(k)){
          cloudChunks.set(k,buildCloudChunk(gx,gz));builtCloud++;
        }
      }
    }
  }
  const curRc=Math.floor(car.s/(ROAD_CHUNK_SEGS*DS)), rRad=rad*3;
  for(const [rk,rc] of roadChunks){if(Math.abs(rk-curRc)>rRad+2){delBuf(rc);roadChunks.delete(rk);}}
  const roadCap=bootMode?(rRad*2+1):(builtTerr?1:2);
  let builtRoad=0;
  for(let d=0;d<=rRad&&builtRoad<roadCap;d++){
    const a=curRc+d;
    if(!roadChunks.has(a)){roadChunks.set(a,buildRoadChunk(a));builtRoad++;}
    if(d>0&&builtRoad<roadCap){
      const b=curRc-d;
      if(!roadChunks.has(b)){roadChunks.set(b,buildRoadChunk(b));builtRoad++;}
    }
  }
}

function render(now){
  const dt=Math.min(0.10,Math.max(0,(now-lastT)*0.001));
  lastT=now;
  updatePeer(now,dt);

  if(isPassenger()){
    stepPhysics(dt);
    renPose.x=car.x; renPose.y=car.y; renPose.z=car.z; renPose.yaw=car.yaw;
    renPose.pitch=car.pitch; renPose.roll=car.roll; renPose.steer=car.steer; renPose.wheelRot=car.wheelRot;
  }else{
    physAccum+=dt;
    while(physAccum>=FIXED_DT){
      savePrevPose();
      stepPhysics(FIXED_DT);
      physAccum-=FIXED_DT;
    }
    const alpha=physAccum/FIXED_DT;
    renPose.x=lerp(prevPose.x,car.x,alpha);
    renPose.y=lerp(prevPose.y,car.y,alpha);
    renPose.z=lerp(prevPose.z,car.z,alpha);
    renPose.yaw=angLerp(prevPose.yaw,car.yaw,alpha);
    renPose.pitch=lerp(prevPose.pitch,car.pitch,alpha);
    renPose.roll=lerp(prevPose.roll,car.roll,alpha);
    renPose.steer=lerp(prevPose.steer,car.steer,alpha);
    renPose.wheelRot=lerp(prevPose.wheelRot,car.wheelRot,alpha);
  }
  updateCam(dt,renPose);
  updateChunks();

  const B=BIOMES[S.biomeIdx], W=WEATHERS[S.weatherIdx], asp=viewW/viewH, effR=effDrawRad();
  const spdRatio=clamp(Math.abs(car.speed)/51.67,0,1);
  const baseFov=S.camIdx===1?Math.min(S.baseFov,74):S.baseFov;
  const fov=baseFov+spdRatio*(car.boosting?12:7);
  const fovRad=fov*Math.PI/180;
  mat4Persp(mProj,fovRad,asp,0.24,Math.max(1300,effR*CHUNK_SZ*2.2));

  let upX=0, upY=1, upZ=0;
  if(S.camIdx===1){
    const rRoll=renPose.roll*0.45, rx=Math.cos(renPose.yaw), rz=-Math.sin(renPose.yaw);
    upX=rx*Math.sin(rRoll); upY=Math.cos(rRoll); upZ=rz*Math.sin(rRoll);
  }
  mat4Look(mView,cam.x,cam.y,cam.z,cam.tx,cam.ty,cam.tz,upX,upY,upZ);
  mat4Mul(mVP,mProj,mView);

  let fx=cam.tx-cam.x, fy=cam.ty-cam.y, fz=cam.tz-cam.z;
  let fl=Math.hypot(fx,fy,fz)||1; fx/=fl; fy/=fl; fz/=fl;
  let rx=fy*upZ-fz*upY, ry=fz*upX-fx*upZ, rz=fx*upY-fy*upX;
  let rl=Math.hypot(rx,ry,rz)||1; rx/=rl; ry/=rl; rz/=rl;
  const ux=ry*fz-rz*fy, uy=rz*fx-rx*fz, uz=rx*fy-ry*fx;

  _mixGreyInto(_skyZen,B.skyZen,W.skyDesat);
  _mixGreyInto(_skyMid,B.skyMid,W.skyDesat);
  _mixGreyInto(_fogCol,B.fog,W.skyDesat*0.9);
  _scaleV3Into(_sunCol,B.sunCol,W.sunMul);
  _scaleV3Into(_skyAmb,B.skyAmb,W.ambMul);
  _scaleV3Into(_gndAmb,B.gndAmb,W.ambMul);
  const fogDens=B.fogDens*W.fogMul*(S.drawRad<=2?1.25:1.0);

  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);

  gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(false);
  gl.useProgram(skyProg);
  gl.bindBuffer(gl.ARRAY_BUFFER,skyVbo);
  gl.enableVertexAttribArray(skyLoc.aPos);
  gl.vertexAttribPointer(skyLoc.aPos,2,gl.FLOAT,false,0,0);
  gl.uniform3f(skyLoc.uCamFwd,fx,fy,fz); gl.uniform3f(skyLoc.uCamRight,rx,ry,rz); gl.uniform3f(skyLoc.uCamUp,ux,uy,uz);
  gl.uniform3fv(skyLoc.uZen,_skyZen); gl.uniform3fv(skyLoc.uMid,_skyMid); gl.uniform3fv(skyLoc.uHoriz,_fogCol);
  gl.uniform3fv(skyLoc.uSunDir,B.sunDir); gl.uniform3fv(skyLoc.uSunCol,_sunCol);
  gl.uniform1f(skyLoc.uAspect,asp); gl.uniform1f(skyLoc.uTanHalfFov,Math.tan(fovRad*0.5));
  gl.uniform1f(skyLoc.uStars,B.starAmt*(1-W.skyDesat)); gl.uniform1f(skyLoc.uSunAmt,W.sunMul); gl.uniform1f(skyLoc.uTone,S.tone);
  gl.drawArrays(gl.TRIANGLES,0,6);

  gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.useProgram(worldProg);
  const sunL=Math.hypot(B.sunDir[0],B.sunDir[1],B.sunDir[2])||1, sdx=B.sunDir[0]/sunL, sdy=B.sunDir[1]/sunL, sdz=B.sunDir[2]/sunL;
  const lOn=(isPassenger()&&peer.active)?(peer.lgt?1.0:0.0):((S.lightsManual!==null?S.lightsManual:!!(B.lights||W.rain))?1.0:0.0);
  const cfx=Math.sin(renPose.yaw), cfz=Math.cos(renPose.yaw);

  gl.uniformMatrix4fv(wLoc.uVP,false,mVP); gl.uniformMatrix4fv(wLoc.uModel,false,mIdent);
  gl.uniform3f(wLoc.uCamPos,cam.x,cam.y,cam.z); gl.uniform3f(wLoc.uCarPos,renPose.x,renPose.y,renPose.z); gl.uniform3f(wLoc.uCarFwd,cfx,0,cfz);
  gl.uniform3f(wLoc.uSunDir,sdx,sdy,sdz); gl.uniform3fv(wLoc.uSunCol,_sunCol); gl.uniform3fv(wLoc.uSkyAmb,_skyAmb);
  gl.uniform3fv(wLoc.uGndAmb,_gndAmb); gl.uniform3fv(wLoc.uFogCol,_fogCol); gl.uniform1f(wLoc.uFogDens,fogDens);
  gl.uniform1f(wLoc.uHeadlight,lOn); gl.uniform1f(wLoc.uEmissive,0.0); gl.uniform1f(wLoc.uWet,S.shadowsOn?W.wet:0.0);
  gl.uniform1f(wLoc.uTone,S.tone); gl.uniform1f(wLoc.uAlpha,1.0);

  gl.enable(gl.CULL_FACE);
  for(const ch of terrainChunks.values()){if(ch){bindWorldVbo(ch.vbo);gl.drawArrays(gl.TRIANGLES,0,ch.count);}}
  gl.disable(gl.CULL_FACE);
  if(gl.polygonOffset){gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(-2,-2);}
  for(const rc of roadChunks.values()){if(rc){bindWorldVbo(rc.vbo);gl.drawArrays(gl.TRIANGLES,0,rc.count);}}
  if(gl.polygonOffset)gl.disable(gl.POLYGON_OFFSET_FILL);

  if(B.water){
    gl.useProgram(waterProg);
    gl.bindBuffer(gl.ARRAY_BUFFER,waterVbo);
    gl.enableVertexAttribArray(watLoc.aXZ);
    gl.vertexAttribPointer(watLoc.aXZ,2,gl.FLOAT,false,0,0);
    gl.uniformMatrix4fv(watLoc.uVP,false,mVP); gl.uniform3f(watLoc.uCamPos,cam.x,cam.y,cam.z);
    gl.uniform1f(watLoc.uWaterY,B.waterY); gl.uniform1f(watLoc.uTime,(now*0.001)%628.31853);
    gl.uniform3f(watLoc.uSunDir,sdx,sdy,sdz); gl.uniform3fv(watLoc.uSunCol,_sunCol); gl.uniform3fv(watLoc.uSkyZen,_skyZen);
    gl.uniform3fv(watLoc.uFogCol,_fogCol); gl.uniform1f(watLoc.uFogDens,fogDens);
    gl.drawArrays(gl.TRIANGLES,0,waterCount);
    gl.useProgram(worldProg);
  }

  if(S.fxLevel>0){
    gl.uniformMatrix4fv(wLoc.uModel,false,mIdent); gl.uniform1f(wLoc.uEmissive,0.55);
    for(const cl of cloudChunks.values()){if(cl){bindWorldVbo(cl.vbo);gl.drawArrays(gl.TRIANGLES,0,cl.count);}}
  }

  partMesh.n=0;
  const pCol=B.dustCol;
  for(let i=0;i<MAX_PART;i++){
    const p=parts[i];
    if(p.life>0){
      const s=p.sz*p.life;
      if(p.boost)partMesh.box(p.x,p.y,p.z,s,s,s,1.0,0.66,0.24);
      else partMesh.box(p.x,p.y,p.z,s,s,s,pCol[0],pCol[1],pCol[2]);
    }
  }
  if(S.fxLevel>0 && (W.rain||W.snow)){
    const count=S.fxLevel===1?45:MAX_WX;
    for(let i=0;i<count;i++){
      const d=wxDrops[i], wx=cam.x+d.x+cfx*10, wy=cam.y-4+d.y, wz=cam.z+d.z+cfz*10;
      if(W.rain)partMesh.box(wx,wy,wz,0.03,0.75,0.03,0.74,0.82,0.94);
      else partMesh.box(wx,wy,wz,0.10,0.10,0.10,0.96,0.98,1.0);
    }
  }
  if(partMesh.n>0){
    gl.uniformMatrix4fv(wLoc.uModel,false,mIdent); gl.uniform1f(wLoc.uEmissive,0.45);
    gl.bindBuffer(gl.ARRAY_BUFFER,partVbo);
    gl.bufferData(gl.ARRAY_BUFFER,partMesh.a.subarray(0,partMesh.n*9),gl.DYNAMIC_DRAW);
    bindWorldVbo(partVbo); gl.drawArrays(gl.TRIANGLES,0,partMesh.n);
  }

  if(S.camIdx===1){
    gl.disable(gl.CULL_FACE);
    mat4TRS(mModel,renPose.x,renPose.y+0.04,renPose.z,renPose.yaw,renPose.pitch,renPose.roll);
    gl.uniformMatrix4fv(wLoc.uModel,false,mModel); gl.uniform1f(wLoc.uEmissive,0.12);
    bindWorldVbo(carCabinMesh.vbo); gl.drawArrays(gl.TRIANGLES,0,carCabinMesh.count);

    const sx=driverSeatX();
    const swPos=carLocalToWorldInto(_wPt,sx,0.80,0.42,renPose.x,renPose.y+0.04,renPose.z,renPose.yaw,renPose.pitch,renPose.roll);
    mat4TRS(mModel,swPos[0],swPos[1],swPos[2],renPose.yaw,renPose.pitch-0.38,renPose.roll-renPose.steer*2.8);
    gl.uniformMatrix4fv(wLoc.uModel,false,mModel);
    bindWorldVbo(steerWheelMesh.vbo); gl.drawArrays(gl.TRIANGLES,0,steerWheelMesh.count);

    mat4TRS(mModel,renPose.x,renPose.y+0.04,renPose.z,renPose.yaw,renPose.pitch,renPose.roll);
    gl.uniformMatrix4fv(wLoc.uModel,false,mModel);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.uniform1f(wLoc.uEmissive,0.45); gl.uniform1f(wLoc.uAlpha,0.16);
    bindWorldVbo(carGlassMesh.vbo); gl.drawArrays(gl.TRIANGLES,0,carGlassMesh.count);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.uniform1f(wLoc.uAlpha,1.0);
  }else if(S.camIdx!==3){
    const ci=(isPassenger()&&peer.active)?peer.carIdx:S.carIdx;
    drawExtCar(renPose.x,renPose.y,renPose.z,renPose.yaw,renPose.pitch,renPose.roll,renPose.steer,renPose.wheelRot,brakingNow,lOn>0.5?1.0:0.25,ci,carShadowMesh,carBodyMesh,carBrakeMesh,carHeadMesh,wheelMesh);
  }

  // Render remote car ONLY inside draw distance (culled when far, distance shown on HUD)
  if(isDualDrive()&&peer.active&&!peer.culled){
    ensurePeerMeshes(peer.carIdx,peer.paintIdx);
    drawExtCar(peer.x,peer.y,peer.z,peer.yaw,peer.pitch,peer.roll,peer.steer,peer.wheelRot,!!peer.brk,peer.lgt?1.0:0.25,peer.carIdx,peerMeshes.shadow,peerMeshes.body,peerMeshes.brake,peerMeshes.head,peerMeshes.wheel);
  }

  fpsAcc+=dt; fpsCnt++; hudAcc+=dt;
  if(fpsAcc>=0.35){
    const fps=Math.round(fpsCnt/fpsAcc);
    dbgNet.fps=fps;
    elFps.textContent=fps+" fps";
    if(mpNet.pingMs>=0){
      elMiniPing.style.display="";
      elMiniPing.textContent=fps+"fps · "+Math.round(mpNet.pingMs)+"ms";
    }
    fpsAcc=0;fpsCnt=0;
  }
  if(hudAcc>=0.08){
    hudAcc=0;
    elSpd.textContent=Math.abs(Math.round(car.speed*3.6));
    elTrip.textContent=(S.tripM/1000).toFixed(2);
    elTotal.textContent=(S.totalM/1000).toFixed(1);
    elSurf.textContent=car.isBridge?"BRIDGE":car.onRoad?"ASPHALT":"OFF-ROAD";
    elSurf.className="surf"+(car.isBridge?" br":car.onRoad?"":" off");
    if(isDualDrive()&&peer.active){
      const dx=peer.x-car.x, dz=peer.z-car.z, d=Math.hypot(dx,dz);
      const dir=(dx*Math.sin(car.yaw)+dz*Math.cos(car.yaw))>=0?"▲":"▼";
      elMiniPeer.style.display="";
      elMiniPeer.textContent=(mpNet.id===1?"P2 ":"P1 ")+(d<1000?Math.round(d)+"m ":(d/1000).toFixed(2)+"km ")+dir;
    }
    if(dbgNet.open){
      const eR=document.getElementById("dbgRtt"), eP=document.getElementById("dbgPps"), eJ=document.getElementById("dbgJit");
      const eB=document.getElementById("dbgBuf"), eX=document.getElementById("dbgExt"), eS=document.getElementById("dbgSnp");
      const eEr=document.getElementById("dbgErr"), eF=document.getElementById("dbgFps"), eAi=document.getElementById("dbgAi"), eCu=document.getElementById("dbgCull");
      if(eR)eR.textContent=dbgNet.rttCur>=0?`${dbgNet.rttCur}/${Math.round(dbgNet.rttAvg)}/${dbgNet.rttMax}ms`:"--";
      if(eP)eP.textContent=`${dbgNet.ppsIn}/${dbgNet.ppsOut}`;
      if(eJ)eJ.textContent=dbgNet.jitterMs.toFixed(1)+" ms";
      if(eB)eB.textContent=`${Math.round(dbgNet.bufDepthMs)}ms (${peerBuf.length})`;
      if(eX)eX.textContent=String(dbgNet.extrapCount);
      if(eS)eS.textContent=String(dbgNet.snapCount);
      if(eEr)eEr.textContent=dbgNet.errM.toFixed(2)+" m";
      if(eF)eF.textContent=String(dbgNet.fps);
      if(eAi)eAi.textContent=`${peerAi.samples} (${peerAi.emaErr.toFixed(1)}°)`;
      if(eCu)eCu.textContent=peer.active?(peer.culled?"Culled (>RD)":"Visible"):"No Peer";
    }
  }
  requestAnimationFrame(render);
}

function drawExtCar(x,y,z,yaw,pitch,roll,steer,wheelRot,brkOn,lgtEm,ci,shM,bdM,brkM,hdM,whM){
  const def=CAR_DEFS[ci];
  mat4TRS(mModel,x,y+0.04,z,yaw,pitch,roll);
  gl.uniformMatrix4fv(wLoc.uModel,false,mModel);
  if(S.shadowsOn){gl.uniform1f(wLoc.uEmissive,0.0);bindWorldVbo(shM.vbo);gl.drawArrays(gl.TRIANGLES,0,shM.count);}
  gl.uniform1f(wLoc.uEmissive,0.0); bindWorldVbo(bdM.vbo); gl.drawArrays(gl.TRIANGLES,0,bdM.count);
  gl.uniform1f(wLoc.uEmissive,brkOn?1.0:0.35); bindWorldVbo(brkM.vbo); gl.drawArrays(gl.TRIANGLES,0,brkM.count);
  gl.uniform1f(wLoc.uEmissive,lgtEm); bindWorldVbo(hdM.vbo); gl.drawArrays(gl.TRIANGLES,0,hdM.count);

  gl.uniform1f(wLoc.uEmissive,0.0); bindWorldVbo(whM.vbo);
  const wRad=ci===2?0.42:0.34, wz=def.len*0.32, wx=def.wid*0.48;
  mat4TRS(mW1,0,0,0,yaw,pitch,roll);
  for(let i=0;i<4;i++){
    const lx=(i&1)?wx:-wx, lz=(i<2)?wz:-wz, st=(i<2)?steer:0;
    const wp=carLocalToWorldInto(_wPt,lx,wRad,lz,x,y+0.04,z,yaw,pitch,roll);
    mW1[12]=wp[0]; mW1[13]=wp[1]; mW1[14]=wp[2];
    mat4TRS(mW2,0,0,0,st,wheelRot,0);
    mat4Mul(mModel,mW1,mW2);
    gl.uniformMatrix4fv(wLoc.uModel,false,mModel);
    gl.drawArrays(gl.TRIANGLES,0,whM.count);
  }
}

document.getElementById("btnRawEcho").onclick=runRawEchoTest;
document.getElementById("btnResetAi").onclick=resetPeerAi;

/* ==================== Boot ==================== */
try{const sc=localStorage.getItem("sr_shared_cfg");if(sc)applySharedCfg(JSON.parse(sc),true);}catch(_){}
try{const lc=localStorage.getItem("sr_local_cfg")||localStorage.getItem("sr_cfg");if(lc)applyLocalCfg(JSON.parse(lc),true);}catch(_){}
resize();
buildVehicleMeshes();
initWorld(S.seed);
savePrevPose();
syncDrawer();
syncFsUi();
syncMpUi();
syncEspInfo();
fetchMp3List();
connectHwSwitches();
connectMpWs();
requestAnimationFrame(render);
