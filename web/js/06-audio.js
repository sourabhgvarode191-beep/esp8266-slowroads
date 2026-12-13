/* ==================== Web Audio Engine & Apple-Style MP3 Player ==================== */
const aud={ctx:null,engGain:null,engOsc1:null,engOsc2:null,windGain:null,gravelGain:null,rainGain:null};
function initAudio(){
  if(aud.ctx)return;
  const AC=window.AudioContext||window.webkitAudioContext;
  if(!AC)return;
  const ctx=new AC();
  aud.ctx=ctx;
  const filt=ctx.createBiquadFilter(); filt.type="lowpass"; filt.frequency.value=180;
  const eg=ctx.createGain(); eg.gain.value=0; filt.connect(eg); eg.connect(ctx.destination);
  const o1=ctx.createOscillator(), o2=ctx.createOscillator();
  o1.type="sawtooth"; o2.type="triangle"; o1.frequency.value=55; o2.frequency.value=110;
  o1.connect(filt); o2.connect(filt); o1.start(); o2.start();
  const len=ctx.sampleRate*2, buf=ctx.createBuffer(1,len,ctx.sampleRate), ch=buf.getChannelData(0);
  for(let i=0;i<len;i++)ch[i]=Math.random()*2-1;
  const mkNoise=(type,freq,q)=>{
    const ns=ctx.createBufferSource(); ns.buffer=buf; ns.loop=true;
    const f=ctx.createBiquadFilter(); f.type=type; f.frequency.value=freq; f.Q.value=q;
    const g=ctx.createGain(); g.gain.value=0; ns.connect(f); f.connect(g); g.connect(ctx.destination); ns.start();
    return{f,g};
  };
  const w=mkNoise("bandpass",320,0.7), gr=mkNoise("lowpass",260,0.7), rn=mkNoise("bandpass",1100,0.5);
  aud.engFilt=filt; aud.engGain=eg; aud.engOsc1=o1; aud.engOsc2=o2;
  aud.windGain=w.g; aud.windFilt=w.f; aud.gravelGain=gr.g; aud.gravelFilt=gr.f; aud.rainGain=rn.g;
}
function updateAudio(spdAbs,throt,onRoad,boosting,isRain){
  if(!aud.ctx||S.muted){
    if(aud.engGain){
      const t=aud.ctx.currentTime;
      aud.engGain.gain.setTargetAtTime(0,t,0.08);
      aud.windGain.gain.setTargetAtTime(0,t,0.08);
      aud.gravelGain.gain.setTargetAtTime(0,t,0.08);
      aud.rainGain.gain.setTargetAtTime(0,t,0.08);
    }
    return;
  }
  if(aud.ctx.state==="suspended")aud.ctx.resume();
  const t=aud.ctx.currentTime, gearFrac=((spdAbs*3.6)%38)/38;
  const baseHz=42+spdAbs*1.45+gearFrac*24+throt*14+(boosting?24:0);
  aud.engOsc1.frequency.setTargetAtTime(baseHz,t,0.06);
  aud.engOsc2.frequency.setTargetAtTime(baseHz*1.99,t,0.06);
  aud.engFilt.frequency.setTargetAtTime(140+spdAbs*8+throt*160+(boosting?180:0),t,0.08);
  aud.engGain.gain.setTargetAtTime(0.032+throt*0.024+(boosting?0.018:0),t,0.08);
  const wAmt=clamp((spdAbs-8)/34,0,1);
  aud.windFilt.frequency.setTargetAtTime(260+wAmt*680,t,0.1);
  aud.windGain.gain.setTargetAtTime(wAmt*0.045,t,0.1);
  const gAmt=onRoad?clamp(spdAbs/45,0,0.3)*0.015:clamp(spdAbs/18,0,1)*0.08;
  aud.gravelFilt.frequency.setTargetAtTime(onRoad?180:460,t,0.08);
  aud.gravelGain.gain.setTargetAtTime(gAmt,t,0.08);
  aud.rainGain.gain.setTargetAtTime(isRain?0.026:0,t,0.2);
}

