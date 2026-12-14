/* ==================== Split Configs (Graphics Local Only vs Shared Multiplayer/ESP) ==================== */
const LOCAL_CFG_KEYS=["qual","drawRad","tone","fxLevel","shadowsOn","baseFov","steerSens","touchOn","spaceMode","mpMode","mpVol","muted","camIdx","carIdx","paintIdx"];
const SHARED_CFG_KEYS=["seed","biomeIdx","weatherIdx","driveSide","obsCol","d0","lightsManual"];
let cfgTmr=0;
function pickKeys(keys){const o={}; keys.forEach(k=>o[k]=S[k]); return o;}
function saveLocalCfg(){
  try{localStorage.setItem("sr_local_cfg",JSON.stringify(pickKeys(LOCAL_CFG_KEYS)));}catch(_){}
}
function saveSharedCfg(){
  const o=pickKeys(SHARED_CFG_KEYS), txt=JSON.stringify(o);
  try{localStorage.setItem("sr_shared_cfg",txt);}catch(_){}
  if(mpNet.ws && mpNet.ws.readyState===1){
    try{mpNet.ws.send(JSON.stringify({t:"cfg",d:o}));}catch(_){}
  }
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  clearTimeout(cfgTmr);
  cfgTmr=setTimeout(()=>{
    fetch("/api/cfg",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"d="+encodeURIComponent(txt)+"&d0="+S.d0}).catch(()=>{});
  },350);
}

function applyLocalCfg(c,isBoot){
  if(!c||typeof c!=="object")return;
  const prevCar=S.carIdx, prevPt=S.paintIdx, prevQ=S.qual;
  if(typeof c.carIdx==="number") S.carIdx=((c.carIdx|0)%CAR_DEFS.length+CAR_DEFS.length)%CAR_DEFS.length;
  if(typeof c.paintIdx==="number") S.paintIdx=((c.paintIdx|0)%CAR_PAINTS.length+CAR_PAINTS.length)%CAR_PAINTS.length;
  if(typeof c.camIdx==="number") S.camIdx=((c.camIdx|0)%CAM_NAMES.length+CAM_NAMES.length)%CAM_NAMES.length;
  if(typeof c.muted==="boolean") S.muted=c.muted;
  if(typeof c.qual==="number") S.qual=clamp(c.qual|0,0,2);
  if(typeof c.drawRad==="number") S.drawRad=clamp(c.drawRad|0,2,4);
  if(typeof c.tone==="number") S.tone=clamp(c.tone|0,0,3);
  if(typeof c.fxLevel==="number") S.fxLevel=clamp(c.fxLevel|0,0,2);
  if(typeof c.shadowsOn==="number") S.shadowsOn=c.shadowsOn?1:0;
  if(typeof c.baseFov==="number") S.baseFov=clamp(c.baseFov,50,84);
  if(typeof c.steerSens==="number") S.steerSens=clamp(c.steerSens,0.6,1.6);
  let touchManual=null;
  try{touchManual=localStorage.getItem("sr_touch_manual");}catch(_){}
  if(typeof c.touchOn==="boolean" && (!isAndroid||touchManual)) S.touchOn=c.touchOn;
  if(c.spaceMode==="auto"||c.spaceMode==="music"||c.spaceMode==="brake") S.spaceMode=c.spaceMode;
  if(typeof c.mpMode==="number") S.mpMode=clamp(c.mpMode|0,0,3);
  if(typeof c.mpVol==="number") S.mpVol=clamp(c.mpVol,0,1);
  saveLocalCfg();

  elCamChip.textContent=CAM_NAMES[S.camIdx];
  document.getElementById("btnCam").innerHTML=CAM_NAMES[S.camIdx]+' <span class="kbd">C</span>';
  document.getElementById("btnMute").classList.toggle("on",!S.muted);
  setSeg("segQual","q",S.qual); setSeg("segRange","r",S.drawRad);
  setSeg("segTone","t",S.tone); setSeg("segFx","f",S.fxLevel);
  setSeg("segShad","s",S.shadowsOn); setSeg("segTouch","t",S.touchOn?"on":"off");
  setSeg("segSpace","sp",S.spaceMode); setSeg("segMpMode","m",S.mpMode);
  document.getElementById("rngFov").value=S.baseFov;
  document.getElementById("rngSteer").value=S.steerSens;
  document.getElementById("rngVol").value=S.mpVol;
  mp.mode=S.mpMode;
  if(mp.audio){mp.audio.volume=S.mpVol;mp.audio.loop=(mp.mode===3);}
  elMpMode.textContent=MODE_SHORT[mp.mode];
  elMpModeLbl.textContent=MODE_NAMES[mp.mode];

  if(!isBoot){
    if(prevQ!==S.qual)resize();
    if(prevCar!==S.carIdx||prevPt!==S.paintIdx)buildVehicleMeshes();
    syncDrawer();
  }
}

