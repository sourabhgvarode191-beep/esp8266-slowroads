/* ==================== Input & ESP8266 Hardware Switches ==================== */
const keys=Object.create(null);
const touch={l:false,r:false,g:false,b:false};
const hw={w:false,a:false,d:false,mask:0,live:false};

function musicWantsSpace(){
  if(S.spaceMode==="music")return true;
  if(S.spaceMode==="brake")return false;
  return mp.tracks.length>0 && (mp.idx>=0 || elMpPop.classList.contains("show"));
}

addEventListener("keydown",e=>{
  if(e.repeat)return;
  const k=e.code;
  keys[k]=true;
  if((k==="Digit5"||k==="Numpad5")&&!e.shiftKey){toggleUi();}
  else if((k==="Digit5"||k==="Numpad5")&&e.shiftKey){seekFraction(0.5);}
  else if(k>="Digit0"&&k<="Digit9"){
    const num=+k.slice(5);
    seekFraction(num/10);
  }else if(k==="Space" && musicWantsSpace()){
    e.preventDefault();
    toggleMusicPlay();
  }else if(k==="KeyP")toggleMpPopup();
  else if(k==="KeyQ")setWeather(S.weatherIdx-1);
  else if(k==="KeyE")setWeather(S.weatherIdx+1);
  else if(k==="KeyC")cycleCam();
  else if(k==="KeyF")toggleAssist();
  else if(k==="KeyB")cycleBiome();
  else if(k==="KeyV")cycleCar();
  else if(k==="KeyL")toggleLights();
  else if(k==="KeyM")toggleMute();
  else if(k==="KeyR"){if(!isPassenger()){resetToRoad();toast("Returned to road");}}
  else if(k==="KeyN")newWorld();
  else if(k==="KeyG")toggleFs();
  else if(k==="KeyH")toggleMiniBar();
  else if(k==="KeyO"||k==="Backquote")toggleNetDbg();
  if(!S.muted&&!aud.ctx)initAudio();
});
addEventListener("keyup",e=>{keys[e.code]=false;});

function bindTouchBtn(id,prop){
  const el=document.getElementById(id);
  const set=(v)=>{touch[prop]=v;el.classList.toggle("prs",v);if(v&&!S.muted&&!aud.ctx)initAudio();};
  el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);set(true);});
  el.addEventListener("pointerup",e=>{e.preventDefault();set(false);});
  el.addEventListener("pointercancel",()=>set(false));
}
bindTouchBtn("tLeft","l"); bindTouchBtn("tRight","r");
bindTouchBtn("tGas","g");  bindTouchBtn("tBrake","b");

function applyHwMask(m){
  hw.mask=m; hw.w=!!(m&1); hw.a=!!(m&2); hw.d=!!(m&4); hw.live=true;
  const st=document.getElementById("espState");
  if(st)st.textContent="ESP Live";
}
function connectHwSwitches(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  let pollTmr=0;
  const startPoll=()=>{
    if(pollTmr)return;
    pollTmr=setInterval(()=>{
      if(mpNet.wsHw){try{clearInterval(pollTmr);}catch(_){}pollTmr=0;return;}
      fetch("/api/in").then(r=>r.json()).then(d=>{if(d&&typeof d.m==="number")applyHwMask(d.m);}).catch(()=>{});
    },250);
  };
  setTimeout(()=>{
    if(mpNet.wsHw)return;
    if(typeof EventSource!=="undefined"){
      try{
        const es=new EventSource("http://"+location.hostname+":81/");
        es.onmessage=e=>{applyHwMask(parseInt(e.data,10)||0);};
        es.onerror=()=>{es.close();startPoll();};
      }catch(_){startPoll();}
    }else{startPoll();}
  },4200);
}

/* ==================== UI & Settings Actions ==================== */
const elSpd=document.getElementById("spd");
const elTrip=document.getElementById("trip");
const elTotal=document.getElementById("totalKm");
const elMiniMeta=document.getElementById("miniMeta");
const elMiniBar=document.getElementById("miniBar");
const elSurf=document.getElementById("surfTxt");
const elBiome=document.getElementById("biomeTxt");
const elWeather=document.getElementById("weatherTxt");
const elFps=document.getElementById("fpsTxt");
const elPing=document.getElementById("pingTxt");
const elMiniPing=document.getElementById("miniPing");
const elSeed=document.getElementById("seedChip");
const elCamChip=document.getElementById("camChip");
const elAssistChip=document.getElementById("assistChip");
const elToast=document.getElementById("toast");
const elFullUi=document.getElementById("fullUi");
const elDrawer=document.getElementById("drawer");
const elTouch=document.getElementById("touchUi");

