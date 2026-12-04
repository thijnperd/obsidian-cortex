import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { UniverseSettings, UniverseShapeMode } from '../types/ipc';
import type { UniverseGeometryPayload } from './universeLayouts';
import {
  PARTICLE_FRAGMENT_SHADER,
  PARTICLE_VERTEX_SHADER,
  ROUTE_FRAGMENT_SHADER,
  ROUTE_VERTEX_SHADER,
} from './universeShaders';

export class UniverseEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private payload: UniverseGeometryPayload | null = null;
  private currentMode: UniverseShapeMode = 'planet';
  private targetMode: UniverseShapeMode = 'planet';
  private morphProgress = 1;

  private particleGeometry: THREE.BufferGeometry | null = null;
  private particleMaterial: THREE.ShaderMaterial | null = null;
  private particlePoints: THREE.Points | null = null;

  private heroGeometry: THREE.BufferGeometry | null = null;
  private heroPoints: THREE.Points | null = null;

  private routeGeometry: THREE.BufferGeometry | null = null;
  private routeMaterial: THREE.ShaderMaterial | null = null;
  private routeLines: THREE.LineSegments | null = null;

  private rafId: number | null = null;
  private lastTime = performance.now();
  private fpsFrames = 0;
  private fpsTimer = performance.now();
  private onFps?: (fps: number) => void;
  private settings: UniverseSettings;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  constructor(
    private readonly container: HTMLElement,
    initialSettings: UniverseSettings,
    onFps?: (fps: number) => void,
  ) {
    this.settings = initialSettings;
    this.currentMode = initialSettings.shapeMode;
    this.targetMode = initialSettings.shapeMode;
    this.onFps = onFps;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(0x09090b, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, width / height, 0.5, 600);
    this.camera.position.set(0, 26, 78);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.32;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 210;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      initialSettings.bloomIntensity,
      0.55,
      0.16,
    );
    this.composer.addPass(this.bloomPass);

    this.raycaster.params.Points.threshold = 2.1;
    this.startLoop();
  }

  public resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  }

  public setGeometry(payload: UniverseGeometryPayload): void {
    this.disposeSceneMeshes();
    this.payload = payload;

    const mode = this.targetMode;
    const fromBuf = new Float32Array(payload.positionsByMode[mode]);
    const toBuf = new Float32Array(payload.positionsByMode[mode]);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(toBuf, 3));
    geom.setAttribute('aPosFrom', new THREE.BufferAttribute(fromBuf, 3));
    geom.setAttribute('aPosTo', new THREE.BufferAttribute(toBuf, 3));
    geom.setAttribute('aColor', new THREE.BufferAttribute(payload.colors, 3));
    geom.setAttribute('aSeed', new THREE.BufferAttribute(payload.seeds, 1));
    geom.setAttribute('aElevation', new THREE.BufferAttribute(payload.elevations, 1));
    geom.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMorph: { value: 1 },
        uTime: { value: 0 },
        uMovement: { value: this.settings.movements },
        uMountainIntensity: { value: this.settings.mountains },
        uParticleSize: { value: this.settings.particleSize },
        uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
      },
    });

    this.particleGeometry = geom;
    this.particleMaterial = mat;
    this.particlePoints = new THREE.Points(geom, mat);
    this.scene.add(this.particlePoints);

    // Hero note nodes for picking
    const heroPos = new Float32Array(payload.heroPositionsByMode[mode]);
    const hGeom = new THREE.BufferGeometry();
    hGeom.setAttribute('position', new THREE.BufferAttribute(heroPos, 3));
    hGeom.setAttribute('color', new THREE.BufferAttribute(payload.heroColors, 3));
    const hMat = new THREE.PointsMaterial({
      size: 2.3,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.heroGeometry = hGeom;
    this.heroPoints = new THREE.Points(hGeom, hMat);
    this.scene.add(this.heroPoints);

    this.rebuildRoutes(mode);
  }

  private rebuildRoutes(mode: UniverseShapeMode): void {
    if (!this.payload) return;
    if (this.routeLines) {
      this.scene.remove(this.routeLines);
      this.routeGeometry?.dispose();
      this.routeMaterial?.dispose();
    }

    const pairs = this.payload.routePairs;
    if (pairs.length === 0) return;

    const heroPos = this.payload.heroPositionsByMode[mode];
    const heroCol = this.payload.heroColors;
    const segmentsPerRoute = 12;
    const edgeCount = Math.min(600, Math.floor(pairs.length / 2));
    const positions = new Float32Array(edgeCount * segmentsPerRoute * 2 * 3);
    const colors = new Float32Array(edgeCount * segmentsPerRoute * 2 * 3);

    let ptr = 0;
    const arcHeight = 4 + this.settings.routeHeight * 18;

    for (let e = 0; e < edgeCount; e += 1) {
      const aIdx = pairs[e * 2] ?? 0;
      const bIdx = pairs[e * 2 + 1] ?? 0;
      const ax = heroPos[aIdx * 3] ?? 0;
      const ay = heroPos[aIdx * 3 + 1] ?? 0;
      const az = heroPos[aIdx * 3 + 2] ?? 0;
      const bx = heroPos[bIdx * 3] ?? 0;
      const by = heroPos[bIdx * 3 + 1] ?? 0;
      const bz = heroPos[bIdx * 3 + 2] ?? 0;

      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + arcHeight;
      const mz = (az + bz) * 0.5;

      const cr = heroCol[aIdx * 3] ?? 0.4;
      const cg = heroCol[aIdx * 3 + 1] ?? 0.8;
      const cb = heroCol[aIdx * 3 + 2] ?? 1.0;

      for (let s = 0; s < segmentsPerRoute; s += 1) {
        const t0 = s / segmentsPerRoute;
        const t1 = (s + 1) / segmentsPerRoute;

        const p0x = (1 - t0) * (1 - t0) * ax + 2 * (1 - t0) * t0 * mx + t0 * t0 * bx;
        const p0y = (1 - t0) * (1 - t0) * ay + 2 * (1 - t0) * t0 * my + t0 * t0 * by;
        const p0z = (1 - t0) * (1 - t0) * az + 2 * (1 - t0) * t0 * mz + t0 * t0 * bz;

        const p1x = (1 - t1) * (1 - t1) * ax + 2 * (1 - t1) * t1 * mx + t1 * t1 * bx;
        const p1y = (1 - t1) * (1 - t1) * ay + 2 * (1 - t1) * t1 * my + t1 * t1 * by;
        const p1z = (1 - t1) * (1 - t1) * az + 2 * (1 - t1) * t1 * mz + t1 * t1 * bz;

        positions[ptr] = p0x;
        positions[ptr + 1] = p0y;
        positions[ptr + 2] = p0z;
        colors[ptr] = cr;
        colors[ptr + 1] = cg;
        colors[ptr + 2] = cb;
        ptr += 3;

        positions[ptr] = p1x;
        positions[ptr + 1] = p1y;
        positions[ptr + 2] = p1z;
        colors[ptr] = cr;
        colors[ptr + 1] = cg;
        colors[ptr + 2] = cb;
        ptr += 3;
      }
    }

    const rGeom = new THREE.BufferGeometry();
    rGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    rGeom.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    const rMat = new THREE.ShaderMaterial({
      vertexShader: ROUTE_VERTEX_SHADER,
      fragmentShader: ROUTE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uRouteOpacity: { value: this.settings.routeOpacity },
      },
    });

    this.routeGeometry = rGeom;
    this.routeMaterial = rMat;
    this.routeLines = new THREE.LineSegments(rGeom, rMat);
    this.scene.add(this.routeLines);
  }

  public updateSettings(next: UniverseSettings): void {
    const prevMode = this.targetMode;
    const prevHeight = this.settings.routeHeight;
    this.settings = next;

    this.bloomPass.strength = next.bloomIntensity;
    if (this.particleMaterial) {
      this.particleMaterial.uniforms.uMovement!.value = next.movements;
      this.particleMaterial.uniforms.uMountainIntensity!.value = next.mountains;
      this.particleMaterial.uniforms.uParticleSize!.value = next.particleSize;
    }
    if (this.routeMaterial) {
      this.routeMaterial.uniforms.uRouteOpacity!.value = next.routeOpacity;
    }

    if (next.shapeMode !== prevMode && this.payload && this.particleGeometry) {
      const fromAttr = this.particleGeometry.getAttribute('aPosFrom') as THREE.BufferAttribute;
      const toAttr = this.particleGeometry.getAttribute('aPosTo') as THREE.BufferAttribute;
      // Copy current target buffer into from-buffer, then assign new target
      (fromAttr.array as Float32Array).set(toAttr.array as Float32Array);
      (toAttr.array as Float32Array).set(this.payload.positionsByMode[next.shapeMode]);
      fromAttr.needsUpdate = true;
      toAttr.needsUpdate = true;

      if (this.heroGeometry) {
        const hAttr = this.heroGeometry.getAttribute('position') as THREE.BufferAttribute;
        (hAttr.array as Float32Array).set(this.payload.heroPositionsByMode[next.shapeMode]);
        hAttr.needsUpdate = true;
        this.heroGeometry.computeBoundingSphere();
      }

      this.currentMode = prevMode;
      this.targetMode = next.shapeMode;
      this.morphProgress = 0;
      this.rebuildRoutes(next.shapeMode);
    } else if (Math.abs(next.routeHeight - prevHeight) > 0.01) {
      this.rebuildRoutes(this.targetMode);
    }
  }

  public pickHeroNode(clientX: number, clientY: number): number | null {
    if (!this.heroPoints) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.heroPoints);
    if (hits.length === 0) return null;
    return hits[0]?.index ?? null;
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      if (this.morphProgress < 1 && this.particleMaterial) {
        this.morphProgress = Math.min(1, this.morphProgress + dt * 1.15);
        this.particleMaterial.uniforms.uMorph!.value = this.morphProgress;
      }
      if (this.particleMaterial) {
        this.particleMaterial.uniforms.uTime!.value = now * 0.001;
      }

      this.controls.update();
      this.composer.render();

      this.fpsFrames += 1;
      if (now - this.fpsTimer >= 500) {
        const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsTimer));
        this.onFps?.(fps);
        this.fpsFrames = 0;
        this.fpsTimer = now;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private disposeSceneMeshes(): void {
    if (this.particlePoints) {
      this.scene.remove(this.particlePoints);
      this.particleGeometry?.dispose();
      this.particleMaterial?.dispose();
      this.particlePoints = null;
    }
    if (this.heroPoints) {
      this.scene.remove(this.heroPoints);
      this.heroGeometry?.dispose();
      (this.heroPoints.material as THREE.Material).dispose();
      this.heroPoints = null;
    }
    if (this.routeLines) {
      this.scene.remove(this.routeLines);
      this.routeGeometry?.dispose();
      this.routeMaterial?.dispose();
      this.routeLines = null;
    }
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.disposeSceneMeshes();
    this.controls.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    void this.currentMode;
  }
}
