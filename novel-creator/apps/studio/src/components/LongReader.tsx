import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  buildReaderDocument,
  defaultFormatProfiles,
  longReaderProgressKey,
  normalizeLongReaderProgress,
  profileNumber,
  profileText,
  type LongReaderProgress,
} from '@engine/core';
import type { ChapterRecord } from '@engine/repo';

const TEXT_FONT_STACKS: Record<string, string> = {
  serif: "'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', Georgia, serif",
  sans: "'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', system-ui, sans-serif",
  kai: "'Kaiti SC', 'STKaiti', 'Noto Serif SC', serif",
};

interface Props {
  chapters: ChapterRecord[];
  bookTitle: string;
  initialChapterId?: string | undefined;
  onClose: () => void;
}

function readStoredProgress(knownChapterIds: string[]): LongReaderProgress | null {
  try {
    const raw = localStorage.getItem(longReaderProgressKey());
    return normalizeLongReaderProgress(raw ? JSON.parse(raw) : null, knownChapterIds);
  } catch {
    return null;
  }
}

export function LongReader({ chapters, bookTitle, initialChapterId, onClose }: Props) {
  const document = useMemo(() => buildReaderDocument(chapters), [chapters]);
  const [activeId, setActiveId] = useState(document.chapters[0]?.id ?? '');
  const [progressPct, setProgressPct] = useState(0);
  const [tocOpen, setTocOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);
  const suppressSaveRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastProgressRef = useRef<LongReaderProgress | null>(null);

  const stored = useMemo(
    () => readStoredProgress(document.chapters.map((chapter) => chapter.id)),
    [document],
  );
  const latestProfile = useMemo(
    () => chapters[chapters.length - 1]?.formatProfiles?.text ?? defaultFormatProfiles().text,
    [chapters],
  );
  const fontSize = profileNumber(latestProfile, 'fontSize', 17);
  const lineHeight = profileNumber(latestProfile, 'lineHeight', 1.95);
  const pageWidth = profileNumber(latestProfile, 'pageWidth', 760);
  const font = profileText(latestProfile, 'font', 'serif');
  const align = profileText(latestProfile, 'align', 'justify');
  const indent = profileNumber(latestProfile, 'indent', 2);

  const sectionOf = (chapterId: string): HTMLElement | null => {
    const container = scrollRef.current;
    if (!container) return null;
    return container.querySelector<HTMLElement>(`[data-reader-chapter="${chapterId}"]`);
  };

  const chapterTop = (chapterId: string): number => {
    const container = scrollRef.current;
    const section = sectionOf(chapterId);
    if (!container || !section) return 0;
    return section.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  };

  const syncScroll = (persist: boolean): void => {
    const container = scrollRef.current;
    if (!container || document.chapters.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    setProgressPct(max > 0 ? Math.min(1, Math.max(0, container.scrollTop / max)) : 0);
    let current = document.chapters[0]!;
    for (const chapter of document.chapters) {
      const section = sectionOf(chapter.id);
      if (section && section.getBoundingClientRect().top - containerTop <= 140) current = chapter;
    }
    setActiveId(current.id);
    const section = sectionOf(current.id);
    if (!section) return;
    const top = chapterTop(current.id);
    const range = Math.max(1, section.offsetHeight - container.clientHeight);
    const ratio = Math.min(1, Math.max(0, (container.scrollTop - top) / range));
    const next: LongReaderProgress = {
      chapterId: current.id,
      chapterIndex: current.index,
      ratio,
      updatedAt: Date.now(),
    };
    if (!persist || suppressSaveRef.current) return;
    lastProgressRef.current = next;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      try {
        localStorage.setItem(longReaderProgressKey(), JSON.stringify(next));
      } catch {
        // 阅读位置不是关键数据，存储失败不阻断阅读。
      }
    }, 320);
  };

  const jumpTo = (chapterId: string, ratio = 0): void => {
    const container = scrollRef.current;
    const section = sectionOf(chapterId);
    if (!container || !section) return;
    const range = Math.max(0, section.offsetHeight - container.clientHeight);
    const first = document.chapters[0]?.id === chapterId;
    const top = first ? 0 : chapterTop(chapterId);
    container.scrollTop = top + range * Math.min(1, Math.max(0, ratio));
    setActiveId(chapterId);
    suppressSaveRef.current = true;
    if (suppressTimerRef.current) window.clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = window.setTimeout(() => {
      suppressSaveRef.current = false;
    }, 240);
    syncScroll(false);
  };

  useEffect(() => {
    if (document.chapters.length === 0) return;
    const known = new Set(document.chapters.map((chapter) => chapter.id));
    const target = stored && known.has(stored.chapterId)
      ? { id: stored.chapterId, ratio: stored.ratio }
      : initialChapterId && known.has(initialChapterId)
        ? { id: initialChapterId, ratio: 0 }
        : { id: document.chapters[0]!.id, ratio: 0 };
    const frame = requestAnimationFrame(() => {
      restoredRef.current = true;
      jumpTo(target.id, target.ratio);
    });
    return () => cancelAnimationFrame(frame);
    // document / initialChapterId 决定一次性恢复；滚动不应重新跳章。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, initialChapterId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (suppressTimerRef.current) window.clearTimeout(suppressTimerRef.current);
      if (lastProgressRef.current) {
        try {
          localStorage.setItem(longReaderProgressKey(), JSON.stringify(lastProgressRef.current));
        } catch {
          // 忽略退出时的存储失败。
        }
      }
    };
  }, [onClose]);

  const currentIndex = Math.max(0, document.chapters.findIndex((chapter) => chapter.id === activeId));
  const currentChapter = document.chapters[currentIndex];

  return (
    <div className="lr-overlay" role="presentation">
      <section className="lr-panel" role="dialog" aria-modal="true" aria-label="长篇连续阅读">
        <header className="lr-head">
          <div className="lr-head-title">
            <span>LONG READER · 连续阅读</span>
            <b>{bookTitle}</b>
          </div>
          <div className="lr-head-status">
            <span>
              第 {currentChapter ? String(currentChapter.index).padStart(2, '0') : '—'} /{' '}
              {String(document.chapters.length).padStart(2, '0')} 章
            </span>
            <small>
              {document.totalChars} 字 · 约 {document.minutes} 分钟 · {Math.round(progressPct * 100)}%
            </small>
          </div>
          <div className="lr-head-actions">
            <button className="ghost" onClick={() => setTocOpen((open) => !open)}>
              目录
            </button>
            <button className="ghost lr-close" onClick={onClose} aria-label="关闭连续阅读">
              ×
            </button>
          </div>
        </header>
        <div className="lr-progress" aria-hidden="true">
          <i style={{ width: `${progressPct * 100}%` }} />
        </div>
        <div className="lr-body">
          {tocOpen && (
            <aside className="lr-toc">
              <div className="lr-toc-head">
                <span>目录</span>
                <small>{document.chapters.length} 章</small>
              </div>
              {document.chapters.map((chapter) => (
                <button
                  key={chapter.id}
                  className={chapter.id === activeId ? 'active' : ''}
                  onClick={() => {
                    jumpTo(chapter.id, 0);
                    setTocOpen(false);
                  }}
                >
                  <span>{String(chapter.index).padStart(2, '0')}</span>
                  <b>{chapter.title}</b>
                  <small>{chapter.chars} 字</small>
                </button>
              ))}
            </aside>
          )}
          <div
            className="lr-scroll"
            ref={scrollRef}
            onScroll={() => {
              if (restoredRef.current) syncScroll(true);
            }}
          >
            {document.chapters.length === 0 ? (
              <div className="lr-empty">还没有可阅读的章节。先运行或落库一章。</div>
            ) : (
              <main
                className="lr-doc"
                style={
                  {
                    maxWidth: `${pageWidth}px`,
                    fontFamily: TEXT_FONT_STACKS[font] ?? TEXT_FONT_STACKS.serif,
                    fontSize: `${fontSize}px`,
                    lineHeight,
                    '--lr-align': align,
                    '--lr-indent': `${indent}em`,
                  } as CSSProperties
                }
              >
                {document.chapters.map((chapter, index) => (
                  <article
                    className="lr-chapter"
                    data-reader-chapter={chapter.id}
                    key={chapter.id}
                  >
                    <header className="lr-chapter-head">
                      <span>
                        CHAPTER {String(chapter.index).padStart(2, '0')}
                        {index === 0 ? ' · 开篇' : ''}
                      </span>
                      <h1>{chapter.title}</h1>
                      <small>
                        {chapter.chars} 字 · {chapter.sections.length} 个叙事段
                      </small>
                    </header>
                    {chapter.sections.map((section, sectionIndex) => (
                      <section className="lr-section" key={`${chapter.id}-${section.sceneId}`}>
                        {sectionIndex > 0 && (
                          <div className="lr-section-break" aria-hidden="true">
                            <span>◆</span>
                          </div>
                        )}
                        {section.paragraphs.map((paragraph, paragraphIndex) => (
                          <p key={`${chapter.id}-${section.sceneId}-${paragraphIndex}`}>{paragraph}</p>
                        ))}
                      </section>
                    ))}
                    <div className="lr-chapter-end">
                      {index === document.chapters.length - 1 ? '全书完' : `第 ${chapter.index} 章完`}
                    </div>
                  </article>
                ))}
                <div className="lr-book-end">感谢阅读</div>
              </main>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