let toastTmr=0;
function toast(msg){
  elToast.textContent=msg;
  elToast.classList.add("show");
  clearTimeout(toastTmr);
  toastTmr=setTimeout(()=>elToast.classList.remove("show"),1600);
}

function clearWorldChunks(){
  for(const c of terrainChunks.values())delBuf(c);
  for(const c of roadChunks.values())delBuf(c);
  for(const c of cloudChunks.values())delBuf(c);
  terrainChunks.clear(); roadChunks.clear(); cloudChunks.clear();
}

function initWorld(seed){
  S.seed=seed;
  S.noise=new Noise2D(seed);
  const r=mulberry32(seed+99);
  S.phases=[r()*6.283,r()*6.283,r()*6.283,r()*6.283,r()*6.283];
  S.trk={
    curvMul:0.78+r()*0.40,
    gradeMul:0.65+r()*0.33,
    freqMul:0.85+r()*0.32,
    hillAmpMul:0.78+r()*0.38,
    zoneLen:420+r()*220,
    elevOff:r()*12.0
  };
  posSpine.length=0; negSpine.length=0;
  posFinalK=-1; negFinalK=0;
  clearWorldChunks();
  ensureSpineRange(-180,320);
  elSeed.textContent="#"+seed;
  const nd0=getNode(0), lo0=laneOffset();
  car.x=nd0.x+nd0.nx*lo0;
  car.z=nd0.z+nd0.nz*lo0;
  resetToRoad();
}

function rebuildTerrainOnly(){
  const keepS=car.s||0;
  const keepK=Math.round(keepS/DS);
  const maxK=Math.max(320,keepK+180,posSpine.length?posSpine[posSpine.length-1].k:320);
  const minK=Math.min(-180,keepK-180,negSpine.length?negSpine[negSpine.length-1].k:-180);
  posSpine.length=0; negSpine.length=0;
  posFinalK=-1; negFinalK=0;
  clearWorldChunks();
  ensureSpineRange(minK,maxK);
  if(!isPassenger()){
    const nd=getNode(keepK), lo=laneOffset();
    car.x=nd.x+nd.nx*lo;
    car.z=nd.z+nd.nz*lo;
    resetToRoad();
    if(mpNet.ws && mpNet.ws.readyState===1){mpNet.lastTx=0;sendCarState();}
  }else{
    car.y=getGroundHeight(car.x,car.z);
    car.prevGY=car.y;
  }
  if(peer.active)peer.y=getGroundHeight(peer.x,peer.z);
}

function applyBiome(idx,fromRemote=false){
  const next=((idx|0)%BIOMES.length+BIOMES.length)%BIOMES.length;
  const changed=next!==S.biomeIdx;
  S.biomeIdx=next;
  elBiome.textContent=BIOMES[next].name;
  if(changed)rebuildTerrainOnly();
  syncDrawer();
  try{localStorage.setItem("sr_shared_cfg",JSON.stringify(pickKeys(SHARED_CFG_KEYS)));}catch(_){}
  if(!fromRemote){
    sendBiomeReliable(next);
    saveSharedCfg();
    toast("World: "+BIOMES[next].name);
  }else if(changed){
    toast("World: "+BIOMES[next].name);
  }
}
function setBiome(idx){applyBiome(idx,false);}
function cycleBiome(){setBiome(S.biomeIdx+1);}

function applyWeather(idx,fromRemote=false){
  const next=((idx|0)%WEATHERS.length+WEATHERS.length)%WEATHERS.length;
  const changed=next!==S.weatherIdx;
  S.weatherIdx=next;
  elWeather.textContent=WEATHERS[next].name;
  if(changed){
    for(const c of cloudChunks.values())delBuf(c);
    cloudChunks.clear();
  }
  syncDrawer();
  try{localStorage.setItem("sr_shared_cfg",JSON.stringify(pickKeys(SHARED_CFG_KEYS)));}catch(_){}
  if(!fromRemote){
    sendWeatherReliable(next);
    saveSharedCfg();
    toast("Weather: "+WEATHERS[next].name);
  }else if(changed){
    toast("Weather: "+WEATHERS[next].name);
  }
}
function setWeather(idx){applyWeather(idx,false);}