function sendWeatherReliable(w){
  const nw=((w|0)%WEATHERS.length+WEATHERS.length)%WEATHERS.length;
  if(mpNet.ws && mpNet.ws.readyState===1){
    mpNet.pendingWeatherOut=-1;
    try{mpNet.ws.send(JSON.stringify({t:"weather",w:nw,seq:++mpNet.wSeq}));}catch(_){mpNet.pendingWeatherOut=nw;}
  }else{
    mpNet.pendingWeatherOut=nw;
  }
}
function sendBiomeReliable(b){
  const nb=((b|0)%BIOMES.length+BIOMES.length)%BIOMES.length;
  if(mpNet.ws && mpNet.ws.readyState===1){
    mpNet.pendingBiomeOut=-1;
    try{mpNet.ws.send(JSON.stringify({t:"biome",b:nb,seq:++mpNet.bSeq}));}catch(_){mpNet.pendingBiomeOut=nb;}
  }else{
    mpNet.pendingBiomeOut=nb;
  }
}

function applySharedCfg(c,isBoot){
  if(!c||typeof c!=="object")return;
  const prevSeed=S.seed, prevSide=S.driveSide;
  if(!isBoot && typeof c.seed==="number" && c.seed>=1 && c.seed<999999) S.seed=c.seed|0;
  if(typeof c.biomeIdx==="number"){
    if(isBoot){S.biomeIdx=((c.biomeIdx|0)%BIOMES.length+BIOMES.length)%BIOMES.length;}
    else applyBiome(c.biomeIdx,true);
  }
  if(typeof c.weatherIdx==="number"){
    if(isBoot){S.weatherIdx=((c.weatherIdx|0)%WEATHERS.length+WEATHERS.length)%WEATHERS.length;}
    else applyWeather(c.weatherIdx,true);
  }
  if(typeof c.driveSide==="number") S.driveSide=c.driveSide?1:0;
  if(typeof c.obsCol==="boolean") S.obsCol=c.obsCol;
  if(typeof c.lightsManual==="boolean"||c.lightsManual===null) S.lightsManual=c.lightsManual;
  if(typeof c.d0==="number") S.d0=clamp(c.d0|0,10,200);
  try{localStorage.setItem("sr_shared_cfg",JSON.stringify(pickKeys(SHARED_CFG_KEYS)));}catch(_){}

  elBiome.textContent=BIOMES[S.biomeIdx].name;
  elWeather.textContent=WEATHERS[S.weatherIdx].name;
  setSeg("segSide","s",S.driveSide);
  setSeg("segCol","c",S.obsCol?1:0);
  document.getElementById("rngD0").value=S.d0;
  document.getElementById("d0Val").textContent=S.d0;

  if(!isBoot){
    if(prevSeed!==S.seed){initWorld(S.seed);}
    if(prevSide!==S.driveSide){buildVehicleMeshes();if(!isPassenger())resetToRoad();}
    syncDrawer();
  }
}