/* ==================== MP3 Player Engine (ESP8266 LittleFS) ==================== */
const mp={
  audio:typeof Audio!=="undefined"?new Audio():null,
  tracks:[],
  idx:-1,
  mode:0, // 0 One & Stop, 1 In Row, 2 Loop All, 3 Loop 1
  pinned:false,
  hideTmr:0,
  totalB:0, usedB:0, freeB:0,
  cache:new Map(),
  caching:false,
  uploading:false
};
const elMpPop=document.getElementById("musicPop");
const elMpTitle=document.getElementById("mpTitle");
const elMpTime=document.getElementById("mpTime");
const elMpFill=document.getElementById("mpFill");
const elMpPlay=document.getElementById("mpPlay");
const elMpMode=document.getElementById("mpMode");
const elMpModeLbl=document.getElementById("mpModeLbl");
const elTrackList=document.getElementById("trackList");

function fmtTime(sec){
  if(!Number.isFinite(sec)||sec<0)return "0:00";
  const m=(sec/60)|0, s=(sec%60)|0;
  return m+":"+(s<10?"0":"")+s;
}
function showMpPopup(autoHide=true){
  elMpPop.classList.add("show");
  clearTimeout(mp.hideTmr);
  if(autoHide && !mp.pinned){
    mp.hideTmr=setTimeout(()=>elMpPop.classList.remove("show"),4500);
  }
}
function toggleMpPopup(){
  if(elMpPop.classList.contains("show") && !mp.pinned) elMpPop.classList.remove("show");
  else showMpPopup(true);
}
function renderTrackList(){
  elTrackList.innerHTML="";
  if(mp.tracks.length===0){
    elTrackList.innerHTML="<div style='font-size:11px;color:var(--mut);padding:4px 0'>No MP3s on ESP flash yet. Upload above.</div>";
    return;
  }
  mp.tracks.forEach((tr,i)=>{
    const row=document.createElement("div");
    row.className="trk"+(i===mp.idx?" cur":"");
    const cMark=mp.cache.has(tr.id)?" · cached":"";
    const nm=document.createElement("span"); nm.className="trk-name"; nm.textContent=(i+1)+". "+tr.name;
    const sz=document.createElement("span"); sz.className="trk-sz"; sz.textContent=(tr.size/1024).toFixed(0)+"KB"+cMark;
    const del=document.createElement("button"); del.className="trk-del"; del.textContent="✕";
    del.onclick=(ev)=>{ev.stopPropagation();deleteTrack(tr.id,tr.name);};
    row.onclick=()=>{playTrack(i,false);};
    row.appendChild(nm); row.appendChild(sz); row.appendChild(del);
    elTrackList.appendChild(row);
  });
}
function updateStorageUi(){
  const mb=b=>(b/1048576).toFixed(2);
  const pct=mp.totalB>0?Math.min(100,Math.round(mp.usedB/mp.totalB*100)):0;
  document.getElementById("storTxt").textContent=mp.totalB?`Used ${mb(mp.usedB)} MB / ${mb(mp.totalB)} MB · Free ${mb(mp.freeB)} MB`:"Storage: Offline";
  document.getElementById("storPct").textContent=pct+"%";
  document.getElementById("storFill").style.width=pct+"%";
}
function trackUrl(tr){
  const hit=mp.cache.get(tr.id);
  return (hit && hit.size===tr.size)?hit.url:"/api/mp3/play?id="+tr.id;
}
function openMpDb(){
  if(typeof indexedDB==="undefined")return Promise.resolve(null);
  return new Promise(res=>{
    try{
      const req=indexedDB.open("sr_mp3_cache",1);
      req.onupgradeneeded=()=>{try{req.result.createObjectStore("tracks");}catch(_){}};
      req.onsuccess=()=>res(req.result);
      req.onerror=()=>res(null);
    }catch(_){res(null);}
  });
}
function idbGet(db,key){
  if(!db)return Promise.resolve(null);
  return new Promise(res=>{
    try{
      const r=db.transaction("tracks","readonly").objectStore("tracks").get(key);
      r.onsuccess=()=>res(r.result||null); r.onerror=()=>res(null);
    }catch(_){res(null);}
  });
}
function idbPut(db,key,blob){
  if(!db)return;
  try{db.transaction("tracks","readwrite").objectStore("tracks").put(blob,key);}catch(_){}
}
async function precacheMp3s(){
  if(mp.caching||mp.uploading||typeof location==="undefined"||!location.protocol.startsWith("http")||typeof URL==="undefined"||!URL.createObjectURL)return;
  mp.caching=true;
  try{
    const db=await openMpDb();
    for(let i=0;i<mp.tracks.length;i++){
      if(mp.uploading)break;
      const tr=mp.tracks[i];
      const hit=mp.cache.get(tr.id);
      if(hit && hit.size===tr.size)continue;
      const key=tr.id+"_"+tr.size;
      let blob=await idbGet(db,key);
      if(!blob){
        if(mpNet.peerPresent && tr.size>65536)continue;
        if(mpNet.peerPresent)await new Promise(r=>setTimeout(r,140));
        if(mp.uploading)break;
        try{
          const res=await fetch("/api/mp3/play?id="+tr.id);
          if(!res.ok)continue;
          blob=await res.blob();
          if(mp.uploading)break;
          idbPut(db,key,blob);
        }catch(_){break;}
      }
      if(blob){
        if(hit)try{URL.revokeObjectURL(hit.url);}catch(_){}
        mp.cache.set(tr.id,{url:URL.createObjectURL(blob),size:tr.size});
        if(elDrawer.classList.contains("open"))renderTrackList();
      }
    }
  }finally{mp.caching=false;}
}
function fetchMp3List(){
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return Promise.resolve();
  return fetch("/api/mp3/list").then(r=>r.json()).then(d=>{
    mp.tracks=d.tracks||[];
    mp.totalB=d.total||0; mp.usedB=d.used||0; mp.freeB=d.free||0;
    const valid=new Set(mp.tracks.map(t=>t.id));
    for(const [id,c] of mp.cache){
      const tr=mp.tracks.find(t=>t.id===id);
      if(!valid.has(id)||(tr&&c.size!==tr.size)){
        if(typeof URL!=="undefined"&&URL.revokeObjectURL)try{URL.revokeObjectURL(c.url);}catch(_){}
        mp.cache.delete(id);
      }
    }
    if(mp.idx>=mp.tracks.length)mp.idx=mp.tracks.length-1;
    updateStorageUi();
    renderTrackList();
    if(mp.pendingMus && isPassSyncMusic()){const pm=mp.pendingMus;mp.pendingMus=null;applyRemoteMusic(pm);}
    precacheMp3s();
  }).catch(()=>{});
}
function sendMusicSync(forcePlay){
  if(!isPassSyncMusic()||!mpNet.ws||mpNet.ws.readyState!==1)return;
  const tr=(mp.idx>=0&&mp.tracks[mp.idx])?mp.tracks[mp.idx]:null;
  const pl=forcePlay!==undefined?(forcePlay?1:0):(mp.audio&&!mp.audio.paused?1:0);
  const pos=mp.audio&&Number.isFinite(mp.audio.currentTime)?+mp.audio.currentTime.toFixed(2):0;
  try{
    mpNet.ws.send(JSON.stringify({t:"mus",id:tr?tr.id:0,pl,pos,m:mp.mode,seq:++mpNet.musSeq}));
  }catch(_){}
}
function applyRemoteMusic(msg){
  if(!msg||!isPassSyncMusic())return;
  if(typeof msg.m==="number" && msg.m!==mp.mode) setMpMode(msg.m,true);
  if(msg.id>0){
    const i=mp.tracks.findIndex(t=>t.id===msg.id);
    if(i<0){mp.pendingMus=msg;return;}
    if(i>=0){
      const changed=(mp.idx!==i || !mp.audio.src);
      if(changed){
        mp.idx=i;
        const tr=mp.tracks[i];
        mp.audio.src=trackUrl(tr);
        mp.audio.loop=(mp.mode===3);
        elMpTitle.textContent=tr.name;
        renderTrackList();
      }
      if(mp.audio){
        const curT=mp.audio.currentTime||0;
        if(changed || Math.abs(curT-(msg.pos||0))>1.2){
          const setSeek=()=>{try{mp.audio.currentTime=msg.pos||0;}catch(_){}};
          if(mp.audio.readyState>=1)setSeek();
          else mp.audio.addEventListener("loadedmetadata",setSeek,{once:true});
        }
        if(msg.pl){mp.audio.play().catch(()=>{});}
        else{mp.audio.pause();}
      }
      showMpPopup(true);
    }
  }
}
function playTrack(index,fromRemote=false){
  if(!mp.audio||mp.tracks.length===0){if(!fromRemote)toast("Upload MP3s in Settings");return;}
  const i=((index%mp.tracks.length)+mp.tracks.length)%mp.tracks.length;
  mp.idx=i;
  const tr=mp.tracks[i];
  mp.audio.src=trackUrl(tr);
  mp.audio.loop=(mp.mode===3);
  mp.audio.play().catch(()=>{});
  elMpTitle.textContent=tr.name;
  renderTrackList();
  showMpPopup(true);
  if(!fromRemote)sendMusicSync(true);
}
function toggleMusicPlay(fromRemote=false){
  if(!mp.audio)return false;
  if(mp.tracks.length===0)return false;
  if(mp.idx<0){playTrack(0,fromRemote);return true;}
  const wantPlay=mp.audio.paused;
  if(wantPlay){mp.audio.play().catch(()=>{});}
  else{mp.audio.pause();}
  showMpPopup(true);
  if(!fromRemote)sendMusicSync(wantPlay);
  return true;
}
function seekFraction(frac,fromRemote=false){
  if(!mp.audio||mp.idx<0||!Number.isFinite(mp.audio.duration)||mp.audio.duration<=0)return;
  mp.audio.currentTime=clamp(frac,0,0.99)*mp.audio.duration;
  showMpPopup(true);
  if(!fromRemote)sendMusicSync();
}
let confFn=null;
const elConf=document.getElementById("confDlg"), elConfMsg=document.getElementById("confMsg");
document.getElementById("confCancel").onclick=()=>{elConf.classList.remove("show");confFn=null;};
document.getElementById("confOk").onclick=()=>{const fn=confFn;elConf.classList.remove("show");confFn=null;if(fn)fn();};
elConf.onclick=e=>{if(e.target===elConf){elConf.classList.remove("show");confFn=null;}};
function confirmDel(msg,fn){elConfMsg.textContent=msg;confFn=fn;elConf.classList.add("show");}

