/* ==================== Math & Seeded Noise ==================== */
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};

function mulberry32(a){
  return function(){
    let t=a+=0x6D2B79F5;
    t=Math.imul(t^t>>>15,t|1);
    t^=t+Math.imul(t^t>>>7,t|61);
    return((t^t>>>14)>>>0)/4294967296;
  };
}

class Noise2D{
  constructor(seed){
    const r=mulberry32(seed);
    this.p=new Uint8Array(512);
    const base=new Uint8Array(256);
    for(let i=0;i<256;i++)base[i]=i;
    for(let i=255;i>0;i--){
      const j=(r()*(i+1))|0;
      const tmp=base[i];base[i]=base[j];base[j]=tmp;
    }
    for(let i=0;i<512;i++)this.p[i]=base[i&255];
  }
  fade(t){return t*t*t*(t*(t*6-15)+10)}
  grad(h,x,y){
    const g=h&7;
    const u=g<4?x:y, v=g<4?y:x;
    return((g&1)?-u:u)+((g&2)?-2*v:2*v);
  }
  noise(x,y){
    const X=Math.floor(x)&255, Y=Math.floor(y)&255;
    x-=Math.floor(x); y-=Math.floor(y);
    const u=this.fade(x), v=this.fade(y);
    const p=this.p;
    const A=p[X]+Y, B=p[X+1]+Y;
    return lerp(
      lerp(this.grad(p[A],x,y), this.grad(p[B],x-1,y), u),
      lerp(this.grad(p[A+1],x,y-1), this.grad(p[B+1],x-1,y-1), u),
      v
    )*0.45;
  }
  fbm(x,y,oct=4){
    let s=0,a=0.5,f=1;
    for(let i=0;i<oct;i++){s+=a*this.noise(x*f,y*f);f*=2.03;a*=0.5}
    return s;
  }
  ridged(x,y,oct=4){
    let s=0,a=0.55,f=1;
    for(let i=0;i<oct;i++){
      let n=1-Math.abs(this.noise(x*f,y*f)*1.4);
      n=clamp(n,0,1); s+=a*n*n; f*=2.07; a*=0.5;
    }
    return s-0.42;
  }
}


/* ==================== Mesh Builder & 3D Math ==================== */
function makeMat4(){return new Float32Array(16)}
function mat4Persp(out,fov,asp,near,far){
  const f=1/Math.tan(fov*0.5), nf=1/(near-far);
  out.fill(0);
  out[0]=f/asp; out[5]=f; out[10]=(far+near)*nf; out[11]=-1; out[14]=2*far*near*nf;
}
function mat4Look(out,ex,ey,ez,cx,cy,cz,ux,uy,uz){
  let fx=cx-ex, fy=cy-ey, fz=cz-ez;
  let fl=Math.hypot(fx,fy,fz)||1; fx/=fl; fy/=fl; fz/=fl;
  let sx=fy*uz-fz*uy, sy=fz*ux-fx*uz, sz=fx*uy-fy*ux;
  let sl=Math.hypot(sx,sy,sz)||1; sx/=sl; sy/=sl; sz/=sl;
  const rx=sy*fz-sz*fy, ry=sz*fx-sx*fz, rz=sx*fy-sy*fx;
  out[0]=sx; out[4]=sy; out[8]=sz;  out[12]=-(sx*ex+sy*ey+sz*ez);
  out[1]=rx; out[5]=ry; out[9]=rz;  out[13]=-(rx*ex+ry*ey+rz*ez);
  out[2]=-fx;out[6]=-fy;out[10]=-fz;out[14]= (fx*ex+fy*ey+fz*ez);
  out[3]=0;  out[7]=0;  out[11]=0;  out[15]=1;
}
function mat4Mul(out,a,b){
  for(let c=0;c<4;c++){
    const b0=b[c*4],b1=b[c*4+1],b2=b[c*4+2],b3=b[c*4+3];
    out[c*4]  =a[0]*b0+a[4]*b1+a[8]*b2+a[12]*b3;
    out[c*4+1]=a[1]*b0+a[5]*b1+a[9]*b2+a[13]*b3;
    out[c*4+2]=a[2]*b0+a[6]*b1+a[10]*b2+a[14]*b3;
    out[c*4+3]=a[3]*b0+a[7]*b1+a[11]*b2+a[15]*b3;
  }
}
function mat4TRS(out,tx,ty,tz,yaw,pitch,roll){
  const cy=Math.cos(yaw), sy=Math.sin(yaw);
  const cp=Math.cos(pitch), sp=Math.sin(pitch);
  const cr=Math.cos(roll), sr=Math.sin(roll);
  out[0]=cy*cr+sy*sp*sr; out[4]=sy*sp*cr-cy*sr; out[8]=sy*cp;  out[12]=tx;
  out[1]=cp*sr;          out[5]=cp*cr;          out[9]=-sp;    out[13]=ty;
  out[2]=cy*sp*sr-sy*cr; out[6]=sy*sr+cy*sp*cr; out[10]=cy*cp; out[14]=tz;
  out[3]=0;              out[7]=0;              out[11]=0;     out[15]=1;
}
function carLocalToWorld(lx,ly,lz,tx,ty,tz,yaw,pitch,roll){
  const cy=Math.cos(yaw), sy=Math.sin(yaw);
  const cp=Math.cos(pitch), sp=Math.sin(pitch);
  const cr=Math.cos(roll), sr=Math.sin(roll);
  return[
    tx + (cy*cr+sy*sp*sr)*lx + (sy*sp*cr-cy*sr)*ly + (sy*cp)*lz,
    ty + (cp*sr)*lx          + (cp*cr)*ly          + (-sp)*lz,
    tz + (cy*sp*sr-sy*cr)*lx + (sy*sr+cy*sp*cr)*ly + (cy*cp)*lz
  ];
}

