import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { StarStyle, UniverseSettings, VaultNoteSummary } from '../types/ipc';
import { buildBrainShellGeometry } from './brainMesh';
import type { SpatialFormation, UniverseGeometryPayload } from './universeLayouts';
import {
  BRAIN_SHELL_FRAGMENT_SHADER,
  BRAIN_SHELL_VERTEX_SHADER,
  HALO_FRAGMENT_SHADER,
  HALO_VERTEX_SHADER,
  NEBULA_FRAGMENT_SHADER,
  NEBULA_VERTEX_SHADER,
  PARTICLE_FRAGMENT_SHADER,
  PARTICLE_VERTEX_SHADER,
  ROUTE_FRAGMENT_SHADER,
  ROUTE_VERTEX_SHADER,
} from './universeShaders';

export interface ProjectedNodeLabel {
  id: string;
  title: string;
  x: number;
  y: number;
  visible: boolean;
}

function starStyleToFloat(style: StarStyle): number {
  if (style === 'anime') return 1;
  if (style === 'dots') return 2;
  return 0;
}

export class UniverseEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly nebulaScene: THREE.Scene;
  private readonly nebulaCamera: THREE.OrthographicCamera;
  private readonly nebulaMaterial: THREE.ShaderMaterial;
  private readonly nebulaMesh: THREE.Mesh;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly brainShellGeometry: THREE.BufferGeometry;
  private readonly brainShellMaterial: THREE.ShaderMaterial;
  private readonly brainShellMesh: THREE.Mesh;

  private payload: UniverseGeometryPayload | null = null;
  private notes: VaultNoteSummary[] = [];
  private activeFormation: SpatialFormation = 'galaxy';

  private morphProgress = 1;
  private revealProgress = 0;
  private revealAnimating = true;
  private brainMix = 0;
  private brainMixTarget = 0;
  private shellOpacity = 0;
  private shellOpacityTarget = 0;
  private haloOpacity = 1;
  private haloOpacityTarget = 1;

  private particleGeometry: THREE.BufferGeometry | null = null;
  private particleMaterial: THREE.ShaderMaterial | null = null;
  private particlePoints: THREE.Points | null = null;

  private heroGeometry: THREE.BufferGeometry | null = null;
  private heroMaterial: THREE.ShaderMaterial | null = null;
  private heroPoints: THREE.Points | null = null;

  private haloGeometry: THREE.BufferGeometry | null = null;
  private haloMaterial: THREE.ShaderMaterial | null = null;
  private haloPoints: THREE.Points | null = null;

  private routeGeometry: THREE.BufferGeometry | null = null;
  private routeMaterial: THREE.ShaderMaterial | null = null;
  private routeLines: THREE.LineSegments | null = null;

  private rafId: number | null = null;
  private lastTime = performance.now();
  private fpsFrames = 0;
  private fpsTimer = performance.now();
  private onFps?: (fps: number) => void;
  private onLabels?: (labels: ProjectedNodeLabel[]) => void;
  private settings: UniverseSettings;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  constructor(
    private readonly container: HTMLElement,
    initialSettings: UniverseSettings,
    initialFormation: SpatialFormation,
    onFps?: (fps: number) => void,
    onLabels?: (labels: ProjectedNodeLabel[]) => void,
  ) {
    this.settings = initialSettings;
    this.activeFormation = initialFormation;
    this.onFps = onFps;
    this.onLabels = onLabels;
    this.updateFormationTargets(initialFormation);
    this.brainMix = this.brainMixTarget;
    this.shellOpacity = this.shellOpacityTarget;
    this.haloOpacity = this.haloOpacityTarget;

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
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    // Nebula backdrop pass
    this.nebulaScene = new THREE.Scene();
    this.nebulaCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.nebulaMaterial = new THREE.ShaderMaterial({
      vertexShader: NEBULA_VERTEX_SHADER,
      fragmentShader: NEBULA_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uBrainMix: { value: this.brainMix },
        uNebulaVisible: { value: initialSettings.showNebula ? 1 : 0 },
        uParallax: { value: new THREE.Vector2(0, 0) },
      },
    });
    this.nebulaMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.nebulaMaterial);
    this.nebulaScene.add(this.nebulaMesh);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.5, 650);
    this.camera.position.set(0, 22, 82);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.30;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 220;

    // 3D Anatomical NIH Brain cortical shell
    this.brainShellGeometry = buildBrainShellGeometry();
    this.brainShellMaterial = new THREE.ShaderMaterial({
      vertexShader: BRAIN_SHELL_VERTEX_SHADER,
      fragmentShader: BRAIN_SHELL_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: this.shellOpacity },
      },
    });
    this.brainShellMesh = new THREE.Mesh(this.brainShellGeometry, this.brainShellMaterial);
    this.brainShellMesh.renderOrder = 2;
    this.scene.add(this.brainShellMesh);

    // RenderPass clears color/depth so we set clear=false and clear manually before nebula
    const scenePass = new RenderPass(this.scene, this.camera);
    scenePass.clear = false;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(scenePass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      initialSettings.bloomIntensity,
      0.55,
      0.16,
    );
    this.composer.addPass(this.bloomPass);

    this.raycaster.params.Points.threshold = 2.4;
    this.startLoop();
  }

  private updateFormationTargets(formation: SpatialFormation): void {
    const isBrain = formation === 'brain-shell' || formation === 'brain-surface';
    this.brainMixTarget = isBrain ? 1 : 0;
    this.shellOpacityTarget = formation === 'brain-shell' ? 1 : 0;
    this.haloOpacityTarget = formation === 'galaxy' ? 1 : 0;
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

  public replayReveal(): void {
    this.revealProgress = 0;
    this.revealAnimating = true;
  }

  public setGeometry(payload: UniverseGeometryPayload, notes: VaultNoteSummary[]): void {
    this.disposeSceneMeshes();
    this.payload = payload;
    this.notes = notes;

    const mode = this.activeFormation;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const starVal = starStyleToFloat(this.settings.starStyle);

    // 1. Folder galaxy halos
    const haloCount = Math.floor(payload.folderHalos.length / 7);
    if (haloCount > 0) {
      const hPos = new Float32Array(haloCount * 3);
      const hCol = new Float32Array(haloCount * 3);
      const hSize = new Float32Array(haloCount);
      for (let i = 0; i < haloCount; i += 1) {
        hPos[i * 3] = payload.folderHalos[i * 7] ?? 0;
        hPos[i * 3 + 1] = payload.folderHalos[i * 7 + 1] ?? 0;
        hPos[i * 3 + 2] = payload.folderHalos[i * 7 + 2] ?? 0;
        hCol[i * 3] = payload.folderHalos[i * 7 + 3] ?? 0.4;
        hCol[i * 3 + 1] = payload.folderHalos[i * 7 + 4] ?? 0.8;
        hCol[i * 3 + 2] = payload.folderHalos[i * 7 + 5] ?? 1.0;
        hSize[i] = payload.folderHalos[i * 7 + 6] ?? 18;
      }
      const haloGeom = new THREE.BufferGeometry();
      haloGeom.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
      haloGeom.setAttribute('aColor', new THREE.BufferAttribute(hCol, 3));
      haloGeom.setAttribute('aSize', new THREE.BufferAttribute(hSize, 1));
      const haloMat = new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX_SHADER,
        fragmentShader: HALO_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uPixelRatio: { value: dpr },
          uHaloOpacity: { value: this.haloOpacity },
        },
      });
      this.haloGeometry = haloGeom;
      this.haloMaterial = haloMat;
      this.haloPoints = new THREE.Points(haloGeom, haloMat);
      this.scene.add(this.haloPoints);
    }

    // 2. 326,642 GPU particles
    const fromBuf = new Float32Array(payload.positionsByMode[mode]);
    const toBuf = new Float32Array(payload.positionsByMode[mode]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(toBuf, 3));
    geom.setAttribute('aPosFrom', new THREE.BufferAttribute(fromBuf, 3));
    geom.setAttribute('aPosTo', new THREE.BufferAttribute(toBuf, 3));
    geom.setAttribute('aColor', new THREE.BufferAttribute(payload.colors, 3));
    geom.setAttribute('aSeed', new THREE.BufferAttribute(payload.seeds, 1));
    geom.setAttribute('aElevation', new THREE.BufferAttribute(payload.elevations, 1));
    geom.setAttribute('aAppear', new THREE.BufferAttribute(payload.appear, 1));
    geom.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMorph: { value: 1 },
        uReveal: { value: this.revealProgress },
        uTime: { value: 0 },
        uMovement: { value: this.settings.movements },
        uMountainIntensity: { value: this.settings.mountains },
        uParticleSize: { value: this.settings.particleSize },
        uPixelRatio: { value: dpr },
        uStarMode: { value: starVal },
        uIsHero: { value: 0 },
      },
    });
    this.particleGeometry = geom;
    this.particleMaterial = mat;
    this.particlePoints = new THREE.Points(geom, mat);
    this.scene.add(this.particlePoints);

    // 3. Hero note stars (using classic star shader + picking)
    const heroFrom = new Float32Array(payload.heroPositionsByMode[mode]);
    const heroTo = new Float32Array(payload.heroPositionsByMode[mode]);
    const heroCount = Math.max(1, payload.noteCount);
    const heroSeeds = new Float32Array(heroCount);
    const heroElev = new Float32Array(heroCount);
    for (let i = 0; i < heroCount; i += 1) {
      heroSeeds[i] = (i * 0.6180339887) % 1;
      heroElev[i] = 0.35;
    }

    const hGeom = new THREE.BufferGeometry();
    hGeom.setAttribute('position', new THREE.BufferAttribute(heroTo, 3));
    hGeom.setAttribute('aPosFrom', new THREE.BufferAttribute(heroFrom, 3));
    hGeom.setAttribute('aPosTo', new THREE.BufferAttribute(heroTo, 3));
    hGeom.setAttribute('aColor', new THREE.BufferAttribute(payload.heroColors, 3));
    hGeom.setAttribute('aSeed', new THREE.BufferAttribute(heroSeeds, 1));
    hGeom.setAttribute('aElevation', new THREE.BufferAttribute(heroElev, 1));
    hGeom.setAttribute('aAppear', new THREE.BufferAttribute(payload.heroAppear, 1));
    hGeom.computeBoundingSphere();

    const hMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMorph: { value: 1 },
        uReveal: { value: this.revealProgress },
        uTime: { value: 0 },
        uMovement: { value: this.settings.movements },
        uMountainIntensity: { value: this.settings.mountains },
        uParticleSize: { value: this.settings.particleSize },
        uPixelRatio: { value: dpr },
        uStarMode: { value: starVal },
        uIsHero: { value: 1 },
      },
    });
    this.heroGeometry = hGeom;
    this.heroMaterial = hMat;
    this.heroPoints = new THREE.Points(hGeom, hMat);
    this.scene.add(this.heroPoints);

    // 4. GPU-morphing curved Bezier wikilink routes with traveling pulses
    this.buildMorphingRoutes(payload, mode);
    this.replayReveal();
  }

  private buildMorphingRoutes(payload: UniverseGeometryPayload, initialMode: SpatialFormation): void {
    const pairs = payload.routePairs;
    if (pairs.length === 0) return;

    const segmentsPerRoute = 10;
    const edgeCount = Math.min(600, Math.floor(pairs.length / 2));
    const vertCount = edgeCount * segmentsPerRoute * 2;

    const dummyPos = new Float32Array(vertCount * 3);
    const startFrom = new Float32Array(vertCount * 3);
    const startTo = new Float32Array(vertCount * 3);
    const endFrom = new Float32Array(vertCount * 3);
    const endTo = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const curveT = new Float32Array(vertCount);
    const seeds = new Float32Array(vertCount);

    const heroPos = payload.heroPositionsByMode[initialMode];
    const heroCol = payload.heroColors;

    let ptr = 0;
    let sPtr = 0;
    for (let e = 0; e < edgeCount; e += 1) {
      const aIdx = pairs[e * 2] ?? 0;
      const bIdx = pairs[e * 2 + 1] ?? 0;

      const ax = heroPos[aIdx * 3] ?? 0;
      const ay = heroPos[aIdx * 3 + 1] ?? 0;
      const az = heroPos[aIdx * 3 + 2] ?? 0;
      const bx = heroPos[bIdx * 3] ?? 0;
      const by = heroPos[bIdx * 3 + 1] ?? 0;
      const bz = heroPos[bIdx * 3 + 2] ?? 0;

      const cr = heroCol[aIdx * 3] ?? 0.4;
      const cg = heroCol[aIdx * 3 + 1] ?? 0.8;
      const cb = heroCol[aIdx * 3 + 2] ?? 1.0;
      const edgeSeed = (e * 0.6180339) % 1;

      for (let s = 0; s < segmentsPerRoute; s += 1) {
        const t0 = s / segmentsPerRoute;
        const t1 = (s + 1) / segmentsPerRoute;

        for (const t of [t0, t1]) {
          dummyPos[ptr] = ax;
          dummyPos[ptr + 1] = ay;
          dummyPos[ptr + 2] = az;

          startFrom[ptr] = ax;
          startFrom[ptr + 1] = ay;
          startFrom[ptr + 2] = az;
          startTo[ptr] = ax;
          startTo[ptr + 1] = ay;
          startTo[ptr + 2] = az;

          endFrom[ptr] = bx;
          endFrom[ptr + 1] = by;
          endFrom[ptr + 2] = bz;
          endTo[ptr] = bx;
          endTo[ptr + 1] = by;
          endTo[ptr + 2] = bz;

          colors[ptr] = cr;
          colors[ptr + 1] = cg;
          colors[ptr + 2] = cb;

          curveT[sPtr] = t;
          seeds[sPtr] = edgeSeed;
          ptr += 3;
          sPtr += 1;
        }
      }
    }

    const rGeom = new THREE.BufferGeometry();
    rGeom.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
    rGeom.setAttribute('aStartFrom', new THREE.BufferAttribute(startFrom, 3));
    rGeom.setAttribute('aStartTo', new THREE.BufferAttribute(startTo, 3));
    rGeom.setAttribute('aEndFrom', new THREE.BufferAttribute(endFrom, 3));
    rGeom.setAttribute('aEndTo', new THREE.BufferAttribute(endTo, 3));
    rGeom.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    rGeom.setAttribute('aCurveT', new THREE.BufferAttribute(curveT, 1));
    rGeom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const rMat = new THREE.ShaderMaterial({
      vertexShader: ROUTE_VERTEX_SHADER,
      fragmentShader: ROUTE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMorph: { value: 1 },
        uReveal: { value: this.revealProgress },
        uRouteHeight: { value: this.settings.routeHeight },
        uRouteOpacity: { value: this.settings.routeOpacity },
        uBrainMix: { value: this.brainMix },
        uTime: { value: 0 },
      },
    });

    this.routeGeometry = rGeom;
    this.routeMaterial = rMat;
    this.routeLines = new THREE.LineSegments(rGeom, rMat);
    this.scene.add(this.routeLines);
  }

  private updateRouteMorphTargets(nextFormation: SpatialFormation): void {
    if (!this.payload || !this.routeGeometry) return;
    const pairs = this.payload.routePairs;
    const edgeCount = Math.min(600, Math.floor(pairs.length / 2));
    const segmentsPerRoute = 10;
    const heroPos = this.payload.heroPositionsByMode[nextFormation];

    const startFromAttr = this.routeGeometry.getAttribute('aStartFrom') as THREE.BufferAttribute;
    const startToAttr = this.routeGeometry.getAttribute('aStartTo') as THREE.BufferAttribute;
    const endFromAttr = this.routeGeometry.getAttribute('aEndFrom') as THREE.BufferAttribute;
    const endToAttr = this.routeGeometry.getAttribute('aEndTo') as THREE.BufferAttribute;

    const sfArr = startFromAttr.array as Float32Array;
    const stArr = startToAttr.array as Float32Array;
    const efArr = endFromAttr.array as Float32Array;
    const etArr = endToAttr.array as Float32Array;

    sfArr.set(stArr);
    efArr.set(etArr);

    let ptr = 0;
    for (let e = 0; e < edgeCount; e += 1) {
      const aIdx = pairs[e * 2] ?? 0;
      const bIdx = pairs[e * 2 + 1] ?? 0;
      const ax = heroPos[aIdx * 3] ?? 0;
      const ay = heroPos[aIdx * 3 + 1] ?? 0;
      const az = heroPos[aIdx * 3 + 2] ?? 0;
      const bx = heroPos[bIdx * 3] ?? 0;
      const by = heroPos[bIdx * 3 + 1] ?? 0;
      const bz = heroPos[bIdx * 3 + 2] ?? 0;

      for (let s = 0; s < segmentsPerRoute * 2; s += 1) {
        stArr[ptr] = ax;
        stArr[ptr + 1] = ay;
        stArr[ptr + 2] = az;
        etArr[ptr] = bx;
        etArr[ptr + 1] = by;
        etArr[ptr + 2] = bz;
        ptr += 3;
      }
    }

    startFromAttr.needsUpdate = true;
    startToAttr.needsUpdate = true;
    endFromAttr.needsUpdate = true;
    endToAttr.needsUpdate = true;
  }

  public setFormation(nextFormation: SpatialFormation): void {
    if (nextFormation === this.activeFormation) return;
    this.activeFormation = nextFormation;
    this.updateFormationTargets(nextFormation);

    if (!this.payload) return;

    if (this.particleGeometry) {
      const fromAttr = this.particleGeometry.getAttribute('aPosFrom') as THREE.BufferAttribute;
      const toAttr = this.particleGeometry.getAttribute('aPosTo') as THREE.BufferAttribute;
      (fromAttr.array as Float32Array).set(toAttr.array as Float32Array);
      (toAttr.array as Float32Array).set(this.payload.positionsByMode[nextFormation]);
      fromAttr.needsUpdate = true;
      toAttr.needsUpdate = true;
    }

    if (this.heroGeometry) {
      const hFrom = this.heroGeometry.getAttribute('aPosFrom') as THREE.BufferAttribute;
      const hTo = this.heroGeometry.getAttribute('aPosTo') as THREE.BufferAttribute;
      const hPos = this.heroGeometry.getAttribute('position') as THREE.BufferAttribute;
      (hFrom.array as Float32Array).set(hTo.array as Float32Array);
      (hTo.array as Float32Array).set(this.payload.heroPositionsByMode[nextFormation]);
      (hPos.array as Float32Array).set(this.payload.heroPositionsByMode[nextFormation]);
      hFrom.needsUpdate = true;
      hTo.needsUpdate = true;
      hPos.needsUpdate = true;
      this.heroGeometry.computeBoundingSphere();
    }

    this.updateRouteMorphTargets(nextFormation);
    this.morphProgress = 0;
    if (this.particleMaterial) this.particleMaterial.uniforms.uMorph!.value = 0;
    if (this.heroMaterial) this.heroMaterial.uniforms.uMorph!.value = 0;
    if (this.routeMaterial) this.routeMaterial.uniforms.uMorph!.value = 0;
  }

  public updateSettings(next: UniverseSettings, desiredFormation: SpatialFormation): void {
    this.settings = next;

    this.bloomPass.strength = next.bloomIntensity;
    this.nebulaMaterial.uniforms.uNebulaVisible!.value = next.showNebula ? 1 : 0;
    const starVal = starStyleToFloat(next.starStyle);

    for (const mat of [this.particleMaterial, this.heroMaterial]) {
      if (!mat) continue;
      mat.uniforms.uMovement!.value = next.movements;
      mat.uniforms.uMountainIntensity!.value = next.mountains;
      mat.uniforms.uParticleSize!.value = next.particleSize;
      mat.uniforms.uStarMode!.value = starVal;
    }

    if (this.routeMaterial) {
      this.routeMaterial.uniforms.uRouteOpacity!.value = next.routeOpacity;
      this.routeMaterial.uniforms.uRouteHeight!.value = next.routeHeight;
    }

    if (desiredFormation !== this.activeFormation) {
      this.setFormation(desiredFormation);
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
    const tmp = new THREE.Vector3();
    let frame = 0;

    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      if (this.morphProgress < 1) {
        this.morphProgress = Math.min(1, this.morphProgress + dt * 0.9);
      }

      if (this.revealAnimating) {
        this.revealProgress = Math.min(1, this.revealProgress + dt * 0.72);
        if (this.revealProgress >= 1) this.revealAnimating = false;
      }

      const lerpFactor = Math.min(1, dt * 4.5);
      this.brainMix += (this.brainMixTarget - this.brainMix) * lerpFactor;
      this.shellOpacity += (this.shellOpacityTarget - this.shellOpacity) * lerpFactor;
      this.haloOpacity += (this.haloOpacityTarget - this.haloOpacity) * lerpFactor;

      const tSec = now * 0.001;
      for (const mat of [this.particleMaterial, this.heroMaterial]) {
        if (!mat) continue;
        mat.uniforms.uMorph!.value = this.morphProgress;
        mat.uniforms.uReveal!.value = this.revealProgress;
        mat.uniforms.uTime!.value = tSec;
      }

      if (this.routeMaterial) {
        this.routeMaterial.uniforms.uMorph!.value = this.morphProgress;
        this.routeMaterial.uniforms.uReveal!.value = this.revealProgress;
        this.routeMaterial.uniforms.uBrainMix!.value = this.brainMix;
        this.routeMaterial.uniforms.uTime!.value = tSec;
      }

      if (this.haloMaterial) {
        this.haloMaterial.uniforms.uHaloOpacity!.value = this.haloOpacity;
      }

      this.brainShellMaterial.uniforms.uOpacity!.value = this.shellOpacity;
      this.brainShellMesh.visible = this.shellOpacity > 0.005;

      this.nebulaMaterial.uniforms.uBrainMix!.value = this.brainMix;
      const parallax = this.nebulaMaterial.uniforms.uParallax!.value as THREE.Vector2;
      parallax.set(this.camera.position.x * 0.003, this.camera.position.y * 0.003);

      this.controls.update();

      this.renderer.clear();
      this.renderer.render(this.nebulaScene, this.nebulaCamera);
      this.composer.render();

      frame += 1;
      if (frame % 3 === 0 && this.onLabels && this.payload) {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        const heroPos = this.payload.heroPositionsByMode[this.activeFormation];
        const count = Math.min(14, this.notes.length);
        const projected: ProjectedNodeLabel[] = [];
        const step = Math.max(1, Math.floor(this.notes.length / count));
        for (let i = 0; i < this.notes.length && projected.length < count; i += step) {
          const note = this.notes[i]!;
          tmp.set(heroPos[i * 3] ?? 0, heroPos[i * 3 + 1] ?? 0, heroPos[i * 3 + 2] ?? 0).project(this.camera);
          projected.push({
            id: note.id,
            title: note.title,
            x: (tmp.x * 0.5 + 0.5) * w,
            y: (-tmp.y * 0.5 + 0.5) * h,
            visible:
              this.brainMix > 0.2 &&
              tmp.z < 1 &&
              tmp.x >= -0.92 &&
              tmp.x <= 0.92 &&
              tmp.y >= -0.92 &&
              tmp.y <= 0.92,
          });
        }
        this.onLabels(projected);
      }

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
      this.heroMaterial?.dispose();
      this.heroPoints = null;
    }
    if (this.haloPoints) {
      this.scene.remove(this.haloPoints);
      this.haloGeometry?.dispose();
      this.haloMaterial?.dispose();
      this.haloPoints = null;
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
    this.scene.remove(this.brainShellMesh);
    this.brainShellGeometry.dispose();
    this.brainShellMaterial.dispose();
    this.nebulaMesh.geometry.dispose();
    this.nebulaMaterial.dispose();
    this.controls.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
