/* ==================== 9 Distinct Biomes, 5 Weathers & 4 Cars ==================== */
const BIOMES=[
  {
    name:"Meadow",
    skyZen:[0.24,0.52,0.88], skyMid:[0.60,0.80,0.96], fog:[0.85,0.90,0.93],
    sunDir:[0.52,0.44,0.73], sunCol:[1.0,0.95,0.84],
    skyAmb:[0.45,0.53,0.63], gndAmb:[0.24,0.28,0.20],
    fogDens:0.00118, drawRadMul:1.05, starAmt:0, lights:0, waterY:null,
    shape:"rolling", amp:34, macroFreq:0.00140, detailAmt:0.15, blendW:110, slopeEnv:0.34, cliffSlope:0.62, snowY:null, peak:null,
    roadHW:4.6, curvMax:0.019, curvFreq:1.00, hairpinAmt:0.55, gradeMax:0.072, gradeFreq:1.00,
    road:[0.19,0.20,0.23], shld:[0.52,0.47,0.38], line:[0.93,0.92,0.88], mid:[0.95,0.77,0.28],
    g1:[0.31,0.54,0.29], g2:[0.46,0.63,0.33], rock:[0.47,0.46,0.44],
    cloudCol:[0.97,0.98,1.0], tipCol:[0.95,0.35,0.18], dustCol:[0.72,0.68,0.58],
    tree:"pineOak", density:0.95, snowTrees:false, night:false
  },
  {
    name:"Canyon",
    skyZen:[0.25,0.46,0.72], skyMid:[0.86,0.64,0.52], fog:[0.95,0.74,0.56],
    sunDir:[-0.62,0.34,0.70], sunCol:[1.0,0.84,0.62],
    skyAmb:[0.48,0.42,0.46], gndAmb:[0.35,0.22,0.16],
    fogDens:0.00102, drawRadMul:1.22, starAmt:0, lights:0, waterY:null,
    shape:"mesa", amp:48, macroFreq:0.00130, detailAmt:0.15, blendW:120, slopeEnv:0.40, cliffSlope:0.46, snowY:null, peak:null,
    roadHW:4.9, curvMax:0.022, curvFreq:1.12, hairpinAmt:0.78, gradeMax:0.082, gradeFreq:1.08,
    road:[0.23,0.21,0.21], shld:[0.72,0.51,0.34], line:[0.94,0.90,0.82], mid:[0.96,0.72,0.30],
    g1:[0.74,0.45,0.27], g2:[0.84,0.60,0.36], rock:[0.58,0.31,0.22],
    cloudCol:[0.98,0.86,0.78], tipCol:[0.95,0.35,0.18], dustCol:[0.82,0.60,0.42],
    tree:"cactus", density:0.75, snowTrees:false, night:false
  },
  {
    name:"Alpine",
    skyZen:[0.17,0.40,0.74], skyMid:[0.56,0.76,0.92], fog:[0.80,0.88,0.95],
    sunDir:[0.45,0.52,0.72], sunCol:[1.0,0.97,0.94],
    skyAmb:[0.46,0.55,0.68], gndAmb:[0.28,0.31,0.36],
    fogDens:0.00116, drawRadMul:1.10, starAmt:0, lights:0, waterY:null,
    shape:"mountain", amp:82, macroFreq:0.00125, detailAmt:0.14, blendW:135, slopeEnv:0.48, cliffSlope:0.52, snowY:36, peak:[0.92,0.95,0.98],
    roadHW:3.9, curvMax:0.025, curvFreq:1.32, hairpinAmt:1.00, gradeMax:0.095, gradeFreq:1.30,
    road:[0.21,0.23,0.26], shld:[0.64,0.68,0.72], line:[0.95,0.96,0.98], mid:[0.95,0.82,0.34],
    g1:[0.23,0.40,0.29], g2:[0.37,0.44,0.45], rock:[0.45,0.48,0.52],
    cloudCol:[0.97,0.98,1.0], tipCol:[0.95,0.35,0.18], dustCol:[0.90,0.94,0.98],
    tree:"spruce", density:0.88, snowTrees:true, night:false
  },
  {
    name:"Coast",
    skyZen:[0.22,0.28,0.56], skyMid:[0.85,0.48,0.46], fog:[0.96,0.68,0.52],
    sunDir:[0.24,0.19,0.95], sunCol:[1.0,0.72,0.45],
    skyAmb:[0.45,0.36,0.46], gndAmb:[0.25,0.22,0.24],
    fogDens:0.00110, drawRadMul:1.25, starAmt:0.25, lights:1, waterY:-3.5,
    shape:"coast", amp:30, macroFreq:0.00130, detailAmt:0.15, blendW:110, slopeEnv:0.36, cliffSlope:0.56, snowY:null, peak:null,
    roadHW:4.8, curvMax:0.017, curvFreq:0.92, hairpinAmt:0.45, gradeMax:0.062, gradeFreq:0.92,
    road:[0.18,0.19,0.22], shld:[0.68,0.61,0.48], line:[0.94,0.92,0.88], mid:[0.96,0.78,0.32],
    g1:[0.35,0.48,0.29], g2:[0.70,0.63,0.45], rock:[0.44,0.41,0.42],
    cloudCol:[0.98,0.86,0.78], tipCol:[0.95,0.35,0.18], dustCol:[0.82,0.60,0.42],
    tree:"palm", density:0.72, snowTrees:false, night:false
  },
  {
    name:"Midnight",
    skyZen:[0.02,0.03,0.09], skyMid:[0.05,0.08,0.18], fog:[0.07,0.10,0.20],
    sunDir:[-0.38,0.48,0.79], sunCol:[0.32,0.40,0.62],
    skyAmb:[0.12,0.15,0.26], gndAmb:[0.06,0.07,0.11],
    fogDens:0.00182, drawRadMul:0.85, starAmt:1.0, lights:1, waterY:null,
    shape:"rolling", amp:38, macroFreq:0.00145, detailAmt:0.15, blendW:105, slopeEnv:0.35, cliffSlope:0.62, snowY:null, peak:null,
    roadHW:4.2, curvMax:0.021, curvFreq:1.15, hairpinAmt:0.72, gradeMax:0.078, gradeFreq:1.12,
    road:[0.11,0.12,0.15], shld:[0.20,0.21,0.24], line:[0.80,0.84,0.90], mid:[0.98,0.72,0.24],
    g1:[0.10,0.18,0.16], g2:[0.13,0.20,0.18], rock:[0.16,0.18,0.22],
    cloudCol:[0.16,0.19,0.30], tipCol:[1.0,0.58,0.15], dustCol:[0.72,0.68,0.58],
    tree:"pineOak", density:1.02, snowTrees:false, night:true
  },
  {
    name:"Highlands",
    skyZen:[0.22,0.38,0.58], skyMid:[0.62,0.72,0.78], fog:[0.74,0.80,0.82],
    sunDir:[-0.50,0.36,0.78], sunCol:[0.94,0.90,0.82],
    skyAmb:[0.42,0.48,0.55], gndAmb:[0.22,0.25,0.21],
    fogDens:0.00142, drawRadMul:1.05, starAmt:0, lights:0, waterY:null,
    shape:"hilly", amp:58, macroFreq:0.00125, detailAmt:0.16, blendW:125, slopeEnv:0.42, cliffSlope:0.56, snowY:null, peak:null,
    roadHW:4.1, curvMax:0.023, curvFreq:1.22, hairpinAmt:0.88, gradeMax:0.092, gradeFreq:1.22,
    road:[0.18,0.19,0.21], shld:[0.42,0.38,0.32], line:[0.92,0.92,0.88], mid:[0.92,0.74,0.26],
    g1:[0.25,0.40,0.24], g2:[0.44,0.36,0.42], rock:[0.38,0.39,0.42],
    cloudCol:[0.97,0.98,1.0], tipCol:[0.95,0.35,0.18], dustCol:[0.72,0.68,0.58],
    tree:"spruce", density:0.58, snowTrees:false, night:false
  },
  {
    name:"Autumn",
    skyZen:[0.24,0.44,0.76], skyMid:[0.76,0.68,0.64], fog:[0.92,0.78,0.64],
    sunDir:[0.58,0.28,0.76], sunCol:[1.0,0.86,0.64],
    skyAmb:[0.48,0.44,0.48], gndAmb:[0.30,0.22,0.16],
    fogDens:0.00128, drawRadMul:1.00, starAmt:0, lights:0, waterY:null,
    shape:"rolling", amp:42, macroFreq:0.00135, detailAmt:0.16, blendW:115, slopeEnv:0.36, cliffSlope:0.60, snowY:null, peak:null,
    roadHW:4.5, curvMax:0.020, curvFreq:1.06, hairpinAmt:0.65, gradeMax:0.076, gradeFreq:1.05,
    road:[0.20,0.20,0.22], shld:[0.56,0.44,0.30], line:[0.94,0.92,0.86], mid:[0.96,0.74,0.24],
    g1:[0.58,0.42,0.20], g2:[0.74,0.34,0.18], rock:[0.46,0.42,0.40],
    cloudCol:[0.98,0.88,0.80], tipCol:[0.95,0.35,0.18], dustCol:[0.78,0.64,0.46],
    tree:"autumn", density:1.12, snowTrees:false, night:false
  },
  {
    name:"Volcanic",
    skyZen:[0.14,0.12,0.22], skyMid:[0.48,0.22,0.20], fog:[0.62,0.30,0.22],
    sunDir:[0.35,0.24,0.90], sunCol:[1.0,0.54,0.26],
    skyAmb:[0.34,0.22,0.24], gndAmb:[0.16,0.10,0.09],
    fogDens:0.00172, drawRadMul:0.92, starAmt:0.35, lights:1, waterY:null,
    shape:"mountain", amp:74, macroFreq:0.00130, detailAmt:0.16, blendW:125, slopeEnv:0.46, cliffSlope:0.44, snowY:48, peak:[0.42,0.22,0.16],
    roadHW:4.0, curvMax:0.024, curvFreq:1.28, hairpinAmt:0.95, gradeMax:0.095, gradeFreq:1.26,
    road:[0.14,0.14,0.16], shld:[0.28,0.22,0.20], line:[0.88,0.86,0.80], mid:[0.98,0.60,0.20],
    g1:[0.19,0.18,0.20], g2:[0.28,0.20,0.18], rock:[0.16,0.14,0.16],
    cloudCol:[0.38,0.24,0.24], tipCol:[1.0,0.50,0.16], dustCol:[0.42,0.34,0.32],
    tree:"rock", density:0.55, snowTrees:false, night:true
  },
  {
    name:"Salt Flats",
    skyZen:[0.62,0.77,0.92], skyMid:[0.89,0.92,0.94], fog:[0.96,0.96,0.94],
    sunDir:[0.48,0.62,0.62], sunCol:[1.0,0.98,0.93],
    skyAmb:[0.64,0.67,0.72], gndAmb:[0.44,0.43,0.40],
    fogDens:0.00042, drawRadMul:1.65, starAmt:0, lights:0, waterY:null,
    shape:"flat", amp:2.8, macroFreq:0.00075, detailAmt:0.08, blendW:85, slopeEnv:0.14, cliffSlope:0.65, snowY:null, peak:null,
    roadHW:6.5, curvMax:0.0062, curvFreq:0.42, hairpinAmt:0.00, gradeMax:0.006, gradeFreq:0.45,
    road:[0.38,0.38,0.40], shld:[0.87,0.86,0.82], line:[0.99,0.99,0.97], mid:[0.96,0.82,0.40],
    g1:[0.90,0.89,0.86], g2:[0.96,0.95,0.92], rock:[0.76,0.74,0.70],
    cloudCol:[0.99,0.99,0.98], tipCol:[0.95,0.35,0.18], dustCol:[0.93,0.92,0.89],
    tree:"rock", density:0.14, snowTrees:false, night:false
  }
];