/* ==================== WebSocket Multiplayer Client (Port 82, Binary 20Hz) ==================== */
const HAS_BIN=(typeof ArrayBuffer!=="undefined"&&typeof DataView!=="undefined");
const _txBuf=HAS_BIN?new ArrayBuffer(28):null;
const _txDv=HAS_BIN?new DataView(_txBuf):null;
const _echoBuf=HAS_BIN?new ArrayBuffer(9):null;
const _echoDv=HAS_BIN?new DataView(_echoBuf):null;
function wrapAng(a){while(a>Math.PI)a-=Math.PI*2;while(a<-Math.PI)a+=Math.PI*2;return a;}

function updatePingUi(){
  const txt=mpNet.pingMs>=0?(Math.round(mpNet.pingMs)+" ms"):"-- ms";
  if(elPing)elPing.textContent=txt;
  if(elMiniPing){
    if(mpNet.pingMs>=0){elMiniPing.style.display="";elMiniPing.textContent="Ping "+Math.round(mpNet.pingMs)+"ms";}
    else elMiniPing.style.display="none";
  }
}

function sendCarState(){
  const ws=mpNet.ws;
  if(!ws||ws.readyState!==1)return;
  const now=performance.now();
  const qLen=ws.bufferedAmount||0;
  if(mpNet.role!=="host"&&mpNet.role!=="drive")return;
  if(!mpNet.peerPresent){
    if(now-mpNet.lastTx>2000 && qLen===0){mpNet.lastTx=now;try{ws.send("P");}catch(_){}}
    return;
  }
  const idle=Math.abs(car.speed)<0.25 && Math.abs(car.yawRate)<0.01 && !brakingNow;
  const cadence=idle?100:50; // Fixed 20 Hz active (10 Hz idle), independent of FPS
  if(now-mpNet.lastTx<cadence || qLen>192)return;
  mpNet.lastTx=now;
  const lOn=(S.lightsManual!==null?S.lightsManual:!!(BIOMES[S.biomeIdx].lights||WEATHERS[S.weatherIdx].rain))?1:0;
  if(_txDv){
    mpNet.txSeq=(mpNet.txSeq+1)&0xFFFF;
    const flags=(brakingNow?1:0)|(lOn<<1)|((keys.Space&&!musicWantsSpace())?4:0)|(car.boosting?8:0)|(car.grounded?16:0);
    _txDv.setUint8(0,1);
    _txDv.setUint8(1,flags);
    _txDv.setUint16(2,mpNet.txSeq,true);
    _txDv.setUint32(4,Math.round(now)>>>0,true);
    _txDv.setFloat32(8,car.x,true);
    _txDv.setFloat32(12,car.z,true);
    _txDv.setInt16(16,clamp(Math.round(wrapAng(car.yaw)/Math.PI*32767),-32767,32767),true);
    _txDv.setInt16(18,clamp(Math.round(car.speed*100),-32767,32767),true);
    _txDv.setInt16(20,clamp(Math.round(car.yawRate*1000),-32767,32767),true);
    _txDv.setInt16(22,clamp(Math.round(car.steer*1000),-32767,32767),true);
    const tb=(keys.KeyW||keys.ArrowUp||touch.g||hw.w?1:0)-(keys.KeyS||keys.ArrowDown||brakingNow?1:0);
    _txDv.setInt16(24,clamp(Math.round(tb*1000),-1000,1000),true);
    _txDv.setUint8(26,(S.carIdx&0x0F)|((S.paintIdx&0x0F)<<4));
    _txDv.setInt8(27,clamp(Math.round(car.acc*5),-127,127));
    try{ws.send(_txBuf);dbgNet.pktOut++;}catch(_){}
    return;
  }
  const pkt="S,"+car.x.toFixed(2)+","+car.y.toFixed(2)+","+car.z.toFixed(2)+","+car.yaw.toFixed(3)+","+
    car.speed.toFixed(2)+","+car.acc.toFixed(2)+","+car.yawRate.toFixed(3)+","+
    car.pitch.toFixed(3)+","+car.roll.toFixed(3)+","+car.steer.toFixed(3)+","+
    (brakingNow?1:0)+","+lOn+","+S.carIdx+","+S.paintIdx;
  try{ws.send(pkt);dbgNet.pktOut++;}catch(_){}
}

