export const NEBULA_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

export const NEBULA_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;
uniform float uBrainMix;
uniform float uNebulaVisible;
uniform vec2 uParallax;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 6; i++) {
    value += amplitude * noise(p);
    p = p * 2.03 + 11.7;
    amplitude *= 0.5;
  }
  return value;
}

float ridged(vec2 p) {
  return 1.0 - abs(2.0 * fbm(p) - 1.0);
}

void main() {
  if (uNebulaVisible < 0.01) {
    gl_FragColor = vec4(0.035, 0.035, 0.043, 1.0);
    return;
  }

  vec2 uv = clamp(vUv + uParallax * 0.02, 0.001, 0.999);
  vec2 p = uv * 3.0;

  float warp = fbm(p * 0.62 + vec2(1.7, 9.2));
  float n1 = fbm(p + warp * 1.35);
  float n2 = fbm(p * 1.9 - warp * 0.8 + vec2(3.7, 1.3));
  float filaments = ridged(p * 1.25 + n1 * 0.9);
  float cloud = smoothstep(0.36, 0.94, n1 * 0.9 + n2 * 0.34);

  float band = exp(-pow((uv.x + uv.y - 1.0) * 2.4, 2.0));
  float dust = smoothstep(0.34, 0.78, fbm(p * 3.2 + 13.0));

  vec3 base = mix(vec3(0.010, 0.012, 0.022), vec3(0.030, 0.044, 0.100), n1);
  vec3 tint = mix(vec3(0.22, 0.055, 0.40), vec3(0.02, 0.22, 0.31), n2);
  vec3 color = base + tint * cloud * 0.48;
  color += vec3(0.11, 0.09, 0.22) * band * (0.26 + n2 * 0.34);
  color += vec3(0.30, 0.42, 0.86) * pow(filaments, 5.0) * cloud * 0.28;
  color *= 1.0 - dust * band * 0.42;

  // Distant stars
  vec2 grid = uv * vec2(190.0, 119.0);
  vec2 id = floor(grid);
  vec2 cell = fract(grid) - 0.5;
  float faint = step(0.9975, hash(id)) * smoothstep(0.35, 0.0, length(cell));

  vec2 grid2 = uv * vec2(96.0, 60.0);
  vec2 id2 = floor(grid2);
  vec2 cell2 = fract(grid2) - 0.5;
  float bright = step(0.9985, hash(id2 + 41.0)) * smoothstep(0.28, 0.0, length(cell2));

  color += vec3(0.62, 0.70, 0.95) * faint * 0.55;
  color += vec3(0.92, 0.94, 1.0) * bright * 0.9;

  vec2 q = uv - 0.5;
  color *= 1.0 - dot(q, q) * 1.05;

  // Brain view is lit like a dark specimen on obsidian black
  color = mix(vec3(0.035, 0.035, 0.043), color * mix(1.0, 0.18, uBrainMix), uNebulaVisible);
  gl_FragColor = vec4(color, 1.0);
}
`;

export const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aPosFrom;
attribute vec3 aPosTo;
attribute vec3 aColor;
attribute float aSeed;
attribute float aElevation;
attribute float aAppear;

uniform float uMorph;
uniform float uReveal;
uniform float uTime;
uniform float uMovement;
uniform float uMountainIntensity;
uniform float uParticleSize;
uniform float uPixelRatio;
uniform float uStarMode;
uniform float uIsHero;

varying vec3 vColor;
varying float vAlpha;

void main() {
  // Staggered dot-flight morph interpolation with curved 3D spiral swirl arc
  float delay = aSeed * 0.24;
  float t = clamp((uMorph - delay) / 0.76, 0.0, 1.0);
  float smoothT = t * t * (3.0 - 2.0 * t);

  vec3 delta = aPosTo - aPosFrom;
  float travel = length(delta);
  vec3 pos = mix(aPosFrom, aPosTo, smoothT);

  if (travel > 0.01 && smoothT > 0.001 && smoothT < 0.999) {
    vec3 dir = delta / travel;
    vec3 upRef = abs(dir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 orthoA = normalize(cross(dir, upRef));
    vec3 orthoB = cross(dir, orthoA);
    float angle = aSeed * 6.2831853 + smoothT * 3.14159265;
    float arcAmp = min(travel * 0.26, 11.0) * sin(smoothT * 3.14159265);
    pos += (orthoA * cos(angle) + orthoB * sin(angle)) * arcAmp;
  }

  // Birth reveal cascade (every note has aAppear <= 0.90 so all survive uReveal = 1.0)
  float born = smoothstep(aAppear, aAppear + 0.06, uReveal);
  pos *= mix(0.28, 1.0, born);

  // Subtle mountain terrain modulation
  pos.y += (aElevation - 0.35) * (uMountainIntensity - 0.65) * 14.0 * (1.0 - uIsHero);

  // Deterministic harmonic drift turbulence
  float phase = aSeed * 6.2831853 + uTime * (0.45 + aSeed * 0.4);
  vec3 drift = vec3(
    sin(phase + pos.z * 0.08),
    cos(phase * 0.8 + pos.x * 0.07),
    sin(phase * 1.15 + pos.y * 0.08)
  ) * (uMovement * (uIsHero > 0.5 ? 0.28 : 0.95));

  pos += drift;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(6.0, -mvPosition.z);
  float baseSize = uIsHero > 0.5
    ? (3.6 + aSeed * 1.4) * uParticleSize
    : (1.35 + aSeed * 1.55) * uParticleSize;
  if (uStarMode > 0.5 && uStarMode < 1.5) {
    baseSize *= 1.38;
  } else if (uStarMode >= 1.5) {
    baseSize *= 0.72;
  }
  baseSize *= (0.35 + 0.65 * born);

  gl_PointSize = clamp(baseSize * uPixelRatio * (52.0 / dist), 1.0, uIsHero > 0.5 ? 24.0 : 14.0);

  float twinkle = uStarMode >= 1.5
    ? 1.0
    : (0.76 + 0.24 * sin(uTime * (uStarMode > 0.5 ? 2.8 : 1.45) + aSeed * 12.0));

  vColor = aColor;
  vAlpha = born * twinkle * (uIsHero > 0.5 ? 0.96 : 0.56);
}
`;