const WEATHERS=[
  {name:"Clear",    fogMul:1.0,  sunMul:1.0,  ambMul:1.0,  cloudTint:0.0,  skyDesat:0.0,  wet:0.0, rain:0, snow:0},
  {name:"Mist",     fogMul:2.15, sunMul:0.65, ambMul:1.12, cloudTint:0.3,  skyDesat:0.45, wet:0.2, rain:0, snow:0},
  {name:"Overcast", fogMul:1.45, sunMul:0.42, ambMul:1.18, cloudTint:0.55, skyDesat:0.65, wet:0.25,rain:0, snow:0},
  {name:"Rain",     fogMul:1.75, sunMul:0.35, ambMul:1.05, cloudTint:0.75, skyDesat:0.75, wet:1.0, rain:1, snow:0},
  {name:"Snow",     fogMul:1.90, sunMul:0.55, ambMul:1.22, cloudTint:0.40, skyDesat:0.60, wet:0.15,rain:0, snow:1}
];

const CAR_PAINTS=[
  [0.92,0.34,0.24],
  [0.94,0.68,0.22],
  [0.24,0.58,0.84],
  [0.26,0.64,0.46],
  [0.92,0.92,0.90],
  [0.22,0.24,0.28]
];

// Base topSpd calibrated to 120 km/h (33.33 m/s) without boost, 186 km/h (51.67 m/s) with Shift boost!
const CAR_DEFS=[
  {name:"Tourer", topSpd:33.33, accel:15.5, grip:8.6, steer:1.00, len:4.3, wid:1.86, h:1.28},
  {name:"Wagon",  topSpd:31.50, accel:14.0, grip:8.2, steer:0.95, len:4.5, wid:1.90, h:1.45},
  {name:"Buggy",  topSpd:32.20, accel:16.5, grip:7.6, steer:1.12, len:3.9, wid:1.96, h:1.48},
  {name:"Aero",   topSpd:33.33, accel:18.5, grip:9.2, steer:1.04, len:4.4, wid:1.92, h:1.20}
];