function setMpMode(m,fromRemote=false){
  mp.mode=((m%4)+4)%4; S.mpMode=mp.mode;
  if(mp.audio)mp.audio.loop=(mp.mode===3);
  elMpMode.textContent=MODE_SHORT[mp.mode];
  elMpModeLbl.textContent=MODE_NAMES[mp.mode];
  [...document.getElementById("segMpMode").children].forEach(b=>b.classList.toggle("act",+b.dataset.m===mp.mode));
  showMpPopup(true);
  saveLocalCfg();
  if(!fromRemote)sendMusicSync();
}
function deleteTrack(id,name){
  if(typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  confirmDel(`Are you sure you want to delete "${name||"this audio file"}"?`,()=>{
    if(mp.idx>=0 && mp.tracks[mp.idx] && mp.tracks[mp.idx].id===id){
      if(mp.audio){mp.audio.pause();mp.audio.src="";}
      mp.idx=-1; elMpTitle.textContent="No Track Loaded";
    }
    const c=mp.cache.get(id);
    if(c){if(typeof URL!=="undefined"&&URL.revokeObjectURL)try{URL.revokeObjectURL(c.url);}catch(_){}mp.cache.delete(id);}
    fetch("/api/mp3/delete?id="+id,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"id="+id}).then(()=>fetchMp3List()).catch(()=>{});
  });
}
if(mp.audio){
  mp.audio.volume=0.85;
  mp.audio.addEventListener("play",()=>{elMpPop.classList.add("playing");elMpPlay.textContent="⏸";});
  mp.audio.addEventListener("pause",()=>{elMpPop.classList.remove("playing");elMpPlay.textContent="▶";});
  mp.audio.addEventListener("timeupdate",()=>{
    const d=mp.audio.duration||0, c=mp.audio.currentTime||0;
    elMpTime.textContent=fmtTime(c)+" / "+fmtTime(d);
    elMpFill.style.width=(d>0?(c/d*100):0)+"%";
  });
  mp.audio.addEventListener("ended",()=>{
    const leader=!isPassSyncMusic()||mpNet.id===1||mpNet.role!=="pass";
    if(mp.mode===0){
      elMpPop.classList.remove("playing"); elMpPlay.textContent="▶";
    }else if(mp.mode===1){
      if(mp.idx+1<mp.tracks.length){if(leader)playTrack(mp.idx+1,false);}
      else{elMpPop.classList.remove("playing");elMpPlay.textContent="▶";}
    }else if(mp.mode===2){
      if(leader)playTrack(mp.idx+1,false);
    }
  });
}

