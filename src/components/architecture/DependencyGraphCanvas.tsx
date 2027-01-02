import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';
import type {
  ArchitectureHealthStatus,
  ArchitectureMapEdge,
  ArchitectureMapNode,
  DependencyNodeKind,
} from '../../services/apiClient';
import { cn } from '../../utils/format';

interface DependencyGraphCanvasProps {
  nodes: ArchitectureMapNode[];
  edges: ArchitectureMapEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  impactHighlightedNodeIds?: Set<string> | null;
  impactHighlightedEdgeKeys?: Set<string> | null;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
}

interface PositionedNode {
  node: ArchitectureMapNode;
  x: number;
  y: number;
  layer: number;
}

const NODE_W = 216;
const NODE_H = 84;
const COL_GAP = 112;
const ROW_GAP = 32;
const PADDING = 48;

function healthColor(health: ArchitectureHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'var(--gr-status-ok)';
    case 'degraded':
      return 'var(--gr-status-warn)';
    case 'unhealthy':
      return 'var(--gr-status-err)';
    default:
      return 'var(--gr-ink-muted)';
  }
}

function healthDisplayText(health: ArchitectureHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'Healthy';
    case 'degraded':
      return 'Degraded';
    case 'unhealthy':
      return 'Critical';
    default:
      return 'No Data';
  }
}

function kindLabel(kind: DependencyNodeKind): string {
  switch (kind) {
    case 'frontend':
      return 'WEB';
    case 'service':
      return 'SVC';
    case 'api':
      return 'API';
    case 'database':
      return 'DB';
    case 'cache':
      return 'CACHE';
    case 'broker':
      return 'BROKER';
    case 'external':
      return 'EXT';
    case 'infrastructure':
      return 'INFRA';
    default:
      return 'UNK';
  }
}

function nodeCategoryAccent(kind: DependencyNodeKind): string {
  switch (kind) {
    case 'frontend':
      return 'var(--gr-accent)';
    case 'database':
      return '#6366f1';
    case 'cache':
      return '#0ea5e9';
    case 'broker':
      return '#f59e0b';
    case 'external':
      return '#a855f7';
    case 'infrastructure':
      return 'var(--gr-ink-muted)';
    default:
      return 'var(--gr-line-strong)';
  }
}