function setCar(idx){
  S.carIdx=(idx+CAR_DEFS.length)%CAR_DEFS.length;
  buildVehicleMeshes();
  syncDrawer();
  saveLocalCfg();
  toast("Vehicle: "+CAR_DEFS[S.carIdx].name);
}
function cycleCar(){setCar(S.carIdx+1);}

function setCam(idx){
  S.camIdx=(idx+CAM_NAMES.length)%CAM_NAMES.length;
  elCamChip.textContent=CAM_NAMES[S.camIdx];
  document.getElementById("btnCam").innerHTML=CAM_NAMES[S.camIdx]+' <span class="kbd">C</span>';
  syncDrawer();
  saveLocalCfg();
  toast("View: "+CAM_NAMES[S.camIdx]);
}
function cycleCam(){setCam(S.camIdx+1);}

function setAssist(m){
  if(isPassenger()){toast("Passenger: View & Settings Only");return;}
  S.assist=((m%4)+4)%4;
  if(S.assist===2) S.cruiseSpd=clamp(Math.abs(car.speed),16,33.33);
  const nm=ASSIST_NAMES[S.assist];
  elAssistChip.textContent=nm;
  const bt=document.getElementById("btnAuto");
  bt.innerHTML=nm+' <span class="kbd">F</span>';
  bt.classList.toggle("on",S.assist>0);
  syncDrawer();
  saveLocalCfg();
  toast(S.assist===0?"Manual Control":S.assist===1?"Auto-Steer Lane Assist":S.assist===2?`Cruise Control (${Math.round(S.cruiseSpd*3.6)} km/h)`:"Autopilot ON");
}
function toggleAssist(){setAssist(S.assist+1);}

function toggleLights(){
  const cur=S.lightsManual!==null?S.lightsManual:!!BIOMES[S.biomeIdx].lights;
  S.lightsManual=!cur;
  document.getElementById("btnLights").classList.toggle("on",S.lightsManual);
  saveSharedCfg();
  toast(S.lightsManual?"Headlights ON":"Headlights OFF");
}
function toggleMute(){
  S.muted=!S.muted;
  if(!S.muted)initAudio();
  document.getElementById("btnMute").classList.toggle("on",!S.muted);
  saveLocalCfg();
  toast(S.muted?"Sound Muted":"Sound ON");
}
function newWorld(){
  const ns=1000+((Math.random()*8999)|0);
  S.tripM=0;
  initWorld(ns);
  saveSharedCfg();
  toast("New Road #"+ns);
}
function toggleUi(){
  S.uiOpen=!S.uiOpen;
  elFullUi.classList.toggle("open",S.uiOpen);
  if(!S.uiOpen)elDrawer.classList.remove("open");
}
function toggleMiniBar(){elMiniBar.classList.toggle("hide");}

const segBiomes=document.getElementById("segBiomes");
BIOMES.forEach((b,i)=>{const bt=document.createElement("button");bt.textContent=b.name;bt.onclick=()=>setBiome(i);segBiomes.appendChild(bt);});
const segWeather=document.getElementById("segWeather");
WEATHERS.forEach((w,i)=>{const bt=document.createElement("button");bt.textContent=w.name;bt.onclick=()=>setWeather(i);segWeather.appendChild(bt);});
const segCams=document.getElementById("segCams");
CAM_NAMES.forEach((c,i)=>{const bt=document.createElement("button");bt.textContent=c;bt.onclick=()=>setCam(i);segCams.appendChild(bt);});
const segAssist=document.getElementById("segAssist");
ASSIST_NAMES.forEach((a,i)=>{const bt=document.createElement("button");bt.textContent=a;bt.onclick=()=>setAssist(i);segAssist.appendChild(bt);});
const segCars=document.getElementById("segCars");
CAR_DEFS.forEach((c,i)=>{const bt=document.createElement("button");bt.textContent=c.name;bt.onclick=()=>setCar(i);segCars.appendChild(bt);});
const swEl=document.getElementById("swatches");
CAR_PAINTS.forEach((c,i)=>{
  const d=document.createElement("div"); d.className="sw";
  d.style.background=`rgb(${(c[0]*255)|0},${(c[1]*255)|0},${(c[2]*255)|0})`;
  d.onclick=()=>{S.paintIdx=i;buildVehicleMeshes();syncDrawer();saveLocalCfg();};
  swEl.appendChild(d);
});