export const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uStarMode; // 0 = glow, 1 = anime, 2 = dots

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);

  if (uStarMode >= 1.5) {
    // Crisp dots
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float disc = 1.0 - smoothstep(0.62, 0.82, r);
    if (disc <= 0.002) discard;
    vec3 col = mix(vColor * 1.35, vec3(1.0), 0.28 * (1.0 - r));
    gl_FragColor = vec4(col * disc, vAlpha * disc);
    return;
  }

  if (uStarMode >= 0.5) {
    // Anime impact star burst
    float r = sqrt(r2);
    float ax = abs(uv.x);
    float ay = abs(uv.y);
    float spikeH = exp(-ay * 22.0) * pow(max(0.0, 1.0 - ax), 1.15);
    float spikeV = exp(-ax * 18.0) * pow(max(0.0, 1.0 - ay), 1.05);
    vec2 dUv = vec2(uv.x - uv.y, uv.x + uv.y) * 0.70710678;
    float diag = (exp(-abs(dUv.y) * 28.0) * pow(max(0.0, 1.0 - abs(dUv.x * 1.35)), 1.5)
                + exp(-abs(dUv.x) * 28.0) * pow(max(0.0, 1.0 - abs(dUv.y * 1.35)), 1.5)) * 0.8;
    float astroid = pow(ax, 0.55) + pow(ay, 0.55);
    float core = smoothstep(0.56, 0.0, astroid);
    float ring = smoothstep(0.04, 0.0, abs(r - 0.34)) * 0.5;
    float burst = core * 2.0 + (spikeH + spikeV) * 1.7 + diag + ring;
    if (burst <= 0.005) discard;
    vec3 col = vColor * (burst * 1.35) + vec3(1.0, 0.99, 0.96) * (pow(core, 1.4) * 1.8 + (spikeH + spikeV) * 0.95);
    gl_FragColor = vec4(col, vAlpha * clamp(burst, 0.0, 1.0));
    return;
  }

  // Classic Cortex glow + subtle cross flare
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float core = pow(max(0.0, 1.0 - r), 4.2);
  float halo = pow(max(0.0, 1.0 - r), 2.0) * 0.42;
  float flare = exp(-abs(uv.y) * 14.0) * pow(max(0.0, 1.0 - abs(uv.x)), 2.6)
              + exp(-abs(uv.x) * 14.0) * pow(max(0.0, 1.0 - abs(uv.y)), 2.6);
  vec3 col = vColor * (core * 2.1 + halo) + vec3(1.0, 0.96, 0.90) * flare * 0.30;
  gl_FragColor = vec4(col, (core + halo + flare * 0.2) * vAlpha);
}
`;

export const HALO_VERTEX_SHADER = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;

uniform float uPixelRatio;
uniform float uHaloOpacity;

varying vec3 vColor;
varying float vOpacity;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(12.0, -mv.z);
  gl_PointSize = clamp(aSize * uPixelRatio * (90.0 / dist), 12.0, 320.0);
  vColor = aColor;
  vOpacity = uHaloOpacity;
}
`;