function computeLayeredLayout(
  nodes: ArchitectureMapNode[],
  edges: ArchitectureMapEdge[],
): { positions: Map<string, PositionedNode>; width: number; height: number } {
  const positions = new Map<string, PositionedNode>();
  if (nodes.length === 0) {
    return { positions, width: 800, height: 420 };
  }

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    incoming.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (!nodeMap.has(e.sourceId) || !nodeMap.has(e.targetId)) continue;
    incoming.set(e.targetId, (incoming.get(e.targetId) ?? 0) + 1);
    outgoing.get(e.sourceId)!.push(e.targetId);
  }

  // Assign topological layers: Frontend (0) -> App Services (1..k) -> Brokers/DB/Cache/External (k+1) -> Infra (k+2).
  const hasFrontend = nodes.some((n) => n.kind === 'frontend');
  const serviceStartLayer = hasFrontend ? 1 : 0;
  const layerMap = new Map<string, number>();
  const queue: string[] = [];

  for (const n of nodes) {
    if (n.kind === 'frontend') {
      layerMap.set(n.id, 0);
      queue.push(n.id);
    }
  }
  for (const n of nodes) {
    if ((incoming.get(n.id) ?? 0) === 0 && (n.kind === 'service' || n.kind === 'api')) {
      layerMap.set(n.id, serviceStartLayer);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    const firstService = nodes.find((n) => n.kind === 'service' || n.kind === 'api') ?? nodes[0];
    layerMap.set(firstService.id, serviceStartLayer);
    queue.push(firstService.id);
  }

  const visited = new Set<string>(queue);
  let maxServiceLayer = serviceStartLayer;
  let guard = 0;
  while (queue.length > 0 && guard < 1000) {
    guard += 1;
    const id = queue.shift()!;
    const currLayer = layerMap.get(id) ?? serviceStartLayer;
    for (const next of outgoing.get(id) ?? []) {
      const nextNode = nodeMap.get(next);
      if (!nextNode) continue;
      if (nextNode.kind !== 'service' && nextNode.kind !== 'api') continue;
      const proposed = Math.min(currLayer + 1, serviceStartLayer + 3);
      if ((layerMap.get(next) ?? -1) < proposed) {
        layerMap.set(next, proposed);
        if (proposed > maxServiceLayer) maxServiceLayer = proposed;
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  const brokerLayer = maxServiceLayer + 1;
  const hasBroker = nodes.some((n) => n.kind === 'broker');
  const depLayer = hasBroker ? brokerLayer + 1 : brokerLayer;
  const infraLayer = depLayer + 1;

  for (const n of nodes) {
    if (layerMap.has(n.id)) continue;
    if (n.kind === 'frontend') {
      layerMap.set(n.id, 0);
    } else if (n.kind === 'service' || n.kind === 'api') {
      layerMap.set(n.id, serviceStartLayer);
    } else if (n.kind === 'broker') {
      layerMap.set(n.id, brokerLayer);
    } else if (n.kind === 'infrastructure') {
      layerMap.set(n.id, infraLayer);
    } else {
      layerMap.set(n.id, depLayer);
    }
  }

  const layers = new Map<number, ArchitectureMapNode[]>();
  for (const n of nodes) {
    const l = layerMap.get(n.id) ?? 0;
    const list = layers.get(l) ?? [];
    list.push(n);
    layers.set(l, list);
  }

  const sortedLayerNums = Array.from(layers.keys()).sort((a, b) => a - b);
  let maxRows = 1;
  for (const list of layers.values()) {
    list.sort((a, b) => b.requestCount - a.requestCount || a.name.localeCompare(b.name));
    if (list.length > maxRows) maxRows = list.length;
  }

  const totalHeight = Math.max(400, maxRows * (NODE_H + ROW_GAP) - ROW_GAP + PADDING * 2);
  const totalWidth = Math.max(
    760,
    sortedLayerNums.length * (NODE_W + COL_GAP) - COL_GAP + PADDING * 2,
  );

  sortedLayerNums.forEach((layerNum, colIdx) => {
    const list = layers.get(layerNum) ?? [];
    const colHeight = list.length * (NODE_H + ROW_GAP) - ROW_GAP;
    const startY = Math.round((totalHeight - colHeight) / 2);
    const x = PADDING + colIdx * (NODE_W + COL_GAP);
    list.forEach((node, rowIdx) => {
      positions.set(node.id, {
        node,
        x,
        y: startY + rowIdx * (NODE_H + ROW_GAP),
        layer: layerNum,
      });
    });
  });

  return { positions, width: totalWidth, height: totalHeight };
}

interface GraphNodeItemProps {
  item: PositionedNode;
  isSelected: boolean;
  isDimmed: boolean;
  isImpactTarget: boolean;
  onMouseDown: (e: ReactMouseEvent<SVGGElement>, nodeId: string) => void;
  onClick: (nodeId: string) => void;
  onHover: (node: ArchitectureMapNode | null, x: number, y: number) => void;
}

const GraphNodeItem = memo(function GraphNodeItem({
  item,
  isSelected,
  isDimmed,
  isImpactTarget,
  onMouseDown,
  onClick,
  onHover,
}: GraphNodeItemProps) {
  const { node, x, y } = item;
  const isDashedBorder =
    node.kind === 'external' || node.kind === 'unknown' || node.kind === 'infrastructure';
  const stroke = isSelected
    ? 'var(--gr-accent)'
    : isImpactTarget
      ? 'var(--gr-status-err)'
      : node.health === 'unhealthy'
        ? 'var(--gr-status-err)'
        : node.health === 'degraded'
          ? 'var(--gr-status-warn)'
          : nodeCategoryAccent(node.kind);
  const statusDot = healthColor(node.health);
  const title = node.name.length > 24 ? `${node.name.slice(0, 23)}…` : node.name;
  const typeMetaParts = [
    kindLabel(node.kind),
    node.technology ? node.technology.toUpperCase() : null,
    node.kind === 'external' && node.category && node.category !== 'external' && node.category !== node.technology
      ? node.category.toUpperCase()
      : null,
    node.origin === 'manual' ? 'MANUAL' : null,
  ].filter(Boolean);
  const metaLine = typeMetaParts.join(' · ').slice(0, 28);
  const instanceTag =
    node.instanceCount && node.instanceCount > 1 ? ` · ${node.instanceCount} inst` : '';
  const hasWarn = (node.dataQualityWarnings?.length ?? 0) > 0;

  return (
    <g
      transform={`translate(${x}, ${y})`}
      style={{
        opacity: isDimmed ? 0.22 : 1,
        cursor: 'pointer',
        transition: 'opacity 140ms ease',
      }}
      onMouseDown={(e) => onMouseDown(e, node.id)}
      onClick={(e) => {
        e.stopPropagation();
        onClick(node.id);
      }}
      onMouseEnter={() => onHover(node, x + NODE_W / 2, y)}
      onMouseLeave={() => onHover(null, 0, 0)}
      role="button"
      tabIndex={0}
      aria-label={`${node.name} (${node.kind}, ${healthDisplayText(node.health)})`}
    >
      <rect
        width={NODE_W}
        height={NODE_H}
        rx={node.kind === 'database' ? 14 : node.kind === 'broker' ? 4 : 8}
        fill={node.kind === 'infrastructure' ? 'var(--gr-canvas)' : 'var(--gr-surface)'}
        stroke={stroke}
        strokeWidth={isSelected || isImpactTarget ? 2.1 : 1.25}
        strokeDasharray={
          node.kind === 'unknown'
            ? '3 3'
            : isDashedBorder
              ? '5 3'
              : undefined
        }
      />
      {/* Left health accent bar */}
      <rect
        x={0}
        y={10}
        width={4}
        height={NODE_H - 20}
        rx={2}
        fill={statusDot}
      />
      {/* Subtle category top bar for frontend / database / broker */}
      {(node.kind === 'frontend' || node.kind === 'database' || node.kind === 'broker' || node.kind === 'cache') && (
        <rect
          x={14}
          y={0}
          width={NODE_W - 28}
          height={2.5}
          rx={1}
          fill={nodeCategoryAccent(node.kind)}
          opacity={0.7}
        />
      )}
      {/* Node kind + technology + health indicator */}
      <text
        x={14}
        y={21}
        fill="var(--gr-ink-muted)"
        fontSize={9.5}
        fontFamily="var(--font-mono)"
        letterSpacing="0.04em"
      >
        {metaLine}
      </text>
      {hasWarn && (
        <text
          x={NODE_W - 28}
          y={20}
          fill="var(--gr-status-warn)"
          fontSize={10}
          fontFamily="var(--font-mono)"
        >
          !
        </text>
      )}
      <circle cx={NODE_W - 14} cy={17} r={4} fill={statusDot} />
      {/* Node name */}
      <text
        x={14}
        y={42}
        fill="var(--gr-ink)"
        fontSize={12.5}
        fontWeight={600}
        fontFamily="var(--font-sans)"
      >
        {title}
      </text>
      {/* Metrics line */}
      <text
        x={14}
        y={60}
        fill="var(--gr-ink-secondary)"
        fontSize={10}
        fontFamily="var(--font-mono)"
      >
        {node.requestCount > 0
          ? `${node.requestCount} req · ${node.errorRate}% err · ${node.avgLatencyMs ?? '—'}ms`
          : 'No telemetry'}
      </text>
      {/* Subtle status / instance footer */}
      <text
        x={14}
        y={74}
        fill={node.health === 'unhealthy' ? 'var(--gr-status-err)' : node.health === 'degraded' ? 'var(--gr-status-warn)' : 'var(--gr-ink-muted)'}
        fontSize={9.5}
        fontFamily="var(--font-mono)"
      >
        {healthDisplayText(node.health)}
        {instanceTag}
        {node.versions && node.versions.length === 1 ? ` · v${node.versions[0]}` : ''}
      </text>
    </g>
  );
});

export function DependencyGraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  selectedEdgeId,
  impactHighlightedNodeIds,
  impactHighlightedEdgeKeys,
  onSelectNode,
  onSelectEdge,
}: DependencyGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [nodeOffsets, setNodeOffsets] = useState<Map<string, { dx: number; dy: number }>>(
    () => new Map(),
  );
  const [hovered, setHovered] = useState<{
    node: ArchitectureMapNode;
    x: number;
    y: number;
  } | null>(null);

  const dragRef = useRef<{
    kind: 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const baseLayout = useMemo(() => computeLayeredLayout(nodes, edges), [nodes, edges]);

  const effectivePositions = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const [id, pos] of baseLayout.positions.entries()) {
      const off = nodeOffsets.get(id);
      map.set(id, off ? { ...pos, x: pos.x + off.dx, y: pos.y + off.dy } : pos);
    }
    return map;
  }, [baseLayout, nodeOffsets]);

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scaleX = (rect.width - 24) / baseLayout.width;
    const scaleY = (rect.height - 24) / baseLayout.height;
    const nextZoom = Math.max(0.45, Math.min(1.15, Math.min(scaleX, scaleY)));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.round((rect.width - baseLayout.width * nextZoom) / 2),
      y: Math.round((rect.height - baseLayout.height * nextZoom) / 2),
    });
  }, [baseLayout.width, baseLayout.height]);

  useEffect(() => {
    fitToView();
  }, [fitToView, nodes.length]);

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    setZoom((z) => Math.max(0.35, Math.min(2.2, Number((z * factor).toFixed(2)))));
  };

  const handleCanvasMouseDown = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
  };

  const handleNodeMouseDown = useCallback(
    (e: ReactMouseEvent<SVGGElement>, nodeId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const off = nodeOffsets.get(nodeId) ?? { dx: 0, dy: 0 };
      dragRef.current = {
        kind: 'node',
        nodeId,
        startX: e.clientX,
        startY: e.clientY,
        origX: off.dx,
        origY: off.dy,
        moved: false,
      };
    },
    [nodeOffsets],
  );

  const handleMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

    if (drag.kind === 'pan') {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else if (drag.kind === 'node' && drag.nodeId) {
      const nextDx = drag.origX + dx / zoom;
      const nextDy = drag.origY + dy / zoom;
      setNodeOffsets((prev) => {
        const next = new Map(prev);
        next.set(drag.nodeId!, { dx: nextDx, dy: nextDy });
        return next;
      });
    }
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleNodeClick = useCallback(
    (nodeId: string) => {
      if (dragRef.current?.moved) return;
      onSelectNode(nodeId);
    },
    [onSelectNode],
  );

  const handleHover = useCallback(
    (node: ArchitectureMapNode | null, x: number, y: number) => {
      setHovered(node ? { node, x, y } : null);
    },
    [],
  );

  const hasImpactHighlight = Boolean(
    impactHighlightedNodeIds && impactHighlightedNodeIds.size > 0,
  );

  // When a node is selected (without impact mode), highlight its immediate neighbors.
  const neighborHighlight = useMemo(() => {
    if (hasImpactHighlight || !selectedNodeId) return null;
    const nodeIds = new Set<string>([selectedNodeId]);
    const edgeIds = new Set<string>();
    for (const e of edges) {
      if (e.sourceId === selectedNodeId || e.targetId === selectedNodeId) {
        nodeIds.add(e.sourceId);
        nodeIds.add(e.targetId);
        edgeIds.add(e.id);
      }
    }
    return { nodeIds, edgeIds };
  }, [hasImpactHighlight, selectedNodeId, edges]);

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      className="relative h-[500px] w-full overflow-hidden rounded-lg border border-line bg-canvas select-none"
    >
      {/* Controls toolbar */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-md border border-line bg-surface/95 p-1">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink cursor-pointer"
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="px-1.5 font-mono text-[11px] tabular-nums text-ink-muted min-w-[42px] text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink cursor-pointer"
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={fitToView}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink cursor-pointer"
          aria-label="Fit graph to view"
          title="Fit to view"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setNodeOffsets(new Map());
            fitToView();
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink cursor-pointer"
          aria-label="Reset node positions"
          title="Reset layout"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Legend */}
      <div className="absolute left-3 bottom-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-ok" /> Healthy
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-warn" /> Degraded
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-status-err" /> Critical
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-ink-muted" /> No Data
        </span>
        <span className="text-line-strong">|</span>
        <span className="font-mono">── Sync</span>
        <span className="font-mono">┄┄ Async</span>
        <span className="font-mono">╌╌ Manual</span>
      </div>

      <svg
        width="100%"
        height="100%"
        className="cursor-grab active:cursor-grabbing"
        onMouseDown={handleCanvasMouseDown}
      >
        <defs>
          <pattern id="arch-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="var(--gr-line)"
              strokeWidth="0.5"
              opacity="0.45"
            />
          </pattern>
          {(['ok', 'warn', 'err', 'muted', 'accent'] as const).map((tone) => {
            const color =
              tone === 'ok'
                ? 'var(--gr-status-ok)'
                : tone === 'warn'
                  ? 'var(--gr-status-warn)'
                  : tone === 'err'
                    ? 'var(--gr-status-err)'
                    : tone === 'accent'
                      ? 'var(--gr-accent)'
                      : 'var(--gr-ink-muted)';
            return (
              <marker
                key={tone}
                id={`arrow-${tone}`}
                markerWidth="9"
                markerHeight="9"
                refX="8"
                refY="4.5"
                orient="auto"
              >
                <path d="M 0 1 L 8 4.5 L 0 8 z" fill={color} />
              </marker>
            );
          })}
        </defs>

        <rect width="100%" height="100%" fill="url(#arch-grid)" />

        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Directed edges */}
          {edges.map((edge) => {
            const src = effectivePositions.get(edge.sourceId);
            const dst = effectivePositions.get(edge.targetId);
            if (!src || !dst) return null;

            const isSelected = edge.id === selectedEdgeId;
            const edgeKey = `${edge.sourceId}->${edge.targetId}`;
            const isImpactEdge = impactHighlightedEdgeKeys?.has(edgeKey) ?? false;
            const isNeighborDimmed =
              neighborHighlight !== null && !neighborHighlight.edgeIds.has(edge.id);
            const isDimmed = (hasImpactHighlight && !isImpactEdge) || isNeighborDimmed;

            const startX = src.x <= dst.x ? src.x + NODE_W : src.x;
            const endX = src.x <= dst.x ? dst.x : dst.x + NODE_W;
            const startY = src.y + NODE_H / 2;
            const endY = dst.y + NODE_H / 2;
            const dx = Math.max(48, Math.abs(endX - startX) * 0.45);
            const c1x = src.x <= dst.x ? startX + dx : startX - dx;
            const c2x = src.x <= dst.x ? endX - dx : endX + dx;
            const pathD = `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;

            const tone: 'ok' | 'warn' | 'err' | 'muted' | 'accent' = isSelected
              ? 'accent'
              : isImpactEdge
                ? 'err'
                : edge.health === 'unhealthy'
                  ? 'err'
                  : edge.health === 'degraded'
                    ? 'warn'
                    : edge.health === 'healthy'
                      ? 'ok'
                      : 'muted';
            const strokeColor =
              tone === 'accent'
                ? 'var(--gr-accent)'
                : tone === 'err'
                  ? 'var(--gr-status-err)'
                  : tone === 'warn'
                    ? 'var(--gr-status-warn)'
                    : tone === 'ok'
                      ? 'var(--gr-status-ok)'
                      : 'var(--gr-ink-muted)';

            const midX = (startX + endX) / 2;
            const midY = (startY + endY) / 2;
            const dashArray =
              edge.origin === 'manual'
                ? '7 4'
                : edge.edgeKind === 'async'
                  ? '4 3'
                  : edge.edgeKind === 'infra'
                    ? '2 3'
                    : undefined;
            const edgeText =
              edge.callCount > 0
                ? `${edge.callCount} · ${edge.avgLatencyMs}ms${edge.errorRate > 0 ? ` · ${edge.errorRate}%` : ''}`
                : edge.origin === 'manual'
                  ? 'manual'
                  : 'no data';
            const labelW = Math.max(76, edgeText.length * 6 + 14);

            return (
              <g
                key={edge.id}
                style={{
                  opacity: isDimmed ? 0.14 : 1,
                  cursor: 'pointer',
                  transition: 'opacity 140ms ease',
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectEdge(edge.id);
                }}
              >
                {/* Wider invisible hit path for effortless clicking */}
                <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isSelected || isImpactEdge ? 2.4 : 1.5}
                  strokeDasharray={dashArray}
                  markerEnd={`url(#arrow-${tone})`}
                />
                <rect
                  x={midX - labelW / 2}
                  y={midY - 9}
                  width={labelW}
                  height={18}
                  rx={4}
                  fill="var(--gr-surface)"
                  stroke="var(--gr-line)"
                  strokeWidth={0.8}
                />
                <text
                  x={midX}
                  y={midY + 3.5}
                  textAnchor="middle"
                  fill={edge.errorCount > 0 ? 'var(--gr-status-err)' : 'var(--gr-ink-secondary)'}
                  fontSize={9.2}
                  fontFamily="var(--font-mono)"
                >
                  {edgeText}
                </text>
              </g>
            );
          })}

          {/* Nodes */}
          {Array.from(effectivePositions.values()).map((item) => {
            const isImpactTarget =
              hasImpactHighlight && item.node.id === selectedNodeId;
            const isNeighborDimmed =
              neighborHighlight !== null && !neighborHighlight.nodeIds.has(item.node.id);
            const isDimmed =
              (hasImpactHighlight && !impactHighlightedNodeIds!.has(item.node.id)) ||
              isNeighborDimmed;
            return (
              <GraphNodeItem
                key={item.node.id}
                item={item}
                isSelected={item.node.id === selectedNodeId}
                isDimmed={isDimmed}
                isImpactTarget={isImpactTarget}
                onMouseDown={handleNodeMouseDown}
                onClick={handleNodeClick}
                onHover={handleHover}
              />
            );
          })}
        </g>
      </svg>

      {/* Hover tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 rounded-md border border-line bg-surface px-2.5 py-2 text-[11.5px] shadow-sm"
          style={{
            left: Math.min(
              Math.max(12, pan.x + hovered.x * zoom - 105),
              (containerRef.current?.clientWidth ?? 600) - 220,
            ),
            top: Math.max(12, pan.y + hovered.y * zoom - 74),
          }}
        >
          <p className="font-semibold text-ink">{hovered.node.name}</p>
          <p className="font-mono text-[10.5px] text-ink-secondary">
            {hovered.node.kind}
            {hovered.node.technology ? ` (${hovered.node.technology})` : ''} ·{' '}
            <span
              className={cn(
                hovered.node.health === 'healthy' && 'text-status-ok',
                hovered.node.health === 'degraded' && 'text-status-warn',
                hovered.node.health === 'unhealthy' && 'text-status-err',
              )}
            >
              {healthDisplayText(hovered.node.health)}
            </span>
          </p>
          <p className="font-mono text-[10.5px] text-ink-muted">
            {hovered.node.incomingCount} in · {hovered.node.outgoingCount} out ·{' '}
            {hovered.node.openIssueCount} open issue(s)
          </p>
          {hovered.node.dataQualityWarnings && hovered.node.dataQualityWarnings.length > 0 && (
            <p className="font-mono text-[10px] text-status-warn mt-0.5">
              {hovered.node.dataQualityWarnings[0]}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
