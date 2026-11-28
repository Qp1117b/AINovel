/**
 * core/errors —— 统一错误类型
 * 引擎内部只抛 EngineError，宿主与节点不得抛裸字符串。
 */

export type ErrorKind =
  | 'validation'
  | 'missing_input'
  | 'timeout'
  | 'host'
  | 'budget'
  | 'cancelled'
  | 'unknown';

export interface EngineErrorInfo {
  kind: ErrorKind;
  message: string;
  nodeId: string | null;
}

export class EngineError extends Error {
  readonly kind: ErrorKind;
  readonly nodeId: string | null;

  constructor(kind: ErrorKind, message: string, nodeId: string | null = null, cause?: unknown) {
    super(message);
    this.name = 'EngineError';
    this.kind = kind;
    this.nodeId = nodeId;
    if (cause !== undefined) this.cause = cause;
  }

  toInfo(): EngineErrorInfo {
    return { kind: this.kind, message: this.message, nodeId: this.nodeId };
  }
}

export class CancelledError extends EngineError {
  constructor(message = '运行已取消', nodeId: string | null = null) {
    super('cancelled', message, nodeId);
    this.name = 'CancelledError';
  }
}

export class MissingInputError extends EngineError {
  constructor(nodeId: string, portId: string) {
    super('missing_input', `节点 ${nodeId} 的必填输入 "${portId}" 没有来源，也没有默认值`, nodeId);
    this.name = 'MissingInputError';
  }
}

export function toEngineError(e: unknown, nodeId: string | null = null): EngineError {
  if (e instanceof EngineError) return e;
  if (e instanceof Error) return new EngineError('unknown', e.message, nodeId, e);
  return new EngineError('unknown', String(e), nodeId);
}

/** 只有确定性与非瞬时错误才不该重试 */
export function isRetryable(e: EngineError): boolean {
  switch (e.kind) {
    case 'validation':
    case 'missing_input':
    case 'cancelled':
    case 'budget':
      return false;
    default:
      return true;
  }
}
