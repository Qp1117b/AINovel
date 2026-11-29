    // ║  模块 25：画布专业工具                                            ║
    // ║  CanvasTools — 多选/对齐/分布/视口/连线校验/历史栈（纯函数，可测试） ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module CanvasTools
     * 无限画布的可复用几何与交互内核。
     * 不依赖 DOM，GalgameEditor 与后续工作流画布都复用它，便于单元测试。
     */

    const CanvasTools = (() => {
        const DEFAULT_NODE_WIDTH = 120;
        const DEFAULT_NODE_HEIGHT = 70;

        function num(value, fallback = 0) {
            return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        }

        function rectOf(node, width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT) {
            return {
                id: node.id,
                x: num(node.x),
                y: num(node.y),
                width,
                height,
            };
        }

        function boundsOf(nodes, width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT) {
            if (!Array.isArray(nodes) || nodes.length === 0) {
                return { x: 0, y: 0, width: 0, height: 0 };
            }
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const node of nodes) {
                const rect = rectOf(node, width, height);
                minX = Math.min(minX, rect.x);
                minY = Math.min(minY, rect.y);
                maxX = Math.max(maxX, rect.x + width);
                maxY = Math.max(maxY, rect.y + height);
            }
            return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        }

        function centerOf(rect) {
            return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }

        /**
         * 对齐选中节点。返回需要移动的节点坐标，不直接改原对象。
         * mode: left | center | right | top | middle | bottom
         */
        function alignNodes(nodes, mode, width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT) {
            if (!Array.isArray(nodes) || nodes.length < 2) return [];
            const rects = nodes.map((node) => rectOf(node, width, height));
            const minX = Math.min(...rects.map((rect) => rect.x));
            const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
            const minY = Math.min(...rects.map((rect) => rect.y));
            const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
            const centerX = (minX + maxX) / 2;
            const centerY = (minY + maxY) / 2;

            const moves = [];
            for (const rect of rects) {
                let x = rect.x;
                let y = rect.y;
                switch (mode) {
                    case 'left': x = minX; break;
                    case 'center': x = centerX - width / 2; break;
                    case 'right': x = maxX - width; break;
                    case 'top': y = minY; break;
                    case 'middle': y = centerY - height / 2; break;
                    case 'bottom': y = maxY - height; break;
                    default: return [];
                }
                if (x !== rect.x || y !== rect.y) moves.push({ id: rect.id, x, y });
            }
            return moves;
        }

        /**
         * 等距分布。axis: 'x' | 'y'
         * 保持首尾节点不动，中间节点按中心点等距排列。
         */
        function distributeNodes(nodes, axis = 'x', width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT) {
            if (!Array.isArray(nodes) || nodes.length < 3) return [];
            const horizontal = axis !== 'y';
            const sorted = nodes
                .map((node) => rectOf(node, width, height))
                .sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
            const first = sorted[0];
            const last = sorted[sorted.length - 1];
            const start = horizontal ? first.x + width / 2 : first.y + height / 2;
            const end = horizontal ? last.x + width / 2 : last.y + height / 2;
            const step = (end - start) / (sorted.length - 1);
            const moves = [];
            sorted.forEach((rect, index) => {
                if (index === 0 || index === sorted.length - 1) return;
                const center = start + step * index;
                const x = horizontal ? center - width / 2 : rect.x;
                const y = horizontal ? rect.y : center - height / 2;
                if (x !== rect.x || y !== rect.y) moves.push({ id: rect.id, x, y });
            });
            return moves;
        }

        function rectsIntersect(a, b) {
            return !(
                a.x + a.width < b.x ||
                b.x + b.width < a.x ||
                a.y + a.height < b.y ||
                b.y + b.height < a.y
            );
        }

        function nodesInRect(nodes, rect, width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT, mode = 'contain') {
            if (!Array.isArray(nodes) || !rect) return [];
            return nodes
                .filter((node) => {
                    const nodeRect = rectOf(node, width, height);
                    return mode === 'intersect' ? rectsIntersect(nodeRect, rect) : (
                        nodeRect.x >= rect.x &&
                        nodeRect.y >= rect.y &&
                        nodeRect.x + nodeRect.width <= rect.x + rect.width &&
                        nodeRect.y + nodeRect.height <= rect.y + rect.height
                    );
                })
                .map((node) => node.id);
        }

        /**
         * 计算“全部节点装进视口”的缩放与偏移。
         * 返回 { scale, offsetX, offsetY }，可直接写回编辑器。
         */
        function fitView(bounds, canvasWidth, canvasHeight, padding = 60, minScale = 0.2, maxScale = 2.5) {
            const w = Math.max(1, num(canvasWidth, 800));
            const h = Math.max(1, num(canvasHeight, 600));
            if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
                return { scale: 1, offsetX: w / 2, offsetY: h / 2 };
            }
            const usableW = Math.max(1, w - padding * 2);
            const usableH = Math.max(1, h - padding * 2);
            const scale = Math.min(maxScale, Math.max(minScale, Math.min(usableW / bounds.width, usableH / bounds.height)));
            const offsetX = (w - bounds.width * scale) / 2 - bounds.x * scale;
            const offsetY = (h - bounds.height * scale) / 2 - bounds.y * scale;
            return { scale, offsetX, offsetY };
        }

        function snapToGrid(value, grid = 50) {
            if (!grid || grid <= 0) return value;
            return Math.round(value / grid) * grid;
        }

        function edgeTargets(node) {
            const targets = [];
            if (node && node.resultMap && typeof node.resultMap === 'object') {
                for (const [key, target] of Object.entries(node.resultMap)) {
                    if (target === null || target === undefined || target === '' || target === 0) continue;
                    targets.push({ key, target: Number(target) || target });
                }
            }
            return targets;
        }

        /**
         * 连线校验：自环、重复目标、目标不存在、死路。
         * 返回 { ok, issues }，issues: [{ code, severity, nodeId, message }]
         */
        function validateConnections(nodes, width = DEFAULT_NODE_WIDTH, height = DEFAULT_NODE_HEIGHT) {
            const issues = [];
            if (!Array.isArray(nodes)) return { ok: true, issues };
            const byId = new Map(nodes.map((node) => [node.id, node]));
            for (const node of nodes) {
                const targets = edgeTargets(node);
                const seen = new Map();
                for (const edge of targets) {
                    if (edge.target === node.id) {
                        issues.push({
                            code: 'SELF_LOOP',
                            severity: 'error',
                            nodeId: node.id,
                            message: `节点 ${node.id} 的结果「${edge.key}」指向自己`,
                        });
                    }
                    if (seen.has(edge.target)) {
                        issues.push({
                            code: 'DUPLICATE_TARGET',
                            severity: 'warn',
                            nodeId: node.id,
                            message: `节点 ${node.id} 的「${seen.get(edge.target)}」与「${edge.key}」指向同一节点 ${edge.target}`,
                        });
                    } else {
                        seen.set(edge.target, edge.key);
                    }
                    if (!byId.has(edge.target)) {
                        issues.push({
                            code: 'MISSING_TARGET',
                            severity: 'error',
                            nodeId: node.id,
                            message: `节点 ${node.id} 的「${edge.key}」指向不存在的节点 ${edge.target}`,
                        });
                    }
                }
                if (targets.length === 0 && node.type !== 'end') {
                    issues.push({
                        code: 'NO_EXIT',
                        severity: 'warn',
                        nodeId: node.id,
                        message: `节点 ${node.id} 没有出口，剧情会在这里停住`,
                    });
                }
            }
            return {
                ok: issues.every((issue) => issue.severity !== 'error'),
                issues,
            };
        }

        /**
         * 可撤销历史栈。支持按 key 合并连续操作（例如拖拽）。
         */
        class HistoryStack {
            constructor(limit = 100) {
                this.limit = limit;
                this.items = [];
                this.cursor = 0;
            }

            get canUndo() { return this.cursor > 0; }
            get canRedo() { return this.cursor < this.items.length; }
            get size() { return this.items.length; }

            push(action) {
                if (this.cursor < this.items.length) this.items.length = this.cursor;
                this.items.push(action);
                if (this.items.length > this.limit) {
                    this.items.shift();
                }
                this.cursor = this.items.length;
                return action;
            }

            undo() {
                if (!this.canUndo) return null;
                this.cursor -= 1;
                return this.items[this.cursor];
            }

            redo() {
                if (!this.canRedo) return null;
                const action = this.items[this.cursor];
                this.cursor += 1;
                return action;
            }

            clear() {
                this.items = [];
                this.cursor = 0;
            }
        }

        class SelectionModel {
            constructor(ids = []) {
                this.ids = new Set(ids);
            }

            get size() { return this.ids.size; }
            get empty() { return this.ids.size === 0; }
            has(id) { return this.ids.has(id); }
            list() { return Array.from(this.ids); }

            add(id) { this.ids.add(id); return this; }
            remove(id) { this.ids.delete(id); return this; }
            toggle(id) {
                if (this.ids.has(id)) this.ids.delete(id); else this.ids.add(id);
                return this;
            }
            clear() { this.ids.clear(); return this; }
            selectAll(ids) { this.ids = new Set(ids); return this; }
            set(ids) { this.ids = new Set(ids); return this; }
        }

        return {
            DEFAULT_NODE_WIDTH,
            DEFAULT_NODE_HEIGHT,
            rectOf,
            boundsOf,
            centerOf,
            alignNodes,
            distributeNodes,
            rectsIntersect,
            nodesInRect,
            fitView,
            snapToGrid,
            edgeTargets,
            validateConnections,
            HistoryStack,
            SelectionModel,
        };
    })();
