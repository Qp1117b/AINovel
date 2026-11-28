/**
 * core/host-port —— 宿主能力契约
 * core 只认这个接口：不碰 DOM、不碰 SillyTavern、不碰 fetch。
 */

export interface HostCapabilities {
  text: boolean;
  image: boolean;
  audio: boolean;
  userInput: boolean;
  worldbook: boolean;
  streaming: boolean;
}

export interface GenerateTextRequest {
  prompt: string;
  model: string;
  system?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface GenerateTextResult {
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    provider: string;
    model: string;
  };
  finishReason?: string;
}

export interface RequestInputRequest {
  prompt: string;
  mode: 'text' | 'select' | 'confirm';
  options: string[];
  signal?: AbortSignal;
}

export interface ChapterDraft {
  index: number;
  title: string;
  content: string;
}

export interface HostPort {
  readonly id: string;
  capabilities(): HostCapabilities;
  generateText(req: GenerateTextRequest): Promise<GenerateTextResult>;
  requestInput?(req: RequestInputRequest): Promise<unknown>;
  saveChapter?(chapter: ChapterDraft): Promise<void>;
  readWorldbook?(name: string): Promise<string | null>;
}
