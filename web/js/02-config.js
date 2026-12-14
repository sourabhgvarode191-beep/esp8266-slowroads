/* ==================== 8 Biomes, 5 Weathers & 4 Cars ==================== */
const BIOMES=[
  {
    name:"Meadow",
    skyZen:[0.24,0.52,0.88], skyMid:[0.58,0.79,0.96], fog:[0.84,0.89,0.92],
    sunDir:[0.52,0.44,0.73], sunCol:[1.0,0.95,0.84],
    skyAmb:[0.44,0.52,0.62], gndAmb:[0.24,0.27,0.20],
    fogDens:0.00142, starAmt:0, lights:0, water:0, waterY:-999,
    amp:48, mode:0,
    road:[0.19,0.20,0.23], shld:[0.52,0.47,0.38], line:[0.93,0.92,0.88], mid:[0.95,0.77,0.28],
    g1:[0.31,0.54,0.29], g2:[0.45,0.62,0.32], rock:[0.47,0.46,0.44], peak:[0.62,0.60,0.56],
    tree:"pineOak", density:1.0
  },
  {
    name:"Canyon",
    skyZen:[0.25,0.46,0.72], skyMid:[0.86,0.64,0.52], fog:[0.95,0.74,0.56],
    sunDir:[-0.62,0.32,0.71], sunCol:[1.0,0.84,0.62],
    skyAmb:[0.48,0.42,0.46], gndAmb:[0.35,0.22,0.16],
    fogDens:0.00150, starAmt:0, lights:0, water:0, waterY:-999,
    amp:68, mode:1,
    road:[0.23,0.21,0.21], shld:[0.72,0.51,0.34], line:[0.94,0.90,0.82], mid:[0.96,0.72,0.30],
    g1:[0.74,0.44,0.26], g2:[0.83,0.59,0.35], rock:[0.58,0.31,0.22], peak:[0.84,0.54,0.34],
    tree:"cactus", density:0.80
  },
  {
    name:"Alpine",
    skyZen:[0.17,0.40,0.74], skyMid:[0.56,0.76,0.92], fog:[0.80,0.88,0.95],
    sunDir:[0.45,0.52,0.72], sunCol:[1.0,0.97,0.94],
    skyAmb:[0.46,0.55,0.68], gndAmb:[0.28,0.31,0.36],
    fogDens:0.00138, starAmt:0, lights:0, water:0, waterY:-999,
    amp:95, mode:2,
    road:[0.21,0.23,0.26], shld:[0.64,0.68,0.72], line:[0.95,0.96,0.98], mid:[0.95,0.82,0.34],
    g1:[0.22,0.38,0.28], g2:[0.36,0.42,0.46], rock:[0.45,0.48,0.52], peak:[0.92,0.95,0.98],
    tree:"spruce", density:0.95
  },
  {
    name:"Coast",
    skyZen:[0.22,0.28,0.56], skyMid:[0.85,0.48,0.46], fog:[0.96,0.68,0.52],
    sunDir:[0.24,0.19,0.95], sunCol:[1.0,0.72,0.45],
    skyAmb:[0.45,0.36,0.46], gndAmb:[0.25,0.22,0.24],
    fogDens:0.00145, starAmt:0.25, lights:1, water:1, waterY:-3.5,
    amp:50, mode:3,
    road:[0.18,0.19,0.22], shld:[0.68,0.61,0.48], line:[0.94,0.92,0.88], mid:[0.96,0.78,0.32],
    g1:[0.35,0.47,0.28], g2:[0.69,0.62,0.44], rock:[0.44,0.41,0.42], peak:[0.52,0.48,0.45],
    tree:"palm", density:0.75
  },
  {
    name:"Midnight",
    skyZen:[0.02,0.03,0.09], skyMid:[0.05,0.08,0.18], fog:[0.07,0.10,0.20],
    sunDir:[-0.38,0.48,0.79], sunCol:[0.32,0.40,0.62],
    skyAmb:[0.12,0.15,0.26], gndAmb:[0.06,0.07,0.11],
    fogDens:0.00160, starAmt:1.0, lights:1, water:0, waterY:-999,
    amp:60, mode:0,
    road:[0.11,0.12,0.15], shld:[0.20,0.21,0.24], line:[0.80,0.84,0.90], mid:[0.98,0.72,0.24],
    g1:[0.10,0.18,0.16], g2:[0.13,0.20,0.18], rock:[0.16,0.18,0.22], peak:[0.22,0.25,0.32],
    tree:"pineOak", density:0.85
  },
  {
    name:"Highlands",
    skyZen:[0.22,0.38,0.58], skyMid:[0.62,0.72,0.78], fog:[0.74,0.80,0.82],
    sunDir:[-0.50,0.36,0.78], sunCol:[0.94,0.90,0.82],
    skyAmb:[0.42,0.48,0.55], gndAmb:[0.22,0.25,0.21],
    fogDens:0.00158, starAmt:0, lights:0, water:0, waterY:-999,
    amp:84, mode:4,
    road:[0.18,0.19,0.21], shld:[0.42,0.38,0.32], line:[0.92,0.92,0.88], mid:[0.92,0.74,0.26],
    g1:[0.25,0.40,0.24], g2:[0.44,0.36,0.42], rock:[0.38,0.39,0.42], peak:[0.50,0.52,0.50],
    tree:"spruce", density:0.65
  },
  {
    name:"Autumn",
    skyZen:[0.24,0.44,0.76], skyMid:[0.76,0.68,0.64], fog:[0.92,0.78,0.64],
    sunDir:[0.58,0.28,0.76], sunCol:[1.0,0.86,0.64],
    skyAmb:[0.48,0.44,0.48], gndAmb:[0.30,0.22,0.16],
    fogDens:0.00145, starAmt:0, lights:0, water:0, waterY:-999,
    amp:62, mode:0,
    road:[0.20,0.20,0.22], shld:[0.56,0.44,0.30], line:[0.94,0.92,0.86], mid:[0.96,0.74,0.24],
    g1:[0.58,0.42,0.20], g2:[0.74,0.34,0.18], rock:[0.46,0.42,0.40], peak:[0.66,0.52,0.36],
    tree:"autumn", density:1.05
  },
  {
    name:"Volcanic",
    skyZen:[0.14,0.12,0.22], skyMid:[0.48,0.22,0.20], fog:[0.62,0.30,0.22],
    sunDir:[0.35,0.24,0.90], sunCol:[1.0,0.54,0.26],
    skyAmb:[0.34,0.22,0.24], gndAmb:[0.16,0.10,0.09],
    fogDens:0.00165, starAmt:0.35, lights:1, water:0, waterY:-999,
    amp:92, mode:2,
    road:[0.14,0.14,0.16], shld:[0.28,0.22,0.20], line:[0.88,0.86,0.80], mid:[0.98,0.60,0.20],
    g1:[0.19,0.18,0.20], g2:[0.28,0.20,0.18], rock:[0.16,0.14,0.16], peak:[0.42,0.22,0.16],
    tree:"spruce", density:0.30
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
const mpNet={ws:null,cid:CID,id:0,role:"",peerPresent:false,peerRole:"",rejected:false,lastTx:0,lastPingTx:0,pingMs:-1,pingAvg:-1,pingMax:0,wsHw:false,wsSynced:false,wSeq:0,rxWSeq:-1,musSeq:0,pendingSpawn:false,txSeq:0,rxSeq:-1,rawEchoBusy:false};
const peer={active:false,poseInit:false,culled:false,carIdx:0,paintIdx:0,x:0,y:0,z:0,yaw:0,vx:0,vz:0,pitch:0,roll:0,steer:0,brk:0,lgt:0,spd:0,wheelRot:0,
  tx:0,ty:0,tz:0,tyaw:0,tspd:0,tacc:0,tyawRate:0,tpitch:0,troll:0,tsteer:0,gx:0,gy:0,gz:0,gyaw:0,gspd:0,gacc:0,gyawRate:0,recvAt:0};
const peerBuf=[];
const dbgNet={open:false,simBad:false,simDelay:150,simJitter:50,simDrop:0.05,pktIn:0,pktOut:0,ppsIn:0,ppsOut:0,
  jitterMs:0,bufDepthMs:95,extrapCount:0,snapCount:0,inGap:false,errM:0,fps:60,rttCur:-1,rttAvg:-1,rttMax:0,
  lastRecvAt:0,lastSenderTs:0,clockOffset:0,clockInit:false,rawRes:""};
const isPassenger=()=>mpNet.id===2 && mpNet.role==="pass";
const isDualDrive=()=>mpNet.peerPresent && (mpNet.role==="host"||mpNet.role==="drive") && (mpNet.peerRole==="host"||mpNet.peerRole==="drive");
const isPassSyncMusic=()=>mpNet.peerPresent && (mpNet.role==="pass" || mpNet.peerRole==="pass");
const laneOffset=()=>S.driveSide===0?2.1:-2.1;
const driverSeatX=()=>S.driveSide===0?-0.30:0.30;

