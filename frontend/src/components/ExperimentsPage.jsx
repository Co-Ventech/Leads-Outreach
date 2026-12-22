import React, { useEffect, useState } from 'react';
import { ArrowLeft, FlaskConical, Play, Pause, CheckCircle2, RefreshCw, Plus } from 'lucide-react';
import { api } from '../lib/api.js';

const STATUS_BADGE = {
  draft: 'border-zinc-700 bg-zinc-800 text-zinc-300',
  active: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  paused: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  completed: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
};

export function ExperimentsPage({ onBack }) {
  const [experiments, setExperiments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [drill, setDrill] = useState(null);

  const toggleDrill = async (expId, variantId) => {
    if (drill && drill.expId === expId && drill.variantId === variantId) {
      setDrill(null);
      return;
    }
    setDrill({ expId, variantId, leads: [], loading: true });
    try {
      const data = await api.listExperimentLeads(expId, variantId);
      setDrill({ expId, variantId, leads: data.leads || [], loading: false });
    } catch (err) {
      setError(err.message);
      setDrill(null);
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listExperiments();
      setExperiments(data.experiments || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async () => {
    setBusyId('create');
    setError(null);
    try {
      await api.createExperiment({ name: 'LSA Initial Email A/B/C', lead_type: 'LSA' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleAction = async (exp, action) => {
    if (action === 'start') {
      const ok = window.confirm(
        `Start "${exp.name}"? This will randomly assign all eligible unsent LSA leads evenly across A, B, and C.`
      );
      if (!ok) return;
    }
    setBusyId(exp.id);
    setError(null);
    try {
      if (action === 'start') await api.startExperiment(exp.id);
      if (action === 'pause') await api.pauseExperiment(exp.id);
      if (action === 'resume') await api.resumeExperiment(exp.id);
      if (action === 'complete') await api.completeExperiment(exp.id);
      if (action === 'assign') await api.assignExperimentLeads(exp.id);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
              <FlaskConical className="h-5 w-5 text-emerald-300" />
              LSA Initial Email A/B/C Experiments
            </h2>
            <p className="text-xs text-zinc-400">
              Test initial email variants on unsent LSA leads while preserving follow-ups and sending limits.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={busyId === 'create'}
            className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            New A/B/C Experiment
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {loading && experiments.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-8 text-center text-xs text-zinc-400">
          Loading experiments...
        </div>
      ) : experiments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/60 p-10 text-center text-xs text-zinc-400">
          No experiments yet. Click <strong>New A/B/C Experiment</strong> to set up the LSA initial email test.
        </div>
      ) : (
        <div className="space-y-6">
          {experiments.map((exp) => (
            <div key={exp.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-zinc-100">{exp.name}</h3>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium uppercase ${
                      STATUS_BADGE[exp.status] || STATUS_BADGE.draft
                    }`}
                  >
                    {exp.status}
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Lead type: {exp.lead_type} · Scope: {exp.scope}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {exp.status === 'draft' && (
                    <button
                      type="button"
                      disabled={busyId === exp.id}
                      onClick={() => handleAction(exp, 'start')}
                      className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Start & Assign LSA Leads
                    </button>
                  )}
                  {exp.status === 'active' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === exp.id}
                        onClick={() => handleAction(exp, 'assign')}
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                      >
                        Assign New LSA Leads
                      </button>
                      <button
                        type="button"
                        disabled={busyId === exp.id}
                        onClick={() => handleAction(exp, 'pause')}
                        className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </button>
                      <button
                        type="button"
                        disabled={busyId === exp.id}
                        onClick={() => handleAction(exp, 'complete')}
                        className="flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Complete
                      </button>
                    </>
                  )}
                  {exp.status === 'paused' && (
                    <button
                      type="button"
                      disabled={busyId === exp.id}
                      onClick={() => handleAction(exp, 'resume')}
                      className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Resume
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {(exp.variants || []).map((v) => (
                  <div key={v.id} className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-100">
                        Variant {v.name} — {v.label}
                      </span>
                      <span className="text-[10px] text-zinc-500">{v.template_version}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded bg-zinc-900 p-2">
                        <div className="text-[10px] text-zinc-500">Assigned</div>
                        <div className="font-semibold text-zinc-100">{v.metrics?.assigned ?? 0}</div>
                      </div>
                      <div className="rounded bg-zinc-900 p-2">
                        <div className="text-[10px] text-zinc-500">Generated</div>
                        <div className="font-semibold text-zinc-100">{v.metrics?.generated ?? 0}</div>
                      </div>
                      <div className="rounded bg-zinc-900 p-2">
                        <div className="text-[10px] text-zinc-500">Sent</div>
                        <div className="font-semibold text-emerald-300">{v.metrics?.sent ?? 0}</div>
                      </div>
                      <div className="rounded bg-zinc-900 p-2">
                        <div className="text-[10px] text-zinc-500">Unique Replies</div>
                        <div className="font-semibold text-zinc-100">
                          {v.metrics?.unique_replies ?? 0}{' '}
                          <span className="text-[10px] text-zinc-400">
                            ({v.metrics?.reply_rate_pct ?? 0}%)
                          </span>
                        </div>
                      </div>
                    </div>

                    {v.subject_template && (
                      <div className="text-[11px] text-zinc-400">
                        <span className="font-medium text-zinc-300">Subject:</span> {v.subject_template}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleDrill(exp.id, v.id)}
                      className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                    >
                      {drill && drill.expId === exp.id && drill.variantId === v.id
                        ? 'Hide leads'
                        : 'View leads'}
                    </button>
                  </div>
                ))}
              </div>

              {drill && drill.expId === exp.id && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-4">
                  <div className="mb-2 text-xs font-semibold text-zinc-100">
                    Variant {exp.variants?.find((v) => v.id === drill.variantId)?.name} leads
                  </div>
                  {drill.loading ? (
                    <div className="text-xs text-zinc-400">Loading leads...</div>
                  ) : drill.leads.length === 0 ? (
                    <div className="text-xs text-zinc-400">No leads assigned to this variant.</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-[11px] uppercase text-zinc-500">
                          <tr>
                            <th className="py-1.5 pr-3">Company</th>
                            <th className="py-1.5 pr-3">Initial email</th>
                            <th className="py-1.5 pr-3">Sent</th>
                            <th className="py-1.5">Replied</th>
                          </tr>
                        </thead>
                        <tbody>
                          {drill.leads.map((lead) => (
                            <tr key={lead.lead_id} className="border-t border-zinc-800">
                              <td className="py-1.5 pr-3 text-zinc-200">{lead.company_name}</td>
                              <td className="py-1.5 pr-3 text-zinc-300">{lead.initial_status || 'Not generated'}</td>
                              <td className="py-1.5 pr-3 text-zinc-400">
                                {lead.sent_at ? new Date(lead.sent_at).toLocaleDateString() : '—'}
                              </td>
                              <td className="py-1.5 text-zinc-300">
                                {lead.reply_at ? (
                                  <span className="text-emerald-300">
                                    Yes · {new Date(lead.reply_at).toLocaleDateString()}
                                  </span>
                                ) : (
                                  'No'
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