let wsReconnTmr=0, wsPingTmr=0, wsTxTmr=0, wsStatTmr=0;
function stopNetTimers(){
  for(const t of [wsPingTmr,wsTxTmr,wsStatTmr])if(t){try{clearInterval(t);}catch(_){}}
  wsPingTmr=0; wsTxTmr=0; wsStatTmr=0;
}
function sendPingProbe(seqTag=0){
  const ws=mpNet.ws;
  if(!ws||ws.readyState!==1||(ws.bufferedAmount||0)>64)return;
  const now=performance.now();
  mpNet.lastPingTx=now;
  if(_echoDv){
    _echoDv.setUint8(0,2);
    _echoDv.setUint32(1,Math.round(now)>>>0,true);
    _echoDv.setUint32(5,seqTag>>>0,true);
    try{ws.send(_echoBuf);dbgNet.pktOut++;}catch(_){}
  }else{
    try{ws.send("Q,"+Math.round(now));dbgNet.pktOut++;}catch(_){}
  }
}
const rawEchoSamples=[];
function runRawEchoTest(){
  const out=document.getElementById("dbgEchoOut");
  if(!mpNet.ws||mpNet.ws.readyState!==1){if(out)out.textContent="WS offline";return;}
  if(mpNet.rawEchoBusy)return;
  mpNet.rawEchoBusy=true;
  rawEchoSamples.length=0;
  if(out)out.textContent="Testing 10 raw binary echo probes...";
  let sent=0;
  const tick=()=>{
    if(sent<10){sendPingProbe(900000+sent);sent++;setTimeout(tick,25);}
    else{
      setTimeout(()=>{
        mpNet.rawEchoBusy=false;
        if(rawEchoSamples.length===0){if(out)out.textContent="No echo replies";return;}
        const mn=Math.min(...rawEchoSamples), mx=Math.max(...rawEchoSamples);
        const avg=rawEchoSamples.reduce((a,b)=>a+b,0)/rawEchoSamples.length;
        const jit=Math.sqrt(rawEchoSamples.reduce((a,b)=>a+(b-avg)*(b-avg),0)/rawEchoSamples.length);
        const cls=avg<30?"ESP OK (<30ms)":"ESP/WiFi Spiky (>=30ms)";
        dbgNet.rawRes=`Raw Echo(${rawEchoSamples.length}): min ${mn} avg ${avg.toFixed(1)} max ${mx}ms jit ${jit.toFixed(1)}ms · ${cls}`;
        if(out)out.textContent=dbgNet.rawRes;
      },220);
    }
  };
  tick();
}
function closeMpWsClean(){
  clearTimeout(wsReconnTmr);
  stopNetTimers();
  if(mpNet.ws && (mpNet.ws.readyState===0||mpNet.ws.readyState===1)){
    try{mpNet.ws.close(1000,"bye");}catch(_){}
  }
}
if(typeof addEventListener==="function"){
  addEventListener("pagehide",closeMpWsClean);
  addEventListener("beforeunload",closeMpWsClean);
}

