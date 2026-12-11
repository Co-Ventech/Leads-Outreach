import React, { useState } from 'react';
import { X } from 'lucide-react';

export function StagePromptModal({ company, targetStage, onCancel, onConfirm }) {
  const [pipNote, setPipNote] = useState(company?.pip_note || '');
  const [closedOutcome, setClosedOutcome] = useState(company?.closed_outcome || 'MEETING_BOOKED');

  const isPip =
    targetStage === 'PIP' || targetStage === 'PIP_MISSING' || targetStage === 'PIP_GENERAL';
  const pipStageLabel =
    targetStage === 'PIP_GENERAL'
      ? 'PIP · General Reach'
      : targetStage === 'PIP_MISSING'
        ? 'PIP · Missing Data'
        : 'PIP';

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isPip) {
      onConfirm({ pipeline_stage: targetStage, pip_note: pipNote });
    } else {
      onConfirm({ pipeline_stage: 'CLOSED', closed_outcome: closedOutcome });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-white/5 bg-slate-900 p-5 shadow-2xl space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            {isPip ? `Park "${company.company_name}" in ${pipStageLabel}` : `Close "${company.company_name}"`}
          </h3>
          <button type="button" onClick={onCancel} className="text-slate-400 hover:text-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {isPip ? (
          <label className="block space-y-1.5">
            <span className="text-slate-400">PIP Note (Required for nurture / future outreach)</span>
            <textarea
              required
              rows={3}
              value={pipNote}
              onChange={(e) => setPipNote(e.target.value)}
              placeholder="e.g., Revisit in Q2 after security budget refresh..."
              className="w-full rounded-lg border border-slate-700/60 bg-slate-900 p-2.5 text-slate-100"
            />
          </label>
        ) : (
          <label className="block space-y-1.5">
            <span className="text-slate-400">Closed Outcome</span>
            <select
              value={closedOutcome}
              onChange={(e) => setClosedOutcome(e.target.value)}
              className="w-full rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
            >
              <option value="MEETING_BOOKED">MEETING_BOOKED</option>
              <option value="CLOSED_MANUAL">CLOSED_MANUAL</option>
            </select>
          </label>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-700/60 px-3.5 py-1.5 text-slate-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            Confirm Move
          </button>
        </div>
      </form>
    </div>
  );
}

export function NewCompanyModal({ onClose, onCreated }) {
  const [form, setForm] = useState({
    company_name: '',
    website: '',
    sector: 'FinTech',
    location_raw: '',
    company_phone: '',
    tier: 'Tier 1',
    signal_or_why: '',
    angle: '',
  });
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onCreated(form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-2xl border border-white/5 bg-slate-900 p-6 shadow-2xl space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Add New Lead Account</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            required
            placeholder="Company Name *"
            value={form.company_name}
            onChange={(e) => setForm({ ...form, company_name: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
          <input
            placeholder="Website (e.g. https://acme.ae)"
            value={form.website}
            onChange={(e) => setForm({ ...form, website: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
          <input
            required
            placeholder="Sector *"
            value={form.sector}
            onChange={(e) => setForm({ ...form, sector: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
          <input
            placeholder="Location (e.g. Dubai, UAE)"
            value={form.location_raw}
            onChange={(e) => setForm({ ...form, location_raw: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
          <input
            placeholder="Company Switchboard Phone (No SMS)"
            value={form.company_phone}
            onChange={(e) => setForm({ ...form, company_phone: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
          <input
            placeholder="Tier (e.g. Tier 1)"
            value={form.tier}
            onChange={(e) => setForm({ ...form, tier: e.target.value })}
            className="rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
          />
        </div>
        <input
          placeholder="Signal / Why Now"
          value={form.signal_or_why}
          onChange={(e) => setForm({ ...form, signal_or_why: e.target.value })}
          className="w-full rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
        />
        <input
          placeholder="Outreach Angle"
          value={form.angle}
          onChange={(e) => setForm({ ...form, angle: e.target.value })}
          className="w-full rounded-lg border border-slate-700/60 bg-slate-900 px-3 py-2 text-slate-100"
        />

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700/60 px-3.5 py-1.5 text-slate-300">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            {saving ? 'Creating...' : 'Create Account'}
          </button>
        </div>
      </form>
    </div>
  );
}