const setSeg=(id,attr,val)=>{const el=document.getElementById(id);if(el)[...el.children].forEach(b=>b.classList.toggle("act",String(b.dataset[attr])===String(val)));};

function syncDrawer(){
  [...segBiomes.children].forEach((b,i)=>b.classList.toggle("act",i===S.biomeIdx));
  [...segWeather.children].forEach((b,i)=>b.classList.toggle("act",i===S.weatherIdx));
  [...segCams.children].forEach((b,i)=>b.classList.toggle("act",i===S.camIdx));
  [...segAssist.children].forEach((b,i)=>b.classList.toggle("act",i===S.assist));
  [...segCars.children].forEach((b,i)=>b.classList.toggle("act",i===S.carIdx));
  [...swEl.children].forEach((s,i)=>s.classList.toggle("act",i===S.paintIdx));
  const lOn=S.lightsManual!==null?S.lightsManual:!!BIOMES[S.biomeIdx].lights;
  document.getElementById("btnLights").classList.toggle("on",lOn);
  elMiniMeta.textContent=BIOMES[S.biomeIdx].name+" · "+WEATHERS[S.weatherIdx].name;
  elTouch.classList.toggle("show",S.touchOn && !isPassenger());
  setSeg("segTouch","t",S.touchOn?"on":"off");
  setSeg("segCol","c",S.obsCol?1:0);
}

const elPeerChip=document.getElementById("peerChip");
const elMiniPeer=document.getElementById("miniPeer");
const elRoleDlg=document.getElementById("roleDlg");
const elFullDlg=document.getElementById("fullDlg");
const elMpRoleRow=document.getElementById("mpRoleRow");

function syncMpUi(){
  if(mpNet.id===0){
    elPeerChip.style.display="none"; elMpRoleRow.style.display="none"; elMiniPeer.style.display="none";
  }else if(mpNet.id===1){
    elPeerChip.style.display="";
    elPeerChip.textContent=mpNet.peerPresent?(mpNet.peerRole==="pass"?"P1 · +Pass":"P1 · 2P"):"P1 Host";
    elMpRoleRow.style.display="none";
    if(!mpNet.peerPresent)elMiniPeer.style.display="none";
    else if(mpNet.peerRole==="pass"){elMiniPeer.style.display="";elMiniPeer.textContent="Passenger Aboard";}
  }else if(mpNet.id===2){
    elPeerChip.style.display="";
    elPeerChip.textContent=mpNet.role==="pass"?"P2 Passenger":"P2 Driver";
    elMpRoleRow.style.display="flex";
    setSeg("segRole","r",mpNet.role||"drive");
    if(!mpNet.peerPresent)elMiniPeer.style.display="none";
    else if(mpNet.role==="pass"){elMiniPeer.style.display="";elMiniPeer.textContent="With P1 (Passenger)";}
  }
  elTouch.classList.toggle("show",S.touchOn && !isPassenger());
}

function spawnNearPeer(){
  if(!peer.active)return;
  const px=peer.tx, pz=peer.tz, pyaw=peer.tyaw;
  const lo=-laneOffset(), back=6.5;
  const pr=projectToRoad(px - Math.sin(pyaw)*back, pz - Math.cos(pyaw)*back);
  car.x=pr.rx + pr.nx*lo;
  car.z=pr.rz + pr.nz*lo;
  car.yaw=Math.atan2(pr.tx,pr.tz);
  const def=CAR_DEFS[S.carIdx], nfx=Math.sin(car.yaw), nfz=Math.cos(car.yaw), nrx=Math.cos(car.yaw), nrz=-Math.sin(car.yaw);
  const hw=def.wid*0.42, hl=def.len*0.36;
  const hFL=getGroundHeight(car.x+nfx*hl-nrx*hw, car.z+nfz*hl-nrz*hw);
  const hFR=getGroundHeight(car.x+nfx*hl+nrx*hw, car.z+nfz*hl+nrz*hw);
  const hRL=getGroundHeight(car.x-nfx*hl-nrx*hw, car.z-nfz*hl-nrz*hw);
  const hRR=getGroundHeight(car.x-nfx*hl+nrx*hw, car.z-nfz*hl+nrz*hw);
  car.y=(hFL+hFR+hRL+hRR)*0.25; car.prevGY=car.y;
  car.pitch=-Math.atan2((hFL+hFR)*0.5-(hRL+hRR)*0.5, hl*2);
  car.roll=Math.atan2((hFR+hRR)*0.5-(hFL+hRL)*0.5, hw*2);
  car.vx=Math.sin(car.yaw)*peer.tspd; car.vz=Math.cos(car.yaw)*peer.tspd; car.speed=peer.tspd; car.vy=0; car.grounded=true;
  cam.x=car.x-nfx*8.5; cam.z=car.z-nfz*8.5; cam.y=car.y+3.2;
}