export const HALO_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vOpacity;

void main() {
  if (vOpacity <= 0.005) discard;
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float d = length(uv);
  if (d > 1.0) discard;
  float cloud = pow(1.0 - d, 3.0) * 0.72 + smoothstep(0.45, 0.0, d) * 0.18;
  gl_FragColor = vec4(vColor, cloud * vOpacity * 0.26);
}
`;

export const ROUTE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aStartFrom;
attribute vec3 aStartTo;
attribute vec3 aEndFrom;
attribute vec3 aEndTo;
attribute vec3 aColor;
attribute float aCurveT;
attribute float aSeed;

uniform float uMorph;
uniform float uReveal;
uniform float uRouteHeight;
uniform float uBrainMix;

varying vec3 vColor;
varying float vT;
varying float vSeed;
varying float vAlpha;

vec3 bezier(vec3 p0, vec3 p1, vec3 p2, float t) {
  float it = 1.0 - t;
  return it * it * p0 + 2.0 * it * t * p1 + t * t * p2;
}

void main() {
  float delay = aSeed * 0.24;
  float m = clamp((uMorph - delay) / 0.76, 0.0, 1.0);
  float smoothM = m * m * (3.0 - 2.0 * m);

  vec3 p0 = mix(aStartFrom, aStartTo, smoothM);
  vec3 p2 = mix(aEndFrom, aEndTo, smoothM);
  vec3 mid = (p0 + p2) * 0.5;
  float len = length(p2 - p0);
  vec3 outward = length(mid) > 0.001 ? normalize(mid) : vec3(0.0, 1.0, 0.0);

  vec3 galaxyControl = mid + outward * len * (0.14 + uRouteHeight * 0.35) + vec3(0.0, len * uRouteHeight * 0.22, 0.0);
  vec3 swirl = normalize(cross(vec3(0.0, 1.0, 0.0), p2 - p0) + vec3(0.0001));
  vec3 brainControl = mid * 0.45 + swirl * len * 0.30 + outward * len * 0.04;
  vec3 control = mix(galaxyControl, brainControl, uBrainMix);

  vec3 pos = bezier(p0, control, p2, aCurveT);
  float born = smoothstep(0.12 + aSeed * 0.65, 0.2 + aSeed * 0.65, uReveal);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos * mix(0.28, 1.0, born), 1.0);
  vColor = aColor;
  vT = aCurveT;
  vSeed = aSeed;
  vAlpha = born * mix(1.0, 1.55, uBrainMix);
}
`;

export const ROUTE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uRouteOpacity;
uniform float uTime;
uniform float uBrainMix;

varying vec3 vColor;
varying float vT;
varying float vSeed;
varying float vAlpha;

void main() {
  float pulse = smoothstep(0.86, 1.0, sin(vT * 6.2831853 - uTime * 1.15 + vSeed * 6.2831853) * 0.5 + 0.5);
  vec3 col = vColor * mix(1.0, 1.25, uBrainMix) + vec3(1.0, 0.94, 0.86) * pulse * 0.42;
  gl_FragColor = vec4(col, uRouteOpacity * vAlpha * (0.65 + pulse * 0.55));
}
`;

export const BRAIN_SHELL_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const BRAIN_SHELL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uOpacity;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  if (uOpacity <= 0.005) discard;
  vec3 n = normalize(vWorldNormal);
  float facing = abs(dot(n, normalize(vViewDir)));
  float fresnel = pow(1.0 - facing, 1.75);
  float diffuse = clamp(dot(n, normalize(vec3(-0.5, 0.72, 0.48))), 0.0, 1.0);

  // Translucent specimen cortex: subtle gyri highlights + glowing rim silhouette
  float alpha = (0.018 + 0.058 * diffuse + 0.16 * fresnel) * uOpacity;
  vec3 pale = vec3(0.15, 0.21, 0.32) + vec3(0.12, 0.16, 0.21) * diffuse;
  vec3 rim = vec3(0.78, 0.87, 1.0);
  gl_FragColor = vec4(mix(pale, rim, fresnel), alpha);
}
`;
