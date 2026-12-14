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

const _GX=new Float32Array([1,-1,1,-1,2,2,-2,-2]);
const _GY=new Float32Array([2,2,-2,-2,1,-1,1,-1]);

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
    return _GX[g]*x+_GY[g]*y;
  }
  noise(x,y){
    const fx=x|0, ix=x<fx?fx-1:fx;
    const fy=y|0, iy=y<fy?fy-1:fy;
    const X=ix&255, Y=iy&255;
    x-=ix; y-=iy;
    const u=x*x*x*(x*(x*6-15)+10), v=y*y*y*(y*(y*6-15)+10);
    const p=this.p;
    const A=p[X]+Y, B=p[X+1]+Y;
    const g00=p[A]&7, g10=p[B]&7, g01=p[A+1]&7, g11=p[B+1]&7;
    const x1=x-1, y1=y-1;
    const n00=_GX[g00]*x+_GY[g00]*y, n10=_GX[g10]*x1+_GY[g10]*y;
    const n01=_GX[g01]*x+_GY[g01]*y1, n11=_GX[g11]*x1+_GY[g11]*y1;
    const a=n00+(n10-n00)*u, b=n01+(n11-n01)*u;
    return (a+(b-a)*v)*0.45;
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
function carLocalToWorldInto(out,lx,ly,lz,tx,ty,tz,yaw,pitch,roll){
  const cy=Math.cos(yaw), sy=Math.sin(yaw);
  const cp=Math.cos(pitch), sp=Math.sin(pitch);
  const cr=Math.cos(roll), sr=Math.sin(roll);
  out[0]=tx + (cy*cr+sy*sp*sr)*lx + (sy*sp*cr-cy*sr)*ly + (sy*cp)*lz;
  out[1]=ty + (cp*sr)*lx          + (cp*cr)*ly          + (-sp)*lz;
  out[2]=tz + (cy*sp*sr-sy*cr)*lx + (sy*sr+cy*sp*cr)*ly + (cy*cp)*lz;
  return out;
}
function carLocalToWorld(lx,ly,lz,tx,ty,tz,yaw,pitch,roll){
  return carLocalToWorldInto([0,0,0],lx,ly,lz,tx,ty,tz,yaw,pitch,roll);
}

let _mbCone=new Float32Array(72);
const _mbFol=new Float32Array(63); // 3 rings * 7 segs * 3 coords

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
  smoothTri(ax,ay,az,anx,any,anz,ar,ag,ab, bx,by,bz,bnx,bny,bnz,br,bg,bb, cx,cy,cz,cnx,cny,cnz,cr,cg,cb){
    this.ensure(3);
    const o=this.n*9, d=this.a;
    d[o]=ax;d[o+1]=ay;d[o+2]=az;d[o+3]=anx;d[o+4]=any;d[o+5]=anz;d[o+6]=ar;d[o+7]=ag;d[o+8]=ab;
    d[o+9]=bx;d[o+10]=by;d[o+11]=bz;d[o+12]=bnx;d[o+13]=bny;d[o+14]=bnz;d[o+15]=br;d[o+16]=bg;d[o+17]=bb;
    d[o+18]=cx;d[o+19]=cy;d[o+20]=cz;d[o+21]=cnx;d[o+22]=cny;d[o+23]=cnz;d[o+24]=cr;d[o+25]=cg;d[o+26]=cb;
    this.n+=3;
  }
  quad(ax,ay,az,bx,by,bz,cx,cy,cz,dx,dy,dz,r,g,b){
    this.tri(ax,ay,az,bx,by,bz,cx,cy,cz,r,g,b);
    this.tri(ax,ay,az,cx,cy,cz,dx,dy,dz,r,g,b);
  }
  box(cx,cy,cz,sx,sy,sz,r,g,b,rotX=0){
    const hx=sx*0.5,hy=sy*0.5,hz=sz*0.5;
    const c=Math.cos(rotX), s=Math.sin(rotX);
    const xL=cx-hx, xR=cx+hx;
    const yc0=-hy*c, yc1=hy*c, zc0=hy*s, zc1=-hy*s;
    const ys0=-hz*s, ys1=hz*s, zs0=-hz*c, zs1=hz*c;
    const y0=cy+yc0-ys0, z0=cz+zc1+zs0;
    const y3=cy+yc1-ys0, z3=cz+zc0+zs0;
    const y4=cy+yc0-ys1, z4=cz+zc1+zs1;
    const y7=cy+yc1-ys1, z7=cz+zc0+zs1;
    this.quad(xL,y4,z4, xR,y4,z4, xR,y7,z7, xL,y7,z7, r,g,b);
    this.quad(xR,y0,z0, xL,y0,z0, xL,y3,z3, xR,y3,z3, r,g,b);
    this.quad(xR,y4,z4, xR,y0,z0, xR,y3,z3, xR,y7,z7, r,g,b);
    this.quad(xL,y0,z0, xL,y4,z4, xL,y7,z7, xL,y3,z3, r,g,b);
    this.quad(xL,y3,z3, xL,y7,z7, xR,y7,z7, xR,y3,z3, r,g,b);
    this.quad(xL,y0,z0, xR,y0,z0, xR,y4,z4, xL,y4,z4, r,g,b);
  }
  cone(cx,cy,cz,rad,h,segs,r,g,b,rng){
    if(segs*3>_mbCone.length)_mbCone=new Float32Array(segs*3);
    const topY=cy+h, inv=Math.PI*2/segs;
    for(let i=0;i<segs;i++){
      const a=i*inv;
      const rr=rng?rad*(0.84+rng()*0.30):rad;
      const yy=rng?cy+(rng()-0.5)*0.22:cy;
      const k=i*3;
      _mbCone[k]=cx+Math.cos(a)*rr; _mbCone[k+1]=yy; _mbCone[k+2]=cz+Math.sin(a)*rr;
    }
    for(let i=0;i<segs;i++){
      const j=(i+1===segs)?0:(i+1);
      const k0=i*3, k1=j*3, sh=0.92+0.12*((i&1)?1:-1);
      this.tri(_mbCone[k1],_mbCone[k1+1],_mbCone[k1+2], _mbCone[k0],_mbCone[k0+1],_mbCone[k0+2], cx,topY,cz, clamp(r*sh,0,1),clamp(g*sh,0,1),clamp(b*sh,0,1));
      this.tri(cx,cy,cz, _mbCone[k0],_mbCone[k0+1],_mbCone[k0+2], _mbCone[k1],_mbCone[k1+1],_mbCone[k1+2], r*0.72,g*0.72,b*0.72);
    }
  }
  taperCyl(cx,cy,cz,rBot,rTop,h,segs,r,g,b,tiltX=0,tiltZ=0){
    const inv=Math.PI*2/segs;
    for(let i=0;i<segs;i++){
      const a0=i*inv, a1=(i+1)*inv;
      const ca0=Math.cos(a0), sa0=Math.sin(a0), ca1=Math.cos(a1), sa1=Math.sin(a1);
      this.quad(cx+ca1*rBot,cy,cz+sa1*rBot, cx+ca0*rBot,cy,cz+sa0*rBot, cx+tiltX+ca0*rTop,cy+h,cz+tiltZ+sa0*rTop, cx+tiltX+ca1*rTop,cy+h,cz+tiltZ+sa1*rTop, r,g,b);
    }
  }
  foliage(cx,cy,cz,rx,ry,rz,r,g,b,rng){
    const segs=7, inv=Math.PI*2/segs;
    const fillRing=(off,yOff,radScale)=>{
      const y=cy+yOff*ry;
      for(let i=0;i<segs;i++){
        const a=i*inv+yOff*0.5, jit=rng?(0.84+rng()*0.30):1.0;
        const k=off+i*3;
        _mbFol[k]=cx+Math.cos(a)*rx*radScale*jit;
        _mbFol[k+1]=y;
        _mbFol[k+2]=cz+Math.sin(a)*rz*radScale*jit;
      }
    };
    fillRing(0,-0.42,0.86); fillRing(21,0.18,1.0); fillRing(42,0.68,0.56);
    const botY=cy-ry*0.78, topY=cy+ry;
    for(let i=0;i<segs;i++){
      const j=(i+1)%segs, i3=i*3, j3=j*3, sh=(i&1)?0.93:1.05;
      const m0=21+i3, m1=21+j3, t0=42+i3, t1=42+j3;
      this.tri(cx,botY,cz, _mbFol[i3],_mbFol[i3+1],_mbFol[i3+2], _mbFol[j3],_mbFol[j3+1],_mbFol[j3+2], r*0.78,g*0.78,b*0.78);
      this.quad(_mbFol[j3],_mbFol[j3+1],_mbFol[j3+2], _mbFol[i3],_mbFol[i3+1],_mbFol[i3+2], _mbFol[m0],_mbFol[m0+1],_mbFol[m0+2], _mbFol[m1],_mbFol[m1+1],_mbFol[m1+2], clamp(r*0.92*sh,0,1),clamp(g*0.92*sh,0,1),clamp(b*0.92*sh,0,1));
      this.quad(_mbFol[m1],_mbFol[m1+1],_mbFol[m1+2], _mbFol[m0],_mbFol[m0+1],_mbFol[m0+2], _mbFol[t0],_mbFol[t0+1],_mbFol[t0+2], _mbFol[t1],_mbFol[t1+1],_mbFol[t1+2], clamp(r*sh,0,1),clamp(g*sh,0,1),clamp(b*sh,0,1));
      this.tri(_mbFol[t1],_mbFol[t1+1],_mbFol[t1+2], _mbFol[t0],_mbFol[t0+1],_mbFol[t0+2], cx,topY,cz, clamp(r*1.08,0,1),clamp(g*1.08,0,1),clamp(b*1.08,0,1));
    }
  }
  cylX(cx,cy,cz,rad,w,segs,r,g,b){
    const hw=w*0.5, inv=Math.PI*2/segs;
    for(let i=0;i<segs;i++){
      const a0=i*inv, a1=(i+1)*inv;
      const y0=cy+Math.cos(a0)*rad, z0=cz+Math.sin(a0)*rad;
      const y1=cy+Math.cos(a1)*rad, z1=cz+Math.sin(a1)*rad;
      this.quad(cx-hw,y0,z0, cx+hw,y0,z0, cx+hw,y1,z1, cx-hw,y1,z1, r,g,b);
      this.tri(cx+hw,cy,cz, cx+hw,y0,z0, cx+hw,y1,z1, r*0.82,g*0.82,b*0.82);
      this.tri(cx-hw,cy,cz, cx-hw,y1,z1, cx-hw,y0,z0, r*0.82,g*0.82,b*0.82);
    }
  }
  cylZ(cx,cy,cz,rad,len,segs,r,g,b,tiltX=0){
    const hl=len*0.5, c=Math.cos(tiltX), s=Math.sin(tiltX), inv=Math.PI*2/segs;
    const ys=hl*s, zc=hl*c;
    for(let i=0;i<segs;i++){
      const a0=i*inv, a1=(i+1)*inv;
      const x0=cx+Math.cos(a0)*rad, ly0=Math.sin(a0)*rad;
      const x1=cx+Math.cos(a1)*rad, ly1=Math.sin(a1)*rad;
      const y0c=cy+ly0*c, y1c=cy+ly1*c, z0s=cz+ly0*s, z1s=cz+ly1*s;
      this.quad(x0,y0c+ys,z0s-zc, x1,y1c+ys,z1s-zc, x1,y1c-ys,z1s+zc, x0,y0c-ys,z0s+zc, r,g,b);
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

