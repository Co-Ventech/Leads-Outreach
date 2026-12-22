const API_BASE = import.meta.env.VITE_API_URL || '';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

function getHeaders() {
  const token = localStorage.getItem('coventech_token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...getHeaders(),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && unauthorizedHandler) {
    unauthorizedHandler(data);
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function sessionRequest() {
  const res = await fetch(`${API_BASE}/api/auth/session`, { headers: getHeaders() });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return { ...data, authenticated: false, authRequired: true };
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  checkIntegrationsHealth: () => request('/api/health/integrations'),
  session: () => sessionRequest(),
  login: (username, password) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getSettings: () => request('/api/settings'),
  updateSettings: (payload) =>
    request('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Ingestion
  extractDocx: (text) =>
    request('/api/ingest/extract-docx', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  previewIngest: (rows, columnOverrides = {}, mode = 'PIPELINE') =>
    request('/api/ingest/preview', {
      method: 'POST',
      body: JSON.stringify({ rows, columnOverrides, mode }),
    }),
  evaluateIngest: (items) =>
    request('/api/ingest/evaluate', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  commitIngest: (payload) =>
    request('/api/ingest/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Companies & N-Personas
  listCompanies: (filters = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v && v !== 'ALL') params.set(k, v);
    });
    const qs = params.toString();
    return request(`/api/companies${qs ? `?${qs}` : ''}`);
  },
  getCompany: (id) => request(`/api/companies/${id}`),
  createCompany: (payload) =>
    request('/api/companies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCompany: (id, payload) =>
    request(`/api/companies/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteCompany: (id) =>
    request(`/api/companies/${id}`, {
      method: 'DELETE',
    }),
  retargetCompany: (id) =>
    request(`/api/companies/${id}/retarget`, {
      method: 'POST',
    }),
  addContact: (companyId, payload) =>
    request(`/api/companies/${companyId}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateContact: (contactId, payload) =>
    request(`/api/contacts/${contactId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Drafting & Dispatch
  generateSequence: (contactId, payload = {}) =>
    request(`/api/contacts/${contactId}/generate-sequence`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateChannel: (contactId, channel, payload = {}) =>
    request(`/api/contacts/${contactId}/generate-channel`, {
      method: 'POST',
      body: JSON.stringify({ ...payload, channel }),
    }),
  regenerateStep: (contactId, step, customPrompt) =>
    request(`/api/contacts/${contactId}/regenerate-step`, {
      method: 'POST',
      body: JSON.stringify({ step, custom_prompt: customPrompt }),
    }),
  updateMessage: (messageId, payload) =>
    request(`/api/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  approveEmail: (messageId) =>
    request(`/api/messages/${messageId}/approve-email`, {
      method: 'POST',
    }),
  resendEmail: (messageId) =>
    request(`/api/messages/${messageId}/resend-email`, {
      method: 'POST',
    }),
  sendAll: (companyId, messageIds) =>
    request(`/api/companies/${companyId}/send-all`, {
      method: 'POST',
      body: JSON.stringify({ message_ids: messageIds }),
    }),
  stageSendAll: (stage) =>
    request(`/api/stages/${encodeURIComponent(stage)}/send-all`, {
      method: 'POST',
    }),
  markSent: (messageId) =>
    request(`/api/messages/${messageId}/mark-sent`, {
      method: 'POST',
    }),

  // Notifications
  listNotifications: (unreadOnly = false) =>
    request(`/api/notifications${unreadOnly ? '?unread=true' : ''}`),
  markNotificationRead: (messageId) =>
    request(`/api/notifications/${messageId}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    request('/api/notifications/read-all', { method: 'POST' }),

  // LSA flat leads
  lsaLeads: (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v && v !== 'All')
    ).toString();
    return request(`/api/lsa/leads${qs ? `?${qs}` : ''}`);
  },
  prepareLsaToday: () => request('/api/lsa/prepare-today', { method: 'POST' }),
  nextLsaRun: () => request('/api/lsa/next-run'),
  approveLsaLive: () => request('/api/lsa/approve-live', { method: 'POST' }),
  pauseLsa: () => request('/api/lsa/pause', { method: 'POST' }),
  resumeLsa: () => request('/api/lsa/resume', { method: 'POST' }),
  listSenderAccounts: () => request('/api/sender-accounts'),
  updateSenderAccount: (id, payload) =>
    request(`/api/sender-accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  testSenderAccount: (id) =>
    request(`/api/sender-accounts/${id}/test`, { method: 'POST' }),

  // Slack reply notifications
  getSlackStatus: () => request('/api/slack/status'),
  getSlackChannels: () => request('/api/slack/channels'),
  updateSlackSettings: (payload) =>
    request('/api/slack/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  sendSlackTest: () => request('/api/slack/test', { method: 'POST' }),
  listExperiments: () => request('/api/experiments'),
  createExperiment: (payload = {}) =>
    request('/api/experiments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  startExperiment: (id) =>
    request(`/api/experiments/${id}/start`, { method: 'POST' }),
  pauseExperiment: (id) =>
    request(`/api/experiments/${id}/pause`, { method: 'POST' }),
  resumeExperiment: (id) =>
    request(`/api/experiments/${id}/resume`, { method: 'POST' }),
  completeExperiment: (id) =>
    request(`/api/experiments/${id}/complete`, { method: 'POST' }),
  assignExperimentLeads: (id) =>
    request(`/api/experiments/${id}/assign`, { method: 'POST' }),
  listExperimentLeads: (id, variantId) =>
    request(
      `/api/experiments/${id}/leads${variantId ? `?variant_id=${encodeURIComponent(variantId)}` : ''}`
    ),
};
