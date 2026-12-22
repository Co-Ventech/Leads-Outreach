import React, { useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './lib/api.js';
import { Logo } from './components/Logo.jsx';
import { HeaderBar } from './components/HeaderBar.jsx';
import { SidebarNav } from './components/SidebarNav.jsx';
import { CompanySlideOver } from './components/CompanySlideOver.jsx';
import { AllLeadsPage } from './components/AllLeadsPage.jsx';
import { CheckCircle2, AlertTriangle, Loader2, X } from 'lucide-react';
import { ImportWizardModal, SkippedDuplicatesList } from './components/ImportWizardModal.jsx';
import { SettingsPage } from './components/SettingsPage.jsx';
import { HealthPage } from './components/HealthPage.jsx';
import { ExperimentsPage } from './components/ExperimentsPage.jsx';
import { NotificationsModal } from './components/NotificationsModal.jsx';
import { NewCompanyModal, StagePromptModal } from './components/StagePromptModal.jsx';
import { LsaLeadsPage } from './components/LsaLeadsPage.jsx';
import { applyTheme, getInitialTheme } from './lib/theme.js';
import { exportCompaniesCsv, exportLsaLeadsCsv } from './lib/csv.js';

function LoginScreen({ onLogin, busy, error }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    await onLogin(username, password);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 px-4 text-slate-100">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/5 bg-slate-950 p-1">
            <Logo className="h-8 w-8" />
          </div>
          <div>
            <h1 className="text-base font-semibold">Co-Ventech Leads</h1>
            <p className="text-xs text-slate-400">Admin sign in required</p>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-slate-400">Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400">Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy ? 'Signing in...' : 'Sign In'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function App() {
  const [activeNav, setActiveNav] = useState(
    () => new URLSearchParams(window.location.search).get('nav') || 'lsa'
  );
  const [theme, setTheme] = useState(() => getInitialTheme());
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [auth, setAuth] = useState({
    loading: true,
    authenticated: false,
    authRequired: false,
  });
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [selectedCompanyId, setSelectedCompanyId] = useState(
    () => new URLSearchParams(window.location.search).get('company') || null
  );
  const [selectedContactId, setSelectedContactId] = useState(null);
  const [highlightedReplyId, setHighlightedReplyId] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [showNewCompany, setShowNewCompany] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [notificationsData, setNotificationsData] = useState({
    unread_count: 0,
    notifications: [],
  });
  const [bgImportJob, setBgImportJob] = useState(null);
  const [pendingStageMove, setPendingStageMove] = useState(null);

  const handleStartBackgroundImport = async ({
    completeItems = [],
    incompleteItems = [],
    fileName,
  }) => {
    const totalCount = completeItems.length + incompleteItems.length;
    setBgImportJob({
      status: 'running',
      fileName: fileName || 'tracker',
      mode: completeItems.length > 0 ? 'PIPELINE' : 'PIP',
      totalCount,
      progressLabel: `0 / ${totalCount} accounts`,
      result: null,
      error: '',
    });
    try {
      let insertedCount = 0;
      let skippedCount = 0;
      let draftsGenerated = 0;
      const inserted = [];
      const skipped = [];

      const runConcurrent = async (tasks, concurrency) => {
        let cursor = 0;
        const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
          while (cursor < tasks.length) {
            const idx = cursor++;
            await tasks[idx](idx);
          }
        });
        await Promise.all(workers);
      };

      // A transient network blip must not abort an otherwise-good batch import.
      const withRetry = async (fn, attempts = 3) => {
        let lastError;
        for (let attempt = 1; attempt <= attempts; attempt++) {
          try {
            return await fn();
          } catch (err) {
            lastError = err;
            if (attempt < attempts) {
              await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
            }
          }
        }
        throw lastError;
      };

      // 1. Complete leads -> NEW_LEADS (100 per batch, 3 parallel workers, no Gemini calls on import)
      if (completeItems.length > 0) {
        const leadChunk = 100;
        const leadBatches = [];
        for (let i = 0; i < completeItems.length; i += leadChunk) {
          leadBatches.push(completeItems.slice(i, i + leadChunk));
        }
        let leadsDone = 0;
        const completeTasks = leadBatches.map((batch) => async () => {
          const res = await withRetry(() => api.commitIngest({ items: batch, mode: 'PIPELINE' }));
          insertedCount += Number(res.inserted_count || 0);
          skippedCount += Number(res.skipped_count || 0);
          if (Array.isArray(res.inserted)) inserted.push(...res.inserted);
          if (Array.isArray(res.skipped)) skipped.push(...res.skipped);
          leadsDone++;
          setBgImportJob((prev) =>
            prev
              ? {
                  ...prev,
                  progressLabel: `New Leads batch ${leadsDone}/${leadBatches.length} (${Math.min(
                    leadsDone * leadChunk,
                    completeItems.length
                  )} / ${completeItems.length})`,
                }
              : prev
          );
        });
        await runConcurrent(completeTasks, 3);
        // A failed refresh should not mark a committed import as failed.
        await loadCompanies().catch(() => {});
      }

      // 2. Incomplete leads -> PIP_MISSING / PIP_GENERAL (100 per batch, 3 parallel workers)
      if (incompleteItems.length > 0) {
        const pipChunk = 100;
        const pipBatches = [];
        for (let i = 0; i < incompleteItems.length; i += pipChunk) {
          pipBatches.push(incompleteItems.slice(i, i + pipChunk));
        }
        let pipDone = 0;
        const pipTasks = pipBatches.map((batch) => async () => {
          const res = await withRetry(() => api.commitIngest({ items: batch, mode: 'PIP' }));
          insertedCount += Number(res.inserted_count || 0);
          skippedCount += Number(res.skipped_count || 0);
          if (Array.isArray(res.inserted)) inserted.push(...res.inserted);
          if (Array.isArray(res.skipped)) skipped.push(...res.skipped);
          pipDone++;
          setBgImportJob((prev) =>
            prev
              ? {
                  ...prev,
                  progressLabel: `PIP Leads batch ${pipDone}/${pipBatches.length} (${Math.min(
                    pipDone * pipChunk,
                    incompleteItems.length
                  )} / ${incompleteItems.length})`,
                }
              : prev
          );
        });
        await runConcurrent(pipTasks, 3);
      }

      await loadCompanies().catch(() => {});
      setBgImportJob({
        status: 'completed',
        fileName: fileName || 'tracker',
        mode: completeItems.length > 0 ? 'PIPELINE' : 'PIP',
        totalCount,
        result: {
          inserted_count: insertedCount,
          skipped_count: skippedCount,
          drafts_generated: draftsGenerated,
          inserted,
          skipped,
        },
        error: '',
      });
    } catch (err) {
      setBgImportJob({
        status: 'error',
        fileName: fileName || 'tracker',
        mode: completeItems.length > 0 ? 'PIPELINE' : 'PIP',
        totalCount,
        result: null,
        error: err.message || 'Lead generation failed',
      });
    }
  };

  const loadNotifications = async () => {
    try {
      const data = await api.listNotifications();
      setNotificationsData({
        unread_count: Number(data.unread_count || 0),
        notifications: data.notifications || [],
      });
    } catch {
      // Ignore transient polling errors
    }
  };

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const data = await api.listCompanies();
      setCompanies(data.companies || []);
    } catch (err) {
      console.error('Failed to load companies:', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuth({ loading: false, authenticated: false, authRequired: true });
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .session()
      .then((data) => {
        if (cancelled) return;
        setAuth({
          loading: false,
          authenticated: Boolean(data.authenticated),
          authRequired: Boolean(data.authRequired),
        });
      })
      .catch(() => {
        if (cancelled) return;
        setAuth({ loading: false, authenticated: true, authRequired: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth.loading || (auth.authRequired && !auth.authenticated)) return;
    loadCompanies();
  }, [auth.loading, auth.authRequired, auth.authenticated]);

  useEffect(() => {
    if (auth.loading || (auth.authRequired && !auth.authenticated)) return;
    loadNotifications();
    // Slack is the real-time channel; the in-app bell only needs a slow poll.
    // Skip polling while the tab is hidden to avoid burning D1 row reads.
    const timer = setInterval(() => {
      if (!document.hidden) loadNotifications();
    }, 60000);
    const onFocus = () => loadNotifications();
    const onVisibility = () => {
      if (!document.hidden) loadNotifications();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [auth.loading, auth.authRequired, auth.authenticated]);

  const handleLogin = async (username, password) => {
    setLoginBusy(true);
    setLoginError('');
    try {
      const data = await api.login(username, password);
      if (!data?.token) {
        throw new Error('Login did not return a session token');
      }
      localStorage.setItem('coventech_token', data.token);
      setAuth({ loading: false, authenticated: true, authRequired: true });
    } catch (err) {
      setLoginError(err.message || 'Login failed');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('coventech_token');
    setCompanies([]);
    setSelectedCompanyId(null);
    setAuth({ loading: false, authenticated: false, authRequired: true });
  };

  const handleNavigate = (item) => {
    setActiveNav(item);
  };

  const handleStageChange = async (company, targetStage, afterCallback = null) => {
    if (['PIP', 'PIP_MISSING', 'PIP_GENERAL', 'CLOSED'].includes(targetStage)) {
      setPendingStageMove({ company, targetStage, afterCallback });
      return;
    }
    await api.updateCompany(company.id, { pipeline_stage: targetStage });
    await loadCompanies();
    if (afterCallback) await afterCallback();
  };

  const handleConfirmStageMove = async (payload) => {
    if (!pendingStageMove) return;
    await api.updateCompany(pendingStageMove.company.id, payload);
    const cb = pendingStageMove.afterCallback;
    setPendingStageMove(null);
    await loadCompanies();
    if (cb) await cb();
  };

  const handleCreateCompany = async (form) => {
    const res = await api.createCompany(form);
    await loadCompanies();
    if (res.company?.id) {
      setSelectedCompanyId(res.company.id);
    }
  };

  if (auth.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 text-sm text-slate-400">
        Checking session...
      </div>
    );
  }

  if (auth.authRequired && !auth.authenticated) {
    return <LoginScreen onLogin={handleLogin} busy={loginBusy} error={loginError} />;
  }

  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <SidebarNav activeItem={activeNav} onNavigate={handleNavigate} />

      <div className="flex min-w-0 flex-1 flex-col">
        <HeaderBar
          companiesCount={companies.length}
          unreadNotifications={notificationsData.unread_count}
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          onOpenNotifications={() => {
            loadNotifications();
            setShowNotifications(true);
          }}
          onOpenImport={() => setShowImport(true)}
          onExport={async () => {
            if (activeNav === 'lsa') {
              try {
                const res = await api.lsaLeads({});
                exportLsaLeadsCsv(res.leads || []);
              } catch (err) {
                console.error('LSA export failed:', err.message);
              }
              return;
            }
            exportCompaniesCsv(companies);
          }}
          onOpenNewCompany={() => setShowNewCompany(true)}
          onLogout={auth.authRequired ? handleLogout : undefined}
        />

        {activeNav === 'settings' ? (
          <SettingsPage onBack={() => handleNavigate('lsa')} />
        ) : activeNav === 'lsa' ? (
          <LsaLeadsPage
            onOpenCompany={(companyId) => setSelectedCompanyId(companyId)}
            onCountsChanged={loadCompanies}
          />
        ) : activeNav === 'all' ? (
          <AllLeadsPage
            onOpenCompany={(companyId, contactId) => {
              setSelectedContactId(contactId || null);
              setSelectedCompanyId(companyId);
            }}
          />
        ) : activeNav === 'health' ? (
          <HealthPage onBack={() => handleNavigate('lsa')} />
        ) : activeNav === 'experiments' ? (
          <ExperimentsPage onBack={() => handleNavigate('lsa')} />
        ) : null}
      </div>

      {selectedCompanyId && (
        <CompanySlideOver
          companyId={selectedCompanyId}
          initialContactId={selectedContactId}
          highlightedReplyId={highlightedReplyId}
          onClose={() => {
            setSelectedCompanyId(null);
            setSelectedContactId(null);
            setHighlightedReplyId(null);
          }}
          onStageChange={handleStageChange}
          onCompanyUpdated={loadCompanies}
        />
      )}

      {showNotifications && (
        <NotificationsModal
          notifications={notificationsData.notifications}
          unreadCount={notificationsData.unread_count}
          onClose={() => setShowNotifications(false)}
          onMarkAllRead={async () => {
            await api.markAllNotificationsRead();
            await loadNotifications();
          }}
          onSelectNotification={async (item) => {
            if (!item.is_read) {
              await api.markNotificationRead(item.id).catch(() => {});
              loadNotifications();
            }
            setShowNotifications(false);
            setSelectedContactId(item.contact_id || null);
            setHighlightedReplyId(item.id);
            setSelectedCompanyId(item.company_id);
          }}
        />
      )}

      {showImport && (
        <ImportWizardModal
          onClose={() => setShowImport(false)}
          onImported={loadCompanies}
          onStartBackgroundImport={handleStartBackgroundImport}
        />
      )}

      {bgImportJob?.status === 'running' && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-lg border border-teal-500/40 bg-zinc-950 px-4 py-3 text-xs text-zinc-100 shadow-2xl">
          <Loader2 className="h-4 w-4 animate-spin text-teal-400" />
          <div>
            <div className="font-medium">Lead generation running in background</div>
            <div className="text-[11px] text-zinc-400">
              {bgImportJob.progressLabel || `Processing ${bgImportJob.totalCount} account(s)`} · {bgImportJob.fileName}
            </div>
          </div>
        </div>
      )}

      {(bgImportJob?.status === 'completed' || bgImportJob?.status === 'error') && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => setBgImportJob(null)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-zinc-700 bg-zinc-950 p-6 shadow-2xl space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {bgImportJob.status === 'completed' ? (
                  <CheckCircle2 className="h-6 w-6 shrink-0 text-teal-400" />
                ) : (
                  <AlertTriangle className="h-6 w-6 shrink-0 text-orange-400" />
                )}
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {bgImportJob.status === 'completed'
                      ? 'Stage 1: Lead Generation Complete'
                      : 'Lead Generation Failed'}
                  </h3>
                  <p className="text-[11px] text-zinc-400">Source: {bgImportJob.fileName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBgImportJob(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {bgImportJob.status === 'error' ? (
              <div className="rounded-md border border-orange-500/30 bg-orange-500/10 p-3 text-orange-200">
                {bgImportJob.error}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-md border border-teal-500/30 bg-teal-500/10 p-3.5 text-zinc-200">
                  Inserted <strong>{bgImportJob.result?.inserted_count || 0}</strong> company account(s)
                  {bgImportJob.result?.drafts_generated ? (
                    <>
                      {' '}and generated <strong>{bgImportJob.result.drafts_generated}</strong> multi-channel
                      draft(s)
                    </>
                  ) : null}
                  {bgImportJob.result?.skipped_count > 0 ? (
                    <>
                      , while skipping <strong>{bgImportJob.result.skipped_count}</strong> duplicate(s)
                    </>
                  ) : (
                    '.'
                  )}
                </div>

                <SkippedDuplicatesList skipped={bgImportJob.result?.skipped || []} />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setBgImportJob(null)}
                className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-medium text-zinc-950 hover:bg-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewCompany && (
        <NewCompanyModal
          onClose={() => setShowNewCompany(false)}
          onCreated={handleCreateCompany}
        />
      )}

      {pendingStageMove && (
        <StagePromptModal
          company={pendingStageMove.company}
          targetStage={pendingStageMove.targetStage}
          onCancel={() => setPendingStageMove(null)}
          onConfirm={handleConfirmStageMove}
        />
      )}
    </div>
  );
}