function pushPeerSnapshot(snap){
  const recvAt=snap.recvAt, senderTs=snap.senderTs;
  const off=recvAt-senderTs;
  if(!dbgNet.clockInit){dbgNet.clockOffset=off;dbgNet.clockInit=true;}
  else if(off<dbgNet.clockOffset)dbgNet.clockOffset=lerp(dbgNet.clockOffset,off,0.55);
  else dbgNet.clockOffset+=0.0015; // gentle upward clock-skew tracking

  if(dbgNet.lastRecvAt>0){
    const dR=recvAt-dbgNet.lastRecvAt, dS=Math.max(1,senderTs-dbgNet.lastSenderTs);
    const iat=Math.abs(dR-dS);
    dbgNet.jitterMs=lerp(dbgNet.jitterMs,iat,0.16);
    const wantBuf=clamp(92+dbgNet.jitterMs*2.1,85,240);
    if(wantBuf>dbgNet.bufDepthMs+12)dbgNet.bufDepthMs=lerp(dbgNet.bufDepthMs,wantBuf,0.28);
    else if(wantBuf<dbgNet.bufDepthMs-20)dbgNet.bufDepthMs=lerp(dbgNet.bufDepthMs,wantBuf,0.03);
  }
  dbgNet.lastRecvAt=recvAt; dbgNet.lastSenderTs=senderTs;

  const prev=peerBuf.length?peerBuf[peerBuf.length-1]:null;
  peerBuf.push(snap);
  if(peerBuf.length>24)peerBuf.shift();
  if(prev && typeof learnPeerAi==="function")learnPeerAi(prev,snap);

  peer.active=true;
  peer.tx=snap.x; peer.tz=snap.z; peer.tyaw=snap.yaw;
  peer.tspd=snap.speed; peer.tacc=snap.acc; peer.tyawRate=snap.yawRate; peer.tsteer=snap.steer;
  peer.brk=snap.brk; peer.lgt=snap.lgt; peer.recvAt=recvAt;
  const nc=snap.carIdx, npt=snap.paintIdx;
  if(nc!==peer.carIdx||npt!==peer.paintIdx){
    peer.carIdx=nc; peer.paintIdx=npt;
    if(isPassenger())buildVehicleMeshes();
  }else{peer.carIdx=nc; peer.paintIdx=npt;}
  if(mpNet.pendingSpawn && mpNet.role==="drive"){
    mpNet.pendingSpawn=false;
    spawnNearPeer();
  }
}

function handleBinRaw(ab){
  if(!ab||ab.byteLength<1)return;
  const dv=new DataView(ab);
  const typ=dv.getUint8(0);
  if(typ===2 && ab.byteLength>=9){
    const ts=dv.getUint32(1,true), seq=dv.getUint32(5,true);
    const rtt=clamp(Math.round(performance.now()-ts),0,2999);
    if(seq>=900000){rawEchoSamples.push(rtt);return;}
    dbgNet.rttCur=rtt;
    dbgNet.rttAvg=dbgNet.rttAvg<0?rtt:lerp(dbgNet.rttAvg,rtt,0.30);
    if(rtt>dbgNet.rttMax)dbgNet.rttMax=rtt;
    mpNet.pingMs=dbgNet.rttAvg;
    updatePingUi();
    return;
  }
  if(typ===1 && ab.byteLength>=28){
    dbgNet.pktIn++;
    const seq=dv.getUint16(2,true);
    if(mpNet.rxSeq>=0){
      const diff=(seq-mpNet.rxSeq+65536)&0xFFFF;
      if(diff===0||diff>32768)return; // ignore stale / out-of-order
    }
    mpNet.rxSeq=seq;
    const flags=dv.getUint8(1), cp=dv.getUint8(26);
    pushPeerSnapshot({
      seq,
      senderTs:dv.getUint32(4,true),
      recvAt:performance.now(),
      x:dv.getFloat32(8,true),
      z:dv.getFloat32(12,true),
      yaw:dv.getInt16(16,true)/32767*Math.PI,
      speed:dv.getInt16(18,true)/100,
      yawRate:dv.getInt16(20,true)/1000,
      steer:dv.getInt16(22,true)/1000,
      tb:dv.getInt16(24,true)/1000,
      acc:dv.getInt8(27)/5,
      brk:(flags&1)?1:0,
      lgt:(flags&2)?1:0,
      carIdx:cp&0x0F,
      paintIdx:(cp>>4)&0x0F
    });
  }
}

