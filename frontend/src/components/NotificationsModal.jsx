import React, { useState } from 'react';
import { Bell, CheckCheck, MessageSquareReply, X } from 'lucide-react';

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return new Date(iso).toLocaleDateString();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationsModal({
  notifications = [],
  unreadCount = 0,
  onClose,
  onSelectNotification,
  onMarkAllRead,
}) {
  const [tab, setTab] = useState('all'); // 'all' | 'unread'

  const visible = tab === 'unread' ? notifications.filter((n) => !n.is_read) : notifications;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-end bg-black/60 p-4 pt-16 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-zinc-300" strokeWidth={1.5} />
            <h2 className="text-sm font-medium text-zinc-100">Lead replies</h2>
            {unreadCount > 0 && (
              <span className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[11px] font-medium text-teal-300 border border-teal-500/25">
                {unreadCount} unread
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex items-center justify-between border-b border-white/[0.06] bg-zinc-900/50 px-4 py-2 text-xs">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'all' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('unread')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'unread' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="flex items-center gap-1 text-[11px] font-medium text-teal-300 hover:text-teal-200"
            >
              <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
              Mark all read
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center text-xs text-zinc-500">
              <MessageSquareReply className="mb-2 h-6 w-6 text-zinc-600" strokeWidth={1.5} />
              {tab === 'unread' ? 'No unread replies' : 'No inbound lead replies yet'}
            </div>
          ) : (
            visible.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNotification(item)}
                className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-zinc-900/90 ${
                  !item.is_read ? 'bg-zinc-900/50' : ''
                }`}
              >
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                    !item.is_read ? 'bg-teal-400' : 'bg-transparent'
                  }`}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-zinc-100">
                      {item.contact_name || item.contact_email || 'Lead'} ·{' '}
                      <span className="text-zinc-400">{item.company_name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                      {formatRelativeTime(item.replied_at || item.created_at)}
                    </span>
                  </div>
                  <div className="truncate text-xs text-zinc-300">
                    {item.subject || 'Re: Outreach thread'}
                  </div>
                  {item.snippet && (
                    <p className="line-clamp-2 text-[11px] text-zinc-400">{item.snippet}</p>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