class MeshBuf{
  constructor(cap=4096){this.a=new Float32Array(cap*9);this.n=0;}
  ensure(add){
    if(this.n+add>this.a.length/9){
      const next=new Float32Array(Math.max(this.a.length*2,(this.n+add)*9));
      next.set(this.a.subarray(0,this.n*9));
      this.a=next;
    }
  }
  tri(ax,ay,az,bx,by,bz,cx,cy,cz,r,g,b,nx,ny,nz){
    this.ensure(3);
    if(nx===undefined){
      const ux=bx-ax,uy=by-ay,uz=bz-az, vx=cx-ax,vy=cy-ay,vz=cz-az;
      nx=uy*vz-uz*vy; ny=uz*vx-ux*vz; nz=ux*vy-uy*vx;
      const l=Math.hypot(nx,ny,nz)||1;
      nx/=l; ny/=l; nz/=l;
    }
    const o=this.n*9, d=this.a;
    d[o]=ax;d[o+1]=ay;d[o+2]=az;d[o+3]=nx;d[o+4]=ny;d[o+5]=nz;d[o+6]=r;d[o+7]=g;d[o+8]=b;
    d[o+9]=bx;d[o+10]=by;d[o+11]=bz;d[o+12]=nx;d[o+13]=ny;d[o+14]=nz;d[o+15]=r;d[o+16]=g;d[o+17]=b;
    d[o+18]=cx;d[o+19]=cy;d[o+20]=cz;d[o+21]=nx;d[o+22]=ny;d[o+23]=nz;d[o+24]=r;d[o+25]=g;d[o+26]=b;
    this.n+=3;
  }
  quad(ax,ay,az,bx,by,bz,cx,cy,cz,dx,dy,dz,r,g,b){
    this.tri(ax,ay,az,bx,by,bz,cx,cy,cz,r,g,b);
    this.tri(ax,ay,az,cx,cy,cz,dx,dy,dz,r,g,b);
  }
  box(cx,cy,cz,sx,sy,sz,r,g,b,rotX=0){
    const hx=sx*0.5,hy=sy*0.5,hz=sz*0.5;
    const c=Math.cos(rotX), s=Math.sin(rotX);
    const P=(x,y,z)=>[cx+x, cy+y*c-z*s, cz+y*s+z*c];
    const p0=P(-hx,-hy,-hz), p1=P(hx,-hy,-hz), p2=P(hx,hy,-hz), p3=P(-hx,hy,-hz);
    const p4=P(-hx,-hy, hz), p5=P(hx,-hy, hz), p6=P(hx,hy, hz), p7=P(-hx,hy, hz);
    this.quad(...p4,...p5,...p6,...p7,r,g,b);
    this.quad(...p1,...p0,...p3,...p2,r,g,b);
    this.quad(...p5,...p1,...p2,...p6,r,g,b);
    this.quad(...p0,...p4,...p7,...p3,r,g,b);
    this.quad(...p3,...p7,...p6,...p2,r,g,b);
    this.quad(...p0,...p1,...p5,...p4,r,g,b);
  }
  cone(cx,cy,cz,rad,h,segs,r,g,b,rng){
    const top=[cx,cy+h,cz], pts=[];
    for(let i=0;i<segs;i++){
      const a=i/segs*Math.PI*2;
      const rr=rng?rad*(0.84+rng()*0.30):rad;
      const yy=rng?cy+(rng()-0.5)*0.22:cy;
      pts.push([cx+Math.cos(a)*rr, yy, cz+Math.sin(a)*rr]);
    }
    for(let i=0;i<segs;i++){
      const p0=pts[i], p1=pts[(i+1)%segs], sh=0.92+0.12*((i&1)?1:-1);
      this.tri(p1[0],p1[1],p1[2], p0[0],p0[1],p0[2], ...top, clamp(r*sh,0,1),clamp(g*sh,0,1),clamp(b*sh,0,1));
      this.tri(cx,cy,cz, p0[0],p0[1],p0[2], p1[0],p1[1],p1[2], r*0.72,g*0.72,b*0.72);
    }
  }
  taperCyl(cx,cy,cz,rBot,rTop,h,segs,r,g,b,tiltX=0,tiltZ=0){
    for(let i=0;i<segs;i++){
      const a0=i/segs*Math.PI*2, a1=(i+1)/segs*Math.PI*2;
      const x0=cx+Math.cos(a0)*rBot, z0=cz+Math.sin(a0)*rBot;
      const x1=cx+Math.cos(a1)*rBot, z1=cz+Math.sin(a1)*rBot;
      const tx0=cx+tiltX+Math.cos(a0)*rTop, tz0=cz+tiltZ+Math.sin(a0)*rTop;
      const tx1=cx+tiltX+Math.cos(a1)*rTop, tz1=cz+tiltZ+Math.sin(a1)*rTop;
      this.quad(x1,cy,z1, x0,cy,z0, tx0,cy+h,tz0, tx1,cy+h,tz1, r,g,b);
    }
  }
  foliage(cx,cy,cz,rx,ry,rz,r,g,b,rng){
    const segs=7;
    const ring=(yOff,radScale)=>{
      const pts=[];
      for(let i=0;i<segs;i++){
        const a=i/segs*Math.PI*2 + yOff*0.5;
        const jit=rng?(0.84+rng()*0.30):1.0;
        pts.push([cx+Math.cos(a)*rx*radScale*jit, cy+yOff*ry, cz+Math.sin(a)*rz*radScale*jit]);
      }
      return pts;
    };
    const rLow=ring(-0.42,0.86), rMid=ring(0.18,1.0), rTop=ring(0.68,0.56);
    const bot=[cx,cy-ry*0.78,cz], top=[cx,cy+ry,cz];
    for(let i=0;i<segs;i++){
      const j=(i+1)%segs, sh=(i&1)?0.93:1.05;
      this.tri(...bot, rLow[i][0],rLow[i][1],rLow[i][2], rLow[j][0],rLow[j][1],rLow[j][2], r*0.78,g*0.78,b*0.78);
      this.quad(rLow[j][0],rLow[j][1],rLow[j][2], rLow[i][0],rLow[i][1],rLow[i][2], rMid[i][0],rMid[i][1],rMid[i][2], rMid[j][0],rMid[j][1],rMid[j][2], clamp(r*0.92*sh,0,1),clamp(g*0.92*sh,0,1),clamp(b*0.92*sh,0,1));
      this.quad(rMid[j][0],rMid[j][1],rMid[j][2], rMid[i][0],rMid[i][1],rMid[i][2], rTop[i][0],rTop[i][1],rTop[i][2], rTop[j][0],rTop[j][1],rTop[j][2], clamp(r*sh,0,1),clamp(g*sh,0,1),clamp(b*sh,0,1));
      this.tri(rTop[j][0],rTop[j][1],rTop[j][2], rTop[i][0],rTop[i][1],rTop[i][2], ...top, clamp(r*1.08,0,1),clamp(g*1.08,0,1),clamp(b*1.08,0,1));
    }
  }
  cylX(cx,cy,cz,rad,w,segs,r,g,b){
    const hw=w*0.5;
    for(let i=0;i<segs;i++){
      const a0=i/segs*Math.PI*2, a1=(i+1)/segs*Math.PI*2;
      const y0=cy+Math.cos(a0)*rad, z0=cz+Math.sin(a0)*rad;
      const y1=cy+Math.cos(a1)*rad, z1=cz+Math.sin(a1)*rad;
      this.quad(cx-hw,y0,z0, cx+hw,y0,z0, cx+hw,y1,z1, cx-hw,y1,z1, r,g,b);
      this.tri(cx+hw,cy,cz, cx+hw,y0,z0, cx+hw,y1,z1, r*0.82,g*0.82,b*0.82);
      this.tri(cx-hw,cy,cz, cx-hw,y1,z1, cx-hw,y0,z0, r*0.82,g*0.82,b*0.82);
    }
  }
  cylZ(cx,cy,cz,rad,len,segs,r,g,b,tiltX=0){
    const hl=len*0.5, c=Math.cos(tiltX), s=Math.sin(tiltX);
    const rot=(x,y,z)=>[cx+x, cy+y*c-z*s, cz+y*s+z*c];
    for(let i=0;i<segs;i++){
      const a0=i/segs*Math.PI*2, a1=(i+1)/segs*Math.PI*2;
      const x0=Math.cos(a0)*rad, y0=Math.sin(a0)*rad;
      const x1=Math.cos(a1)*rad, y1=Math.sin(a1)*rad;
      const p0=rot(x0,y0,-hl), p1=rot(x1,y1,-hl), p2=rot(x1,y1,hl), p3=rot(x0,y0,hl);
      this.quad(...p0,...p1,...p2,...p3,r,g,b);
    }
  }
  upload(existing){
    if(this.n===0)return null;
    const vbo=existing||gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
    gl.bufferData(gl.ARRAY_BUFFER,this.a.subarray(0,this.n*9),gl.STATIC_DRAW);
    return{vbo,count:this.n};
  }
}