const CAM_NAMES=["Chase","Driver","Close","Hood","Scenic"];
const ASSIST_NAMES=["Manual","Steer","Cruise","Pilot"];
const MODE_NAMES=["One & Stop","In Row","Loop All","Loop 1"];
const MODE_SHORT=["1x","Row","Loop","1-Lp"];

/* ==================== Global State ==================== */
const isAndroid=typeof navigator!=="undefined"&&!!(/Android/i.test(navigator.userAgent||"")||(navigator.userAgentData&&navigator.userAgentData.platform==="Android"));
const canvas=document.getElementById("gl");
const gl=canvas.getContext("webgl",{antialias:true,alpha:false,powerPreference:"high-performance"});
if(!gl){document.body.innerHTML="<h2 style='padding:24px;color:#fff'>WebGL is required to play Slow Roads.</h2>";throw new Error("WebGL required");}

const S={
  seed:1000+((Math.random()*89999)|0),
  biomeIdx:0,
  weatherIdx:0,
  carIdx:0,
  paintIdx:0,
  camIdx:0,
  assist:0,      // 0 Manual, 1 Auto-Steer, 2 Cruise, 3 Autopilot
  cruiseSpd:24,  // m/s target in Cruise mode
  driveSide:0,   // 0 Left lane (RHD), 1 Right lane (LHD)
  obsCol:true,   // Obstacle & Car-to-Car Collision (shared across players)
  lightsManual:null,
  muted:true,
  qual:1,
  drawRad:3,
  tone:0,
  fxLevel:2,
  shadowsOn:1,
  baseFov:60,
  steerSens:1.0,
  touchOn:isAndroid,
  spaceMode:"auto",
  d0:50,
  mpMode:0,
  mpVol:0.85,
  uiOpen:false,
  tripM:0,
  totalM:parseFloat(localStorage.getItem("sr_total_m")||"0")||0,
  noise:null,
  phases:[0,0,0,0,0],
  trk:{curvMul:1.0,gradeMul:0.85,freqMul:1.0,hillAmpMul:1.0,zoneLen:500,elevOff:6.0}
};
let CID="";
try{CID=sessionStorage.getItem("sr_cid")||"";if(!CID){CID=Math.random().toString(36).slice(2,10);sessionStorage.setItem("sr_cid",CID);}}catch(_){CID=Math.random().toString(36).slice(2,10);}
const mpNet={ws:null,cid:CID,id:0,role:"",peerPresent:false,peerRole:"",rejected:false,lastTx:0,lastPingTx:0,pingMs:-1,pingAvg:-1,pingMax:0,wsHw:false,wsSynced:false,wSeq:0,rxWSeq:-1,bSeq:0,rxBSeq:-1,pendingWeatherOut:-1,pendingBiomeOut:-1,musSeq:0,pendingSpawn:false,txSeq:0,rxSeq:-1,rawEchoBusy:false};
const peer={active:false,poseInit:false,culled:false,carIdx:0,paintIdx:0,x:0,y:0,z:0,yaw:0,vx:0,vz:0,pitch:0,roll:0,steer:0,brk:0,lgt:0,spd:0,wheelRot:0,
  tx:0,ty:0,tz:0,tyaw:0,tspd:0,tacc:0,tyawRate:0,tpitch:0,troll:0,tsteer:0,gx:0,gy:0,gz:0,gyaw:0,gspd:0,gacc:0,gyawRate:0,recvAt:0};
