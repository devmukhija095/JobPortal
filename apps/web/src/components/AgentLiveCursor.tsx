import { memo, useImperativeHandle, useState, type Ref } from 'react';
import type { AgentCursorState } from '../types';

export interface AgentLiveCursorHandle {
  show: (cursor: AgentCursorState) => void;
}

interface AgentLiveCursorProps {
  ref: Ref<AgentLiveCursorHandle>;
  width: number;
  height: number;
}

const START: AgentCursorState = {
  visible: false,
  x: 640,
  y: 400,
  clicking: false,
  mode: 'idle',
  label: 'Ready',
  highlightBox: null,
};

/**
 * The agent's pointer over the live browser. It keeps its own state, so the many small moves
 * redraw only this and never the whole page.
 */
export const AgentLiveCursor = memo(function AgentLiveCursor({ ref, width, height }: AgentLiveCursorProps) {
  const [cursor, setCursor] = useState<AgentCursorState>(START);
  useImperativeHandle(ref, () => ({ show: setCursor }), []);

  if (!cursor.visible) return null;
  const box = cursor.highlightBox;

  return (
    <>
      {box && (
        <div
          className="pointer-events-none absolute rounded-[14px] border-2 border-pri-line bg-pri/10 shadow-[var(--lift)]"
          style={{
            left: `${(box.x / width) * 100}%`,
            top: `${(box.y / height) * 100}%`,
            width: `${(box.width / width) * 100}%`,
            height: `${(box.height / height) * 100}%`,
          }}
        />
      )}
      {/* As large as the view, so a move is a cheap shift in percent of it. */}
      <div
        className="pointer-events-none absolute inset-0 z-20 transition-transform duration-75 ease-out"
        style={{ transform: `translate(${(cursor.x / width) * 100}%, ${(cursor.y / height) * 100}%)` }}
      >
        {cursor.clicking && (
          <span className="absolute -left-3 -top-3 h-7 w-7 animate-ping rounded-full bg-sky/70" />
        )}
        <svg
          viewBox="0 0 24 24"
          className={`h-6 w-6 -translate-x-0.5 -translate-y-0.5 ${cursor.clicking ? 'scale-90' : 'scale-100'}`}
        >
          <path
            d="M4 2.5L19.5 11.2L12.2 13.1L15.4 20.4L12.7 21.6L9.5 14.3L4.2 18.6V2.5Z"
            fill="var(--color-brand)"
            stroke="white"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
        <div
          className={`mt-1 inline-flex max-w-[230px] items-center gap-1.5 truncate rounded-full bg-pri px-2.5 py-0.5 text-xs font-semibold text-on-pri shadow-lg ${
            cursor.x > width * 0.72 ? '-translate-x-full -ml-1' : 'ml-3'
          } ${cursor.y > height * 0.85 ? '-translate-y-9' : ''}`}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white/90" />
          <span className="truncate">{cursor.label}</span>
        </div>
      </div>
    </>
  );
});
