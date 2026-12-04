import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { forceCenter, forceLink, forceManyBody, forceSimulation, type ForceNode } from 'd3-force-3d';
import type { VaultEdge, VaultFolderInfo, VaultNoteSummary } from '../types/ipc';

interface GraphNodeDatum extends ForceNode {
  id: string;
  note: VaultNoteSummary;
  degree: number;
  color: THREE.Color;
}

export interface ProjectedLabel {
  id: string;
  title: string;
  x: number;
  y: number;
  visible: boolean;
}

export class BrainGraphEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private nodes: GraphNodeDatum[] = [];
  private links: Array<{ source: string | GraphNodeDatum; target: string | GraphNodeDatum }> = [];
  private nodePoints: THREE.Points | null = null;
  private edgeLines: THREE.LineSegments | null = null;
  private rafId: number | null = null;
  private sim: ReturnType<typeof forceSimulation<GraphNodeDatum>> | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly onLabels?: (labels: ProjectedLabel[]) => void,
  ) {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x09090b, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.5, 800);
    this.camera.position.set(0, 18, 95);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.25;

    this.raycaster.params.Points.threshold = 2.6;
    this.startLoop();
  }

  public resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  public setData(notes: VaultNoteSummary[], edges: VaultEdge[], folders: VaultFolderInfo[]): void {
    this.sim?.stop();
    this.disposeMeshes();

    const colorByFolder = new Map<string, string>();
    for (const f of folders) colorByFolder.set(f.name, f.color);

    const degreeMap = new Map<string, number>();
    const nodeIds = new Set(notes.map((n) => n.id));
    const filteredEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    for (const e of filteredEdges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    }

    this.nodes = notes.map((n, i) => {
      const theta = i * 2.3999632;
      const rad = 10 + Math.sqrt(i + 1) * 3.2;
      return {
        id: n.id,
        note: n,
        degree: degreeMap.get(n.id) ?? 0,
        color: new THREE.Color(colorByFolder.get(n.folder) ?? '#38BDF8'),
        x: Math.cos(theta) * rad,
        y: ((i % 7) - 3) * 4,
        z: Math.sin(theta) * rad,
      };
    });

    this.links = filteredEdges.map((e) => ({ source: e.source, target: e.target }));

    this.sim = forceSimulation<GraphNodeDatum>(this.nodes, 3)
      .force(
        'link',
        forceLink<GraphNodeDatum>(this.links)
          .id((d) => d.id)
          .distance(18)
          .strength(0.35),
      )
      .force('charge', forceManyBody().strength(-36).distanceMax(140))
      .force('center', forceCenter(0, 0, 0));

    // Pre-settle slightly without blocking frame budget
    this.sim.tick(45);

    const positions = new Float32Array(this.nodes.length * 3);
    const colors = new Float32Array(this.nodes.length * 3);
    for (let i = 0; i < this.nodes.length; i += 1) {
      const n = this.nodes[i]!;
      positions[i * 3] = n.x ?? 0;
      positions[i * 3 + 1] = n.y ?? 0;
      positions[i * 3 + 2] = n.z ?? 0;
      colors[i * 3] = n.color.r;
      colors[i * 3 + 1] = n.color.g;
      colors[i * 3 + 2] = n.color.b;
    }

    const nGeom = new THREE.BufferGeometry();
    nGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    nGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const nMat = new THREE.PointsMaterial({
      size: 3.1,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.nodePoints = new THREE.Points(nGeom, nMat);
    this.scene.add(this.nodePoints);

    const ePositions = new Float32Array(this.links.length * 6);
    const eGeom = new THREE.BufferGeometry();
    eGeom.setAttribute('position', new THREE.BufferAttribute(ePositions, 3));
    const eMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.edgeLines = new THREE.LineSegments(eGeom, eMat);
    this.scene.add(this.edgeLines);

    this.syncPositionsToGpu();
  }

  private syncPositionsToGpu(): void {
    if (!this.nodePoints || !this.edgeLines) return;
    const nAttr = this.nodePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nArr = nAttr.array as Float32Array;
    for (let i = 0; i < this.nodes.length; i += 1) {
      const n = this.nodes[i]!;
      nArr[i * 3] = n.x ?? 0;
      nArr[i * 3 + 1] = n.y ?? 0;
      nArr[i * 3 + 2] = n.z ?? 0;
    }
    nAttr.needsUpdate = true;

    const eAttr = this.edgeLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const eArr = eAttr.array as Float32Array;
    for (let i = 0; i < this.links.length; i += 1) {
      const l = this.links[i]!;
      const s = l.source as GraphNodeDatum;
      const t = l.target as GraphNodeDatum;
      eArr[i * 6] = s.x ?? 0;
      eArr[i * 6 + 1] = s.y ?? 0;
      eArr[i * 6 + 2] = s.z ?? 0;
      eArr[i * 6 + 3] = t.x ?? 0;
      eArr[i * 6 + 4] = t.y ?? 0;
      eArr[i * 6 + 5] = t.z ?? 0;
    }
    eAttr.needsUpdate = true;
  }

  public pickNode(clientX: number, clientY: number): VaultNoteSummary | null {
    if (!this.nodePoints) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.nodePoints);
    const idx = hits[0]?.index;
    if (idx === undefined) return null;
    return this.nodes[idx]?.note ?? null;
  }

  private startLoop(): void {
    const tmp = new THREE.Vector3();
    let frame = 0;
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      if (this.sim && this.sim.alpha() > 0.01) {
        this.sim.tick(1);
        this.syncPositionsToGpu();
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      frame += 1;
      if (frame % 3 === 0 && this.onLabels) {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        // Surface top high-centrality hub labels
        const hubs = [...this.nodes].sort((a, b) => b.degree - a.degree).slice(0, 14);
        const projected: ProjectedLabel[] = hubs.map((node) => {
          tmp.set(node.x ?? 0, node.y ?? 0, node.z ?? 0).project(this.camera);
          return {
            id: node.id,
            title: node.note.title,
            x: (tmp.x * 0.5 + 0.5) * w,
            y: (-tmp.y * 0.5 + 0.5) * h,
            visible: tmp.z < 1 && tmp.x >= -0.95 && tmp.x <= 0.95 && tmp.y >= -0.95 && tmp.y <= 0.95,
          };
        });
        this.onLabels(projected);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private disposeMeshes(): void {
    if (this.nodePoints) {
      this.scene.remove(this.nodePoints);
      this.nodePoints.geometry.dispose();
      (this.nodePoints.material as THREE.Material).dispose();
      this.nodePoints = null;
    }
    if (this.edgeLines) {
      this.scene.remove(this.edgeLines);
      this.edgeLines.geometry.dispose();
      (this.edgeLines.material as THREE.Material).dispose();
      this.edgeLines = null;
    }
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.sim?.stop();
    this.disposeMeshes();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
