// ║  模块：编辑器基础                                               ║
// ║  Canvas 渲染、节点绘制、连接线                                  ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module editor/canvas
 */

import type { Workflow, NodeInstance, Connection } from '../core/types';
import type { EditorEvents } from '../core/types';
import { getNodeSpec } from '../core/node-registry';
import { EventBus } from '../core/event-bus';

const NODE_WIDTH = 200;
const NODE_HEIGHT = 100;
const PORT_RADIUS = 6;

interface Point {
  x: number;
  y: number;
}

interface NodePosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Canvas 编辑器
 * 负责工作流的可视化编辑
 */
export class CanvasEditor extends EventBus {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private workflow: Workflow | null = null;
  private nodePositions: Map<string, NodePosition> = new Map();

  private selectedNodeId: string | null = null;
  private dragNodeId: string | null = null;
  private dragOffset: Point = { x: 0, y: 0 };
  private dragConnection: { fromNode: string; fromPort: string } | null = null;
  private mousePos: Point = { x: 0, y: 0 };

  private scale = 1;
  private offset: Point = { x: 50, y: 50 };

  private nodeColors: Record<string, string> = {
    llm: '#4CAF50',
    image: '#2196F3',
    audio: '#9C27B0',
    control: '#FF9800',
    io: '#00BCD4',
    utility: '#607D8B'
  };

  constructor(canvas: HTMLCanvasElement) {
    super();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    this.setupEventListeners();
    this.startRenderLoop();
  }

  /**
   * 加载工作流
   */
  loadWorkflow(workflow: Workflow): void {
    this.workflow = workflow;
    this.recalculatePositions();
    this.emit('workflowChanged', workflow);
  }

  /**
   * 获取当前工作流
   */
  getWorkflow(): Workflow | null {
    return this.workflow;
  }