function connectMpWs(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http")||typeof WebSocket==="undefined")return;
  if(mpNet.rejected)return;
  if(mpNet.ws && (mpNet.ws.readyState===0||mpNet.ws.readyState===1))return;
  try{
    const ws=new WebSocket("ws://"+location.hostname+":82/?cid="+encodeURIComponent(mpNet.cid));
    ws.binaryType="arraybuffer";
    mpNet.ws=ws;
    ws.onopen=()=>{
      mpNet.wsHw=true;
      mpNet.rxSeq=-1;
      dbgNet.clockInit=false;
      peerBuf.length=0;
      if(typeof mpNet.pendingWeatherOut==="number"&&mpNet.pendingWeatherOut>=0)sendWeatherReliable(mpNet.pendingWeatherOut);
      if(typeof mpNet.pendingBiomeOut==="number"&&mpNet.pendingBiomeOut>=0)sendBiomeReliable(mpNet.pendingBiomeOut);
      sendPingProbe();
      stopNetTimers();
      wsPingTmr=setInterval(()=>sendPingProbe(0),1000);
      wsTxTmr=setInterval(sendCarState,50);
      wsStatTmr=setInterval(()=>{dbgNet.ppsIn=dbgNet.pktIn;dbgNet.ppsOut=dbgNet.pktOut;dbgNet.pktIn=0;dbgNet.pktOut=0;},1000);
    };
    ws.onmessage=ev=>{
      if(HAS_BIN && ev.data instanceof ArrayBuffer){
        const ab=ev.data;
        if(dbgNet.simBad){
          if(Math.random()<dbgNet.simDrop)return;
          const dly=Math.max(10,dbgNet.simDelay+(Math.random()*2-1)*dbgNet.simJitter);
          setTimeout(()=>handleBinRaw(ab),dly);
          return;
        }
        handleBinRaw(ab);
        return;
      }
      const msg=String(ev.data||"");
      if(msg.startsWith("Q,")){
        const rtt=clamp(Math.round(performance.now()-(+msg.slice(2)||0)),0,2999);
        dbgNet.rttCur=rtt;
        dbgNet.rttAvg=dbgNet.rttAvg<0?rtt:lerp(dbgNet.rttAvg,rtt,0.30);
        if(rtt>dbgNet.rttMax)dbgNet.rttMax=rtt;
        mpNet.pingMs=dbgNet.rttAvg;
        updatePingUi();
        return;
      }
      if(msg.startsWith("H,")){
        mpNet.wsHw=true;
        applyHwMask(parseInt(msg.slice(2),10)||0);
        return;
      }
      if(msg.startsWith("S,")){
        dbgNet.pktIn++;
        const p=msg.split(",");
        if(p.length>=15){
          pushPeerSnapshot({
            seq:0,
            senderTs:performance.now(),
            recvAt:performance.now(),
            x:+p[1], z:+p[3], yaw:+p[4], speed:+p[5], acc:+p[6], yawRate:+p[7],
            steer:+p[10], tb:0, brk:+p[11]|0, lgt:+p[12]|0, carIdx:+p[13]|0, paintIdx:+p[14]|0
          });
        }
        return;
      }
      let d=null;
      try{d=JSON.parse(msg);}catch(_){return;}
      if(!d||!d.t)return;
      if(d.t==="full"){
        mpNet.rejected=true;
        elRoleDlg.classList.remove("show");
        elFullDlg.classList.add("show");
        try{ws.close();}catch(_){}
        return;
      }
      if(d.t==="welcome"){
        mpNet.id=d.id|0; mpNet.role=d.role||"";
        mpNet.peerPresent=!!d.peer; mpNet.peerRole=d.peerRole||"";
        mpNet.wsSynced=true;
        if(typeof d.hw==="number"){mpNet.wsHw=true;applyHwMask(d.hw);}
        if(d.cfg && typeof d.cfg==="object" && Object.keys(d.cfg).length>0){
          if(mpNet.id===1 && !mpNet.peerPresent){
            // Host starts a fresh world seed each session and pushes it + weather + biome to ESP/peer
            const keepSeed=S.seed, keepW=S.weatherIdx, keepB=S.biomeIdx;
            applySharedCfg(d.cfg,false);
            if(S.seed!==keepSeed){S.seed=keepSeed;initWorld(S.seed);}
            if(S.weatherIdx!==keepW)applyWeather(keepW,true);
            if(S.biomeIdx!==keepB)applyBiome(keepB,true);
            saveSharedCfg();
            sendWeatherReliable(S.weatherIdx);
            sendBiomeReliable(S.biomeIdx);
          }else{
            applySharedCfg(d.cfg,false);
            if(typeof d.weatherIdx==="number" && d.weatherIdx>=0) applyWeather(d.weatherIdx,true);
            if(typeof d.biomeIdx==="number" && d.biomeIdx>=0) applyBiome(d.biomeIdx,true);
          }
        }else{
          if(typeof d.weatherIdx==="number" && d.weatherIdx>=0 && mpNet.id!==1) applyWeather(d.weatherIdx,true);
          if(typeof d.biomeIdx==="number" && d.biomeIdx>=0 && mpNet.id!==1) applyBiome(d.biomeIdx,true);
          if(mpNet.id===1){saveSharedCfg();sendWeatherReliable(S.weatherIdx);sendBiomeReliable(S.biomeIdx);}
        }
        if(mpNet.id===2 && !mpNet.role){elRoleDlg.classList.add("show");}
        else{elRoleDlg.classList.remove("show");}
        syncDrawer(); syncMpUi();
      }else if(d.t==="peer"){
        const wasPass=isPassenger();
        mpNet.peerPresent=!!d.present; mpNet.peerRole=d.role||"";
        if(!mpNet.peerPresent){
          peer.active=false; peer.poseInit=false; peer.recvAt=0; peerBuf.length=0; mpNet.rxSeq=-1;
        }else{
          if(mpNet.id===1){saveSharedCfg();sendWeatherReliable(S.weatherIdx);sendBiomeReliable(S.biomeIdx);}
          mpNet.lastTx=0;sendCarState();
          if(mpNet.id===1 && mpNet.peerRole==="pass" && mp.idx>=0) sendMusicSync();
        }
        if(wasPass && !isPassenger())buildVehicleMeshes();
        syncMpUi();
      }else if(d.t==="weather" && typeof d.w==="number"){
        applyWeather(d.w,true);
      }else if(d.t==="biome" && typeof d.b==="number"){
        applyBiome(d.b,true);
      }else if(d.t==="cfg" && d.d){
        applySharedCfg(d.d,false);
      }else if(d.t==="mus"){
        applyRemoteMusic(d);
      }else if(d.t==="mp3sync"){
        fetchMp3List();
      }
    };
    ws.onclose=()=>{
      stopNetTimers();
      if(mpNet.ws===ws)mpNet.ws=null;
      if(!mpNet.rejected){
        mpNet.peerPresent=false; peer.active=false; peer.poseInit=false; peerBuf.length=0;
        clearTimeout(wsReconnTmr);
        wsReconnTmr=setTimeout(connectMpWs,2200);
      }
    };
  }catch(_){}
}

