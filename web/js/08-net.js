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

function applySharedCfg(c,isBoot){
  if(!c||typeof c!=="object")return;
  const prevSeed=S.seed, prevB=S.biomeIdx, prevW=S.weatherIdx, prevSide=S.driveSide;
  if(typeof c.seed==="number" && c.seed>=1 && c.seed<999999) S.seed=c.seed|0;
  if(typeof c.biomeIdx==="number") S.biomeIdx=((c.biomeIdx|0)%BIOMES.length+BIOMES.length)%BIOMES.length;
  if(typeof c.weatherIdx==="number") S.weatherIdx=((c.weatherIdx|0)%WEATHERS.length+WEATHERS.length)%WEATHERS.length;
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
    else if(prevB!==S.biomeIdx){rebuildTerrainOnly();}
    if(prevW!==S.weatherIdx){for(const cl of cloudChunks.values())delBuf(cl);cloudChunks.clear();}
    if(prevSide!==S.driveSide){buildVehicleMeshes();if(!isPassenger())resetToRoad();}
    syncDrawer();
  }
}

/* ==================== WebSocket Multiplayer Client (Port 82) ==================== */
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
  const cadence=idle?140:55;
  if(now-mpNet.lastTx<cadence || qLen>192)return;
  mpNet.lastTx=now;
  const lOn=(S.lightsManual!==null?S.lightsManual:!!(BIOMES[S.biomeIdx].lights||WEATHERS[S.weatherIdx].rain))?1:0;
  const pkt="S,"+car.x.toFixed(2)+","+car.y.toFixed(2)+","+car.z.toFixed(2)+","+car.yaw.toFixed(3)+","+
    car.speed.toFixed(2)+","+car.acc.toFixed(2)+","+car.yawRate.toFixed(3)+","+
    car.pitch.toFixed(3)+","+car.roll.toFixed(3)+","+car.steer.toFixed(3)+","+
    (brakingNow?1:0)+","+lOn+","+S.carIdx+","+S.paintIdx;
  try{ws.send(pkt);}catch(_){}
}

let wsReconnTmr=0, wsPingTmr=0;
function stopPingTimer(){
  if(wsPingTmr){try{clearInterval(wsPingTmr);}catch(_){} wsPingTmr=0;}
}
function sendPingProbe(){
  const ws=mpNet.ws;
  if(!ws||ws.readyState!==1||(ws.bufferedAmount||0)>64)return;
  const now=performance.now();
  mpNet.lastPingTx=now;
  try{ws.send("Q,"+Math.round(now));}catch(_){}
}
function closeMpWsClean(){
  clearTimeout(wsReconnTmr);
  stopPingTimer();
  if(mpNet.ws && (mpNet.ws.readyState===0||mpNet.ws.readyState===1)){
    try{mpNet.ws.close(1000,"bye");}catch(_){}
  }
}
if(typeof addEventListener==="function"){
  addEventListener("pagehide",closeMpWsClean);
  addEventListener("beforeunload",closeMpWsClean);
}

