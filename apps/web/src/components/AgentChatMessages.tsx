import { memo } from 'react';
import type { AgentChatMessage } from '../types';

interface AgentChatMessagesProps {
  messages: AgentChatMessage[];
  /** A list of jobs is running, so a job can be skipped. */
  hasQueue: boolean;
  /** The current job is filled in and waits for the user to send it. */
  reviewingJob: boolean;
  onContinue: () => void;
  onSkip: () => void;
  onApply: (jobId: string) => void;
  onOpen: (url: string) => void;
}

type MessageProps = Omit<AgentChatMessagesProps, 'messages'> & { msg: AgentChatMessage };

const ChatMessage = memo(
  function ChatMessage({ msg, hasQueue, reviewingJob, onContinue, onSkip, onApply, onOpen }: MessageProps) {
    if (msg.role === 'user') {
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-[18px] rounded-br-sm bg-peach px-4 py-2.5 text-sm leading-relaxed text-ink">
            {msg.text}
          </div>
        </div>
      );
    }

    if (msg.kind === 'gate') {
      return (
        <div className="rounded-[24px] bg-peach p-3.5 text-xs text-ink shadow-2xs">
          <div className="font-semibold text-ink">Your turn</div>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{msg.text}</p>
          {msg.detail && <p className="mt-1 text-xs text-ink">{msg.detail}</p>}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" onClick={onContinue} className="ap-btn ap-btn-sm ap-btn-primary">
              {reviewingJob ? 'I submitted it' : 'Done, continue'}
            </button>
            {hasQueue && (
              <button type="button" onClick={onSkip} className="ap-btn ap-btn-sm ap-btn-secondary">
                Skip Job
              </button>
            )}
          </div>
        </div>
      );
    }

    const heading = msg.kind === 'action' ? 'In the browser' : msg.kind === 'thought' ? 'Thinking' : 'Agent';
    return (
      <div className="rounded-[24px] bg-well p-3.5 text-xs leading-relaxed text-ink">
        <div className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${msg.kind === 'action' ? 'bg-pri' : 'bg-off'}`} />
          <span className="text-xs font-semibold text-off">
            {heading}
            {msg.providerLabel ? ` · ${msg.providerLabel}` : ''}
          </span>
        </div>
        <p className={`mt-1 whitespace-pre-line ${msg.kind === 'thought' ? 'text-nav' : 'text-ink'}`}>{msg.text}</p>
        {msg.detail && <p className="mt-1 text-xs text-muted">{msg.detail}</p>}

        {msg.jobsPreview && msg.jobsPreview.length > 0 && (
          <div className="mt-2.5 space-y-1.5 pt-1">
            {msg.jobsPreview.map((job, idx) => (
              <div
                key={`${job.jobUrl}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-[16px] bg-white px-3 py-2 shadow-2xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-ink">{job.title}</div>
                  <div className="truncate text-xs text-muted">
                    {job.company} {job.location ? `· ${job.location}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {job.id && (
                    <button
                      type="button"
                      onClick={() => onApply(job.id!)}
                      className="ap-btn ap-btn-sm ap-btn-primary"
                    >
                      Apply
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpen(job.jobUrl)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  },
  // Every update brings fresh copies of all messages, and a message never changes once it is sent.
  (before, after) =>
    before.msg.id === after.msg.id &&
    before.hasQueue === after.hasQueue &&
    before.reviewingJob === after.reviewingJob &&
    before.onContinue === after.onContinue &&
    before.onSkip === after.onSkip &&
    before.onApply === after.onApply &&
    before.onOpen === after.onOpen,
);

/** The chat with the agent. Only new messages are drawn when an update arrives. */
export const AgentChatMessages = memo(function AgentChatMessages({ messages, ...rest }: AgentChatMessagesProps) {
  return (
    <>
      {messages.map((msg) => (
        <ChatMessage key={msg.id} msg={msg} {...rest} />
      ))}
    </>
  );
});
