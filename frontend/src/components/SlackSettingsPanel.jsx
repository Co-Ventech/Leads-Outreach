import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { api } from '../lib/api.js';

const inputClass =
  'w-full rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100 focus:border-emerald-500/60 focus:outline-none';

function StatusLine({ status }) {
  if (!status) return null;
  const last = status.last_notification;
  return (
    <div className="space-y-1 text-[11px] text-slate-400">
      <div>
        {status.connected ? (
          <span className="inline-flex items-center gap-1 text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> Connected
            {status.channel_name ? ` to #${status.channel_name}` : ''}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" /> Not connected
          </span>
        )}
      </div>
      {last ? (
        <div>
          Last notification: <span className="text-slate-300">{last.status}</span>
          {last.sent_at ? ` · ${last.sent_at}` : ''}
          {last.last_error ? ` · ${last.last_error}` : ''}
          {last.attempts ? ` · attempts ${last.attempts}` : ''}
        </div>
      ) : (
        <div>No notifications sent yet.</div>
      )}
      {status.counts && Object.keys(status.counts).length > 0 ? (
        <div>
          {Object.entries(status.counts)
            .map(([key, value]) => `${key}: ${value}`)
            .join(' · ')}
        </div>
      ) : null}
    </div>
  );
}

function withSavedChannel(list, id, name) {
  if (!id || list.some((channel) => channel.id === id)) return list;
  return [{ id, name: name || id, is_private: true }, ...list];
}

export function SlackSettingsPanel() {
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState('');
  const [channels, setChannels] = useState([]);
  const [channelId, setChannelId] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadStatus = async () => {
    const res = await api.getSlackStatus();
    setStatus(res);
    setChannelId(res.channel_id || '');
    setEnabled(Boolean(res.enabled));
    return res;
  };

  const loadChannels = async () => {
    try {
      const res = await api.getSlackChannels();
      return res.channels || [];
    } catch (err) {
      setError(err.message);
      return [];
    }
  };

  useEffect(() => {
    loadStatus()
      .then(async (res) => {
        if (!res?.token_configured) return;
        const list = await loadChannels();
        setChannels(withSavedChannel(list, res.channel_id, res.channel_name));
      })
      .catch((err) => setError(err.message));
  }, []);

  const saveToken = async () => {
    setBusy('token');
    setError('');
    setMessage('');
    try {
      await api.updateSlackSettings({ bot_token: token });
      setToken('');
      setMessage('Slack token saved. Loading channels…');
      const status = await loadStatus();
      const list = await loadChannels();
      setChannels(withSavedChannel(list, status.channel_id, status.channel_name));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const selectChannel = async (nextId) => {
    const channel = channels.find((item) => item.id === nextId);
    setBusy('channel');
    setError('');
    setMessage('');
    try {
      await api.updateSlackSettings({
        channel_id: nextId,
        channel_name: channel?.name || '',
      });
      setChannelId(nextId);
      await loadStatus();
      setMessage(channel ? `Channel set to #${channel.name}.` : 'Channel updated.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const toggleEnabled = async (next) => {
    setBusy('enabled');
    setError('');
    setMessage('');
    try {
      await api.updateSlackSettings({ enabled: next });
      setEnabled(next);
      await loadStatus();
      setMessage(next ? 'Slack notifications enabled.' : 'Slack notifications disabled.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const sendTest = async () => {
    setBusy('test');
    setError('');
    setMessage('');
    try {
      await api.sendSlackTest();
      setMessage('Test notification sent.');
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const tokenConfigured = Boolean(status?.token_configured);
  const canTest = Boolean(status?.channel_id) && tokenConfigured;

  return (
    <section className="rounded-2xl border border-white/5 bg-slate-800/40 p-5 text-xs">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-300">
          <MessageSquare className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Slack Notifications</h2>
          <p className="text-[11px] text-slate-500">
            Instant ping for every matched lead reply, from any connected inbox.
          </p>
        </div>
      </div>

      <StatusLine status={status} />

      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/5 pt-4 sm:grid-cols-3">
        <label className="block space-y-1 sm:col-span-2">
          <span className="text-slate-400">
            Slack bot token {tokenConfigured ? '(configured)' : ''}
          </span>
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={tokenConfigured ? 'Leave blank to keep the saved token' : 'xoxb-…'}
            className={inputClass}
            autoComplete="off"
          />
          <span className="block text-[10px] text-slate-500">
            Needs chat:write and channels:read. Invite the bot to the channel.
          </span>
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={saveToken}
            disabled={busy === 'token' || !token.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === 'token' ? <RefreshCw className="h-4 w-4 animate-spin" /> : null}
            Save &amp; list channels
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-slate-400">Notification channel</span>
          <select
            value={channelId}
            onChange={(event) => selectChannel(event.target.value)}
            disabled={busy === 'channel' || channels.length === 0}
            className={inputClass}
          >
            <option value="">
              {channels.length === 0 ? 'Save a token to load channels' : 'Select a public channel'}
            </option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                #{channel.name}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => toggleEnabled(event.target.checked)}
              disabled={busy === 'enabled'}
              className="accent-emerald-500"
            />
            Enable reply notifications
          </label>
          <button
            type="button"
            onClick={sendTest}
            disabled={busy === 'test' || !canTest}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-600 px-3 py-2 font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === 'test' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send test notification
          </button>
        </div>
      </div>

      {message ? <p className="mt-3 text-emerald-300">{message}</p> : null}
      {error ? <p className="mt-3 text-rose-300">{error}</p> : null}
    </section>
  );
}