let lastSavedKm=S.totalM/1000;
function syncEspInfo(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  fetch("/api/info").then(r=>r.json()).then(d=>{
    if(d&&typeof d.km==="number"){
      const srvM=d.km*1000;
      if(srvM>S.totalM){S.totalM=srvM;localStorage.setItem("sr_total_m",String(S.totalM));}
      lastSavedKm=S.totalM/1000;
      let cfgObj=d.cfg;
      if(typeof cfgObj==="string"){try{cfgObj=JSON.parse(cfgObj);}catch(_){cfgObj=null;}}
      if(!mpNet.wsSynced && !mpNet.peerPresent && cfgObj && typeof cfgObj==="object" && Object.keys(cfgObj).length>0){
        applySharedCfg(cfgObj,false);
      }else if(typeof d.d0==="number"){
        S.d0=clamp(d.d0|0,10,200);
        document.getElementById("rngD0").value=S.d0;
        document.getElementById("d0Val").textContent=S.d0;
      }
      document.getElementById("espInfo").textContent=`NodeMCU 12E · Heap ${((d.heap||0)/1024).toFixed(1)}KB · ${d.cpu||160}MHz · Clients ${d.clients||1} · MP ${d.mp||1}/2 · D0 ${S.d0}ms`;
    }
  }).catch(()=>{});
}
function saveEspProgress(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  const km=S.totalM/1000;
  if(km-lastSavedKm<0.50)return;
  lastSavedKm=km;
  fetch("/api/save",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"km="+km.toFixed(2)}).catch(()=>{});
}
setInterval(saveEspProgress,20000);

