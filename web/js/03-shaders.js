/* ==================== Shaders ==================== */
function compileShader(type,src){
  const sh=gl.createShader(type);
  gl.shaderSource(sh,src);
  gl.compileShader(sh);
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}
function linkProg(vs,fs){
  const p=gl.createProgram();
  gl.attachShader(p,compileShader(gl.VERTEX_SHADER,vs));
  gl.attachShader(p,compileShader(gl.FRAGMENT_SHADER,fs));
  gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
  return p;
}

const SKY_VS=`
attribute vec2 aPos;
varying vec2 vNdc;
void main(){vNdc=aPos;gl_Position=vec4(aPos,0.9999,1.0);}`;

const SKY_FS=`
precision mediump float;
varying vec2 vNdc;
uniform vec3 uCamFwd,uCamRight,uCamUp,uZen,uMid,uHoriz,uSunDir,uSunCol;
uniform float uAspect,uTanHalfFov,uStars,uSunAmt,uTone;
float hash(vec3 p){p=fract(p*0.3183099+0.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
vec3 grade(vec3 c,float t){
  float l=dot(c,vec3(0.299,0.587,0.114));
  if(t>0.5&&t<1.5) return clamp(mix(vec3(l),c,1.25)*1.04,0.0,1.0);
  if(t>1.5&&t<2.5) return clamp(c*vec3(1.06,1.01,0.92),0.0,1.0);
  if(t>2.5) return clamp((c-0.5)*1.12+0.5,0.0,1.0);
  return c;
}
void main(){
  vec3 dir=normalize(uCamFwd + vNdc.x*uAspect*uTanHalfFov*uCamRight + vNdc.y*uTanHalfFov*uCamUp);
  float h=clamp(dir.y, -0.2, 1.0);
  vec3 col=mix(uHoriz, uMid, smoothstep(0.0, 0.24, max(h,0.0)));
  col=mix(col, uZen, smoothstep(0.18, 0.85, max(h,0.0)));
  if(h<0.0) col=mix(uHoriz, uHoriz*0.55, clamp(-h*4.0,0.0,1.0));
  float sdot=max(dot(dir, normalize(uSunDir)), 0.0);
  col+=uSunCol*pow(sdot, 10.0)*0.34*uSunAmt;
  col+=uSunCol*pow(sdot, 180.0)*0.95*uSunAmt;
  col+=uSunCol*smoothstep(0.9985, 0.9995, sdot)*1.4*uSunAmt;
  if(uStars>0.01 && dir.y>0.02){
    vec3 cell=floor(dir*240.0);
    float st=hash(cell);
    if(st>0.992){
      float b=smoothstep(0.992,1.0,st)*smoothstep(0.02,0.22,dir.y)*uStars;
      col+=vec3(0.85,0.90,1.0)*b*1.2;
    }
  }
  gl_FragColor=vec4(grade(col,uTone),1.0);
}`;

const WORLD_VS=`
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
uniform mat4 uVP;
uniform mat4 uModel;
uniform vec3 uCamPos;
uniform vec3 uCarPos;
varying vec3 vCamRel;
varying vec3 vCarRel;
varying vec3 vNorm;
varying vec3 vCol;
void main(){
  vec4 wp=uModel*vec4(aPos,1.0);
  vCamRel=wp.xyz-uCamPos;
  vCarRel=wp.xyz-uCarPos;
  vNorm=(uModel*vec4(aNorm,0.0)).xyz;
  vCol=aCol;
  gl_Position=uVP*wp;
}`;