function selectRole(role){
  if(mpNet.id!==2)return;
  mpNet.role=role;
  elRoleDlg.classList.remove("show");
  if(!S.muted&&!aud.ctx)initAudio();
  if(role==="pass"){
    mpNet.pendingSpawn=false;
    S.camIdx=1;
    elCamChip.textContent=CAM_NAMES[1];
    document.getElementById("btnCam").innerHTML=CAM_NAMES[1]+' <span class="kbd">C</span>';
    buildVehicleMeshes();
    toast("Joined as Passenger");
  }else{
    buildVehicleMeshes();
    if(peer.active && peer.recvAt>0){spawnNearPeer();mpNet.pendingSpawn=false;}
    else{mpNet.pendingSpawn=true;}
    toast("Joined as Player 2 Driver");
  }
  syncDrawer();
  syncMpUi();
  if(mpNet.ws && mpNet.ws.readyState===1){
    try{mpNet.ws.send(JSON.stringify({t:"role",role}));}catch(_){}
  }
}
document.getElementById("btnJoinDrive").onclick=()=>selectRole("drive");
document.getElementById("btnJoinPass").onclick=()=>selectRole("pass");
document.getElementById("segRole").onclick=e=>{const r=e.target.dataset.r;if(r)selectRole(r);};
document.getElementById("btnRetryFull").onclick=()=>{elFullDlg.classList.remove("show");mpNet.rejected=false;connectMpWs();};

function isFsActive(){
  return !!(document.fullscreenElement||document.webkitFullscreenElement||document.mozFullScreenElement||document.msFullscreenElement);
}
function syncFsUi(){
  const on=isFsActive();
  const b1=document.getElementById("btnFs"), b2=document.getElementById("btnSetFs");
  if(b1){b1.classList.toggle("on",on);b1.innerHTML=(on?"⛶ Exit ":"⛶ Full ")+'<span class="kbd">G</span>';}
  if(b2){b2.classList.toggle("on",on);b2.textContent=on?"⛶ Exit Fullscreen":"⛶ Fullscreen (G)";}
}
function toggleFs(){
  const el=document.documentElement;
  if(!isFsActive()){
    const req=el&&(el.requestFullscreen||el.webkitRequestFullscreen||el.mozRequestFullScreen||el.msRequestFullscreen);
    if(req){
      try{
        const p=req.call(el,{navigationUI:"hide"});
        if(p&&p.catch)p.catch(()=>{const p2=req.call(el);if(p2&&p2.catch)p2.catch(()=>toast("Fullscreen blocked"));});
      }catch(_){try{req.call(el);}catch(__){toast("Fullscreen blocked");}}
    }else toast("Fullscreen unsupported");
  }else{
    const ex=document.exitFullscreen||document.webkitExitFullscreen||document.mozCancelFullScreen||document.msExitFullscreen;
    if(ex)try{ex.call(document);}catch(_){}
  }
}
addEventListener("fullscreenchange",()=>{syncFsUi();resize();});
addEventListener("webkitfullscreenchange",()=>{syncFsUi();resize();});

