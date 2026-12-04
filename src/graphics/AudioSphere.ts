import * as THREE from 'three';
import type { VoicePhase } from '../services/voiceClient';

const SPHERE_VS = /* glsl */ `
attribute float aSeed;
attribute float aBand;
uniform float uTime;
uniform float uEnergy;
uniform float uBandValues[32];
uniform float uPhase; // 0 idle, 1 listening, 2 speaking, 3 processing

varying float vGlow;

void main() {
  int idx = int(clamp(aBand, 0.0, 31.0));
  float fft = uBandValues[idx];

  vec3 dir = normalize(position);
  float wave = sin(dir.y * 5.0 + uTime * 2.4) * cos(dir.x * 4.5 - uTime * 1.9);
  float idleBreath = sin(uTime * 1.4 + aSeed * 6.283) * 0.035;
  float radialBoost = (fft * 0.34 + uEnergy * 0.16) + wave * (0.04 + uEnergy * 0.11) + idleBreath;

  vec3 displaced = position * (1.0 + radialBoost);
  vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((2.6 + fft * 3.8 + uEnergy * 1.8) * (42.0 / max(10.0, -mv.z)), 1.5, 9.0);
  vGlow = clamp(0.45 + fft * 0.6 + uEnergy * 0.4, 0.2, 1.0);
}
`;

const SPHERE_FS = /* glsl */ `
precision highp float;
uniform vec3 uTint;
varying float vGlow;

void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float alpha = exp(-r * r * 3.8) * vGlow;
  vec3 col = mix(uTint, vec3(1.0), smoothstep(0.65, 1.0, vGlow) * 0.6);
  gl_FragColor = vec4(col, alpha);
}
`;

export class AudioSphere {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private rafId: number | null = null;
  private phase: VoicePhase = 'idle';

  constructor(
    private readonly container: HTMLElement,
    private readonly sampleSpectrum: () => { energy: number; bands: Float32Array },
  ) {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100);
    this.camera.position.set(0, 0, 28);

    const count = 2400;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const bands = new Float32Array(count);
    const golden = Math.PI * (3 - Math.sqrt(5));
    const radius = 6.2;

    for (let i = 0; i < count; i += 1) {
      const y = 1 - (i / (count - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      positions[i * 3] = Math.cos(theta) * r * radius;
      positions[i * 3 + 1] = y * radius;
      positions[i * 3 + 2] = Math.sin(theta) * r * radius;
      seeds[i] = (i % 97) / 97;
      bands[i] = Math.floor(((y + 1) * 0.5) * 31.99);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geom.setAttribute('aBand', new THREE.BufferAttribute(bands, 1));

    this.material = new THREE.ShaderMaterial({
      vertexShader: SPHERE_VS,
      fragmentShader: SPHERE_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0.08 },
        uBandValues: { value: new Float32Array(32) },
        uPhase: { value: 0 },
        uTint: { value: new THREE.Color('#E4E4E7') },
      },
    });

    this.points = new THREE.Points(geom, this.material);
    this.scene.add(this.points);
    this.startLoop();
  }

  public setPhase(phase: VoicePhase): void {
    this.phase = phase;
    const tint = this.material.uniforms.uTint!.value as THREE.Color;
    if (phase === 'listening') tint.set('#38BDF8');
    else if (phase === 'speaking') tint.set('#FBBF24');
    else if (phase === 'processing') tint.set('#A78BFA');
    else tint.set('#E4E4E7');
  }

  public resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const { energy, bands } = this.sampleSpectrum();
      this.material.uniforms.uTime!.value = now * 0.001;
      this.material.uniforms.uEnergy!.value = energy;
      (this.material.uniforms.uBandValues!.value as Float32Array).set(bands);
      this.material.uniforms.uPhase!.value =
        this.phase === 'listening' ? 1 : this.phase === 'speaking' ? 2 : this.phase === 'processing' ? 3 : 0;

      this.points.rotation.y += 0.0035 + energy * 0.01;
      this.points.rotation.x = Math.sin(now * 0.0004) * 0.14;
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.points.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