const WORLD_FS=`
precision mediump float;
varying vec3 vCamRel;
varying vec3 vCarRel;
varying vec3 vNorm;
varying vec3 vCol;
uniform vec3 uSunDir,uSunCol,uSkyAmb,uGndAmb,uFogCol,uCarFwd;
uniform float uFogDens,uHeadlight,uEmissive,uWet,uTone,uAlpha;
vec3 grade(vec3 c,float t){
  float l=dot(c,vec3(0.299,0.587,0.114));
  if(t>0.5&&t<1.5) return clamp(mix(vec3(l),c,1.25)*1.04,0.0,1.0);
  if(t>1.5&&t<2.5) return clamp(c*vec3(1.06,1.01,0.92),0.0,1.0);
  if(t>2.5) return clamp((c-0.5)*1.12+0.5,0.0,1.0);
  return c;
}
void main(){
  vec3 n=normalize(vNorm);
  float ndl=max(dot(n,uSunDir),0.0);
  float hemi=n.y*0.5+0.5;
  vec3 lit=vCol*(mix(uGndAmb,uSkyAmb,hemi)+uSunCol*ndl);
  if(uWet>0.05 && n.y>0.85){
    vec3 V=normalize(-vCamRel);
    vec3 H=normalize(uSunDir+V);
    float sp=pow(max(dot(n,H),0.0),36.0)*uWet;
    lit+=uFogCol*sp*0.32 + uSunCol*sp*0.25;
  }
  if(uHeadlight>0.5){
    vec3 toF=vCarRel-(uCarFwd*1.8+vec3(0.0,0.72,0.0));
    float d=length(toF);
    if(d<85.0 && d>0.2){
      vec3 dir=toF/d;
      float cone=smoothstep(0.76,0.95,dot(dir,normalize(uCarFwd+vec3(0.0,-0.08,0.0))));
      float att=1.0-smoothstep(8.0,85.0,d);
      lit+=vCol*vec3(1.0,0.94,0.75)*cone*att*1.65;
    }
  }
  lit=mix(lit,vCol,uEmissive);
  float dist=length(vCamRel);
  float fogF=1.0-exp(-pow(dist*uFogDens,2.0));
  vec3 finalCol=mix(lit,uFogCol,clamp(fogF,0.0,1.0));
  gl_FragColor=vec4(grade(finalCol,uTone),uAlpha);
}`;

const WATER_VS=`
attribute vec2 aXZ;
uniform mat4 uVP;
uniform vec3 uCamPos;
uniform float uWaterY;
uniform mediump float uTime;
varying vec3 vCamRel;
varying vec2 vWaveXZ;
void main(){
  float wx=floor(uCamPos.x/26.0)*26.0+aXZ.x;
  float wz=floor(uCamPos.z/26.0)*26.0+aXZ.y;
  float wy=uWaterY+sin(wx*0.08+uTime*1.3)*0.18+cos(wz*0.09-uTime*1.1)*0.16;
  vec3 wp=vec3(wx,wy,wz);
  vCamRel=wp-uCamPos;
  vWaveXZ=vec2(mod(wx,62.8318),mod(wz,62.8318));
  gl_Position=uVP*vec4(wp,1.0);
}`;

const WATER_FS=`
precision mediump float;
varying vec3 vCamRel;
varying vec2 vWaveXZ;
uniform vec3 uSunDir,uSunCol,uSkyZen,uFogCol;
uniform float uFogDens,uTime;
void main(){
  vec3 V=normalize(-vCamRel);
  float w1=sin(vWaveXZ.x*0.35+uTime*1.8)*0.08;
  float w2=cos(vWaveXZ.y*0.42-uTime*1.5)*0.08;
  vec3 N=normalize(vec3(w1,1.0,w2));
  float fres=pow(1.0-max(dot(N,V),0.0),3.0);
  vec3 deep=vec3(0.07,0.20,0.32);
  vec3 col=mix(deep,mix(uFogCol,uSkyZen,0.45),clamp(fres*0.85+0.15,0.0,1.0));
  vec3 H=normalize(uSunDir+V);
  float spec=pow(max(dot(N,H),0.0),90.0);
  col+=uSunCol*spec*1.4;
  float dist=length(vCamRel);
  float fogF=1.0-exp(-pow(dist*uFogDens,2.0));
  gl_FragColor=vec4(mix(col,uFogCol,clamp(fogF,0.0,1.0)),1.0);
}`;

const skyProg=linkProg(SKY_VS,SKY_FS);
const worldProg=linkProg(WORLD_VS,WORLD_FS);
const waterProg=linkProg(WATER_VS,WATER_FS);

