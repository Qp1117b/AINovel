/**
 * host/composite —— 文本宿主 + 多模态宿主
 * 保留原 HostPort 的文本契约，把 image/audio/video 能力合并进 capabilities。
 */

import type { ChapterDraft, HostCapabilities, HostPort, RequestInputRequest, GenerateMediaRequest, GenerateMediaResult } from '../core/host-port.ts';
import type { MediaHost } from './media.ts';

export class CompositeHost implements HostPort {
  readonly id: string;
  readonly requestInput?: (req: RequestInputRequest) => Promise<unknown>;
  readonly saveChapter?: (chapter: ChapterDraft) => Promise<void>;
  readonly readWorldbook?: (name: string) => Promise<string | null>;
  private readonly textHost: HostPort;
  private readonly mediaHost: MediaHost;

  constructor(textHost: HostPort, mediaHost: MediaHost, id?: string) {
    this.textHost = textHost;
    this.mediaHost = mediaHost;
    this.id = id ?? `${textHost.id}+media`;
    if (textHost.requestInput) this.requestInput = textHost.requestInput.bind(textHost);
    if (textHost.saveChapter) this.saveChapter = textHost.saveChapter.bind(textHost);
    if (textHost.readWorldbook) this.readWorldbook = textHost.readWorldbook.bind(textHost);
  }

  capabilities(): HostCapabilities {
    return {
      ...this.textHost.capabilities(),
      image: this.mediaHost.supports('image'),
      audio: this.mediaHost.supports('audio'),
      video: this.mediaHost.supports('video'),
    };
  }

  generateText(req: Parameters<HostPort['generateText']>[0]) {
    return this.textHost.generateText(req);
  }

  generateMedia(req: GenerateMediaRequest): Promise<GenerateMediaResult> {
    return this.mediaHost.generate(req);
  }
}