  /**
   * 调整画布大小
   */
  resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (rect) {
      this.canvas.width = rect.width;
      this.canvas.height = rect.height;
    }
  }

  // ==================== 事件处理 ====================

  private setupEventListeners(): void {
    this.canvas.addEventListener('mousedown', this.onMouseDown.bind(this));
    this.canvas.addEventListener('mousemove', this.onMouseMove.bind(this));
    this.canvas.addEventListener('mouseup', this.onMouseUp.bind(this));
    this.canvas.addEventListener('wheel', this.onWheel.bind(this));
    this.canvas.addEventListener('dblclick', this.onDoubleClick.bind(this));
    document.addEventListener('keydown', this.onKeyDown.bind(this));
    window.addEventListener('resize', this.resize.bind(this));
  }

  private onMouseDown(e: MouseEvent): void {
    const pos = this.screenToWorld(e.clientX, e.clientY);

    // 检查是否点击节点
    const hitNode = this.hitTestNode(pos.x, pos.y);
    if (hitNode) {
      this.selectedNodeId = hitNode.id;
      this.dragNodeId = hitNode.id;
      this.dragOffset = {
        x: pos.x - hitNode.position.x,
        y: pos.y - hitNode.position.y
      };
      this.emit('nodeSelected', hitNode.id);
      this.redraw();
      return;
    }

    // 检查是否点击端口
    const hitPort = this.hitTestPort(pos.x, pos.y);
    if (hitPort) {
      this.dragConnection = { fromNode: hitPort.nodeId, fromPort: hitPort.portId };
      return;
    }

    // 检查是否点击连接线
    const hitConn = this.hitTestConnection(pos.x, pos.y);
    if (hitConn) {
      this.emit('connectionDeleted', hitConn.id);
      return;
    }

    // 空白处
    this.selectedNodeId = null;
    this.emit('nodeSelected', null);
    this.redraw();
  }

  private onMouseMove(e: MouseEvent): void {
    const pos = this.screenToWorld(e.clientX, e.clientY);
    this.mousePos = pos;

    if (this.dragNodeId && this.workflow) {
      const node = this.workflow.nodes.find(n => n.id === this.dragNodeId);
      if (node) {
        node.position = {
          x: pos.x - this.dragOffset.x,
          y: pos.y - this.dragOffset.y
        };
        this.recalculatePositions();
        this.emit('nodeMoved', this.dragNodeId, { ...node.position });
        this.redraw();
      }
    }

    if (this.dragConnection) {
      this.redraw();
      this.drawTemporaryConnection(pos);
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (this.dragNodeId) {
      this.dragNodeId = null;
    }

    if (this.dragConnection) {
      const pos = this.screenToWorld(e.clientX, e.clientY);
      const hitPort = this.hitTestPort(pos.x, pos.y);

      if (hitPort && hitPort.nodeId !== this.dragConnection.fromNode) {
        this.emit('connectionCreated', {
          from: `${this.dragConnection.fromNode}:${this.dragConnection.fromPort}`,
          to: `${hitPort.nodeId}:${hitPort.portId}`
        });
      }

      this.dragConnection = null;
      this.redraw();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    this.scale = Math.max(0.25, Math.min(2, this.scale * delta));
    this.redraw();
  }

  private onDoubleClick(e: MouseEvent): void {
    const pos = this.screenToWorld(e.clientX, e.clientY);
    const hitNode = this.hitTestNode(pos.x, pos.y);
    
    if (!hitNode && this.workflow) {
      this.emit('canvasClick', pos);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedNodeId) {
        this.emit('nodeDeleted', this.selectedNodeId);
        this.selectedNodeId = null;
      }
    }
  }

  // ==================== 渲染 ====================

  private startRenderLoop(): void {
    const loop = () => {
      this.redraw();
      requestAnimationFrame(loop);
    };
    loop();
  }

  private redraw(): void {
    if (!this.workflow) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.save();
    this.ctx.scale(this.scale, this.scale);
    this.ctx.translate(this.offset.x, this.offset.y);

    this.drawGrid();
    this.drawConnections();
    this.drawNodes();

    this.ctx.restore();
  }

  private drawGrid(): void {
    const gridSize = 20;
    this.ctx.strokeStyle = '#f0f0f0';
    this.ctx.lineWidth = 0.5;

    const startX = -this.offset.x / this.scale;
    const startY = -this.offset.y / this.scale;
    const endX = this.canvas.width / this.scale - this.offset.x / this.scale;
    const endY = this.canvas.height / this.scale - this.offset.y / this.scale;

    for (let x = startX; x < endX; x += gridSize) {
      this.ctx.beginPath();
      this.ctx.moveTo(x, startY);
      this.ctx.lineTo(x, endY);
      this.ctx.stroke();
    }

    for (let y = startY; y < endY; y += gridSize) {
      this.ctx.beginPath();
      this.ctx.moveTo(startX, y);
      this.ctx.lineTo(endX, y);
      this.ctx.stroke();
    }
  }

  private drawNodes(): void {
    if (!this.workflow) return;

    for (const node of this.workflow.nodes) {
      this.drawNode(node, node.id === this.selectedNodeId);
    }
  }

  private drawNode(node: NodeInstance, isSelected: boolean): void {
    const spec = getNodeSpec(node.type);
    const category = spec?.category || 'utility';
    const color = this.nodeColors[category] || '#607D8B';

    const { x, y } = node.position;
    const w = NODE_WIDTH;
    const h = NODE_HEIGHT;

    // 阴影
    this.ctx.shadowColor = 'rgba(0, 0, 0, 0.2)';
    this.ctx.shadowBlur = 8;
    this.ctx.shadowOffsetY = 2;

    // 主体
    this.ctx.fillStyle = '#ffffff';
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, 8);
    this.ctx.fill();

    this.ctx.shadowColor = 'transparent';

    // 边框
    this.ctx.strokeStyle = isSelected ? '#2196F3' : '#e0e0e0';
    this.ctx.lineWidth = isSelected ? 2 : 1;
    this.ctx.stroke();

    // 标题栏
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, 24, [8, 8, 0, 0]);
    this.ctx.fill();

    // 标题文字
    this.ctx.fillStyle = '#ffffff';
    this.ctx.font = '12px sans-serif';
    this.ctx.fillText(spec?.name || node.type, x + 8, y + 16);

    // 节点 ID
    this.ctx.fillStyle = '#666666';
    this.ctx.font = '10px sans-serif';
    this.ctx.fillText(node.id.substring(0, 16), x + 8, y + 42);

    // 输入端口
    const inputPorts = spec?.inputs || [];
    inputPorts.forEach((port, i) => {
      const portY = y + 50 + i * 20;
      this.drawPort(x, portY, port.id, 'input', port.required);
    });

    // 输出端口
    const outputPorts = spec?.outputs || [];
    outputPorts.forEach((port, i) => {
      const portY = y + 50 + (inputPorts.length + i) * 20;
      this.drawPort(x + w, portY, port.id, 'output', port.required);
    });
  }

  private drawPort(x: number, y: number, portId: string, direction: 'input' | 'output', required: boolean): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, PORT_RADIUS, 0, Math.PI * 2);
    this.ctx.fillStyle = required ? '#FF5722' : '#9E9E9E';
    this.ctx.fill();
    this.ctx.strokeStyle = '#ffffff';
    this.ctx.lineWidth = 2;
    this.ctx.stroke();
  }

  private drawConnections(): void {
    if (!this.workflow) return;

    for (const conn of this.workflow.connections) {
      this.drawConnection(conn);
    }
  }

  private drawConnection(conn: Connection): void {
    const [fromNodeId, fromPortId] = conn.from.split(':');
    const [toNodeId, toPortId] = conn.to.split(':');

    const fromPos = this.getPortPosition(fromNodeId, fromPortId, 'output');
    const toPos = this.getPortPosition(toNodeId, toPortId, 'input');

    if (!fromPos || !toPos) return;

    const { start, end, cp1, cp2 } = this.calculateBezier(fromPos, toPos);

    this.ctx.beginPath();
    this.ctx.moveTo(start.x, start.y);

    if (cp1 && cp2) {
      this.ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);
    } else {
      this.ctx.lineTo(end.x, end.y);
    }

    this.ctx.strokeStyle = '#3498db';
    this.ctx.lineWidth = 2;
    this.ctx.stroke();

    // 箭头
    this.drawArrow(end, toPos.angle || 0);
  }

  private drawTemporaryConnection(mousePos: Point): void {
    if (!this.dragConnection) return;

    const fromPos = this.getPortPosition(this.dragConnection.fromNode, this.dragConnection.fromPort, 'output');
    if (!fromPos) return;

    const dx = mousePos.x - fromPos.x;
    const dy = mousePos.y - fromPos.y;
    const angle = Math.atan2(dy, dx);

    this.ctx.beginPath();
    this.ctx.moveTo(fromPos.x, fromPos.y);
    this.ctx.lineTo(mousePos.x, mousePos.y);
    this.ctx.strokeStyle = 'rgba(52, 152, 219, 0.5)';
    this.ctx.lineWidth = 2;
    this.ctx.setLineDash([5, 5]);
    this.ctx.stroke();
    this.ctx.setLineDash([]);

    this.drawArrow(mousePos, angle);
  }

  private drawArrow(pos: Point, angle: number): void {
    const arrowSize = 8;
    const x = pos.x - arrowSize * Math.cos(angle);
    const y = pos.y - arrowSize * Math.sin(angle);

    this.ctx.beginPath();
    this.ctx.moveTo(pos.x, pos.y);
    this.ctx.lineTo(
      x + arrowSize * Math.cos(angle - Math.PI / 6),
      y + arrowSize * Math.sin(angle - Math.PI / 6)
    );
    this.ctx.lineTo(
      x + arrowSize * Math.cos(angle + Math.PI / 6),
      y + arrowSize * Math.sin(angle + Math.PI / 6)
    );
    this.ctx.closePath();
    this.ctx.fillStyle = '#3498db';
    this.ctx.fill();
  }

  private calculateBezier(start: Point, end: Point): {
    start: Point;
    end: Point;
    cp1?: Point;
    cp2?: Point;
  } {
    const dx = end.x - start.x;
    const offset = Math.min(Math.abs(dx) * 0.4, 100);

    return {
      start,
      end,
      cp1: { x: start.x + offset, y: start.y },
      cp2: { x: end.x - offset, y: end.y }
    };
  }

  // ==================== 命中测试 ====================

  private hitTestNode(x: number, y: number): NodeInstance | null {
    if (!this.workflow) return null;

    for (const node of this.workflow.nodes) {
      const pos = this.nodePositions.get(node.id);
      if (!pos) continue;

      if (
        x >= pos.x && x <= pos.x + pos.width &&
        y >= pos.y && y <= pos.y + pos.height
      ) {
        return node;
      }
    }
    return null;
  }

  private hitTestPort(x: number, y: number): { nodeId: string; portId: string; direction: 'input' | 'output' } | null {
    for (const [nodeId, pos] of this.nodePositions.entries()) {
      const node = this.workflow?.nodes.find(n => n.id === nodeId);
      if (!node) continue;

      const spec = getNodeSpec(node.type);
      const inputPorts = spec?.inputs || [];
      const outputPorts = spec?.outputs || [];

      // 检查输入端口
      inputPorts.forEach((port, i) => {
        const portY = pos.y + 50 + i * 20;
        const dist = Math.sqrt((x - pos.x) ** 2 + (y - portY) ** 2);
        if (dist <= PORT_RADIUS + 4) {
          return { nodeId, portId: port.id, direction: 'input' as const };
        }
      });

      // 检查输出端口
      outputPorts.forEach((port, i) => {
        const portY = pos.y + 50 + (inputPorts.length + i) * 20;
        const dist = Math.sqrt((x - (pos.x + pos.width)) ** 2 + (y - portY) ** 2);
        if (dist <= PORT_RADIUS + 4) {
          return { nodeId, portId: port.id, direction: 'output' as const };
        }
      });
    }
    return null;
  }

  private hitTestConnection(x: number, y: number): Connection | null {
    if (!this.workflow) return null;

    const threshold = 10;

    for (const conn of this.workflow.connections) {
      const [fromNodeId, fromPortId] = conn.from.split(':');
      const [toNodeId, toPortId] = conn.to.split(':');

      const fromPos = this.getPortPosition(fromNodeId, fromPortId, 'output');
      const toPos = this.getPortPosition(toNodeId, toPortId, 'input');

      if (!fromPos || !toPos) continue;

      const { start, end, cp1, cp2 } = this.calculateBezier(fromPos, toPos);

      if (cp1 && cp2) {
        // 贝塞尔曲线距离简化检测
        if (this.isPointNearBezier(x, y, start, cp1, cp2, end, threshold)) {
          return conn;
        }
      }
    }
    return null;
  }

  private isPointNearBezier(px: number, py: number, p0: Point, p1: Point, p2: Point, p3: Point, threshold: number): boolean {
    // 简化实现：检测点到控制多边形的距离
    return this.isPointNearLine(px, py, p0, p1, threshold) ||
           this.isPointNearLine(px, py, p1, p2, threshold) ||
           this.isPointNearLine(px, py, p2, p3, threshold);
  }

  private isPointNearLine(px: number, py: number, p1: Point, p2: Point, threshold: number): boolean {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const lengthSq = dx * dx + dy * dy;

    if (lengthSq === 0) {
      return Math.sqrt((px - p1.x) ** 2 + (py - p1.y) ** 2) <= threshold;
    }

    const t = Math.max(0, Math.min(1, ((px - p1.x) * dx + (py - p1.y) * dy) / lengthSq));
    const projX = p1.x + t * dx;
    const projY = p1.y + t * dy;
    const dist = Math.sqrt((px - projX) ** 2 + (py - projY) ** 2);

    return dist <= threshold;
  }

  private getPortPosition(nodeId: string, portId: string, direction: 'input' | 'output'): (Point & { angle: number }) | null {
    const pos = this.nodePositions.get(nodeId);
    if (!pos) return null;

    const node = this.workflow?.nodes.find(n => n.id === nodeId);
    if (!node) return null;

    const spec = getNodeSpec(node.type);
    if (!spec) return null;

    const inputPorts = spec.inputs || [];
    const outputPorts = spec.outputs || [];

    let portIndex = -1;
    let ports: typeof inputPorts = [];

    if (direction === 'input') {
      portIndex = inputPorts.findIndex(p => p.id === portId);
      ports = inputPorts;
    } else {
      portIndex = outputPorts.findIndex(p => p.id === portId);
      ports = outputPorts;
    }

    if (portIndex === -1) return null;

    const totalPorts = direction === 'input' ? inputPorts.length : outputPorts.length;
    const offset = direction === 'input' ? 0 : NODE_WIDTH;
    const portY = pos.y + 50 + (direction === 'input' ? portIndex : totalPorts + portIndex) * 20;

    return {
      x: offset,
      y: portY,
      angle: direction === 'input' ? Math.PI : 0
    };
  }

  // ==================== 辅助方法 ====================

  private screenToWorld(screenX: number, screenY: number): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (screenX - rect.left - this.offset.x) / this.scale,
      y: (screenY - rect.top - this.offset.y) / this.scale
    };
  }

  private recalculatePositions(): void {
    this.nodePositions.clear();
    if (!this.workflow) return;

    for (const node of this.workflow.nodes) {
      this.nodePositions.set(node.id, {
        x: node.position.x,
        y: node.position.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT
      });
    }
  }

  // ==================== 公开 API ====================

  /**
   * 添加节点到画布
   */
  addNode(type: string, position: Point): string {
    if (!this.workflow) return '';

    const spec = getNodeSpec(type);
    if (!spec) return '';

    const id = `${type}-${Date.now()}`;
    const node: NodeInstance = {
      id,
      type,
      position: { ...position },
      params: { ...spec.defaultParams },
      inputs: {}
    };

    this.workflow.nodes.push(node);
    this.recalculatePositions();
    this.redraw();

    return id;
  }

  /**
   * 删除节点
   */
  removeNode(nodeId: string): void {
    if (!this.workflow) return;

    this.workflow.nodes = this.workflow.nodes.filter(n => n.id !== nodeId);
    this.workflow.connections = this.workflow.connections.filter(
      c => !c.from.startsWith(nodeId + ':') && !c.to.startsWith(nodeId + ':')
    );

    this.recalculatePositions();
    this.redraw();
  }

  /**
   * 缩放画布
   */
  zoom(delta: number): void {
    this.scale = Math.max(0.25, Math.min(2, this.scale * delta));
    this.redraw();
  }

  /**
   * 平移画布
   */
  pan(dx: number, dy: number): void {
  this.offset.x += dx;
  this.offset.y += dy;
  this.redraw();
}
}