const skyLoc={
  aPos:gl.getAttribLocation(skyProg,"aPos"),
  uCamFwd:gl.getUniformLocation(skyProg,"uCamFwd"), uCamRight:gl.getUniformLocation(skyProg,"uCamRight"),
  uCamUp:gl.getUniformLocation(skyProg,"uCamUp"), uZen:gl.getUniformLocation(skyProg,"uZen"),
  uMid:gl.getUniformLocation(skyProg,"uMid"), uHoriz:gl.getUniformLocation(skyProg,"uHoriz"),
  uSunDir:gl.getUniformLocation(skyProg,"uSunDir"), uSunCol:gl.getUniformLocation(skyProg,"uSunCol"),
  uAspect:gl.getUniformLocation(skyProg,"uAspect"), uTanHalfFov:gl.getUniformLocation(skyProg,"uTanHalfFov"),
  uStars:gl.getUniformLocation(skyProg,"uStars"), uSunAmt:gl.getUniformLocation(skyProg,"uSunAmt"),
  uTone:gl.getUniformLocation(skyProg,"uTone")
};
const wLoc={
  aPos:gl.getAttribLocation(worldProg,"aPos"), aNorm:gl.getAttribLocation(worldProg,"aNorm"), aCol:gl.getAttribLocation(worldProg,"aCol"),
  uVP:gl.getUniformLocation(worldProg,"uVP"), uModel:gl.getUniformLocation(worldProg,"uModel"),
  uCamPos:gl.getUniformLocation(worldProg,"uCamPos"), uCarPos:gl.getUniformLocation(worldProg,"uCarPos"),
  uSunDir:gl.getUniformLocation(worldProg,"uSunDir"), uSunCol:gl.getUniformLocation(worldProg,"uSunCol"),
  uSkyAmb:gl.getUniformLocation(worldProg,"uSkyAmb"), uGndAmb:gl.getUniformLocation(worldProg,"uGndAmb"),
  uFogCol:gl.getUniformLocation(worldProg,"uFogCol"), uCarFwd:gl.getUniformLocation(worldProg,"uCarFwd"),
  uFogDens:gl.getUniformLocation(worldProg,"uFogDens"), uHeadlight:gl.getUniformLocation(worldProg,"uHeadlight"),
  uEmissive:gl.getUniformLocation(worldProg,"uEmissive"), uWet:gl.getUniformLocation(worldProg,"uWet"),
  uTone:gl.getUniformLocation(worldProg,"uTone"), uAlpha:gl.getUniformLocation(worldProg,"uAlpha")
};
const watLoc={
  aXZ:gl.getAttribLocation(waterProg,"aXZ"), uVP:gl.getUniformLocation(waterProg,"uVP"),
  uCamPos:gl.getUniformLocation(waterProg,"uCamPos"), uWaterY:gl.getUniformLocation(waterProg,"uWaterY"),
  uTime:gl.getUniformLocation(waterProg,"uTime"), uSunDir:gl.getUniformLocation(waterProg,"uSunDir"),
  uSunCol:gl.getUniformLocation(waterProg,"uSunCol"), uSkyZen:gl.getUniformLocation(waterProg,"uSkyZen"),
  uFogCol:gl.getUniformLocation(waterProg,"uFogCol"), uFogDens:gl.getUniformLocation(waterProg,"uFogDens")
};

const skyVbo=gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER,skyVbo);
gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);

let waterCount=0;
const waterVbo=(()=>{
  const N=64, STEP=26, half=N*STEP*0.5, arr=new Float32Array(N*N*12);
  let idx=0;
  for(let i=0;i<N;i++){
    for(let j=0;j<N;j++){
      const x0=-half+i*STEP, z0=-half+j*STEP, x1=x0+STEP, z1=z0+STEP;
      arr[idx++]=x0;arr[idx++]=z0; arr[idx++]=x1;arr[idx++]=z0; arr[idx++]=x1;arr[idx++]=z1;
      arr[idx++]=x0;arr[idx++]=z0; arr[idx++]=x1;arr[idx++]=z1; arr[idx++]=x0;arr[idx++]=z1;
    }
  }
  waterCount=N*N*6;
  const b=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,b);
  gl.bufferData(gl.ARRAY_BUFFER,arr,gl.STATIC_DRAW);
  return b;
})();