const peerBuf=[];
const dbgNet={open:false,simBad:false,simDelay:150,simJitter:50,simDrop:0.05,pktIn:0,pktOut:0,ppsIn:0,ppsOut:0,
  jitterMs:0,bufDepthMs:95,extrapCount:0,snapCount:0,inGap:false,errM:0,fps:60,rttCur:-1,rttAvg:-1,rttMax:0,
  lastRecvAt:0,lastSenderTs:0,clockOffset:0,clockInit:false,rawRes:""};
const roadHW=()=>BIOMES[S.biomeIdx].roadHW;
const shldHW=()=>BIOMES[S.biomeIdx].roadHW+1.7;
const effDrawRad=()=>clamp(Math.round(S.drawRad*BIOMES[S.biomeIdx].drawRadMul),2,6);
const isPassenger=()=>mpNet.id===2 && mpNet.role==="pass";
const isDualDrive=()=>mpNet.peerPresent && (mpNet.role==="host"||mpNet.role==="drive") && (mpNet.peerRole==="host"||mpNet.peerRole==="drive");
const isPassSyncMusic=()=>mpNet.peerPresent && (mpNet.role==="pass" || mpNet.peerRole==="pass");
const laneOffset=()=>S.driveSide===0?roadHW()*0.46:-roadHW()*0.46;
const driverSeatX=()=>S.driveSide===0?-0.30:0.30;