document.getElementById("btnBiome").onclick=cycleBiome;
document.getElementById("btnWeather").onclick=()=>setWeather(S.weatherIdx+1);
document.getElementById("btnCar").onclick=cycleCar;
document.getElementById("btnCam").onclick=cycleCam;
document.getElementById("btnAuto").onclick=toggleAssist;
document.getElementById("btnLights").onclick=toggleLights;
document.getElementById("btnMute").onclick=toggleMute;
document.getElementById("btnMusic").onclick=toggleMpPopup;
document.getElementById("btnFs").onclick=toggleFs;
document.getElementById("btnSetFs").onclick=toggleFs;
document.getElementById("btnReset").onclick=()=>{if(!isPassenger()){resetToRoad();toast("Returned to road");}};
document.getElementById("btnNew").onclick=newWorld;
const elDbgHud=document.getElementById("dbgHud");
function toggleNetDbg(){
  dbgNet.open=!dbgNet.open;
  if(elDbgHud)elDbgHud.classList.toggle("open",dbgNet.open);
  const b=document.getElementById("btnNetDbg");
  if(b)b.classList.toggle("on",dbgNet.open);
}
document.getElementById("btnNetDbg").onclick=toggleNetDbg;
document.getElementById("btnDbgClose").onclick=toggleNetDbg;
document.getElementById("btnSimBad").onclick=()=>{
  dbgNet.simBad=!dbgNet.simBad;
  const b=document.getElementById("btnSimBad");
  b.textContent="Sim Bad Net: "+(dbgNet.simBad?"ON (150ms±50, 5%)":"OFF");
  b.classList.toggle("on",dbgNet.simBad);
  toast(dbgNet.simBad?"Bad Network Sim ON":"Bad Network Sim OFF");
};
document.getElementById("btnSet").onclick=()=>{elDrawer.classList.toggle("open");if(elDrawer.classList.contains("open"))fetchMp3List();};
document.getElementById("btnCloseSet").onclick=()=>elDrawer.classList.remove("open");
{
  let lpTmr=0, lpFired=false;
  elMiniBar.addEventListener("pointerdown",()=>{
    lpFired=false; clearTimeout(lpTmr);
    lpTmr=setTimeout(()=>{lpFired=true;toggleNetDbg();},650);
  });
  elMiniBar.addEventListener("pointerup",()=>clearTimeout(lpTmr));
  elMiniBar.addEventListener("pointercancel",()=>clearTimeout(lpTmr));
  elMiniBar.onclick=()=>{if(!lpFired)toggleUi();lpFired=false;};
}

document.getElementById("segSide").onclick=e=>{
  const s=e.target.dataset.s; if(s===undefined)return;
  S.driveSide=+s;
  setSeg("segSide","s",S.driveSide);
  buildVehicleMeshes();
  if(!isPassenger())resetToRoad();
  saveSharedCfg();
  toast(S.driveSide===0?"Left Lane (RHD)":"Right Lane (LHD)");
};
document.getElementById("segCol").onclick=e=>{
  const c=e.target.dataset.c; if(c===undefined)return;
  S.obsCol=(+c===1);
  setSeg("segCol","c",S.obsCol?1:0);
  saveSharedCfg();
  toast(S.obsCol?"Collisions ON":"Collisions OFF");
};
document.getElementById("segQual").onclick=e=>{
  const q=e.target.dataset.q; if(q===undefined)return;
  S.qual=+q; setSeg("segQual","q",S.qual); resize(); saveLocalCfg();
};
document.getElementById("segRange").onclick=e=>{
  const r=e.target.dataset.r; if(r===undefined)return;
  S.drawRad=+r; setSeg("segRange","r",S.drawRad); saveLocalCfg();
};
document.getElementById("segTone").onclick=e=>{
  const t=e.target.dataset.t; if(t===undefined)return;
  S.tone=+t; setSeg("segTone","t",S.tone); saveLocalCfg();
};
document.getElementById("segFx").onclick=e=>{
  const f=e.target.dataset.f; if(f===undefined)return;
  S.fxLevel=+f; setSeg("segFx","f",S.fxLevel); saveLocalCfg();
};
document.getElementById("segShad").onclick=e=>{
  const s=e.target.dataset.s; if(s===undefined)return;
  S.shadowsOn=+s; setSeg("segShad","s",S.shadowsOn); saveLocalCfg();
};
document.getElementById("rngFov").oninput=e=>{S.baseFov=+e.target.value; saveLocalCfg();};
document.getElementById("rngSteer").oninput=e=>{S.steerSens=+e.target.value; saveLocalCfg();};
document.getElementById("rngD0").oninput=e=>{
  S.d0=clamp(+e.target.value,10,200)|0;
  document.getElementById("d0Val").textContent=S.d0;
  saveSharedCfg();
};
document.getElementById("segTouch").onclick=e=>{
  const t=e.target.dataset.t; if(!t)return;
  S.touchOn=(t==="on");
  try{localStorage.setItem("sr_touch_manual",t);}catch(_){}
  setSeg("segTouch","t",t);
  elTouch.classList.toggle("show",S.touchOn && !isPassenger());
  saveLocalCfg();
};
document.getElementById("segSpace").onclick=e=>{
  const sp=e.target.dataset.sp; if(!sp)return;
  S.spaceMode=sp;
  setSeg("segSpace","sp",sp);
  saveLocalCfg();
};

