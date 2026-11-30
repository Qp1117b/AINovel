    // ║  模块 34：长篇上下文预算装配                                       ║
    // ║  ContextBudget — 按 priority 装配提示词 / 必保段截断 / 可解释报告   ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module ContextBudget
     * 参考主流长上下文装配方案：按优先级占用预算，必保段装不下时截断而不是丢弃，
     * 每一段都报告原始 token / 实际 token / 是否截断 / 是否被丢弃。
     *
     * 这里的 token 是确定性估算（CJK 1 字 ≈ 1 token，ASCII ≈ 4 字符/token），
     * 不依赖 gpt-tokenizer；真实模型调用方可用自己的计数器替换 estimateTokens。
     */

    const ContextBudget = (() => {
        function str(value) {
            return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value));
        }

        function estimateTokens(text) {
            const source = str(text);
            if (source.length === 0) return 0;
            let tokens = 0;
            for (const char of source) {
                tokens += /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(char) ? 1 : 1 / 4;
            }
            return Math.ceil(tokens);
        }

        function truncateToTokens(text, budget) {
            if (budget <= 0) return '';
            const source = str(text);
            if (estimateTokens(source) <= budget) return source;
            let low = 0;
            let high = source.length;
            while (low < high) {
                const mid = Math.ceil((low + high) / 2);
                if (estimateTokens(source.slice(0, mid)) <= budget) low = mid;
                else high = mid - 1;
            }
            return source.slice(0, Math.max(0, low));
        }

        function normalizeSection(raw, index) {
            const source = raw && typeof raw === 'object' ? raw : {};
            const priority = typeof source.priority === 'number' && Number.isFinite(source.priority)
                ? source.priority
                : (index + 1) * 10;
            return {
                id: str(source.id) || `section-${index + 1}`,
                priority,
                content: str(source.content),
                required: source.required === true,
            };
        }

        /**
         * 装配上下文。
         * @param {Array} sections [{id, priority, content, required}]
         * @param {number} budgetTokens 预算（token）
         */
        function assemble(sections, budgetTokens) {
            const budget = Math.max(0, Math.floor(Number(budgetTokens) || 0));
            const ordered = (Array.isArray(sections) ? sections : [])
                .map(normalizeSection)
                .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
            const separatorCost = estimateTokens('\n\n');
            const parts = [];
            const reports = [];
            let remaining = budget;

            for (const section of ordered) {
                const originalTokens = estimateTokens(section.content);
                if (originalTokens === 0) continue;
                const sep = parts.length > 0 ? separatorCost : 0;
                if (originalTokens + sep <= remaining) {
                    parts.push(section.content);
                    remaining -= originalTokens + sep;
                    reports.push({
                        id: section.id, priority: section.priority, required: section.required,
                        included: true, originalTokens, tokens: originalTokens, truncated: false,
                    });
                    continue;
                }
                if (section.required) {
                    const room = remaining - (parts.length > 0 ? separatorCost : 0);
                    if (room > 0) {
                        const clipped = truncateToTokens(section.content, room);
                        const tokens = estimateTokens(clipped);
                        parts.push(clipped);
                        remaining = Math.max(0, remaining - (parts.length > 0 ? separatorCost : 0) - tokens);
                        reports.push({
                            id: section.id, priority: section.priority, required: true,
                            included: true, originalTokens, tokens, truncated: true,
                        });
                        continue;
                    }
                }
                reports.push({
                    id: section.id, priority: section.priority, required: section.required,
                    included: false, originalTokens, tokens: 0, truncated: false,
                });
            }

            return {
                text: parts.join('\n\n'),
                report: {
                    budget,
                    used: estimateTokens(parts.join('\n\n')),
                    sections: reports,
                    dropped: reports.filter(report => !report.included).map(report => report.id),
                    truncated: reports.filter(report => report.truncated).map(report => report.id),
                },
            };
        }

        return {
            estimateTokens,
            truncateToTokens,
            normalizeSection,
            assemble,
        };
    })();