function connectMpWs(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http")||typeof WebSocket==="undefined")return;
  if(mpNet.rejected)return;
  if(mpNet.ws && (mpNet.ws.readyState===0||mpNet.ws.readyState===1))return;
  try{
    const ws=new WebSocket("ws://"+location.hostname+":82/?cid="+encodeURIComponent(mpNet.cid));
    mpNet.ws=ws;
    ws.onopen=()=>{
      mpNet.wsHw=true;
      sendPingProbe();
      stopPingTimer();
      wsPingTmr=setInterval(sendPingProbe,950);
    };
    ws.onmessage=ev=>{
      const msg=String(ev.data||"");
      if(msg.startsWith("Q,")){
        const rtt=clamp(Math.round(performance.now()-(+msg.slice(2)||0)),0,2999);
        mpNet.pingMs=mpNet.pingMs<0?rtt:lerp(mpNet.pingMs,rtt,0.35);
        updatePingUi();
        return;
      }
      if(msg.startsWith("H,")){
        mpNet.wsHw=true;
        applyHwMask(parseInt(msg.slice(2),10)||0);
        return;
      }
      if(msg.startsWith("S,")){
        const p=msg.split(",");
        if(p.length>=15){
          const first=!peer.active||peer.recvAt===0;
          peer.active=true;
          peer.tx=+p[1]; peer.ty=+p[2]; peer.tz=+p[3]; peer.tyaw=+p[4];
          peer.tspd=+p[5]; peer.tacc=+p[6]; peer.tyawRate=+p[7];
          peer.tpitch=+p[8]; peer.troll=+p[9]; peer.tsteer=+p[10];
          peer.brk=+p[11]|0; peer.lgt=+p[12]|0;
          const nc=+p[13]|0, npt=+p[14]|0;
          peer.recvAt=performance.now();

          // Forward-predict received snapshot by estimated one-way transit latency along curved arc
          const latSec=clamp((mpNet.pingMs>=0?mpNet.pingMs:40)*0.0008,0.012,0.25);
          const pSpd=clamp(peer.tspd+peer.tacc*latSec*0.5,-15,51.67);
          const mYaw=peer.tyaw+peer.tyawRate*latSec*0.5;
          peer.gx=peer.tx+Math.sin(mYaw)*pSpd*latSec;
          peer.gz=peer.tz+Math.cos(mYaw)*pSpd*latSec;
          peer.gy=peer.ty;
          peer.gyaw=peer.tyaw+peer.tyawRate*latSec;
          peer.gspd=pSpd; peer.gacc=peer.tacc; peer.gyawRate=peer.tyawRate;

          if(first || Math.hypot(peer.gx-peer.x,peer.gz-peer.z)>28){
            peer.x=peer.gx; peer.y=peer.gy; peer.z=peer.gz; peer.yaw=peer.gyaw;
            peer.spd=peer.gspd; peer.vx=Math.sin(peer.yaw)*peer.spd; peer.vz=Math.cos(peer.yaw)*peer.spd;
            peer.pitch=peer.tpitch; peer.roll=peer.troll; peer.steer=peer.tsteer;
          }
          if(nc!==peer.carIdx||npt!==peer.paintIdx){
            peer.carIdx=nc; peer.paintIdx=npt;
            if(isPassenger())buildVehicleMeshes();
          }else{peer.carIdx=nc; peer.paintIdx=npt;}
          if(mpNet.pendingSpawn && mpNet.role==="drive"){
            mpNet.pendingSpawn=false;
            spawnNearPeer();
          }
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
        if(typeof d.hw==="number"){mpNet.wsHw=true;applyHwMask(d.hw);}
        if(d.cfg && typeof d.cfg==="object" && Object.keys(d.cfg).length>0) applySharedCfg(d.cfg,false);
        if(mpNet.id===2 && !mpNet.role){elRoleDlg.classList.add("show");}
        else{elRoleDlg.classList.remove("show");}
        syncDrawer(); syncMpUi();
      }else if(d.t==="peer"){
        const wasPass=isPassenger();
        mpNet.peerPresent=!!d.present; mpNet.peerRole=d.role||"";
        if(!mpNet.peerPresent){peer.active=false;peer.recvAt=0;}
        else{
          mpNet.lastTx=0;sendCarState();
          if(mpNet.id===1 && mpNet.peerRole==="pass" && mp.idx>=0) sendMusicSync();
        }
        if(wasPass && !isPassenger())buildVehicleMeshes();
        syncMpUi();
      }else if(d.t==="cfg" && d.d){
        applySharedCfg(d.d,false);
      }else if(d.t==="mus"){
        applyRemoteMusic(d);
      }else if(d.t==="mp3sync"){
        fetchMp3List();
      }
    };
    ws.onclose=()=>{
      stopPingTimer();
      if(mpNet.ws===ws)mpNet.ws=null;
      if(!mpNet.rejected){
        mpNet.peerPresent=false; peer.active=false;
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
      if(cfgObj && typeof cfgObj==="object" && Object.keys(cfgObj).length>0){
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

