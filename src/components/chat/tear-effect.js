// Adapted from mindlarp-site/src/components/tear-effect.js for the chat header.
import portrait from '@/app/sky/portrait.webp';
import hand from '@/app/sky/hand.webp';
import clouds from '@/app/sky/clouds.webp';
import stars from '@/app/sky/stars.webp';

const VS = 'attribute vec2 a;varying vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}';
const FS = `precision highp float;varying vec2 v;
uniform sampler2D uTop,uBot,uHand;uniform vec2 uRes,uM,uC;uniform float uT,uOpen,uR,uTopA,uBotA,uSplit,uHandOn,uHs;uniform vec3 uP[18];uniform vec2 uHc;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
vec2 cov(vec2 uv,float ia){float ca=uRes.x/uRes.y;vec2 s=ca>ia?vec2(1.,ia/ca):vec2(ca/ia,1.);return (uv-.5)*s+.5;}
float smax(float a,float b,float k){float t=clamp(.5+.5*(a-b)/k,0.,1.);return mix(b,a,t)+k*t*(1.-t);}
void main(){
 float ar=uRes.x/uRes.y;vec2 p=(v-.5)*vec2(ar,1.);
 // hole field: >0 is torn open
 float f=-1.;
 vec2 q=p-uC;q.x*=.86;
 f=uR*uOpen-length(q)+(fb(p*2.6+3.)-.5)*.16*uOpen;
 if(uSplit>0.){float e=p.x-(uSplit-.5)*ar-(fb(vec2(p.y*2.2,4.))-.5)*.34-p.y*.12;f=smax(f,e*.9,.05);}
 for(int i=0;i<18;i++){vec3 k=uP[i];if(k.z>0.)f=smax(f,k.z-length(p-k.xy),.045);}
 f+=(fb(p*13.)-.5)*.05+(fb(p*42.+2.)-.5)*.022+(n(p*120.)-.5)*.006;
 float w=.007+.016*fb(p*9.+5.);
 // layers
 vec2 tu=cov(v,uTopA);tu=(tu-.5)*.94+.5+vec2(sin(uT*.05)*.012,0.)+uM*vec2(.006,-.005);
 tu+=(vec2(fb(tu*3.+uT*.02),fb(tu*3.+9.-uT*.016))-.5)*.006;
 vec3 top=texture2D(uTop,tu).rgb;
 // Frame the portrait at the site hero aspect even on wide chat windows.
 vec2 bu=(cov(v,uBotA)-.5)*max(1.,ar/2.1)+.5;
 bu.x=1.-abs(mod(bu.x,2.)-1.);bu=(bu-.5)*.9+.5-uM*vec2(.016,-.012);
 vec3 bot=texture2D(uBot,bu).rgb;
 bot*=mix(.42,1.,smoothstep(0.,.075,f));               // paper casts a shadow into the hole
 // paper: lifted lip, then the white torn core
 float lip=smoothstep(-.05,-w,f);
 top*=1.-.13*lip*lip;top+=.06*smoothstep(-.03,-w*1.3,f)*(1.-smoothstep(-w*1.3,-w,f));
 float fib=fb(p*90.)*.5+n(p*240.)*.5;
 vec3 core=vec3(.985,.98,.965)*(.86+.16*fib);
 core*=1.-.22*smoothstep(-w*.45,0.,f);
 vec3 col=mix(top,core,smoothstep(-w,-w*.82,f));
 col=mix(col,bot,smoothstep(-.0012,.0012,f));
 // fingers gripping the edge
 if(uHandOn>.5){vec2 hu=(p-uHc)/uHs+.5;hu.y=1.-hu.y;
  vec2 su=hu+vec2(-.035,-.045);
  if(su.x>0.&&su.x<1.&&su.y>0.&&su.y<1.){float sa=texture2D(uHand,su).a*smoothstep(.3,.75,length(su-vec2(1.,0.)));col*=1.-.42*sa*uOpen*step(f,0.);}
  if(hu.x>0.&&hu.x<1.&&hu.y>0.&&hu.y<1.){vec4 hd=texture2D(uHand,hu);float a=hd.a*smoothstep(.12,.5,length(hu-vec2(1.02,-.02)))*smoothstep(.55,1.,uOpen);
   vec3 hc=hd.rgb*mix(.5,1.,smoothstep(.06,-.03,f)*.0+1.);hc*=mix(.62,1.,smoothstep(.09,-.01,f));col=mix(col,hc,a);}
 }
 col+=(h(v*uRes+uT)-.5)*.018;
 gl_FragColor=vec4(col,1.);
}`;
export function mountSky(cv, dark) {
  const o = {
    top: dark ? stars.src : clouds.src,
    bot: portrait.src,
    hand: hand.src,
    base: [0, -0.03, 0.235],
    handAt: [0.045, -0.165],
    handSize: 0.5,
  };
  const RM = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const events = new AbortController(),
    textures = [];
  let disposed = false;

  const gl = cv.getContext('webgl', {
    antialias: false,
    alpha: false,
    powerPreference: 'low-power',
  });
  if (!gl) {
    return;
  }
  const sh = (t, s) => {
    const x = gl.createShader(t);
    gl.shaderSource(x, s);
    gl.compileShader(x);
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(x));
    return x;
  };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(pr);
  gl.useProgram(pr);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const al = gl.getAttribLocation(pr, 'a');
  gl.enableVertexAttribArray(al);
  gl.vertexAttribPointer(al, 2, gl.FLOAT, false, 0, 0);
  const U = (n) => gl.getUniformLocation(pr, n),
    u = {};
  [
    'uTop',
    'uBot',
    'uHand',
    'uRes',
    'uM',
    'uC',
    'uT',
    'uOpen',
    'uR',
    'uTopA',
    'uBotA',
    'uSplit',
    'uHandOn',
    'uHs',
    'uHc',
    'uP',
  ].forEach((n) => (u[n] = U(n)));
  let ready = 0,
    need = o.hand ? 3 : 2;
  const asp = {};
  function tex(unit, src, key) {
    const t = gl.createTexture(),
      im = new Image();
    im.crossOrigin = 'anonymous';
    textures.push(t);
    im.onload = () => {
      if (disposed) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, key === 'h' ? 0 : 1);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      asp[key] = im.naturalWidth / im.naturalHeight;
      if (++ready === need) {
        t0 = -1;
        wake();
      }
    };
    im.src = src;
  }
  tex(0, o.top, 't');
  tex(1, o.bot, 'b');
  if (o.hand) tex(2, o.hand, 'h');
  gl.uniform1i(u.uTop, 0);
  gl.uniform1i(u.uBot, 1);
  gl.uniform1i(u.uHand, 2);
  let W = 0,
    H = 0,
    ar = 1,
    raf = 0,
    vis = false,
    t0 = -1,
    open = RM ? 1 : 0,
    mx = 0,
    my = 0,
    tmx = 0,
    tmy = 0,
    inside = false,
    cur = null,
    last = null;
  const pts = [],
    P = new Float32Array(54);
  function size() {
    const d = Math.min(devicePixelRatio || 1, 1.5),
      r = cv.getBoundingClientRect();
    W = Math.max(2, Math.round(r.width * d));
    H = Math.max(2, Math.round(r.height * d));
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    gl.viewport(0, 0, W, H);
    ar = W / H;
  }
  function toP(e) {
    const r = cv.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width - 0.5) * ar, -((e.clientY - r.top) / r.height - 0.5)];
  }
  function move(e) {
    if (RM) return;
    const q = toP(e),
      now = performance.now();
    inside = true;
    cur = q;
    tmx = (q[0] / ar) * 2;
    tmy = q[1] * 2;
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 0.055) {
      pts.push({ x: q[0], y: q[1], b: now, r: 0.085 + Math.random() * 0.03 });
      last = q;
      if (pts.length > 16) pts.shift();
    }

    wake();
  }
  cv.addEventListener('pointermove', move, { signal: events.signal });
  cv.addEventListener(
    'pointerdown',
    (e) => {
      if (RM) return;
      const q = toP(e);
      pts.push({ x: q[0], y: q[1], b: performance.now(), r: 0.17, big: 1 });
      if (pts.length > 16) pts.shift();
      move(e);
    },
    { signal: events.signal },
  );
  cv.addEventListener(
    'pointerleave',
    () => {
      inside = false;
      tmx = tmy = 0;
      cur = null;
      wake();
    },
    { signal: events.signal },
  );
  function frame(now) {
    raf = 0;
    if (disposed || ready < need) {
      return;
    }
    if (t0 < 0) t0 = now;
    const t = (now - t0) / 1000;
    size();
    open = RM ? 1 : Math.min(1, Math.max(0, (t - 0.35) / 1.5));
    const k = 1 - open,
      eo = 1 - k * k * k * k + Math.sin(open * Math.PI) * 0.06;
    mx += (tmx - mx) * 0.06;
    my += (tmy - my) * 0.06;
    P.fill(0);
    let j = 0;
    const life = 2800;
    for (let i = pts.length - 1; i >= 0; i--) {
      const a = (now - pts[i].b) / (pts[i].big ? life * 1.5 : life);
      if (a >= 1) {
        pts.splice(i, 1);
        continue;
      }
      const g = Math.min(1, a / 0.07),
        d = 1 - a;
      P[j * 3] = pts[i].x;
      P[j * 3 + 1] = pts[i].y;
      P[j * 3 + 2] = pts[i].r * g * (d * d * (3 - 2 * d));
      j++;
    }
    if (inside && cur && j < 18) {
      P[j * 3] = cur[0];
      P[j * 3 + 1] = cur[1];
      P[j * 3 + 2] = 0.075;
      j++;
    }
    gl.uniform2f(u.uRes, W, H);
    gl.uniform2f(u.uM, mx, my);
    gl.uniform1f(u.uT, t);
    gl.uniform1f(u.uOpen, o.base ? eo : 0);
    gl.uniform1f(u.uR, o.base ? o.base[2] : 0);
    gl.uniform2f(u.uC, o.base ? o.base[0] * ar : 0, o.base ? o.base[1] : 0);
    gl.uniform1f(u.uTopA, asp.t);
    gl.uniform1f(u.uBotA, asp.b);
    gl.uniform1f(u.uSplit, 0);
    gl.uniform1f(u.uHandOn, o.hand ? 1 : 0);
    if (o.hand) {
      gl.uniform1f(u.uHs, o.handSize);
      gl.uniform2f(
        u.uHc,
        o.base[0] * ar + o.handAt[0] - mx * 0.004,
        o.base[1] + o.handAt[1] + (1 - Math.min(1, eo)) * 0.05 + my * 0.004,
      );
    }
    gl.uniform3fv(u.uP, P);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    cv.style.opacity = 1;
    if (vis && !RM && (open < 1 || pts.length || Math.abs(mx - tmx) + Math.abs(my - tmy) > 0.001))
      raf = requestAnimationFrame(frame);
  }
  function wake() {
    if (!disposed && !raf && vis) raf = requestAnimationFrame(frame);
  }
  const observer = new IntersectionObserver((e) => {
    vis = e[0].isIntersecting;
    if (vis) wake();
  });
  observer.observe(cv);
  const resize = new ResizeObserver(wake);
  resize.observe(cv);
  return () => {
    disposed = true;
    events.abort();
    observer.disconnect();
    resize.disconnect();
    cancelAnimationFrame(raf);
    textures.forEach((t) => gl.deleteTexture(t));
    gl.deleteBuffer(buffer);
    gl.getAttachedShaders(pr)?.forEach((s) => gl.deleteShader(s));
    gl.deleteProgram(pr);
  };
}
