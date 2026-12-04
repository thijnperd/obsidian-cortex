export const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aPosFrom;
attribute vec3 aPosTo;
attribute vec3 aColor;
attribute float aSeed;
attribute float aElevation;

uniform float uMorph;
uniform float uTime;
uniform float uMovement;
uniform float uMountainIntensity;
uniform float uParticleSize;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vAlpha;

void main() {
  // Smooth staggered per-particle interpolation across morph transition
  float delay = aSeed * 0.25;
  float t = clamp((uMorph - delay) / 0.75, 0.0, 1.0);
  float smoothT = t * t * (3.0 - 2.0 * t);

  vec3 pos = mix(aPosFrom, aPosTo, smoothT);

  // Subtle mountain terrain modulation
  pos.y += (aElevation - 0.35) * (uMountainIntensity - 0.65) * 14.0;

  // Deterministic harmonic drift turbulence
  float phase = aSeed * 6.2831853 + uTime * (0.45 + aSeed * 0.4);
  vec3 drift = vec3(
    sin(phase + pos.z * 0.08),
    cos(phase * 0.8 + pos.x * 0.07),
    sin(phase * 1.15 + pos.y * 0.08)
  ) * (uMovement * 0.95);

  pos += drift;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(6.0, -mvPosition.z);
  float baseSize = (1.35 + aSeed * 1.55) * uParticleSize;
  gl_PointSize = clamp(baseSize * uPixelRatio * (52.0 / dist), 1.0, 14.0);

  vColor = aColor;
  vAlpha = 0.38 + 0.52 * (0.5 + 0.5 * sin(uTime * 1.3 + aSeed * 12.0));
}
`;

export const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float core = exp(-r * r * 5.2);
  float halo = pow(max(0.0, 1.0 - r), 2.2) * 0.65;
  vec3 col = mix(vColor, vec3(1.0), core * 0.45);
  gl_FragColor = vec4(col, (core + halo) * vAlpha);
}
`;

export const ROUTE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aColor;
varying vec3 vColor;

void main() {
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const ROUTE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uRouteOpacity;
varying vec3 vColor;

void main() {
  gl_FragColor = vec4(vColor, uRouteOpacity);
}
`;
