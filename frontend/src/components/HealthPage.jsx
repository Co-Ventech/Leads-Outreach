import React, { useEffect, useState } from 'react';
import { Activity, ArrowLeft, Cpu, Linkedin, Mail, MessageSquare, RefreshCw, X } from 'lucide-react';
import { api } from '../lib/api.js';

const SERVICE_META = [
  {
    key: 'gemini',
    name: 'AI Provider',
    subtitle: 'Sequence drafting & DOCX extraction',
    icon: Cpu,
  },
  {
    key: 'gmail',
    name: 'Gmail (SMTP & IMAP)',
    subtitle: 'Outbound dispatch & inbox reply sync',
    icon: Mail,
  },
  {
    key: 'twilio',
    name: 'SMS (Twilio)',
    subtitle: 'Automated outbound SMS messaging',
    icon: MessageSquare,
  },
  {
    key: 'linkedin',
    name: 'LinkedIn',
    subtitle: 'Automated LinkedIn messaging',
    icon: Linkedin,
  },
];

const STATUS_STYLES = {
  CONNECTED: {
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/25',
    dot: 'bg-teal-400',
    label: 'Connected',
  },
  PARTIAL: {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
    dot: 'bg-amber-400',
    label: 'Partial',
  },
  NOT_CONFIGURED: {
    badge: 'bg-zinc-800 text-zinc-300 border-white/10',
    dot: 'bg-zinc-400',
    label: 'Not configured',
  },
  ERROR: {
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/25',
    dot: 'bg-orange-400',
    label: 'Unreachable',
  },
};

export function HealthPage({ onBack }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedService, setSelectedService] = useState(null);

  const runCheck = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.checkIntegrationsHealth();
      setData(res);
    } catch (err) {
      setError(err.message || 'Health check failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runCheck();
  }, []);

  const selectedInfo = selectedService ? data?.services?.[selectedService.key] : null;
  const selectedStyle = STATUS_STYLES[selectedInfo?.status] || STATUS_STYLES.NOT_CONFIGURED;

  return (
    <div className="min-h-full bg-zinc-950 px-6 py-6 text-zinc-100">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-300">
              <Activity className="h-4 w-4" strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="text-lg font-medium tracking-tight text-zinc-100">Integration health</h1>
              <p className="text-xs text-zinc-400">
                Click any integration row to inspect connectivity details
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
                Back to pipeline
              </button>
            )}
            <button
              type="button"
              onClick={runCheck}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-900 hover:bg-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
              {loading ? 'Checking...' : 'Run health check'}
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-300">
            {error}
          </div>
        )}

        <div className="overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900/70">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-700 bg-zinc-900 text-zinc-300">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 text-right font-medium">Health / status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {SERVICE_META.map((svc) => {
                const Icon = svc.icon;
                const info = data?.services?.[svc.key];
                const style = STATUS_STYLES[info?.status] || STATUS_STYLES.NOT_CONFIGURED;

                return (
                  <tr
                    key={svc.key}
                    onClick={() => setSelectedService(svc)}
                    className="cursor-pointer transition hover:bg-zinc-800/60"
                  >
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.06] bg-zinc-950 text-zinc-400">
                          <Icon className="h-4 w-4" strokeWidth={1.5} />
                        </div>
                        <span className="text-sm font-medium text-zinc-100">{svc.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${style.badge}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                        {loading && !info ? 'Checking' : style.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {data?.checked_at && (
          <div className="text-right font-mono text-[11px] text-zinc-500">
            Last checked: {new Date(data.checked_at).toLocaleString()}
          </div>
        )}
      </div>

      {selectedService && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => setSelectedService(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-white/[0.08] bg-zinc-950 p-5 shadow-2xl space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.06] bg-zinc-900 text-zinc-300">
                  <selectedService.icon className="h-4 w-4" strokeWidth={1.5} />
                </div>
                <div>
                  <h2 className="text-sm font-medium text-zinc-100">{selectedService.name}</h2>
                  <p className="text-[11px] text-zinc-500">{selectedService.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedService(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Status</span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${selectedStyle.badge}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${selectedStyle.dot}`} />
                  {selectedStyle.label}
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-zinc-400">Details</span>
                <div className="rounded-lg border border-white/[0.06] bg-zinc-900/80 px-3 py-2 text-zinc-200">
                  {selectedInfo?.detail || 'No diagnostic details available.'}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Latency</span>
                <span className="font-mono text-zinc-200">
                  {selectedInfo?.latency_ms !== undefined ? `${selectedInfo.latency_ms} ms` : '—'}
                </span>
              </div>

              {selectedInfo?.meta && Object.keys(selectedInfo.meta).length > 0 && (
                <div className="space-y-1">
                  <span className="text-zinc-400">Metadata</span>
                  <div className="rounded-lg border border-white/[0.06] bg-zinc-900/60 p-2.5 font-mono text-[11px] text-zinc-300 space-y-1">
                    {Object.entries(selectedInfo.meta)
                      .filter(([, v]) => v !== undefined && v !== '')
                      .map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2">
                          <span className="text-zinc-500">{k}</span>
                          <span className="truncate">{String(v)}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
