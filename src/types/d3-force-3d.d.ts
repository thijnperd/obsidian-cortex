declare module 'd3-force-3d' {
  export interface ForceNode {
    id: string;
    index?: number;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number;
    fy?: number;
    fz?: number;
    [key: string]: unknown;
  }

  export interface ForceLink<NodeDatum extends ForceNode = ForceNode> {
    source: string | number | NodeDatum;
    target: string | number | NodeDatum;
    value?: number;
    [key: string]: unknown;
  }

  export interface ForceSimulation<NodeDatum extends ForceNode = ForceNode> {
    nodes(): NodeDatum[];
    nodes(nodes: NodeDatum[]): this;
    force(name: string): unknown;
    force(name: string, force: unknown): this;
    numDimensions(n: number): this;
    alpha(alpha?: number): number;
    alphaTarget(target: number): this;
    alphaDecay(decay: number): this;
    velocityDecay(decay: number): this;
    tick(iterations?: number): this;
    stop(): this;
    restart(): this;
    on(typenames: string, callback: () => void): this;
  }

  export function forceSimulation<NodeDatum extends ForceNode = ForceNode>(
    nodes?: NodeDatum[],
    numDimensions?: number,
  ): ForceSimulation<NodeDatum>;

  export function forceLink<
    NodeDatum extends ForceNode = ForceNode,
    LinkDatum extends ForceLink<NodeDatum> = ForceLink<NodeDatum>,
  >(links?: LinkDatum[]): {
    id(fn: (d: NodeDatum) => string): ReturnType<typeof forceLink<NodeDatum, LinkDatum>>;
    distance(d: number | ((l: LinkDatum) => number)): ReturnType<typeof forceLink<NodeDatum, LinkDatum>>;
    strength(s: number | ((l: LinkDatum) => number)): ReturnType<typeof forceLink<NodeDatum, LinkDatum>>;
    links(links: LinkDatum[]): ReturnType<typeof forceLink<NodeDatum, LinkDatum>>;
  };

  export function forceManyBody(): {
    strength(s: number): ReturnType<typeof forceManyBody>;
    distanceMax(d: number): ReturnType<typeof forceManyBody>;
  };

  export function forceCenter(x?: number, y?: number, z?: number): unknown;
}