document.getElementById("mpPlay").onclick=()=>toggleMusicPlay(false);
document.getElementById("mpPrev").onclick=()=>{if(mp.tracks.length)playTrack(mp.idx-1,false);};
document.getElementById("mpNext").onclick=()=>{if(mp.tracks.length)playTrack(mp.idx+1,false);};
document.getElementById("mpMode").onclick=()=>setMpMode(mp.mode+1,false);
document.getElementById("mpClose").onclick=()=>{mp.pinned=false;document.getElementById("mpPin").classList.remove("act");elMpPop.classList.remove("show");};
document.getElementById("mpPin").onclick=()=>{
  mp.pinned=!mp.pinned;
  document.getElementById("mpPin").classList.toggle("act",mp.pinned);
  if(mp.pinned)showMpPopup(false); else showMpPopup(true);
};
document.getElementById("mpProg").onclick=e=>{
  const r=e.currentTarget.getBoundingClientRect();
  seekFraction((e.clientX-r.left)/r.width,false);
};
document.getElementById("segMpMode").onclick=e=>{
  const m=e.target.dataset.m; if(m===undefined)return;
  setMpMode(+m,false);
};
document.getElementById("rngVol").oninput=e=>{S.mpVol=+e.target.value;if(mp.audio)mp.audio.volume=S.mpVol;saveLocalCfg();};
document.getElementById("btnClrMp3").onclick=()=>{
  if(typeof location==="undefined"||!location.protocol.startsWith("http")||mp.tracks.length===0)return;
  confirmDel(`Are you sure you want to delete all ${mp.tracks.length} audio file(s)?`,()=>{
    if(mp.audio){mp.audio.pause();mp.audio.src="";}
    mp.idx=-1; elMpTitle.textContent="No Track Loaded";
    for(const c of mp.cache.values()){if(typeof URL!=="undefined"&&URL.revokeObjectURL)try{URL.revokeObjectURL(c.url);}catch(_){}}
    mp.cache.clear();
    fetch("/api/mp3/clear",{method:"POST"}).then(()=>fetchMp3List()).catch(()=>{});
  });
};
document.getElementById("mp3Input").onchange=async e=>{
  const files=[...e.target.files];
  e.target.value="";
  if(!files.length||typeof location==="undefined"||!location.protocol.startsWith("http"))return;
  const st=document.getElementById("upStat");
  let okCnt=0;
  mp.uploading=true;
  try{
    for(let i=0;i<files.length;i++){
      const f=files[i];
      st.textContent=`Uploading ${i+1}/${files.length}: ${f.name}...`;
      const fd=new FormData();
      fd.append("file",f,f.name);
      try{
        const res=await fetch("/api/mp3/upload",{method:"POST",body:fd});
        const data=await res.json();
        if(!res.ok||!data.ok){
          st.textContent=data.err||"Storage full — stopped upload";
          toast(st.textContent);
          break;
        }
        okCnt++;
      }catch(_){
        st.textContent="Upload failed";
        break;
      }
    }
  }finally{mp.uploading=false;}
  await fetchMp3List();
  if(okCnt>0){
    st.textContent=`Uploaded ${okCnt} file(s)`;
    toast(`Uploaded ${okCnt} MP3(s)`);
    if(mp.idx<0 && mp.tracks.length>0){elMpTitle.textContent=mp.tracks[0].name;}
  }
};

