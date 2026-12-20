// The atmospheric passes share the graph's view matrix and depth buffer.
export const PARTICLE_VS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 color;
layout(location=2) in vec2 spec;
uniform mat4 uViewProj;
uniform float uTime, uPixel, uDistance, uOrbital;
out vec3 light;
out float soft;
void main(){
  vec4 p = uViewProj * vec4(position,1.);
  gl_Position = p;
  float pixelSize = spec.x * uPixel * clamp(uDistance / max(.1,p.w), .5, 2.);
  gl_PointSize = max(pixelSize,1.);
  light = color * min(1.,pixelSize) * (.88+.12*sin(uTime*1.5+position.x*256.));
  if (uOrbital > .5) {
    // Animate illumination only. The selectable stars stay on their tracks.
    float radius = length(position);
    float phase = atan(position.z,position.x) - uTime*.32 + radius*13.;
    float wave = pow(max(0.,cos(phase*2.)),12.);
    float depth = clamp(uDistance / max(.1,p.w), .5, 1.45);
    light *= depth * (.76 + 1.85*wave);
  }
  soft = spec.y;
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec3 light;
in float soft;
out vec4 fragColor;
uniform float uStrength;
void main(){
  vec2 p = gl_PointCoord*2.-1.;
  float d = dot(p,p);
  float fall = soft > .5 ? exp(-6.*d) : max(0.,1.-d);
  fragColor = vec4(light, fall*uStrength);
}`;

// Adapted from Accretion Atlas src/shaders.js (azu, MIT).
const noise = `
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
`;

export const PLANET_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec3 color;
layout(location=2) in float size;
layout(location=3) in float seed;
layout(location=4) in float focus;
uniform sampler2D uPositions;
uniform int uTexWidth;
uniform mat4 uView, uProjection;
uniform float uScale;
out vec3 tint, eye;
out vec2 uv;
out float radius, opacity, phase;
void main(){
  bool hub = uScale == 0.;
  vec3 center = hub ? vec3(0.) : texelFetch(uPositions,ivec2(gl_InstanceID%uTexWidth,gl_InstanceID/uTexWidth),0).xyz;
  eye = (uView*vec4(center,1.)).xyz;
  tint = hub ? vec3(.28,.6,.92) : color;
  radius = hub ? .188 : clamp(size,.66,1.85)*uScale;
  opacity = hub ? 1. : min(1.,focus);
  phase = hub ? -1. : seed*37.;
  uv = corner * 1.25;
  gl_Position = uProjection*vec4(eye+vec3(uv*radius,0.),1.);
}`;

export const PLANET_FS = `#version 300 es
precision highp float;
in vec3 tint, eye;
in vec2 uv;
in float radius, opacity, phase;
uniform float uTime;
uniform mat4 uView, uProjection;
out vec4 fragColor;
${noise}
void main(){
  float r = length(uv);
  if(r>1.25 || opacity<.04) discard;
  vec3 L = phase<0. ? normalize(vec3(-.69,.67,.21)) :
    normalize(mat3(uView)*vec3(-.18,.18,.12)+uView[3].xyz-eye);
  vec3 normal = vec3(uv,sqrt(max(0.,1.-r*r)));
  float diff = dot(normal,L);
  if(r>1.){
    gl_FragDepth=.99999;
    fragColor=vec4(tint*(.16+1.6*max(0.,diff)),opacity*.66*exp(-19.*(r-1.)));
    return;
  }
  vec4 pos=uProjection*vec4(eye+normal*radius,1.);
  gl_FragDepth=.5+.5*pos.z/pos.w;
  vec3 p=transpose(mat3(uView))*normal;
  vec3 q=p*vec3(3.,7.,3.)+vec3(phase+uTime*.044,phase,0.);
  float w=vnoise(q);
  float b=vnoise(q*vec3(1.,3.,1.)+w*1.5);
  float band=b+.18*sin(p.y*34.+w*3.+b*4.)+.09*sin(p.y*97.+w*7.);
  vec3 color=mix(tint*.24,tint*1.18,band);
  color=mix(color,vec3(.85,.89,1.),smoothstep(.65,.97,band)*.64);
  if(phase>=0. && mod(phase,3.)<1.){
    color=mix(tint*.5,vec3(.94,.76,.53),smoothstep(.4,.68,w+.25*b));
    color=mix(color,vec3(1.),smoothstep(.56,.78,vnoise(q*3.+w)));
  }
  vec3 lit=color*(.21+.89*pow(max(diff,0.),.58))+.05*tint;
  lit+=tint*(.32+.81*max(diff,0.))*pow(1.-normal.z,3.);
  lit+=.45*vec3(.85,.93,1.)*pow(max(0.,dot(normal,normalize(L+vec3(0.,0.,1.)))),16.);
  fragColor=vec4(lit*opacity,1.);
}`;

// A small camera-facing disk keeps the expensive gas shading close to the core.
// uQuasar adds the blue-white core, tilted disc and twin jets along the disc
// normal. uRho draws a soft cyan orbital core instead of the black hole.
// Quasar look inspired by 0slow0/black-hole-graph (MIT).
export const DISK_VS = `#version 300 es
layout(location=0) in vec2 corner;
uniform mat4 uView,uProjection;
out vec2 uv;
void main(){
  uv=corner*.60;
  gl_Position=uProjection*vec4(uView[3].xyz+vec3(uv,0.),1.);
}`;

export const DISK_FS = `#version 300 es
precision highp float;
uniform mat4 uView;
uniform float uTime;
uniform float uQuasar;
uniform float uRho;
in vec2 uv;
out vec4 fragColor;
${noise}
void main(){
  vec2 axis=normalize(uView[1].xy+vec2(.0001));
  vec2 u=vec2(dot(uv,vec2(axis.y,-axis.x)),dot(uv,axis))/.087;
  float d=length(u);
  if(d>6.8) discard;
  float h=length(vec2(u.x,u.y/max(.13,abs(uView[1].z)*.42)));
  float gas=.61+.39*vnoise(vec3(h*14.+uTime*.8,atan(u.y,u.x)*4.,uTime*.34));
  float disk=exp(-abs(u.y)*3.-abs(u.x)*.54)*.57+exp(-abs(h-1.55)*.98)*gas;
  float lens=.57*exp(-abs(d-1.05)*12.)+2.3*exp(-abs(d-1.)*84.);
  vec3 c=vec3(1.,.51,.19)*(disk+lens+exp(-abs(d-1.15)*2.1)*.52);
  c+=vec3(.74,.84,1.)*(lens*.6+.32*exp(-abs(u.y)*43.-abs(u.x)*.46));
  c+=vec3(.85,.42,.16)*exp(-abs(u.y)*8.-abs(u.x)*.53)*gas;
  float mask=smoothstep(.905,1.,d)*(1.-smoothstep(4.,6.8,d));
  float alpha=1.-smoothstep(.97,1.35,d);
  if(uQuasar>.5){
    float hq=length(vec2(u.x,u.y/max(.16,abs(uView[1].z)*.5)));
    float gasQ=.58+.42*vnoise(vec3(hq*13.+uTime*.7,atan(u.y,u.x)*4.,uTime*.3));
    float discQ=exp(-abs(u.y)*2.6-abs(u.x)*.5)*.42
      +exp(-abs(hq-1.5)*1.15)*gasQ*.9
      +exp(-abs(hq-.72)*2.4)*gasQ*.55;
    float ringQ=exp(-abs(d-1.02)*18.)*.9+exp(-abs(d-1.02)*4.2)*.35;
    float coreQ=exp(-d*d*11.)*3.4+exp(-d*3.4)*.85;
    float reach=1.-smoothstep(4.9,6.75,abs(u.y));
    float wave=.25*sin(u.y*2.4+uTime*.5)*exp(-abs(u.y)*.35);
    float beamWide=exp(-abs(u.x)*5.5)*exp(-abs(u.y)*.36)*reach;
    float beam=exp(-abs(u.x)*18.)*exp(-abs(u.y)*.26)*reach;
    float beamW=exp(-abs(u.x-wave)*26.)*exp(-abs(u.y)*.24)*reach;
    vec3 cQ=vec3(.52,.72,1.)*(discQ+ringQ*.55)
      +vec3(.82,.9,1.)*(lens*.85+coreQ*.42)
      +vec3(.46,.58,1.)*beamWide*1.7
      +vec3(.88,.94,1.)*beam*2.6
      +vec3(.98,.99,1.)*(beamW*1.4+coreQ*1.05);
    c=cQ;
    mask=1.-smoothstep(5.6,6.8,d);
    alpha=clamp((1.-smoothstep(4.,6.5,d))+beam*1.1+beamWide*.7,0.,.92);
  } else if(uRho>.5){
    float pulse=.88+.12*sin(uTime*.8);
    float halo=exp(-d*.62)*.3+exp(-d*1.5)*.28;
    float shells=exp(-abs(d-1.55)*10.)*.2+exp(-abs(d-3.05)*11.)*.13;
    float coreR=exp(-d*d*2.4)*.9*pulse;
    c=vec3(.24,.62,1.)*(halo+shells*.8)
      +vec3(.56,.82,1.)*(shells*.5+exp(-d*4.4)*.5*pulse)
      +vec3(.84,.94,1.)*coreR*.72;
    mask=1.-smoothstep(5.2,6.8,d);
    alpha=(1.-smoothstep(3.8,6.6,d))*.5;
  }
  fragColor=vec4(c*mask,alpha);
}`;


// Rho Network: a new monochrome digital core. A camera-facing billboard draws
// a wireframe graticule sphere (latitude/longitude lines, scan sweep and rim)
// inside a fine rotating reticle, so the middle reads like a tracking globe
// over the silver orbital rings. Classic and Quasar never use this program.
export const RHO_VS = `#version 300 es
layout(location=0) in vec2 corner;
uniform mat4 uView, uProjection;
uniform float uTime;
out vec2 uv;
void main(){
  uv=corner;
  float breath=1.+.018*sin(uTime*.7);
  vec4 eye=uView*vec4(0.,0.,0.,1.);
  gl_Position=uProjection*(eye+vec4(corner*.32*breath,0.,0.));
}`;

export const RHO_FS = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 fragColor;
uniform float uTime;
void main(){
  vec2 p=uv*2.35;
  float r=length(p);
  if(r>2.3) discard;
  vec3 col=vec3(0.);
  float alpha=0.;
  if(r>1.015){
    float a=atan(p.y,p.x)+uTime*.055;
    float reticle=exp(-abs(r-1.58)*78.)*.30;
    float ticks=step(.80,fract(a*24./6.2831853))*exp(-abs(r-1.62)*150.)*.46;
    float fine=step(.90,fract(a*72./6.2831853))*exp(-abs(r-1.44)*170.)*.22;
    float halo=exp(-(r-1.)*4.3)*.32;
    float arc=pow(max(0.,cos(a*3.+uTime*.28)),5.);
    float band=exp(-abs(r-1.23)*85.)*(.06+arc*.85);
    float corona=halo*(.86+.14*cos(a*14.-uTime*.6));
    col=vec3(.88,.93,1.)*(reticle+ticks+fine+corona+band);
    alpha=0.;
  } else {
    float disc=sqrt(max(0.,1.-r*r));
    vec3 n=vec3(p,disc);
    n.xy=mat2(.96,-.28,.28,.96)*n.xy;
    float a=uTime*.14;
    vec3 q=vec3(n.x*cos(a)-n.z*sin(a),n.y,n.x*sin(a)+n.z*cos(a));
    float latC=q.y*6.0;
    float lat=1.-smoothstep(0.,fwidth(latC)*1.15+.028,abs(fract(latC+.5)-.5));
    float lonC=atan(q.x,q.z)/6.2831853*12.0;
    float lon=1.-smoothstep(0.,fwidth(lonC)*1.15+.028,abs(fract(lonC+.5)-.5));
    float rim=pow(1.-n.z,2.1);
    float grid=clamp(lat+lon,0.,1.)*(.34+.66*rim);
    float shade=.5+.5*n.z;
    vec3 base=mix(vec3(.012,.015,.02),vec3(.052,.066,.082),shade);
    float scan=(1.-smoothstep(.0,.085,abs(q.y-(fract(uTime*.12)*2.-1.))))*.20;
    float limb=exp(-abs(1.-r)*68.);
    base+=vec3(.7,.82,1.)*(limb*.65+pow(1.-disc,1.3)*.18);
    col=base*.84+vec3(.92,.96,1.)*(grid*.96+rim*.58+scan);
    alpha=.84;
  }
  fragColor=vec4(col,alpha);
}`;
