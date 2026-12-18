'use strict';
const PAGE_SCRIPTS = {};

/* ===== admin-dashboard.js ===== */
PAGE_SCRIPTS["admin-dashboard.js"] = function (location, history) {
/* ==========================================================================
   FinIntel — Main Administrator Dashboard (vanilla JS)

   INTEGRATION STATUS
   No backend source files were supplied, so nothing below invents endpoint
   paths, request parameters, response fields, statistics or the token storage
   key. Every unknown value is `null` in CONFIG. Fill them from your FastAPI
   routes / Pydantic schemas (and from the Login Page script for the token key).

   - Until the access-critical values are set (token key, admin profile
     endpoint, role field, required role) the page shows a "configuration
     required" screen and keeps all administrative content hidden.
   - Each data section (KPIs, approvals, overview, activity, notifications)
     shows an explicit "pending integration" state until its own endpoint and
     field mapping are configured. Nothing is shown as real data until the
     backend returns it.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Navigation (single source of truth) ---------- */
  const NAV = {
    overview: 'admin-dashboard.html',
    approvals: 'analyst-approvals.html',
    management: 'analyst-management.html',
    invitations: 'analyst-invitations.html',
    auditLogs: 'audit-logs.html',
    settings: 'admin-settings.html',
    login: 'login.html'
  };

  /* ---------- Configuration ---------- */
  const CONFIG = {
    apiBaseUrl: 'http://127.0.0.1:8000',

    // Must match the Login Page's token management exactly.
    auth: {
      storage: 'sessionStorage',   // 'localStorage' | 'sessionStorage' — match login.html
      tokenKey: 'finintel_token',            // CONFIGURE: key under which login stores the access token
      scheme: 'Bearer'
    },

    // CONFIGURE each: { path: '/your/path', method: 'GET' }. null path = pending integration.
    endpoints: {
      adminProfile: { path: '/api/v1/auth/me', method: 'GET' },  // authenticated administrator's account (used for access verification)
      stats: { path: '/api/v1/admin/analysts/pending', method: 'GET' },  // platform statistics
      analystSummary: { path: '/api/v1/admin/analysts', method: 'GET' },  // analyst account aggregates
      pendingAnalysts: { path: '/api/v1/admin/analysts/pending', method: 'GET' },  // pending analyst requests
      activity:        { path: null, method: 'GET' },  // administrative audit activity
      notifications:   { path: null, method: 'GET' }   // optional: icon shows only if this returns data
    },

    // Fields of the adminProfile response (dotted paths, e.g. 'user.role').
    admin: {
      roleField: 'roles.0',           // CONFIGURE: response field holding the account role
      requiredRole: 'admin',        // CONFIGURE: exact role value meaning Main Administrator
      nameField: 'full_name'            // optional: used for the welcome message and avatar initials
    },

    // Each metric reads a number from one source response.
    // source: 'stats' | 'analystSummary'   path: dotted path to the number.
    metrics: {
      citizens:           { source: null, path: null },
      analysts: { source: 'analystSummary', path: 'length' },
      pendingApprovals: { source: 'stats', path: 'length' },
      activeAnalysts:     { source: null, path: null },
      cases:              { source: null, path: null },
      approvedAnalysts:   { source: null, path: null },
      pendingAnalysts: { source: 'stats', path: 'length' },
      rejectedAnalysts:   { source: null, path: null },
      inactiveAnalysts:   { source: null, path: null }
    },

    // List mappings. listPath: dotted path to the array in the response;
    // null means the response body itself is the array.
    lists: {
      pending: {
        listPath: null,
        maxRows: 5,
        fields: { name: 'full_name', email: 'email', registeredAt: 'created_at', approvalStatus: 'approval_status' }
      },
      activity: {
        listPath: null,
        maxItems: 8,
        fields: { description: null, actor: null, timestamp: null, reference: null }
      }
    },

    // Notification icon: shown only when the backend reports a count > 0.
    // Provide countPath (a number) or itemsPath (an array whose length is used).
    notifications: { countPath: null, itemsPath: null }
  };

  /* ---------- Helpers ---------- */
  const DASH = '—';
  const METRIC_SOURCES = ['stats', 'analystSummary'];
  const SOURCES = ['stats', 'analystSummary', 'pendingAnalysts', 'activity', 'notifications'];
  const KPI_KEYS = ['citizens', 'analysts', 'pendingApprovals', 'activeAnalysts', 'cases'];
  const OVERVIEW_KEYS = ['approvedAnalysts', 'pendingAnalysts', 'rejectedAnalysts', 'inactiveAnalysts'];

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const isReady = (ep) => !!(ep && ep.path && ep.method);
  const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
  const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

  function getPath(obj, path) {
    if (!path || obj == null) return undefined;
    return String(path).split('.').reduce((acc, key) => (acc != null ? acc[key] : undefined), obj);
  }

  function display(v) { return isBlank(v) ? DASH : String(v); }

  function humanize(v) {
    if (isBlank(v)) return DASH;
    const s = String(v).replace(/[_-]+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function fmtDate(v, withTime) {
    if (isBlank(v)) return DASH;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return DASH;
    try {
      return new Intl.DateTimeFormat(undefined, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
    } catch (e) { return d.toDateString(); }
  }

  function toNumber(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return null;
  }

  const numberFmt = (() => { try { return new Intl.NumberFormat(); } catch (e) { return { format: String }; } })();

  function initials(name) {
    if (isBlank(name)) return '';
    const parts = String(name).trim().split(/\s+/);
    return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
  }

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* ---------- Token management (must mirror the Login Page) ---------- */
  const Token = {
    store() {
      try { return CONFIG.auth.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
      catch (e) { return null; }
    },
    get() {
      const s = this.store();
      if (!s || !CONFIG.auth.tokenKey) return null;
      try { return s.getItem(CONFIG.auth.tokenKey); } catch (e) { return null; }
    },
    clear() {
      const s = this.store();
      if (!s || !CONFIG.auth.tokenKey) return;
      try { s.removeItem(CONFIG.auth.tokenKey); } catch (e) { /* ignore */ }
    }
  };

  function redirectToLogin() { location.replace(NAV.login); }

  /* ---------- API client ---------- */
  class ApiError extends Error {
    constructor(kind, status, detail) {
      super(kind);
      this.kind = kind;   // not-configured | unauthenticated | forbidden | not-found | validation | server | network | http
      this.status = status || 0;
      this.detail = detail || '';
    }
  }

  async function apiRequest(endpoint) {
    if (!isReady(endpoint)) throw new ApiError('not-configured');
    const token = Token.get();
    if (!token) throw new ApiError('unauthenticated', 401);

    let res;
    try {
      res = await fetch(CONFIG.apiBaseUrl + endpoint.path, {
        method: endpoint.method.toUpperCase(),
        headers: { Accept: 'application/json', Authorization: CONFIG.auth.scheme + ' ' + token }
      });
    } catch (e) { throw new ApiError('network'); }

    let data = null;
    if (res.status !== 204) { try { data = await res.json(); } catch (e) { data = null; } }
    if (res.ok) return data;

    const detail = data && typeof data.detail === 'string' ? data.detail : '';
    let kind = 'http';
    if (res.status === 401) kind = 'unauthenticated';
    else if (res.status === 403) kind = 'forbidden';
    else if (res.status === 404) kind = 'not-found';
    else if (res.status === 422) kind = 'validation';
    else if (res.status >= 500) kind = 'server';
    throw new ApiError(kind, res.status, detail);
  }

  function describeError(err, what) {
    switch (err && err.kind) {
      case 'network': return 'Unable to reach the FinIntel server. Check that the backend is running and try again.';
      case 'unauthenticated': return 'Your session is no longer valid. Please log in again.';
      case 'forbidden': return 'Your account is not permitted to view ' + (what || 'this data') + '.';
      case 'not-found': return 'The ' + (what || 'requested data') + ' could not be found.';
      case 'validation': return 'The server could not process the request for ' + (what || 'this data') + '.';
      case 'server': return 'The server ran into a problem loading ' + (what || 'this data') + '. Please try again shortly.';
      default: return 'Unable to load ' + (what || 'this data') + '. Please try again.';
    }
  }

  /* ---------- Page state ---------- */
  function showState(kind, title, message, opts) {
    opts = opts || {};
    const card = $('#pageState');
    card.hidden = false;
    card.classList.toggle('is-config', kind === 'config');
    setVerified(false);
    $('#stateSpinner').hidden = kind !== 'loading';
    $('#stateIcon').toggleAttribute('hidden', kind === 'loading');
    $('#stateTitle').textContent = title;
    $('#stateMessage').textContent = message;

    const list = $('#stateList');
    list.textContent = '';
    (opts.list || []).forEach((t) => list.appendChild(el('li', '', t)));
    list.hidden = !(opts.list && opts.list.length);

    const actions = $('#stateActions');
    actions.textContent = '';
    (opts.actions || []).forEach((a) => {
      const b = el('button', 'btn ' + (a.primary ? 'btn-primary' : 'btn-ghost'), a.label);
      b.type = 'button';
      b.addEventListener('click', a.onClick);
      actions.appendChild(b);
    });
  }

  // Controls whether any administrative content / navigation is visible.
  function setVerified(on) {
    $('#adminContent').hidden = !on;
    $('#sideNav').hidden = !on;
    $('#userMenuWrap').hidden = !on;
    if (on) $('#pageState').hidden = true;
    if (!on) { $('#notifIndicator').hidden = true; $('#welcomeText').hidden = true; }
  }

  /* ---------- Access verification ---------- */
  function configGaps() {
    const gaps = [];
    if (!CONFIG.auth.tokenKey) gaps.push('auth.tokenKey — the key your Login Page uses to store the token');
    if (!isReady(CONFIG.endpoints.adminProfile)) gaps.push('endpoints.adminProfile — path of the authenticated administrator profile endpoint');
    if (!CONFIG.admin.roleField) gaps.push('admin.roleField — response field holding the account role');
    if (!CONFIG.admin.requiredRole) gaps.push('admin.requiredRole — role value that means Main Administrator');
    return gaps;
  }

  function verifyAdmin(profile) {
    if (!profile || typeof profile !== 'object') return false;
    const role = getPath(profile, CONFIG.admin.roleField);
    return !isBlank(role) && sameText(role, CONFIG.admin.requiredRole);
  }

  /* ---------- Data store ---------- */
  const data = {};   // name -> { status: 'loading'|'ok'|'pending'|'error', payload, error }
  SOURCES.forEach((s) => { data[s] = { status: 'loading' }; });

  async function loadSource(name) {
    const ep = CONFIG.endpoints[name];
    if (!isReady(ep)) { data[name] = { status: 'pending' }; renderAll(); return; }
    data[name] = { status: 'loading' };
    try {
      data[name] = { status: 'ok', payload: await apiRequest(ep) };
    } catch (err) {
      if (err.kind === 'unauthenticated') { Token.clear(); redirectToLogin(); return; }
      data[name] = { status: 'error', error: err };
    }
    renderAll();
  }

  function reloadSources(names) {
    names.forEach((n) => { if (isReady(CONFIG.endpoints[n])) data[n] = { status: 'loading' }; });
    renderAll();
    return Promise.all(names.map(loadSource));
  }

  /* ---------- Rendering: shared bits ---------- */
  function setBanner(node, type, text, onRetry) {
    node.textContent = '';
    if (!type) { node.hidden = true; return; }
    node.dataset.type = type;
    node.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', type === 'error' ? '#i-alert' : '#i-info');
    icon.appendChild(use);
    node.appendChild(icon);
    node.appendChild(el('span', 'banner-text', text));
    if (onRetry) {
      const b = el('button', 'btn btn-secondary btn-sm', 'Retry');
      b.type = 'button';
      b.addEventListener('click', onRetry);
      node.appendChild(b);
    }
    node.hidden = false;
  }

  function setSectionState(id, opts) {
    const node = document.getElementById(id);
    node.textContent = '';
    if (!opts) return;
    if (opts.kind === 'loading') {
      for (let i = 0; i < 3; i++) node.appendChild(el('div', 'skeleton-line'));
      node.setAttribute('aria-busy', 'true');
      return;
    }
    node.setAttribute('aria-busy', 'false');
    const box = el('div', 'state-msg');
    box.dataset.kind = opts.kind;
    box.appendChild(el('p', '', opts.message));
    if (opts.retry) {
      const b = el('button', 'btn btn-secondary btn-sm', 'Retry');
      b.type = 'button';
      b.addEventListener('click', opts.retry);
      box.appendChild(b);
    }
    node.appendChild(box);
  }

  function listConfigured(cfg) { return Object.keys(cfg.fields).some((k) => !!cfg.fields[k]); }

  function extractList(payload, listPath) {
    const list = listPath ? getPath(payload, listPath) : payload;
    return Array.isArray(list) ? list : null;
  }

  function statusTone(v) {
    if (isBlank(v)) return null;
    const s = String(v).toLowerCase();
    if (s === 'approved' || s === 'active') return 'success';
    if (s === 'pending') return 'warn';
    if (s === 'rejected' || s === 'denied' || s === 'inactive' || s === 'deactivated' || s === 'suspended') return 'danger';
    return null;
  }

  /* ---------- Rendering: metrics ---------- */
  function metricResult(key) {
    const m = CONFIG.metrics[key];
    if (!m.source || !m.path || METRIC_SOURCES.indexOf(m.source) < 0) return { state: 'pending' };
    const s = data[m.source];
    if (s.status === 'loading') return { state: 'loading' };
    if (s.status === 'pending') return { state: 'pending' };
    if (s.status === 'error') return { state: 'error', error: s.error };
    const n = toNumber(getPath(s.payload, m.path));
    return n === null ? { state: 'empty' } : { state: 'ok', value: n };
  }

  function renderMetric(key) {
    const r = metricResult(key);
    $$('[data-metric="' + key + '"]').forEach((node) => {
      node.dataset.state = r.state;
      node.textContent = '';
      if (r.state === 'loading') {
        node.appendChild(el('span', 'sr-only', 'Loading'));
        node.setAttribute('aria-busy', 'true');
        return;
      }
      node.setAttribute('aria-busy', 'false');
      node.textContent = r.state === 'ok' ? numberFmt.format(r.value) : DASH;
      if (r.state !== 'ok') node.setAttribute('aria-label', 'Unavailable');
      else node.removeAttribute('aria-label');
    });
    return r;
  }

  function renderMetricGroup(keys, bannerId, retrySources, label) {
    const results = keys.map(renderMetric);
    const banner = document.getElementById(bannerId);
    const err = results.find((r) => r.state === 'error');
    if (err) {
      setBanner(banner, 'error', describeError(err.error, label), () => reloadSources(retrySources));
    } else if (results.some((r) => r.state === 'pending')) {
      setBanner(banner, 'info', label.charAt(0).toUpperCase() + label.slice(1) + ' pending backend integration. Figures show — until the endpoints and field mappings are configured in script.js (admin-dashboard.js section).');
    } else {
      setBanner(banner, null);
    }
  }

  /* ---------- Rendering: approvals ---------- */
  function addCell(row, label, child) {
    const td = el('td');
    td.setAttribute('role', 'cell');
    td.dataset.label = label;
    if (typeof child === 'string') td.textContent = child; else td.appendChild(child);
    row.appendChild(td);
    return td;
  }

  function renderApprovals() {
    const s = data.pendingAnalysts;
    const cfg = CONFIG.lists.pending;
    const wrap = $('#approvalsTableWrap');
    const body = $('#approvalsBody');
    const foot = $('#approvalsFoot');
    wrap.hidden = true; foot.hidden = true; body.textContent = '';

    if (s.status === 'loading') return setSectionState('approvalsState', { kind: 'loading' });
    if (s.status === 'pending' || !listConfigured(cfg)) {
      return setSectionState('approvalsState', { kind: 'pending', message: 'Pending analyst requests are pending backend integration. No requests are shown.' });
    }
    if (s.status === 'error') {
      return setSectionState('approvalsState', { kind: 'error', message: describeError(s.error, 'analyst requests'), retry: () => reloadSources(['pendingAnalysts']) });
    }
    const list = extractList(s.payload, cfg.listPath);
    if (!list) {
      return setSectionState('approvalsState', { kind: 'error', message: 'The server returned an unexpected response for analyst requests.', retry: () => reloadSources(['pendingAnalysts']) });
    }
    if (!list.length) {
      return setSectionState('approvalsState', { kind: 'empty', message: 'No pending analyst approval requests.' });
    }

    setSectionState('approvalsState', null);
    const f = cfg.fields;
    list.slice(0, cfg.maxRows).forEach((item) => {
      const name = getPath(item, f.name);
      const status = getPath(item, f.approvalStatus);
      const row = el('tr');
      row.setAttribute('role', 'row');
      addCell(row, 'Analyst Name', display(name)).classList.add('cell-strong');
      addCell(row, 'Email Address', display(getPath(item, f.email)));
      addCell(row, 'Registration Date', fmtDate(getPath(item, f.registeredAt), false));

      const badge = el('span', 'badge', humanize(status));
      const tone = statusTone(status);
      if (tone) badge.dataset.tone = tone;
      addCell(row, 'Approval Status', badge);

      const link = el('a', 'btn btn-secondary btn-sm', 'Review Request');
      link.href = NAV.approvals;
      if (!isBlank(name)) link.appendChild(el('span', 'sr-only', ' for ' + name));
      addCell(row, 'Action', link);
      body.appendChild(row);
    });
    wrap.hidden = false;
    if (list.length > cfg.maxRows) {
      foot.textContent = 'Showing ' + cfg.maxRows + ' of ' + list.length + ' requests.';
      foot.hidden = false;
    }
  }

  /* ---------- Rendering: activity ---------- */
  function renderActivity() {
    const s = data.activity;
    const cfg = CONFIG.lists.activity;
    const ol = $('#activityList');
    ol.hidden = true; ol.textContent = '';

    if (s.status === 'loading') return setSectionState('activityState', { kind: 'loading' });
    if (s.status === 'pending' || !listConfigured(cfg)) {
      return setSectionState('activityState', { kind: 'pending', message: 'Administrative activity is pending backend integration. No events are shown.' });
    }
    if (s.status === 'error') {
      return setSectionState('activityState', { kind: 'error', message: describeError(s.error, 'administrative activity'), retry: () => reloadSources(['activity']) });
    }
    const list = extractList(s.payload, cfg.listPath);
    if (!list) {
      return setSectionState('activityState', { kind: 'error', message: 'The server returned an unexpected response for administrative activity.', retry: () => reloadSources(['activity']) });
    }
    if (!list.length) {
      return setSectionState('activityState', { kind: 'empty', message: 'No administrative activity has been recorded yet.' });
    }

    setSectionState('activityState', null);
    const f = cfg.fields;
    list.slice(0, cfg.maxItems).forEach((item) => {
      const li = el('li');
      li.appendChild(el('p', 'act-desc', display(getPath(item, f.description))));
      const meta = el('div', 'act-meta');
      const actor = getPath(item, f.actor);
      const when = getPath(item, f.timestamp);
      const ref = getPath(item, f.reference);
      if (!isBlank(actor)) meta.appendChild(el('span', '', 'By ' + actor));
      if (!isBlank(when)) meta.appendChild(el('span', '', fmtDate(when, true)));
      if (!isBlank(ref)) meta.appendChild(el('span', 'act-ref', String(ref)));
      if (meta.childNodes.length) li.appendChild(meta);
      ol.appendChild(li);
    });
    ol.hidden = false;
  }

  /* ---------- Rendering: notifications ---------- */
  function renderNotifications() {
    const s = data.notifications;
    const node = $('#notifIndicator');
    node.hidden = true;
    if (s.status !== 'ok') return;
    const cfg = CONFIG.notifications;
    let count = cfg.countPath ? toNumber(getPath(s.payload, cfg.countPath)) : null;
    if (count === null && cfg.itemsPath) {
      const items = getPath(s.payload, cfg.itemsPath);
      if (Array.isArray(items)) count = items.length;
    }
    if (count === null || count <= 0) return;
    $('#notifCount').textContent = count > 99 ? '99+' : String(count);
    node.setAttribute('aria-label', count + (count === 1 ? ' notification' : ' notifications'));
    node.hidden = false;
  }

  function renderAll() {
    if ($('#adminContent').hidden) return;   // never render before verification
    renderMetricGroup(KPI_KEYS, 'kpiBanner', ['stats', 'analystSummary'], 'platform statistics');
    renderMetricGroup(OVERVIEW_KEYS, 'overviewBanner', ['analystSummary', 'stats'], 'analyst account totals');
    renderApprovals();
    renderActivity();
    renderNotifications();
  }

  function clearRenderedData() {
    $('#approvalsBody').textContent = '';
    $('#activityList').textContent = '';
    $$('[data-metric]').forEach((n) => { n.textContent = ''; });
    $('#adminName').textContent = '';
    $('#welcomeText').textContent = '';
    $('#avatarInitials').textContent = '';
    SOURCES.forEach((s) => { data[s] = { status: 'loading' }; });
  }

  /* ---------- Load administrator ---------- */
  function applyAdminIdentity(profile) {
    const name = getPath(profile, CONFIG.admin.nameField);
    const hasName = !isBlank(name);
    const nameEl = $('#adminName');
    nameEl.textContent = hasName ? String(name) : '';
    nameEl.hidden = !hasName;
    const ini = initials(name);
    $('#avatarInitials').textContent = ini;
    $('#avatarInitials').hidden = !ini;
    $('.avatar-icon').style.display = ini ? 'none' : '';
    const welcome = $('#welcomeText');
    welcome.textContent = hasName ? 'Welcome, ' + name : 'Welcome';
    welcome.hidden = false;
  }

  async function loadAdmin() {
    showState('loading', 'Verifying administrator access…', 'Please wait while we confirm your account.');
    try {
      const profile = await apiRequest(CONFIG.endpoints.adminProfile);
      if (!verifyAdmin(profile)) {
        clearRenderedData();
        showState('forbidden', 'Administrator access only',
          'This dashboard is exclusively for the Main Administrator. Your account does not have administrator access.',
          { actions: [{ label: 'Log out', primary: true, onClick: performLogout }] });
        return;
      }
      applyAdminIdentity(profile);
      setVerified(true);
      SOURCES.forEach((s) => { data[s] = { status: isReady(CONFIG.endpoints[s]) ? 'loading' : 'pending' }; });
      renderAll();
      SOURCES.forEach(loadSource);
    } catch (err) {
      handleAdminError(err);
    }
  }

  function handleAdminError(err) {
    if (err.kind === 'unauthenticated') { Token.clear(); redirectToLogin(); return; }
    clearRenderedData();
    if (err.kind === 'forbidden') {
      showState('forbidden', 'Access denied', 'The server did not allow this account to open the administrator dashboard.',
        { actions: [{ label: 'Log out', primary: true, onClick: performLogout }] });
      return;
    }
    const titles = { 'not-found': 'Account not found', network: 'Connection problem', server: 'Server error', validation: 'Unexpected response' };
    showState('error', titles[err.kind] || 'Unable to verify your account', describeError(err, 'your account'),
      { actions: [{ label: 'Try again', primary: true, onClick: loadAdmin }] });
  }

  /* ---------- Shell: nav links, drawer, user menu ---------- */
  function wireNavLinks() {
    $$('[data-nav]').forEach((a) => {
      const dest = NAV[a.dataset.nav];
      if (dest) a.setAttribute('href', dest);
    });
  }

  let drawerReturnFocus = null;
  function openDrawer() {
    drawerReturnFocus = document.activeElement;
    document.body.classList.add('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'true');
    $('#mainWrap').inert = true;
    $('#drawerClose').focus();
  }
  function closeDrawer(returnFocus) {
    if (!document.body.classList.contains('drawer-open')) return;
    document.body.classList.remove('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    $('#mainWrap').inert = false;
    if (returnFocus !== false) { const t = drawerReturnFocus || $('#menuBtn'); if (t && t.focus) t.focus(); }
  }
  function closeUserMenu(returnFocus) {
    const menu = $('#userMenu');
    if (menu.hidden) return;
    menu.hidden = true;
    $('#userBtn').setAttribute('aria-expanded', 'false');
    if (returnFocus) $('#userBtn').focus();
  }

  function wireShell() {
    $('#menuBtn').addEventListener('click', openDrawer);
    $('#drawerClose').addEventListener('click', () => closeDrawer());
    $('#scrim').addEventListener('click', () => closeDrawer());
    $$('#sidebar a').forEach((a) => a.addEventListener('click', () => closeDrawer(false)));
    window.matchMedia('(min-width: 1025px)').addEventListener('change', (e) => { if (e.matches) closeDrawer(false); });

    const userBtn = $('#userBtn');
    userBtn.addEventListener('click', () => {
      const menu = $('#userMenu');
      const open = menu.hidden;
      menu.hidden = !open;
      userBtn.setAttribute('aria-expanded', String(open));
      if (open) { const first = menu.querySelector('a, button'); if (first) first.focus(); }
    });
    $$('#userMenu a').forEach((a) => a.addEventListener('click', () => closeUserMenu(false)));
    document.addEventListener('click', (e) => { if (!$('#userMenuWrap').contains(e.target)) closeUserMenu(false); });
    $('#userMenuWrap').addEventListener('focusout', (e) => {
      if (e.relatedTarget && !$('#userMenuWrap').contains(e.relatedTarget)) closeUserMenu(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#userMenu').hidden) closeUserMenu(true); else closeDrawer();
    });
  }

  /* ---------- Logout (no logout API is assumed) ---------- */
  function openLogoutDialog() {
    closeUserMenu(false);
    closeDrawer(false);
    const dlg = $('#logoutDialog');
    if (typeof dlg.showModal === 'function') { dlg.showModal(); $('#logoutCancel').focus(); }
    else if (window.confirm('Log out of FinIntel?')) performLogout();
  }

  function performLogout() {
    Token.clear();                 // same token store as the Login Page
    clearRenderedData();
    showState('loading', 'Signing you out…', 'Redirecting to the login page.');
    redirectToLogin();
  }

  function wireLogout() {
    $$('[data-action="logout"]').forEach((b) => b.addEventListener('click', openLogoutDialog));
    const dlg = $('#logoutDialog');
    $('#logoutCancel').addEventListener('click', () => dlg.close());
    $('#logoutConfirm').addEventListener('click', performLogout);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

    // Back/forward cache: never show protected content once the token is gone.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && !configGaps().length && !Token.get()) { clearRenderedData(); setVerified(false); redirectToLogin(); }
    });
    // Token removed in another tab.
    window.addEventListener('storage', (e) => {
      if (CONFIG.auth.tokenKey && e.key === CONFIG.auth.tokenKey && !e.newValue) { clearRenderedData(); setVerified(false); redirectToLogin(); }
    });
  }

  /* ---------- Boot ---------- */
  function boot() {
    wireNavLinks();
    wireShell();
    wireLogout();

    const gaps = configGaps();
    if (gaps.length) {
      showState('config', 'Backend configuration required',
        'This page cannot verify the administrator account yet. Set these values in the CONFIG object at the top of script.js (admin-dashboard.js section) (no values were guessed):',
        { list: gaps });
      return;
    }
    if (!Token.get()) { redirectToLogin(); return; }
    loadAdmin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

};

/* ===== admin-settings.js ===== */
PAGE_SCRIPTS["admin-settings.js"] = function (location, history) {
(function () {
  'use strict';

  /* =====================================================================
     CONFIGURATION — verify every value against the FastAPI routes and
     schemas. Anything left as null is UNCONFIGURED: its section shows a
     "pending integration" or read-only state, and no request is sent.
     Nothing here is guessed: no endpoint, field or setting is assumed.
     ===================================================================== */
  var CONFIG = {
    API_BASE: 'http://127.0.0.1:8000',

    // Copy these exactly from your login page JavaScript.
    AUTH: {
      tokenKey: 'finintel_token',            // REQUIRED. Exact storage key the login page uses.
      storage: 'sessionStorage',   // 'localStorage' or 'sessionStorage' — match the login page.
      loginPage: 'login.html'            // REQUIRED. Actual login filename.
    },

    // Set a path only for routes that really exist. GET unless a method is listed.
    ENDPOINTS: {
      profile:        { path: null },                    // GET: current administrator's profile
      profileUpdate:  { method: null, path: null },      // e.g. method 'PATCH' / 'PUT' — only if the backend supports it
      passwordChange: { method: null, path: null },      // only if the backend supports it
      session:        { path: null },                    // GET: session information, if any
      platform:       { path: null }                     // GET: administrator-only platform information, if any
    },

    // Dotted paths into the profile response (e.g. 'full_name' or 'user.email'). Unset rows are not shown.
    PROFILE_DISPLAY: { name: null, email: null, role: null, status: null },

    // Editable profile fields — add ONLY fields the update schema accepts, for example:
    //   { label: 'Full Name', requestField: 'full_name', path: 'full_name', type: 'text', required: true, maxLength: null }
    // Role, privilege, permission and status fields are refused by this page and can never be edited here.
    PROFILE_EDIT: [],

    // Password-change request body fields. confirmField: set only if the backend expects a confirmation field.
    // minLength / policyText: set only to match the backend's real policy; otherwise nothing is claimed.
    PASSWORD: { currentField: null, newField: null, confirmField: null, minLength: null, policyText: null },

    // Dotted paths into the session response. Unset rows are not shown.
    SESSION_DISPLAY: { expiresAt: null, lastLogin: null },

    // Platform information to show (read-only), e.g. { label: 'Environment', path: 'environment' }.
    // type: 'text' (default) or 'list' (array of strings). Secrets and credentials are always refused.
    PLATFORM_DISPLAY: []
  };

  /* ===================================================================== */

  var $ = function (id) { return document.getElementById(id); };
  var state = { authOk: false, profile: null, editable: [], saving: false, changingPw: false, confirmFocus: null, debounce: null };

  function storageObj() { return CONFIG.AUTH.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
  function getToken() { try { return storageObj().getItem(CONFIG.AUTH.tokenKey); } catch (e) { return null; } }
  function clearSessionAndRedirect() {
    try { if (CONFIG.AUTH.tokenKey) storageObj().removeItem(CONFIG.AUTH.tokenKey); } catch (e) { /* ignore */ }
    if (CONFIG.AUTH.loginPage) location.replace(CONFIG.AUTH.loginPage);
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }
  function getPath(obj, path) {
    if (!path) return undefined;
    return String(path).split('.').reduce(function (o, k) { return o !== null && o !== undefined ? o[k] : undefined; }, obj);
  }
  function fmtDate(v) {
    if (isBlank(v)) return null;
    var s = String(v), d = new Date(s);
    if (isNaN(d.getTime())) return s;
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return s + ' (timezone not stated by backend)';
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZoneName: 'short' });
  }
  function toast(msg, type) {
    var t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    $('toastRegion').appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }
  function setMsg(id, kind, text, retry) {
    var el = $(id);
    el.innerHTML = '';
    if (!text) return;
    var p = document.createElement('p');
    p.className = kind === 'ok' ? 'inline-ok' : (kind === 'error' ? 'form-error' : 'inline-note');
    if (kind === 'error') p.setAttribute('role', 'alert');
    p.textContent = text;
    el.appendChild(p);
    if (retry) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'btn btn-secondary btn-sm'; b.textContent = 'Try again'; b.style.marginTop = '10px';
      b.addEventListener('click', retry);
      el.appendChild(b);
    }
  }
  function dl(rows) {
    return rows.map(function (r) {
      var body = r[1] !== null && r[1] !== undefined ? esc(r[1]) : '<span class="muted">Not provided</span>';
      return '<dt>' + esc(r[0]) + '</dt><dd>' + body + '</dd>';
    }).join('');
  }

  /* ---------- API ---------- */
  function ApiError(status, message) { this.status = status; this.message = message; }
  function errorMessage(body, status) {
    if (body && body.detail) {
      if (typeof body.detail === 'string') return body.detail;
      if (Array.isArray(body.detail)) return body.detail.map(function (d) { return d && d.msg ? d.msg : 'Invalid value'; }).join('; ');
    }
    if (body && typeof body.message === 'string') return body.message;
    if (status === 404) return 'The endpoint was not found (404). Check the path in CONFIG.';
    if (status === 422) return 'The server rejected the submitted values (422).';
    if (status >= 500) return 'The server encountered an error (HTTP ' + status + '). Try again later.';
    return 'The server returned an error (HTTP ' + status + ').';
  }
  function api(method, path, body) {
    var token = getToken();
    if (!token) { clearSessionAndRedirect(); return Promise.reject(new ApiError(401, 'Session missing.')); }
    var opts = { method: method, headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(CONFIG.API_BASE + path, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
        if (res.status === 401) { clearSessionAndRedirect(); throw new ApiError(401, 'Your session has expired.'); }
        if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
        state.authOk = true;
        return data;
      });
    }, function () {
      throw new ApiError(0, 'Unable to reach the server at ' + CONFIG.API_BASE + '. Check that the backend is running.');
    });
  }
  function showDenied() {
    $('dataArea').hidden = true; $('deniedPanel').hidden = false;
    $('confirmModal').hidden = true; document.body.style.overflow = '';
    clearPasswordFields();
    $('deniedPanel').focus();
  }
  function handleErr(err, msgId, retry) {
    if (err.status === 401) return;
    if (err.status === 403) { showDenied(); return; }
    setMsg(msgId, 'error', err.message, retry);
  }

  /* ---------- A. profile ---------- */
  var BLOCKED_EDIT = /role|privilege|permission|admin|superuser|status|active/i;

  function renderProfile() {
    var D = CONFIG.PROFILE_DISPLAY, p = state.profile, rows = [];
    [['Full name', D.name], ['Email address', D.email], ['Account role', D.role], ['Account status', D.status]].forEach(function (r) {
      if (!r[1]) return;
      var v = getPath(p, r[1]);
      rows.push([r[0], isBlank(v) || typeof v === 'object' ? null : (typeof v === 'boolean' ? (v ? 'Active' : 'Inactive') : String(v))]);
    });
    var html = '';
    if (rows.length) html += '<dl class="detail-list">' + dl(rows) + '</dl>';
    else html += '<p class="inline-note">Profile display fields are not configured. Set PROFILE_DISPLAY in script.js (admin-settings.js section).</p>';

    var upd = CONFIG.ENDPOINTS.profileUpdate;
    var canEdit = !!(upd.method && upd.path);
    var refused = CONFIG.PROFILE_EDIT.filter(function (f) { return BLOCKED_EDIT.test(f.requestField || ''); });
    state.editable = CONFIG.PROFILE_EDIT.filter(function (f) { return f.requestField && f.path && !BLOCKED_EDIT.test(f.requestField); });

    $('profileContent').innerHTML = html;
    if (!canEdit) {
      $('profileContent').insertAdjacentHTML('beforeend', '<p class="hint">Profile editing is not available: no update endpoint is configured for this backend, so these details are read-only.</p>');
    } else if (!state.editable.length) {
      $('profileContent').insertAdjacentHTML('beforeend', '<p class="inline-note">An update endpoint is configured but no editable fields are. Add them to PROFILE_EDIT.</p>');
    } else {
      renderProfileForm();
    }
    if (refused.length) $('profileContent').insertAdjacentHTML('beforeend', '<p class="inline-note">Fields touching role, privileges or status were ignored: this page never changes them.</p>');
  }

  function renderProfileForm() {
    var form = document.createElement('form');
    form.className = 'settings-form'; form.id = 'profileForm'; form.noValidate = true;
    form.innerHTML = state.editable.map(function (f, i) {
      var v = getPath(state.profile, f.path);
      return '<div class="field"><label for="pf' + i + '">' + esc(f.label || f.requestField) + (f.required ? ' (required)' : '') + '</label>' +
        '<input id="pf' + i + '" type="' + (f.type === 'email' ? 'email' : 'text') + '" data-i="' + i + '" value="' + esc(isBlank(v) ? '' : v) + '" autocomplete="off"' + (f.maxLength ? ' maxlength="' + esc(f.maxLength) + '"' : '') + ' aria-describedby="pf' + i + 'e">' +
        '<p class="field-error" id="pf' + i + 'e" role="alert"></p></div>';
    }).join('') +
      '<p class="form-error" id="profileError" role="alert" hidden></p>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit" id="profileSave">Save Changes</button>' +
      '<button class="btn btn-secondary" type="button" id="profileReset">Reset</button></div>';
    $('profileContent').appendChild(form);
    form.addEventListener('submit', saveProfile);
    $('profileReset').addEventListener('click', function () {
      state.editable.forEach(function (f, i) { var v = getPath(state.profile, f.path); $('pf' + i).value = isBlank(v) ? '' : v; $('pf' + i).removeAttribute('aria-invalid'); $('pf' + i + 'e').textContent = ''; });
      $('profileError').hidden = true;
    });
  }

  function saveProfile(e) {
    e.preventDefault();
    if (state.saving) return;
    var body = {}, bad = null;
    $('profileError').hidden = true;
    state.editable.forEach(function (f, i) {
      var inp = $('pf' + i), v = inp.value.trim(), err = '';
      if (f.required && !v) err = 'This field is required.';
      else if (f.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) err = 'Enter a valid email address.';
      $('pf' + i + 'e').textContent = err;
      if (err) { inp.setAttribute('aria-invalid', 'true'); if (!bad) bad = inp; } else inp.removeAttribute('aria-invalid');
      body[f.requestField] = v;
    });
    if (bad) { bad.focus(); return; }
    state.saving = true; $('profileSave').disabled = true; $('profileSave').textContent = 'Saving…';
    var u = CONFIG.ENDPOINTS.profileUpdate;
    api(u.method, u.path, body).then(function () {
      toast('Profile updated.', 'success');
      return loadProfile(true);
    }).catch(function (err) {
      if (err.status === 401) return;
      if (err.status === 403) { showDenied(); return; }
      var pe = $('profileError');
      if (pe) { pe.textContent = err.message; pe.hidden = false; }
    }).then(function () {
      state.saving = false;
      var b = $('profileSave'); if (b) { b.disabled = false; b.textContent = 'Save Changes'; }
    });
  }

  function loadProfile(quiet) {
    var ep = CONFIG.ENDPOINTS.profile;
    if (!ep.path) { setMsg('profileMessage', 'pending', 'Pending integration: no profile endpoint is configured, so no profile information is shown.'); return Promise.resolve(); }
    if (!quiet) $('profileLoading').hidden = false;
    setMsg('profileMessage', '', '');
    return api('GET', ep.path).then(function (body) {
      state.profile = body; renderProfile(); renderSession();
    }).catch(function (err) { handleErr(err, 'profileMessage', function () { loadProfile(); }); })
      .then(function () { $('profileLoading').hidden = true; });
  }

  /* ---------- B. password ---------- */
  function passwordConfigured() {
    var P = CONFIG.PASSWORD, e = CONFIG.ENDPOINTS.passwordChange;
    return !!(e.method && e.path && P.currentField && P.newField);
  }
  function clearPasswordFields() {
    ['currentPassword', 'newPassword', 'confirmPassword'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
  }
  function fieldErr(inputId, errId, msg) {
    $(errId).textContent = msg || '';
    if (msg) $(inputId).setAttribute('aria-invalid', 'true'); else $(inputId).removeAttribute('aria-invalid');
    return !!msg;
  }
  function setupPassword() {
    if (!passwordConfigured()) {
      setMsg('passwordMessage', 'pending', 'Password change is not available: no password-change endpoint is configured for this backend. Change your password through an authorised server-side process.');
      return;
    }
    $('passwordForm').hidden = false;
    if (CONFIG.PASSWORD.policyText) { $('passwordPolicy').textContent = CONFIG.PASSWORD.policyText; $('passwordPolicy').hidden = false; }
    $('passwordForm').addEventListener('submit', function (e) {
      e.preventDefault();
      if (state.changingPw) return;
      var cur = $('currentPassword').value, nw = $('newPassword').value, cf = $('confirmPassword').value, P = CONFIG.PASSWORD;
      $('passwordError').hidden = true;
      var firstBad = null;
      var chk = function (inputId, errId, msg) { if (fieldErr(inputId, errId, msg) && !firstBad) firstBad = $(inputId); };
      chk('currentPassword', 'currentPasswordError', cur ? '' : 'Enter your current password.');
      chk('newPassword', 'newPasswordError', !nw ? 'Enter a new password.' : (P.minLength && nw.length < P.minLength ? 'The new password must be at least ' + P.minLength + ' characters.' : ''));
      chk('confirmPassword', 'confirmPasswordError', !cf ? 'Confirm the new password.' : (nw !== cf ? 'The passwords do not match.' : ''));
      if (firstBad) { firstBad.focus(); return; }
      state.confirmFocus = $('passwordBtn');
      $('confirmError').hidden = true;
      $('confirmModal').hidden = false; document.body.style.overflow = 'hidden';
      $('confirmCancel').focus();
    });
    ['currentPassword', 'newPassword', 'confirmPassword'].forEach(function (id) {
      $(id).addEventListener('input', function () { fieldErr(id, id + 'Error', ''); });
    });
  }
  function closeConfirm() {
    $('confirmModal').hidden = true; document.body.style.overflow = '';
    if (state.confirmFocus && document.contains(state.confirmFocus)) state.confirmFocus.focus();
  }
  function submitPassword() {
    if (state.changingPw) return;
    var P = CONFIG.PASSWORD, e = CONFIG.ENDPOINTS.passwordChange, body = {};
    body[P.currentField] = $('currentPassword').value;
    body[P.newField] = $('newPassword').value;
    if (P.confirmField) body[P.confirmField] = $('confirmPassword').value;
    state.changingPw = true;
    $('confirmOk').disabled = true; $('confirmCancel').disabled = true; $('confirmOk').textContent = 'Changing…';
    $('passwordBtn').disabled = true;
    api(e.method, e.path, body).then(function (resp) {
      clearPasswordFields();
      closeConfirm();
      var m = resp && typeof resp === 'object' && typeof resp.message === 'string' ? resp.message : 'The server confirmed the password change.';
      setMsg('passwordMessage', 'ok', m);
      toast('Password changed.', 'success');
    }).catch(function (err) {
      if (err.status === 401) return;
      if (err.status === 403) { showDenied(); return; }
      closeConfirm();
      $('passwordError').textContent = err.message; $('passwordError').hidden = false;
    }).then(function () {
      state.changingPw = false;
      $('confirmOk').disabled = false; $('confirmCancel').disabled = false; $('confirmOk').textContent = 'Change Password';
      $('passwordBtn').disabled = false;
    });
  }

  /* ---------- C. session ---------- */
  var sessionData = null;
  function renderSession() {
    var rows = [], S = CONFIG.SESSION_DISPLAY;
    if (state.authOk) rows.push(['Login status', 'Signed in — your token was accepted by the backend']);
    if (sessionData) {
      if (S.expiresAt) rows.push(['Session expiry', fmtDate(getPath(sessionData, S.expiresAt))]);
      if (S.lastLogin) rows.push(['Last login', fmtDate(getPath(sessionData, S.lastLogin))]);
    }
    $('sessionList').innerHTML = dl(rows);
    $('sessionList').hidden = !rows.length;
  }
  function loadSession() {
    var ep = CONFIG.ENDPOINTS.session;
    if (!ep.path) {
      setMsg('sessionMessage', 'pending', 'Session expiry and last login time are not shown: no session endpoint is configured.');
      return Promise.resolve();
    }
    return api('GET', ep.path).then(function (b) { sessionData = b; renderSession(); })
      .catch(function (err) { handleErr(err, 'sessionMessage', loadSession); });
  }

  /* ---------- D. platform ---------- */
  var PLATFORM_BLOCK = /secret|passw|api[_-]?key|private[_-]?key|token|credential|database|(^|[._])db([._]|$)|dsn|connection|jwt|hash|smtp|env[_-]?var/i;
  function loadPlatform() {
    var ep = CONFIG.ENDPOINTS.platform;
    if (!ep.path) { setMsg('platformMessage', 'pending', 'Pending integration: no platform information endpoint is configured, so nothing is shown here.'); return Promise.resolve(); }
    var items = CONFIG.PLATFORM_DISPLAY.filter(function (i) { return i && i.label && i.path && !PLATFORM_BLOCK.test(i.label + ' ' + i.path); });
    if (!items.length) { setMsg('platformMessage', 'pending', 'An endpoint is configured but PLATFORM_DISPLAY is empty. Add the fields to show. Secrets and credentials are always refused.'); return Promise.resolve(); }
    $('platformLoading').hidden = false; setMsg('platformMessage', '', '');
    return api('GET', ep.path).then(function (body) {
      $('platformList').innerHTML = items.map(function (i) {
        var v = getPath(body, i.path), out;
        if (i.type === 'list' && Array.isArray(v)) {
          var vals = v.filter(function (x) { return typeof x === 'string' || typeof x === 'number'; });
          out = vals.length ? '<ul class="feature-list">' + vals.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '<span class="muted">Not provided</span>';
        } else if (isBlank(v) || typeof v === 'object') out = '<span class="muted">Not provided</span>';
        else out = esc(typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v);
        return '<dt>' + esc(i.label) + '</dt><dd>' + out + '</dd>';
      }).join('');
    }).catch(function (err) { handleErr(err, 'platformMessage', loadPlatform); })
      .then(function () { $('platformLoading').hidden = true; });
  }

  /* ---------- navigation and init ---------- */
  function logout() {
    clearPasswordFields();
    clearSessionAndRedirect();
  }
  function setSidebar(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('sidebarOverlay').hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', String(open));
    if (open) $('sidebar').querySelector('a, button').focus(); else $('menuBtn').focus();
  }
  function trapFocus(e) {
    if ($('confirmModal').hidden || e.key !== 'Tab') return;
    var els = $('confirmModal').querySelectorAll('button:not([disabled])');
    if (!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function init() {
    var guardedLogout = function () {
      if (!CONFIG.AUTH.loginPage || !CONFIG.AUTH.tokenKey) { toast('Logout needs AUTH.tokenKey and AUTH.loginPage in CONFIG.', 'error'); return; }
      logout();
    };
    $('logoutBtn').addEventListener('click', guardedLogout);
    $('sessionLogoutBtn').addEventListener('click', guardedLogout);
    $('menuBtn').addEventListener('click', function () { setSidebar(true); });
    $('sidebarOverlay').addEventListener('click', function () { setSidebar(false); });

    var missing = [];
    if (!CONFIG.AUTH.tokenKey) missing.push('AUTH.tokenKey — exact token storage key used by the login page');
    if (!CONFIG.AUTH.loginPage) missing.push('AUTH.loginPage — actual login page filename');
    if (missing.length) {
      $('integrationList').innerHTML = missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
      $('integrationPanel').hidden = false; $('dataArea').hidden = true;
      return;
    }
    if (!getToken()) { clearSessionAndRedirect(); return; }

    setupPassword();
    $('confirmCancel').addEventListener('click', function () { if (!state.changingPw) closeConfirm(); });
    $('confirmOk').addEventListener('click', submitPassword);
    $('confirmModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.changingPw) closeConfirm(); });
    window.addEventListener('pagehide', clearPasswordFields);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !state.changingPw) {
        if (!$('confirmModal').hidden) closeConfirm();
        else if ($('sidebar').classList.contains('is-open')) setSidebar(false);
      }
      trapFocus(e);
    });

    renderSession();
    loadProfile();
    loadSession();
    loadPlatform();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

};

/* ===== analyst-approvals.js ===== */
PAGE_SCRIPTS["analyst-approvals.js"] = function (location, history) {
(function () {
  'use strict';

  /* =====================================================================
     CONFIGURATION — verify every value against your backend and login page.
     Values left as null are UNCONFIGURED. The page will not call the API
     until the required ones are set, and will list what is missing.
     ===================================================================== */
  var CONFIG = {
    API_BASE: 'http://127.0.0.1:8000',

    // Copy these exactly from your login page JavaScript.
    AUTH: {
      tokenKey: 'finintel_token',            // REQUIRED. Exact storage key the login page uses.
      storage: 'sessionStorage',   // 'localStorage' or 'sessionStorage' — match the login page.
      loginPage: 'login.html'            // REQUIRED. Actual login filename, e.g. 'your-login-file.html'.
    },

    // Candidate endpoints from earlier testing. Confirm against your route definitions.
    ENDPOINTS: {
      list: '/api/v1/admin/analysts',
      pending: '/api/v1/admin/analysts/pending',
      approve: '/api/v1/admin/analysts/{user_id}/approve',
      reject: '/api/v1/admin/analysts/{user_id}/reject'
    },
    METHODS: { approve: 'PATCH', reject: 'PATCH' },

    // Response shape. '' means the response body is itself an array;
    // otherwise the name of the property that holds the array.
    RESPONSE: { listKey: '', pendingListKey: '' },

    // Field names in each analyst object, from your Pydantic schema.
    FIELDS: {
      id: "id",                  // REQUIRED. The user identifier used in /{user_id}/ URLs.
      name: "full_name",                // REQUIRED. Full name field.
      email: "email",               // REQUIRED. Email field.
      registeredAt: "created_at",        // Registration date field (shows "Not provided" if null).
      approvalStatus: 'approval_status',
      accountActive: "is_active"        // Account activation field, boolean or string (shows "Not provided" if null).
    },

    // REQUIRED. The exact approval_status values the backend uses.
    STATUS_VALUES: { pending: 'pending', approved: 'approved', rejected: 'rejected' },

    // Set only if the reject schema has a reason field; null means no reason is collected or sent.
    REJECT_REASON_FIELD: null
  };

  /* ===================================================================== */

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], pendingCount: null, selected: null, busy: false, action: null, loading: false, lastFocus: null, confirmFocus: null };

  function storageObj() {
    return CONFIG.AUTH.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage;
  }
  function getToken() {
    try { return storageObj().getItem(CONFIG.AUTH.tokenKey); } catch (e) { return null; }
  }
  function clearSessionAndRedirect() {
    try { if (CONFIG.AUTH.tokenKey) storageObj().removeItem(CONFIG.AUTH.tokenKey); } catch (e) { /* ignore */ }
    if (CONFIG.AUTH.loginPage) location.replace(CONFIG.AUTH.loginPage);
  }

  function missingConfig() {
    var m = [];
    if (!CONFIG.AUTH.tokenKey) m.push('AUTH.tokenKey — exact token storage key used by the login page');
    if (!CONFIG.AUTH.loginPage) m.push('AUTH.loginPage — actual login page filename');
    ['id', 'name', 'email'].forEach(function (k) {
      if (!CONFIG.FIELDS[k]) m.push('FIELDS.' + k + ' — field name from the analyst response schema');
    });
    ['pending', 'approved', 'rejected'].forEach(function (k) {
      if (!CONFIG.STATUS_VALUES[k]) m.push('STATUS_VALUES.' + k + ' — exact ' + CONFIG.FIELDS.approvalStatus + ' value');
    });
    return m;
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }
  function val(item, key) { return key ? item[key] : undefined; }
  function display(v) { return isBlank(v) ? null : String(v); }
  function fmtDate(v) {
    if (isBlank(v)) return null;
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  function fmtActive(v) {
    if (isBlank(v)) return null;
    if (v === true) return 'Active';
    if (v === false) return 'Inactive';
    return String(v);
  }
  function humanize(k) {
    var s = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function statusKind(status) {
    var s = CONFIG.STATUS_VALUES;
    if (status === s.pending) return 'pending';
    if (status === s.approved) return 'approved';
    if (status === s.rejected) return 'rejected';
    return 'other';
  }
  function statusBadge(status) {
    if (isBlank(status)) return '<span class="badge">Not provided</span>';
    var k = statusKind(status);
    return '<span class="badge badge-' + k + '">' + esc(humanize(String(status))) + '</span>';
  }
  function toast(msg, type) {
    var t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    $('toastRegion').appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }

  /* ---------- API ---------- */
  function ApiError(status, message) { this.status = status; this.message = message; }

  function errorMessage(body, status) {
    if (body && body.detail) {
      if (typeof body.detail === 'string') return body.detail;
      if (Array.isArray(body.detail)) {
        return body.detail.map(function (d) { return d && d.msg ? d.msg : JSON.stringify(d); }).join('; ');
      }
    }
    if (body && body.message) return String(body.message);
    return 'The server returned an error (HTTP ' + status + ').';
  }

  function api(path, method, body) {
    var token = getToken();
    if (!token) { clearSessionAndRedirect(); return Promise.reject(new ApiError(401, 'Session missing.')); }
    var opts = { method: method || 'GET', headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(CONFIG.API_BASE + path, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
        if (res.status === 401) { clearSessionAndRedirect(); throw new ApiError(401, 'Your session has expired.'); }
        if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
        return data;
      });
    }, function () {
      throw new ApiError(0, 'Unable to reach the server at ' + CONFIG.API_BASE + '. Check that the backend is running.');
    });
  }

  function extractList(body, key) {
    if (Array.isArray(body)) return body;
    if (key && body && Array.isArray(body[key])) return body[key];
    throw new ApiError(0, 'Unexpected response format. Set RESPONSE.listKey in CONFIG to match the backend.');
  }

  /* ---------- loading and rendering ---------- */
  function showOnly(which) {
    ['loadingState', 'emptyState', 'errorState', 'tableWrap'].forEach(function (id) { $(id).hidden = id !== which; });
  }

  function setStat(valId, noteId, value, note) {
    var el = $(valId);
    if (value === null) {
      el.textContent = 'Unavailable';
      el.classList.add('is-unavailable');
      $(noteId).textContent = note || '';
    } else {
      el.textContent = String(value);
      el.classList.remove('is-unavailable');
      $(noteId).textContent = '';
    }
  }

  function renderStats(listOk, pendingNote) {
    var f = CONFIG.FIELDS, s = CONFIG.STATUS_VALUES;
    if (listOk) {
      var count = function (v) { return state.items.filter(function (i) { return i[f.approvalStatus] === v; }).length; };
      setStat('statApproved', 'noteApproved', count(s.approved));
      setStat('statRejected', 'noteRejected', count(s.rejected));
      setStat('statTotal', 'noteTotal', state.items.length);
    } else {
      ['Approved', 'Rejected', 'Total'].forEach(function (n) { setStat('stat' + n, 'note' + n, null, 'Analyst list could not be loaded.'); });
    }
    setStat('statPending', 'notePending', state.pendingCount, pendingNote);
  }

  function filtered() {
    var q = $('searchInput').value.trim().toLowerCase();
    var st = $('statusFilter').value;
    var f = CONFIG.FIELDS;
    return state.items.filter(function (i) {
      if (st && i[f.approvalStatus] !== st) return false;
      if (!q) return true;
      return String(i[f.name] || '').toLowerCase().indexOf(q) > -1 || String(i[f.email] || '').toLowerCase().indexOf(q) > -1;
    });
  }

  function renderTable() {
    var f = CONFIG.FIELDS;
    var rows = filtered();
    $('statusRegion').textContent = '';
    if (!state.items.length) {
      $('emptyText').textContent = 'No analyst requests have been returned by the backend.';
      showOnly('emptyState'); return;
    }
    if (!rows.length) {
      $('emptyText').textContent = 'No analysts match your search or filter.';
      showOnly('emptyState'); return;
    }
    var nd = '<span class="muted">Not provided</span>';
    $('tableBody').innerHTML = rows.map(function (i, idx) {
      var reg = fmtDate(val(i, f.registeredAt)), act = fmtActive(val(i, f.accountActive));
      return '<tr>' +
        '<td class="cell-name" data-label="Analyst Name">' + (display(i[f.name]) ? esc(i[f.name]) : nd) + '</td>' +
        '<td data-label="Email Address">' + (display(i[f.email]) ? esc(i[f.email]) : nd) + '</td>' +
        '<td data-label="Registration Date">' + (reg ? esc(reg) : nd) + '</td>' +
        '<td data-label="Approval Status">' + statusBadge(i[f.approvalStatus]) + '</td>' +
        '<td data-label="Account Status">' + (act ? esc(act) : nd) + '</td>' +
        '<td class="cell-action" data-label="Action"><button class="btn btn-secondary btn-sm" type="button" data-id="' + esc(i[f.id]) + '" aria-label="View details for ' + esc(i[f.name] || i[f.email] || 'analyst') + '">View Details</button></td>' +
        '</tr>';
    }).join('');
    showOnly('tableWrap');
    $('statusRegion').textContent = 'Showing ' + rows.length + ' of ' + state.items.length + ' analysts.';
  }

  function load() {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    $('refreshBtn').disabled = true;
    showOnly('loadingState');
    var E = CONFIG.ENDPOINTS, R = CONFIG.RESPONSE;
    return Promise.allSettled([api(E.list), api(E.pending)]).then(function (res) {
      var l = res[0], p = res[1];
      var denied = [l, p].some(function (r) { return r.status === 'rejected' && r.reason && r.reason.status === 403; });
      if (denied) { showDenied(); return; }
      $('deniedPanel').hidden = true;
      $('dataArea').hidden = false;

      state.pendingCount = null;
      var pendingNote = '';
      if (p.status === 'fulfilled') {
        try { state.pendingCount = extractList(p.value, R.pendingListKey).length; }
        catch (e) { pendingNote = e.message; }
      } else { pendingNote = p.reason.message; }

      if (l.status === 'fulfilled') {
        try {
          state.items = extractList(l.value, R.listKey);
          renderStats(true, pendingNote);
          renderTable();
          if (state.selected) refreshSelected();
        } catch (e) {
          state.items = []; renderStats(false, pendingNote); showError(e.message);
        }
      } else {
        state.items = [];
        renderStats(false, pendingNote);
        showError(l.reason.message);
      }
    }).then(function () {
      state.loading = false; $('refreshBtn').disabled = false;
    });
  }

  function showError(msg) {
    $('errorText').textContent = msg;
    showOnly('errorState');
  }
  function showDenied() {
    $('dataArea').hidden = true;
    $('deniedPanel').hidden = false;
    closeModal($('detailModal'));
    $('deniedPanel').focus && $('deniedPanel').setAttribute('tabindex', '-1');
    $('deniedPanel').focus();
  }

  /* ---------- modals ---------- */
  function openModal(el, returnTo) {
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    var first = el.querySelector('button:not([disabled]), textarea, input, select');
    if (first) first.focus();
    return returnTo;
  }
  function closeModal(el) {
    if (el.hidden) return;
    el.hidden = true;
    if ($('detailModal').hidden && $('confirmModal').hidden) document.body.style.overflow = '';
  }
  function topModal() {
    if (!$('confirmModal').hidden) return $('confirmModal');
    if (!$('detailModal').hidden) return $('detailModal');
    return null;
  }

  function findById(id) {
    var key = CONFIG.FIELDS.id;
    for (var i = 0; i < state.items.length; i++) if (String(state.items[i][key]) === String(id)) return state.items[i];
    return null;
  }

  function renderDetail() {
    var i = state.selected, f = CONFIG.FIELDS;
    if (!i) return;
    var used = {};
    [f.id, f.name, f.email, f.registeredAt, f.approvalStatus, f.accountActive].forEach(function (k) { if (k) used[k] = true; });
    var rows = [
      ['Full name', display(i[f.name])],
      ['Email address', display(i[f.email])],
      ['Registration date', fmtDate(val(i, f.registeredAt))],
      ['Approval status', null, statusBadge(i[f.approvalStatus])],
      ['Account activation status', fmtActive(val(i, f.accountActive))]
    ];
    Object.keys(i).forEach(function (k) {
      if (used[k] || /pass|hash|token|secret/i.test(k)) return;
      var v = i[k];
      if (v !== null && typeof v === 'object') return;
      rows.push([humanize(k), isBlank(v) ? null : (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))]);
    });
    $('detailList').innerHTML = rows.map(function (r) {
      var body = r[2] ? r[2] : (r[1] !== null ? esc(r[1]) : '<span class="muted">Not provided</span>');
      return '<dt>' + esc(r[0]) + '</dt><dd>' + body + '</dd>';
    }).join('');

    var pending = statusKind(i[f.approvalStatus]) === 'pending';
    $('detailActions').hidden = !pending;
    var hint = $('detailHint');
    hint.hidden = pending;
    hint.textContent = pending ? '' : 'This request has already been processed. No further action is available.';
    $('approveBtn').disabled = state.busy;
    $('rejectBtn').disabled = state.busy;
  }

  function refreshSelected() {
    var fresh = findById(state.selected[CONFIG.FIELDS.id]);
    if (fresh) { state.selected = fresh; renderDetail(); }
  }

  function openDetail(id, trigger) {
    var item = findById(id);
    if (!item) return;
    state.selected = item;
    state.lastFocus = trigger;
    renderDetail();
    openModal($('detailModal'));
  }
  function closeDetail() {
    closeModal($('detailModal'));
    state.selected = null;
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }

  function openConfirm(action) {
    state.action = action;
    state.confirmFocus = document.activeElement;
    var name = display(state.selected[CONFIG.FIELDS.name]) || display(state.selected[CONFIG.FIELDS.email]) || 'this analyst';
    var approve = action === 'approve';
    $('confirmTitle').textContent = approve ? 'Approve this analyst?' : 'Reject this analyst?';
    $('confirmText').textContent = approve
      ? 'Approving ' + name + ' grants access to the FinIntel investigation workspace based on the analyst role.'
      : 'Rejecting ' + name + ' denies their registration request. They will not receive access to the investigation workspace.';
    var ok = $('confirmOk');
    ok.textContent = approve ? 'Approve Analyst' : 'Reject Analyst';
    ok.className = 'btn ' + (approve ? 'btn-primary' : 'btn-danger');
    $('reasonField').hidden = approve || !CONFIG.REJECT_REASON_FIELD;
    $('reasonInput').value = '';
    $('confirmError').hidden = true;
    openModal($('confirmModal'));
  }
  function closeConfirm() {
    closeModal($('confirmModal'));
    if (state.confirmFocus && document.contains(state.confirmFocus)) state.confirmFocus.focus();
  }

  function submitAction() {
    if (state.busy || !state.selected) return;
    var action = state.action, i = state.selected, f = CONFIG.FIELDS;
    var body;
    if (action === 'reject' && CONFIG.REJECT_REASON_FIELD) {
      var reason = $('reasonInput').value.trim();
      if (!reason) {
        $('confirmError').textContent = 'Enter a reason for rejection.';
        $('confirmError').hidden = false; $('reasonInput').focus(); return;
      }
      body = {}; body[CONFIG.REJECT_REASON_FIELD] = reason;
    }
    var path = CONFIG.ENDPOINTS[action].replace('{user_id}', encodeURIComponent(i[f.id]));
    state.busy = true;
    $('confirmError').hidden = true;
    $('confirmOk').disabled = true; $('confirmCancel').disabled = true;
    $('approveBtn').disabled = true; $('rejectBtn').disabled = true;
    var label = $('confirmOk').textContent;
    $('confirmOk').textContent = 'Processing…';

    api(path, CONFIG.METHODS[action], body).then(function (resp) {
      var name = display(i[f.name]) || 'Analyst';
      toast(name + (action === 'approve' ? ' was approved.' : ' was rejected.'), 'success');
      if (resp && typeof resp === 'object' && !Array.isArray(resp) && f.approvalStatus in resp) {
        state.selected[f.approvalStatus] = resp[f.approvalStatus];
        renderDetail();
      }
      closeConfirm();
      state.busy = false;
      return load();
    }).catch(function (err) {
      state.busy = false;
      if (err.status === 403) { showDenied(); closeConfirm(); return; }
      if (err.status === 401) return;
      $('confirmError').textContent = err.message;
      $('confirmError').hidden = false;
    }).then(function () {
      state.busy = false;
      $('confirmOk').disabled = false; $('confirmCancel').disabled = false;
      $('confirmOk').textContent = label;
      if (state.selected) renderDetail();
    });
  }

  /* ---------- sidebar ---------- */
  function setSidebar(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('sidebarOverlay').hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', String(open));
    if (open) $('sidebar').querySelector('a, button').focus(); else $('menuBtn').focus();
  }

  /* ---------- init ---------- */
  function trapFocus(e) {
    var m = topModal();
    if (!m || e.key !== 'Tab') return;
    var els = m.querySelectorAll('button:not([disabled]), textarea, input, select, [href]');
    if (!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function init() {
    $('logoutBtn').addEventListener('click', function () {
      if (!CONFIG.AUTH.loginPage || !CONFIG.AUTH.tokenKey) { toast('Logout needs AUTH.tokenKey and AUTH.loginPage in CONFIG.', 'error'); return; }
      clearSessionAndRedirect();
    });
    $('menuBtn').addEventListener('click', function () { setSidebar(true); });
    $('sidebarOverlay').addEventListener('click', function () { setSidebar(false); });

    var missing = missingConfig();
    if (missing.length) {
      $('integrationList').innerHTML = missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
      $('integrationPanel').hidden = false;
      $('dataArea').hidden = true;
      return;
    }
    if (!getToken()) { clearSessionAndRedirect(); return; }

    var s = $('statusFilter');
    [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']].forEach(function (p) {
      var o = document.createElement('option');
      o.value = CONFIG.STATUS_VALUES[p[0]]; o.textContent = p[1]; s.appendChild(o);
    });

    $('searchInput').addEventListener('input', renderTable);
    s.addEventListener('change', renderTable);
    $('refreshBtn').addEventListener('click', load);
    $('retryBtn').addEventListener('click', load);
    $('tableBody').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-id]');
      if (b) openDetail(b.getAttribute('data-id'), b);
    });
    $('detailClose').addEventListener('click', closeDetail);
    $('approveBtn').addEventListener('click', function () { if (!state.busy) openConfirm('approve'); });
    $('rejectBtn').addEventListener('click', function () { if (!state.busy) openConfirm('reject'); });
    $('confirmCancel').addEventListener('click', function () { if (!state.busy) closeConfirm(); });
    $('confirmOk').addEventListener('click', submitAction);
    $('detailModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.busy) closeDetail(); });
    $('confirmModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.busy) closeConfirm(); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.busy) return;
        if (!$('confirmModal').hidden) closeConfirm();
        else if (!$('detailModal').hidden) closeDetail();
        else if ($('sidebar').classList.contains('is-open')) setSidebar(false);
      }
      trapFocus(e);
    });

    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

};

/* ===== analyst-dashboard.js ===== */
PAGE_SCRIPTS["analyst-dashboard.js"] = function (location, history) {
"use strict";

/* Endpoints and response fields are mapped to the existing FastAPI routes. */
const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: "finintel_token",
  endpoints: {
    me: "/api/v1/auth/me",
    summary: "/api/v1/analyst/analytics",
    cases: "/api/v1/analyst/cases/mine?size=5"
  }
};

const auth = {
  get: () => sessionStorage.getItem(CONFIG.tokenKey) || localStorage.getItem(CONFIG.tokenKey),
  clear() {
    sessionStorage.removeItem(CONFIG.tokenKey);
    localStorage.removeItem(CONFIG.tokenKey);
  }
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const isCount = value => Number.isInteger(value) && value >= 0;

function toLogin() {
  auth.clear();
  sessionStorage.removeItem("finintel_role");
  localStorage.removeItem("finintel_role");
  $("#content").hidden = true;
  location.replace("login.html");
}

async function api(path) {
  const token = auth.get();
  if (!token) {
    toLogin();
    throw new Error("Your session has ended. Please sign in again.");
  }

  let response;
  try {
    response = await fetch(CONFIG.baseUrl + path, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store"
    });
  } catch {
    throw new Error("Cannot reach the FinIntel backend at " + CONFIG.baseUrl + ". Check that FastAPI is running.");
  }

  if (response.status === 401) {
    toLogin();
    throw new Error("Your session has expired. Please sign in again.");
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.detail === "string" ? payload.detail : null;
    const messages = {
      403: "Access denied. An approved, active analyst account is required.",
      404: "The dashboard API route was not found: " + path,
      422: "The dashboard request was rejected: " + (detail || "invalid request"),
      500: "The backend could not load dashboard data: " + (detail || "server error"),
      503: "The backend or PostgreSQL database is unavailable: " + (detail || "service unavailable")
    };
    throw new Error(messages[response.status] || detail || `Dashboard request failed (${response.status}).`);
  }
  return payload;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function formatDate(value, withTime = false) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, withTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" });
}

function banner(message, isError = false) {
  const node = $("#banner");
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("error", Boolean(isError));
}

function state(selector, message, isError = false) {
  const node = $(selector);
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("error", Boolean(isError));
}

function renderSummary(data) {
  const values = {
    total: data.assigned_cases,
    pending: data.assigned_pending_review,
    investigating: data.assigned_under_investigation,
    highRisk: data.assigned_flagged_cases,
    resolved: data.assigned_resolved
  };
  $$('[data-kpi]').forEach(node => {
    const value = values[node.dataset.kpi];
    node.textContent = isCount(value) ? value.toLocaleString() : "—";
  });
}

function renderCases(response) {
  const items = Array.isArray(response?.items) ? response.items : null;
  if (!items) throw new Error("The cases API returned an unexpected response format.");

  const rows = items.map(item => {
    const row = el("tr");
    const add = (label, child) => {
      const cell = el("td");
      cell.dataset.label = label;
      cell.append(child);
      row.append(cell);
    };
    const reference = item.case_reference || item.report_reference || "—";
    const indicators = Array.isArray(item.indicators) && item.indicators.length
      ? item.indicators.map(value => String(value).replaceAll("_", " ")).join(", ")
      : "No indicator recorded";

    add("Case Reference", el("strong", reference));
    add("Fraud Category", el("span", item.category || "—"));
    add("Reported Date", el("span", formatDate(item.submitted_at)));
    add("Risk Indicator", el("span", indicators, "risk"));
    add("Investigation Status", el("span", String(item.status || "—").replaceAll("_", " "), "status"));
    add("Priority", el("span", item.priority || "—"));

    if (item.case_id) {
      const link = el("a", "Review Case");
      link.href = `case-investigation.html?id=${encodeURIComponent(item.case_id)}`;
      link.setAttribute("aria-label", `Review case ${reference}`);
      add("Action", link);
    } else {
      add("Action", el("span", "Not yet assigned"));
    }
    return row;
  });

  $("#casesTable tbody").replaceChildren(...rows);
  $("#casesTable").hidden = rows.length === 0;
  state("#casesState", rows.length ? "" : "No cases are currently assigned to you.");
}

function renderActivity(data) {
  const activities = Array.isArray(data?.recent_activity) ? data.recent_activity : null;
  if (!activities) throw new Error("The analytics API did not return recent activity.");
  const items = activities.map(item => {
    const li = el("li", item.description || "Investigation activity");
    const meta = [item.actor || "System", formatDate(item.time, true)].filter(Boolean);
    li.append(el("small", meta.join(" · ")));
    return li;
  });
  $("#activity").replaceChildren(...items);
  state("#activityState", items.length ? "" : "No recent investigation activity for your assigned cases.");
}

function renderRisk(data) {
  const distribution = data?.assigned_by_indicator;
  if (!distribution || typeof distribution !== "object" || Array.isArray(distribution)) {
    throw new Error("The analytics API did not return the assigned indicator distribution.");
  }
  const levels = Object.entries(distribution).filter(([, count]) => isCount(count));
  if (!levels.length || levels.every(([, count]) => count === 0)) {
    $("#risk").replaceChildren();
    return state("#riskState", "No analytical indicators are currently recorded for your assigned cases.");
  }
  const max = Math.max(...levels.map(([, count]) => count));
  $("#risk").replaceChildren(...levels.map(([key, count]) => {
    const row = el("div");
    const label = key.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
    const bar = el("span", null, "bar");
    bar.style.width = `${(count / max) * 100}%`;
    const track = el("dd", null, "track");
    track.setAttribute("aria-hidden", "true");
    track.append(bar);
    row.append(el("dt", label), track, el("dd", count.toLocaleString(), "count"));
    return row;
  }));
  state("#riskState", "");
}

function renderUser(user) {
  const name = String(user.full_name || "").trim();
  $("#welcome").textContent = name ? `Welcome, ${name}` : "Welcome";
  $("#initials").textContent = name
    .split(/\s+/).slice(0, 2).map(word => word[0] || "").join("").toUpperCase() || "?";
}

async function loadData() {
  $("#content").hidden = false;
  state("#casesState", "Loading your assigned cases…");
  state("#activityState", "Loading recent activity…");
  state("#riskState", "Loading analytical indicators…");

  const [analyticsResult, casesResult] = await Promise.allSettled([
    api(CONFIG.endpoints.summary),
    api(CONFIG.endpoints.cases)
  ]);

  if (analyticsResult.status === "fulfilled") {
    const analytics = analyticsResult.value;
    renderSummary(analytics);
    renderActivity(analytics);
    renderRisk(analytics);
  } else {
    const message = analyticsResult.reason?.message || "Could not load dashboard analytics.";
    state("#activityState", message, true);
    state("#riskState", message, true);
    $$('[data-kpi]').forEach(node => { node.textContent = "—"; });
    banner(message, true);
  }

  if (casesResult.status === "fulfilled") {
    renderCases(casesResult.value);
  } else {
    state("#casesState", casesResult.reason?.message || "Could not load assigned cases.", true);
  }
}

/* Verify the authenticated user's actual role and approval state before data calls. */
async function start() {
  if (!auth.get()) return toLogin();
  banner("Checking your access…");
  $("#content").hidden = true;
  try {
    const user = await api(CONFIG.endpoints.me);
    const roles = Array.isArray(user.roles) ? user.roles : [];
    const allowed = roles.includes("analyst") && user.approval_status === "approved" && user.is_active === true;
    if (!allowed) {
      banner("Access denied. An active, approved Financial Analyst account is required.", true);
      return;
    }
    renderUser(user);
    banner("");
    await loadData();
  } catch (error) {
    banner(error.message || "Unable to load the analyst dashboard.", true);
    $("#content").hidden = false;
  }
}

/* Responsive navigation drawer */
const mobile = matchMedia("(max-width: 1024px)");
function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open;
  $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) setTimeout(() => $("#sidebar a").focus(), 220);
  else if (wasOpen) $("#menuBtn").focus();
}
$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));

/* Logout */
const dialog = $("#logoutDialog");
$$("[data-logout]").forEach(button => button.addEventListener("click", () => {
  setDrawer(false);
  dialog.returnValue = "";
  dialog.showModal();
}));
dialog.addEventListener("close", () => {
  if (dialog.returnValue === "confirm") toLogin();
});

addEventListener("pageshow", event => { if (event.persisted) start(); });
start();

};

/* ===== analyst-invitations.js ===== */
PAGE_SCRIPTS["analyst-invitations.js"] = function (location, history) {
(function () {
  'use strict';

  /* =====================================================================
     CONFIGURATION — verify every value against your backend, login page and
     registration page. Values left as null are UNCONFIGURED. Required ones
     must be set before the page sends any request.
     ===================================================================== */
  var CONFIG = {
    API_BASE: 'http://127.0.0.1:8000',

    // Copy these exactly from your login page JavaScript.
    AUTH: {
      tokenKey: 'finintel_token',            // REQUIRED. Exact storage key the login page uses.
      storage: 'sessionStorage',   // 'localStorage' or 'sessionStorage' — match the login page.
      loginPage: 'login.html'            // REQUIRED. Actual login filename.
    },

    // Candidate endpoints from earlier testing. Confirm against your FastAPI routes.
    ENDPOINTS: {
      create: { method: 'POST', path: '/api/v1/admin/analysts/invite' },
      list: { method: 'GET', path: '/api/v1/admin/analyst-invitations' }
    },

    // Request body fields (from your Pydantic schema).
    REQUEST: {
      emailField: 'email',          // REQUIRED. Name of the email field in the create body.
      noteField: null            // Optional. Set only if the schema has a note field; otherwise no note input is shown.
    },

    // Response mapping. Use dotted paths for nested values, e.g. 'invitation.token'.
    RESPONSE: {
      listKey: '',               // '' = list response is itself an array; otherwise the property holding the array.
      createRecordPath: '',      // '' = create response top level is the invitation record; otherwise path to it.
      createTokenField: 'invitation_token',    // Path of the one-time token in the create (and resend) response. null = none returned.
      deliveryField: null        // Path of a boolean the backend sets when email delivery is confirmed. null = unknown.
    },

    // Field names in each invitation record of the LIST response. Columns only appear for configured fields.
    FIELDS: {
      id: "id",                  // Needed only for resend/revoke actions.
      email: "email",               // REQUIRED.
      status: "status",
      createdAt: "created_at",
      expiresAt: "expires_at",
      acceptedAt: null
    },

    // Registration link. Both must be set, and verified against your real registration page.
    // Example shape: url = the registration page address, tokenParam = the query parameter that page reads.
    REGISTRATION_LINK: { url: window.location.href.split('#')[0] + '#/register', tokenParam: 'invite' },

    // Only configure actions your backend actually provides. A null path hides the button.
    // Use {invitation_id} in the path. allowedStatuses: array of status values the action applies to; null = all rows.
    ACTIONS: {
      resend: { method: null, path: null, allowedStatuses: null },
      revoke: { method: null, path: null, allowedStatuses: null }
    }
  };

  /* ===================================================================== */

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], busy: false, loading: false, sending: false, selected: null, pendingAction: null, lastFocus: null, confirmFocus: null, token: null };

  function storageObj() { return CONFIG.AUTH.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
  function getAuthToken() { try { return storageObj().getItem(CONFIG.AUTH.tokenKey); } catch (e) { return null; } }
  function clearSessionAndRedirect() {
    try { if (CONFIG.AUTH.tokenKey) storageObj().removeItem(CONFIG.AUTH.tokenKey); } catch (e) { /* ignore */ }
    state.token = null;
    if (CONFIG.AUTH.loginPage) location.replace(CONFIG.AUTH.loginPage);
  }

  function missingConfig() {
    var m = [];
    if (!CONFIG.AUTH.tokenKey) m.push('AUTH.tokenKey — exact token storage key used by the login page');
    if (!CONFIG.AUTH.loginPage) m.push('AUTH.loginPage — actual login page filename');
    if (!CONFIG.REQUEST.emailField) m.push('REQUEST.emailField — email field name in the create-invitation schema');
    if (!CONFIG.FIELDS.email) m.push('FIELDS.email — email field name in each invitation record');
    return m;
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }
  function getPath(obj, path) {
    if (!path) return obj;
    return String(path).split('.').reduce(function (o, k) { return o !== null && o !== undefined ? o[k] : undefined; }, obj);
  }
  function fmtDate(v) {
    if (isBlank(v)) return null;
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  function humanize(k) {
    var s = String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  var SENSITIVE = /token|secret|hash|pass|otp|credential/i;
  function toast(msg, type) {
    var t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    $('toastRegion').appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }
  function statusBadge(v) {
    if (isBlank(v)) return null;
    var k = String(v).toLowerCase().replace(/[^a-z]/g, '');
    var cls = ['pending', 'accepted', 'expired', 'revoked'].indexOf(k) > -1 ? k : 'other';
    return '<span class="badge badge-' + cls + '">' + esc(humanize(v)) + '</span>';
  }

  /* ---------- API ---------- */
  function ApiError(status, message) { this.status = status; this.message = message; }
  function errorMessage(body, status) {
    if (body && body.detail) {
      if (typeof body.detail === 'string') return body.detail;
      if (Array.isArray(body.detail)) return body.detail.map(function (d) { return d && d.msg ? d.msg : 'Invalid value'; }).join('; ');
    }
    if (body && typeof body.message === 'string') return body.message;
    if (status === 404) return 'The resource or endpoint was not found (404).';
    if (status === 422) return 'The server rejected the request as invalid (422).';
    if (status >= 500) return 'The server encountered an error (HTTP ' + status + '). Try again later.';
    return 'The server returned an error (HTTP ' + status + ').';
  }
  function api(method, path, body) {
    var token = getAuthToken();
    if (!token) { clearSessionAndRedirect(); return Promise.reject(new ApiError(401, 'Session missing.')); }
    var opts = { method: method, headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(CONFIG.API_BASE + path, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
        if (res.status === 401) { clearSessionAndRedirect(); throw new ApiError(401, 'Your session has expired.'); }
        if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
        return data;
      });
    }, function () {
      throw new ApiError(0, 'Unable to reach the server at ' + CONFIG.API_BASE + '. Check that the backend is running.');
    });
  }
  function extractList(body) {
    var key = CONFIG.RESPONSE.listKey;
    if (Array.isArray(body)) return body.map(function (i) { return Object.assign({ status: i.is_used ? 'accepted' : new Date(i.expires_at) < new Date() ? 'expired' : 'pending' }, i); });
    if (key && body && Array.isArray(body[key])) return body[key];
    throw new ApiError(0, 'Unexpected response format. Set RESPONSE.listKey in CONFIG to match the backend.');
  }

  /* ---------- list rendering ---------- */
  function columns() {
    var F = CONFIG.FIELDS, c = [{ key: 'email', label: 'Email Address', field: F.email }];
    if (F.status) c.push({ key: 'status', label: 'Invitation Status', field: F.status });
    if (F.createdAt) c.push({ key: 'created', label: 'Created Date', field: F.createdAt });
    if (F.expiresAt) c.push({ key: 'expires', label: 'Expiry Date', field: F.expiresAt });
    c.push({ key: 'actions', label: 'Invitation Action' });
    return c;
  }
  function actionAvailable(name, item) {
    var a = CONFIG.ACTIONS[name];
    if (!a.path || !a.method || !CONFIG.FIELDS.id) return false;
    if (!a.allowedStatuses) return true;
    return !!CONFIG.FIELDS.status && a.allowedStatuses.indexOf(item[CONFIG.FIELDS.status]) > -1;
  }
  function showOnly(which) {
    ['loadingState', 'emptyState', 'errorState', 'tableWrap'].forEach(function (id) { $(id).hidden = id !== which; });
  }
  function filtered() {
    var q = $('searchInput').value.trim().toLowerCase(), st = $('statusFilter').value, F = CONFIG.FIELDS;
    return state.items.filter(function (i) {
      if (st && String(i[F.status]) !== st) return false;
      return !q || String(i[F.email] || '').toLowerCase().indexOf(q) > -1;
    });
  }
  function buildFilter() {
    var F = CONFIG.FIELDS, sel = $('statusFilter'), cur = sel.value;
    $('statusFilterField').hidden = !F.status;
    if (!F.status) return;
    var seen = {}, vals = [];
    state.items.forEach(function (i) { var v = i[F.status]; if (!isBlank(v) && !seen[v]) { seen[v] = 1; vals.push(String(v)); } });
    sel.innerHTML = '<option value="">All statuses</option>' + vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(humanize(v)) + '</option>'; }).join('');
    if (vals.indexOf(cur) > -1) sel.value = cur;
  }
  function renderTable() {
    var cols = columns(), rows = filtered(), F = CONFIG.FIELDS;
    $('statusRegion').textContent = '';
    if (!state.items.length) { $('emptyText').textContent = 'No invitations have been created yet.'; showOnly('emptyState'); return; }
    if (!rows.length) { $('emptyText').textContent = 'No invitations match your search or filter.'; showOnly('emptyState'); return; }
    var nd = '<span class="muted">Not provided</span>';
    $('tableHead').innerHTML = cols.map(function (c) { return '<th scope="col">' + esc(c.label) + '</th>'; }).join('');
    $('tableBody').innerHTML = rows.map(function (i) {
      return '<tr>' + cols.map(function (c) {
        var v = c.field ? i[c.field] : undefined, out;
        if (c.key === 'email') out = isBlank(v) ? nd : esc(v);
        else if (c.key === 'status') out = statusBadge(v) || nd;
        else if (c.key === 'created' || c.key === 'expires') out = fmtDate(v) ? esc(fmtDate(v)) : nd;
        else {
          var id = esc(i[F.id] !== undefined ? i[F.id] : ''), em = esc(i[F.email] || 'invitation');
          out = '<div class="row-actions"><button class="btn btn-secondary btn-sm" type="button" data-view="' + esc(rows.indexOf(i)) + '" aria-label="View details for ' + em + '">View Details</button>';
          if (actionAvailable('resend', i)) out += '<button class="btn btn-secondary btn-sm" type="button" data-act="resend" data-id="' + id + '" aria-label="Resend invitation to ' + em + '">Resend</button>';
          if (actionAvailable('revoke', i)) out += '<button class="btn btn-danger btn-sm" type="button" data-act="revoke" data-id="' + id + '" aria-label="Revoke invitation for ' + em + '">Revoke</button>';
          out += '</div>';
        }
        return '<td' + (c.key === 'actions' ? ' class="cell-action"' : '') + ' data-label="' + esc(c.label) + '">' + out + '</td>';
      }).join('') + '</tr>';
    }).join('');
    state.visible = rows;
    showOnly('tableWrap');
    $('statusRegion').textContent = 'Showing ' + rows.length + ' of ' + state.items.length + ' invitations.';
  }
  function showError(msg) { $('errorText').textContent = msg; showOnly('errorState'); }
  function showDenied() {
    $('dataArea').hidden = true; $('deniedPanel').hidden = false;
    closeModal($('confirmModal')); closeModal($('detailModal'));
    clearResult();
    $('deniedPanel').focus();
  }
  function load() {
    if (state.loading) return Promise.resolve();
    state.loading = true; $('refreshBtn').disabled = true; showOnly('loadingState');
    var e = CONFIG.ENDPOINTS.list;
    return api(e.method, e.path).then(function (body) {
      $('deniedPanel').hidden = true; $('dataArea').hidden = false;
      state.items = extractList(body);
      buildFilter(); renderTable();
    }).catch(function (err) {
      if (err.status === 401) return;
      if (err.status === 403) { showDenied(); return; }
      state.items = []; showError(err.message);
    }).then(function () { state.loading = false; $('refreshBtn').disabled = false; });
  }

  /* ---------- result panel ---------- */
  function detailRows(rec, skip) {
    var rows = [];
    Object.keys(rec || {}).forEach(function (k) {
      if (skip[k] || SENSITIVE.test(k)) return;
      var v = rec[k];
      if (v !== null && typeof v === 'object') return;
      var looksDate = /(_at|date|expir)/i.test(k) && fmtDate(v);
      rows.push([humanize(k), isBlank(v) ? null : (looksDate ? fmtDate(v) : (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)))]);
    });
    return rows;
  }
  function dlHtml(rows) {
    return rows.map(function (r) {
      return '<dt>' + esc(r[0]) + '</dt><dd>' + (r[1] !== null ? esc(r[1]) : '<span class="muted">Not provided</span>') + '</dd>';
    }).join('');
  }
  function clearResult() {
    state.token = null;
    $('tokenOutput').value = '';
    $('tokenBox').hidden = true;
    $('resultPanel').hidden = true;
  }
  function showResult(resp, title) {
    var R = CONFIG.RESPONSE, L = CONFIG.REGISTRATION_LINK;
    var token = R.createTokenField ? getPath(resp, R.createTokenField) : null;
    var rec = R.createRecordPath ? getPath(resp, R.createRecordPath) : resp;
    $('resultTitle').textContent = title;
    var msg = resp && typeof resp === 'object' && typeof resp.message === 'string' ? resp.message : 'The server accepted the request.';
    var delivered = R.deliveryField ? getPath(resp, R.deliveryField) : undefined;
    var deliveryNote = delivered === true ? ' The backend confirmed email delivery.'
      : delivered === false ? ' The backend reports the email was not delivered.'
      : ' This page does not confirm that an email was sent.';
    $('resultMessage').textContent = msg + deliveryNote + ' The analyst must still register and be approved before gaining access.';
    var rows = rec && typeof rec === 'object' && !Array.isArray(rec) ? detailRows(rec, {}) : [];
    $('resultList').innerHTML = dlHtml(rows);
    $('resultList').hidden = !rows.length;
    if (typeof token === 'string' && token) {
      state.token = token;
      $('tokenOutput').value = token;
      $('tokenBox').hidden = false;
      $('copyLinkBtn').hidden = !(L.url && L.tokenParam);
    } else { clearResult2(); }
    $('resultPanel').hidden = false;
    $('resultPanel').focus();
  }
  function clearResult2() { state.token = null; $('tokenOutput').value = ''; $('tokenBox').hidden = true; }
  function copyText(text, okMsg) {
    var done = function () { toast(okMsg, 'success'); };
    var fail = function () { toast('Copy failed. Select the text and copy it manually.', 'error'); };
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, fail); return; }
    var out = $('tokenOutput'); out.focus(); out.select();
    try { (document.execCommand('copy') ? done : fail)(); } catch (e) { fail(); }
  }
  function buildLink() {
    var L = CONFIG.REGISTRATION_LINK;
    return L.url + (L.url.indexOf('?') > -1 ? '&' : '?') + encodeURIComponent(L.tokenParam) + '=' + encodeURIComponent(state.token);
  }

  /* ---------- create ---------- */
  function setFieldError(inputId, errId, msg) {
    $(errId).textContent = msg || '';
    if (msg) $(inputId).setAttribute('aria-invalid', 'true'); else $(inputId).removeAttribute('aria-invalid');
  }
  function submitInvite(e) {
    e.preventDefault();
    if (state.sending) return;
    var email = $('emailInput').value.trim();
    $('formError').hidden = true;
    setFieldError('emailInput', 'emailError', '');
    if (!email) { setFieldError('emailInput', 'emailError', 'Enter the analyst’s email address.'); $('emailInput').focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setFieldError('emailInput', 'emailError', 'Enter a valid email address, for example name@example.com.'); $('emailInput').focus(); return; }
    var body = {}; body[CONFIG.REQUEST.emailField] = email;
    if (CONFIG.REQUEST.noteField) {
      var note = $('noteInput').value.trim();
      if (note) body[CONFIG.REQUEST.noteField] = note;
    }
    state.sending = true; $('sendBtn').disabled = true; $('sendBtn').textContent = 'Sending…';
    var ep = CONFIG.ENDPOINTS.create;
    clearResult();
    api(ep.method, ep.path + '?email=' + encodeURIComponent(email)).then(function (resp) {
      toast('Invitation request completed.', 'success');
      $('emailInput').value = ''; if (CONFIG.REQUEST.noteField) $('noteInput').value = '';
      showResult(resp, 'Invitation created');
      return load();
    }).catch(function (err) {
      if (err.status === 403) { showDenied(); return; }
      if (err.status === 401) return;
      $('formError').textContent = err.message; $('formError').hidden = false;
    }).then(function () {
      state.sending = false; $('sendBtn').disabled = false; $('sendBtn').textContent = 'Send Invitation';
    });
  }

  /* ---------- modals ---------- */
  function openModal(el) {
    el.hidden = false; document.body.style.overflow = 'hidden';
    var first = el.querySelector('button:not([disabled])'); if (first) first.focus();
  }
  function closeModal(el) {
    if (el.hidden) return;
    el.hidden = true;
    if ($('detailModal').hidden && $('confirmModal').hidden) document.body.style.overflow = '';
  }
  function topModal() { return !$('confirmModal').hidden ? $('confirmModal') : (!$('detailModal').hidden ? $('detailModal') : null); }

  function openDetail(item, trigger) {
    var F = CONFIG.FIELDS, rows = [], used = {};
    [['Email address', F.email, 0], ['Invitation status', F.status, 1], ['Creation date', F.createdAt, 2], ['Expiry date', F.expiresAt, 2], ['Acceptance date', F.acceptedAt, 2]].forEach(function (d) {
      if (!d[1]) return;
      used[d[1]] = true;
      var v = item[d[1]];
      rows.push([d[0], isBlank(v) ? null : (d[2] === 2 ? fmtDate(v) : String(v))]);
    });
    if (F.id) used[F.id] = true;
    rows = rows.concat(detailRows(item, used));
    $('detailList').innerHTML = dlHtml(rows);
    state.lastFocus = trigger;
    openModal($('detailModal'));
  }
  function closeDetail() {
    closeModal($('detailModal'));
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }

  function findById(id) {
    var k = CONFIG.FIELDS.id;
    for (var i = 0; i < state.items.length; i++) if (String(state.items[i][k]) === String(id)) return state.items[i];
    return null;
  }
  function openConfirm(name, id, trigger) {
    var item = findById(id); if (!item) return;
    state.pendingAction = { name: name, id: id };
    state.confirmFocus = trigger;
    var em = item[CONFIG.FIELDS.email] || 'this analyst';
    var rev = name === 'revoke';
    $('confirmTitle').textContent = rev ? 'Revoke this invitation?' : 'Resend this invitation?';
    $('confirmText').textContent = rev
      ? 'Revoking the invitation for ' + em + ' means it can no longer be used to register. This cannot be undone from this page.'
      : 'This asks the server to resend the invitation for ' + em + '. The analyst must still register and be approved before gaining access.';
    $('confirmOk').textContent = rev ? 'Revoke Invitation' : 'Resend Invitation';
    $('confirmOk').className = 'btn ' + (rev ? 'btn-danger' : 'btn-primary');
    $('confirmError').hidden = true;
    openModal($('confirmModal'));
  }
  function closeConfirm() {
    closeModal($('confirmModal'));
    if (state.confirmFocus && document.contains(state.confirmFocus)) state.confirmFocus.focus();
  }
  function runAction() {
    if (state.busy || !state.pendingAction) return;
    var p = state.pendingAction, a = CONFIG.ACTIONS[p.name], label = $('confirmOk').textContent;
    state.busy = true;
    $('confirmError').hidden = true;
    $('confirmOk').disabled = true; $('confirmCancel').disabled = true; $('confirmOk').textContent = 'Processing…';
    Array.prototype.forEach.call(document.querySelectorAll('.row-actions button'), function (b) { b.disabled = true; });
    api(a.method, a.path.replace('{invitation_id}', encodeURIComponent(p.id))).then(function (resp) {
      var msg = resp && typeof resp === 'object' && typeof resp.message === 'string' ? resp.message : (p.name === 'revoke' ? 'Invitation revoked.' : 'Invitation resend completed.');
      toast(msg, 'success');
      closeConfirm();
      if (p.name === 'resend' && CONFIG.RESPONSE.createTokenField && typeof getPath(resp, CONFIG.RESPONSE.createTokenField) === 'string') showResult(resp, 'Invitation resent');
      state.busy = false;
      return load();
    }).catch(function (err) {
      if (err.status === 403) { showDenied(); return; }
      if (err.status === 401) return;
      $('confirmError').textContent = err.message; $('confirmError').hidden = false;
    }).then(function () {
      state.busy = false;
      $('confirmOk').disabled = false; $('confirmCancel').disabled = false; $('confirmOk').textContent = label;
      Array.prototype.forEach.call(document.querySelectorAll('.row-actions button'), function (b) { b.disabled = false; });
    });
  }

  /* ---------- navigation and init ---------- */
  function setSidebar(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('sidebarOverlay').hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', String(open));
    if (open) $('sidebar').querySelector('a, button').focus(); else $('menuBtn').focus();
  }
  function trapFocus(e) {
    var m = topModal(); if (!m || e.key !== 'Tab') return;
    var els = m.querySelectorAll('button:not([disabled])'); if (!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function init() {
    $('logoutBtn').addEventListener('click', function () {
      if (!CONFIG.AUTH.loginPage || !CONFIG.AUTH.tokenKey) { toast('Logout needs AUTH.tokenKey and AUTH.loginPage in CONFIG.', 'error'); return; }
      clearSessionAndRedirect();
    });
    $('menuBtn').addEventListener('click', function () { setSidebar(true); });
    $('sidebarOverlay').addEventListener('click', function () { setSidebar(false); });

    var missing = missingConfig();
    if (missing.length) {
      $('integrationList').innerHTML = missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
      $('integrationPanel').hidden = false; $('dataArea').hidden = true;
      return;
    }
    if (!getAuthToken()) { clearSessionAndRedirect(); return; }

    $('noteField').hidden = !CONFIG.REQUEST.noteField;
    $('inviteForm').addEventListener('submit', submitInvite);
    $('emailInput').addEventListener('input', function () { setFieldError('emailInput', 'emailError', ''); });
    $('dismissResultBtn').addEventListener('click', function () { clearResult(); $('emailInput').focus(); });
    $('copyTokenBtn').addEventListener('click', function () { if (state.token) copyText(state.token, 'Token copied.'); });
    $('copyLinkBtn').addEventListener('click', function () { if (state.token) copyText(buildLink(), 'Invitation link copied.'); });
    window.addEventListener('pagehide', clearResult);

    $('searchInput').addEventListener('input', renderTable);
    $('statusFilter').addEventListener('change', renderTable);
    $('refreshBtn').addEventListener('click', load);
    $('retryBtn').addEventListener('click', load);
    $('tableBody').addEventListener('click', function (e) {
      var v = e.target.closest('button[data-view]');
      if (v) { var item = state.visible[Number(v.getAttribute('data-view'))]; if (item) openDetail(item, v); return; }
      var a = e.target.closest('button[data-act]');
      if (a && !state.busy) openConfirm(a.getAttribute('data-act'), a.getAttribute('data-id'), a);
    });
    $('detailClose').addEventListener('click', closeDetail);
    $('detailCloseBtn').addEventListener('click', closeDetail);
    $('confirmCancel').addEventListener('click', function () { if (!state.busy) closeConfirm(); });
    $('confirmOk').addEventListener('click', runAction);
    $('detailModal').addEventListener('mousedown', function (e) { if (e.target === this) closeDetail(); });
    $('confirmModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.busy) closeConfirm(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !state.busy) {
        if (!$('confirmModal').hidden) closeConfirm();
        else if (!$('detailModal').hidden) closeDetail();
        else if ($('sidebar').classList.contains('is-open')) setSidebar(false);
      }
      trapFocus(e);
    });
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

};

/* ===== analyst-management.js ===== */
PAGE_SCRIPTS["analyst-management.js"] = function (location, history) {
(function () {
  'use strict';

  /* =====================================================================
     CONFIGURATION — verify every value against your backend and login page.
     Values left as null are UNCONFIGURED. The directory will not load until
     the required ones are set; account actions stay off until STATUS_ACTION
     is set.
     ===================================================================== */
  var CONFIG = {
    API_BASE: 'http://127.0.0.1:8000',

    // Copy these exactly from your login page JavaScript.
    AUTH: {
      tokenKey: 'finintel_token',            // REQUIRED. Exact storage key the login page uses.
      storage: 'sessionStorage',   // 'localStorage' or 'sessionStorage' — match the login page.
      loginPage: 'login.html'            // REQUIRED. Actual login filename.
    },

    // Candidate endpoints from earlier testing. Confirm against your route definitions.
    ENDPOINTS: {
      list: '/api/v1/admin/analysts',
      status: '/api/v1/admin/analysts/{user_id}/status'
    },

    // '' means the response body is itself an array; otherwise the property holding the array.
    RESPONSE: { listKey: '' },

    // Field names in each analyst object, from your Pydantic schema.
    FIELDS: {
      id: "id",                  // REQUIRED. User identifier used in /{user_id}/ URLs.
      name: "full_name",                // REQUIRED.
      email: "email",               // REQUIRED.
      registeredAt: "created_at",        // Optional. "Not provided" if null.
      approvalStatus: 'approval_status',
      accountActive: "is_active"        // Needed for Active/Inactive metrics, filter and actions.
    },

    // REQUIRED: approved. Pending and rejected are only used to label the filter.
    STATUS_VALUES: { pending: 'pending', approved: 'approved', rejected: 'rejected' },

    // Only needed if the activation field is not a boolean (true = active, false = inactive).
    ACCOUNT_VALUES: { active: null, inactive: null },

    // Request body for the status endpoint. Body sent: { [bodyField]: activateValue | deactivateValue }.
    // Leave null until you have confirmed the schema; account actions stay disabled meanwhile.
    STATUS_ACTION: { method: 'PATCH', bodyField: 'is_active', activateValue: true, deactivateValue: false }
  };

  /* ===================================================================== */

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], selected: null, busy: false, action: null, loading: false, lastFocus: null, confirmFocus: null };

  function storageObj() { return CONFIG.AUTH.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
  function getToken() { try { return storageObj().getItem(CONFIG.AUTH.tokenKey); } catch (e) { return null; } }
  function clearSessionAndRedirect() {
    try { if (CONFIG.AUTH.tokenKey) storageObj().removeItem(CONFIG.AUTH.tokenKey); } catch (e) { /* ignore */ }
    if (CONFIG.AUTH.loginPage) location.replace(CONFIG.AUTH.loginPage);
  }

  function missingConfig() {
    var m = [];
    if (!CONFIG.AUTH.tokenKey) m.push('AUTH.tokenKey — exact token storage key used by the login page');
    if (!CONFIG.AUTH.loginPage) m.push('AUTH.loginPage — actual login page filename');
    ['id', 'name', 'email'].forEach(function (k) {
      if (!CONFIG.FIELDS[k]) m.push('FIELDS.' + k + ' — field name from the analyst response schema');
    });
    if (!CONFIG.STATUS_VALUES.approved) m.push('STATUS_VALUES.approved — exact ' + CONFIG.FIELDS.approvalStatus + ' value for approved analysts');
    return m;
  }
  function actionsConfigured() {
    var a = CONFIG.STATUS_ACTION;
    return !!(CONFIG.FIELDS.accountActive && a.bodyField && a.activateValue !== null && a.deactivateValue !== null);
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }
  function val(item, key) { return key ? item[key] : undefined; }
  function display(v) { return isBlank(v) ? null : String(v); }
  function fmtDate(v) {
    if (isBlank(v)) return null;
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  function humanize(k) {
    var s = String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function acctState(v) {
    if (isBlank(v)) return 'unknown';
    var c = CONFIG.ACCOUNT_VALUES;
    if (v === true || (c.active !== null && v === c.active)) return 'active';
    if (v === false || (c.inactive !== null && v === c.inactive)) return 'inactive';
    return 'unknown';
  }
  function acctBadge(item) {
    if (!CONFIG.FIELDS.accountActive) return null;
    var raw = item[CONFIG.FIELDS.accountActive], s = acctState(raw);
    if (s === 'active') return '<span class="badge badge-active">Active</span>';
    if (s === 'inactive') return '<span class="badge badge-inactive">Inactive</span>';
    return isBlank(raw) ? null : '<span class="badge">' + esc(raw) + '</span>';
  }
  function approvalKind(status) {
    var s = CONFIG.STATUS_VALUES;
    if (status === s.approved) return 'approved';
    if (status === s.pending) return 'pending';
    if (status === s.rejected) return 'rejected';
    return 'other';
  }
  function approvalBadge(status) {
    if (isBlank(status)) return null;
    return '<span class="badge badge-' + approvalKind(status) + '">' + esc(humanize(status)) + '</span>';
  }
  function isApproved(item) { return item[CONFIG.FIELDS.approvalStatus] === CONFIG.STATUS_VALUES.approved; }
  function toast(msg, type) {
    var t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    $('toastRegion').appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }

  /* ---------- API ---------- */
  function ApiError(status, message) { this.status = status; this.message = message; }

  function errorMessage(body, status) {
    if (body && body.detail) {
      if (typeof body.detail === 'string') return body.detail;
      if (Array.isArray(body.detail)) return body.detail.map(function (d) { return d && d.msg ? d.msg : JSON.stringify(d); }).join('; ');
    }
    if (body && body.message) return String(body.message);
    if (status === 404) return 'The analyst or endpoint was not found (404).';
    if (status === 422) return 'The server rejected the request as invalid (422).';
    if (status >= 500) return 'The server encountered an error (HTTP ' + status + '). Try again later.';
    return 'The server returned an error (HTTP ' + status + ').';
  }

  function api(path, method, body) {
    var token = getToken();
    if (!token) { clearSessionAndRedirect(); return Promise.reject(new ApiError(401, 'Session missing.')); }
    var opts = { method: method || 'GET', headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(CONFIG.API_BASE + path, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
        if (res.status === 401) { clearSessionAndRedirect(); throw new ApiError(401, 'Your session has expired.'); }
        if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
        return data;
      });
    }, function () {
      throw new ApiError(0, 'Unable to reach the server at ' + CONFIG.API_BASE + '. Check that the backend is running.');
    });
  }

  function extractList(body) {
    var key = CONFIG.RESPONSE.listKey;
    if (Array.isArray(body)) return body;
    if (key && body && Array.isArray(body[key])) return body[key];
    throw new ApiError(0, 'Unexpected response format. Set RESPONSE.listKey in CONFIG to match the backend.');
  }

  /* ---------- rendering ---------- */
  function showOnly(which) {
    ['loadingState', 'emptyState', 'errorState', 'tableWrap'].forEach(function (id) { $(id).hidden = id !== which; });
  }
  function setStat(name, value, note) {
    var el = $('stat' + name);
    if (value === null) { el.textContent = 'Unavailable'; el.classList.add('is-unavailable'); $('note' + name).textContent = note || ''; }
    else { el.textContent = String(value); el.classList.remove('is-unavailable'); $('note' + name).textContent = ''; }
  }
  function renderStats(ok) {
    if (!ok) {
      ['Total', 'Active', 'Inactive', 'Approved'].forEach(function (n) { setStat(n, null, 'Analyst list could not be loaded.'); });
      return;
    }
    setStat('Total', state.items.length);
    setStat('Approved', state.items.filter(isApproved).length);
    if (CONFIG.FIELDS.accountActive) {
      var f = CONFIG.FIELDS.accountActive;
      var count = function (s) { return state.items.filter(function (i) { return acctState(i[f]) === s; }).length; };
      setStat('Active', count('active'));
      setStat('Inactive', count('inactive'));
    } else {
      setStat('Active', null, 'Account activation field not configured.');
      setStat('Inactive', null, 'Account activation field not configured.');
    }
  }

  function filtered() {
    var q = $('searchInput').value.trim().toLowerCase();
    var ap = $('approvalFilter').value, ac = $('accountFilter').value, f = CONFIG.FIELDS;
    return state.items.filter(function (i) {
      if (ap && i[f.approvalStatus] !== ap) return false;
      if (ac && acctState(val(i, f.accountActive)) !== ac) return false;
      if (!q) return true;
      return String(i[f.name] || '').toLowerCase().indexOf(q) > -1 || String(i[f.email] || '').toLowerCase().indexOf(q) > -1;
    });
  }

  function renderTable() {
    var f = CONFIG.FIELDS, rows = filtered();
    $('statusRegion').textContent = '';
    if (!state.items.length) { $('emptyText').textContent = 'No analyst accounts were returned by the backend.'; showOnly('emptyState'); return; }
    if (!rows.length) { $('emptyText').textContent = 'No analysts match your search or filters.'; showOnly('emptyState'); return; }
    var nd = '<span class="muted">Not provided</span>';
    $('tableBody').innerHTML = rows.map(function (i) {
      var reg = fmtDate(val(i, f.registeredAt));
      return '<tr>' +
        '<td class="cell-name" data-label="Analyst Name">' + (display(i[f.name]) ? esc(i[f.name]) : nd) + '</td>' +
        '<td data-label="Email Address">' + (display(i[f.email]) ? esc(i[f.email]) : nd) + '</td>' +
        '<td data-label="Approval Status">' + (approvalBadge(i[f.approvalStatus]) || nd) + '</td>' +
        '<td data-label="Account Status">' + (acctBadge(i) || nd) + '</td>' +
        '<td data-label="Registration Date">' + (reg ? esc(reg) : nd) + '</td>' +
        '<td class="cell-action" data-label="Actions"><button class="btn btn-secondary btn-sm" type="button" data-id="' + esc(i[f.id]) + '" aria-label="View details for ' + esc(i[f.name] || i[f.email] || 'analyst') + '">View Details</button></td>' +
        '</tr>';
    }).join('');
    showOnly('tableWrap');
    $('statusRegion').textContent = 'Showing ' + rows.length + ' of ' + state.items.length + ' analysts.';
  }

  function showError(msg) { $('errorText').textContent = msg; showOnly('errorState'); }
  function showDenied() {
    $('dataArea').hidden = true;
    $('deniedPanel').hidden = false;
    closeModal($('confirmModal'));
    closeModal($('detailModal'));
    $('deniedPanel').focus();
  }

  function load() {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    $('refreshBtn').disabled = true;
    showOnly('loadingState');
    return api(CONFIG.ENDPOINTS.list).then(function (body) {
      $('deniedPanel').hidden = true; $('dataArea').hidden = false;
      state.items = extractList(body);
      renderStats(true);
      renderTable();
      if (state.selected) refreshSelected();
    }).catch(function (err) {
      if (err.status === 401) return;
      if (err.status === 403) { showDenied(); return; }
      state.items = [];
      renderStats(false);
      showError(err.message);
    }).then(function () { state.loading = false; $('refreshBtn').disabled = false; });
  }

  /* ---------- modals ---------- */
  function openModal(el) {
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    var first = el.querySelector('button:not([disabled]):not([hidden])');
    if (first) first.focus();
  }
  function closeModal(el) {
    if (el.hidden) return;
    el.hidden = true;
    if ($('detailModal').hidden && $('confirmModal').hidden) document.body.style.overflow = '';
  }
  function topModal() {
    if (!$('confirmModal').hidden) return $('confirmModal');
    if (!$('detailModal').hidden) return $('detailModal');
    return null;
  }
  function findById(id) {
    var k = CONFIG.FIELDS.id;
    for (var i = 0; i < state.items.length; i++) if (String(state.items[i][k]) === String(id)) return state.items[i];
    return null;
  }

  function renderDetail() {
    var i = state.selected, f = CONFIG.FIELDS;
    if (!i) return;
    var used = {};
    [f.id, f.name, f.email, f.registeredAt, f.approvalStatus, f.accountActive].forEach(function (k) { if (k) used[k] = true; });
    var rows = [
      ['Full name', display(i[f.name])],
      ['Email address', display(i[f.email])],
      ['Registration date', fmtDate(val(i, f.registeredAt))],
      ['Approval status', null, approvalBadge(i[f.approvalStatus])],
      ['Account activation status', null, acctBadge(i)]
    ];
    Object.keys(i).forEach(function (k) {
      if (used[k] || /pass|hash|token|secret|salt|credential/i.test(k)) return;
      var v = i[k];
      if (v !== null && typeof v === 'object') return;
      rows.push([humanize(k), isBlank(v) ? null : (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))]);
    });
    $('detailList').innerHTML = rows.map(function (r) {
      var body = r[2] ? r[2] : (r[1] !== null ? esc(r[1]) : '<span class="muted">Not provided</span>');
      return '<dt>' + esc(r[0]) + '</dt><dd>' + body + '</dd>';
    }).join('');

    var hint = $('detailHint'), act = $('activateBtn'), deact = $('deactivateBtn');
    act.hidden = true; deact.hidden = true; hint.hidden = true; hint.className = 'hint';
    var msg = '';
    if (!isApproved(i)) {
      msg = 'Account status can only be changed for approved analysts. Approval and rejection are handled on the Analyst Approval Requests page.';
    } else if (!actionsConfigured()) {
      msg = 'Account actions are pending integration. Set FIELDS.accountActive and STATUS_ACTION in script.js (analyst-management.js section).';
      hint.className = 'inline-note';
    } else {
      var s = acctState(i[f.accountActive]);
      if (s === 'active') deact.hidden = false;
      else if (s === 'inactive') act.hidden = false;
      else msg = 'The account status of this analyst could not be determined, so no account action is available.';
    }
    if (msg) { hint.textContent = msg; hint.hidden = false; }
    $('detailActions').hidden = false;
    act.disabled = state.busy; deact.disabled = state.busy;
  }

  function refreshSelected() {
    var fresh = findById(state.selected[CONFIG.FIELDS.id]);
    if (fresh) { state.selected = fresh; renderDetail(); }
  }
  function openDetail(id, trigger) {
    var item = findById(id);
    if (!item) return;
    state.selected = item; state.lastFocus = trigger;
    renderDetail();
    openModal($('detailModal'));
  }
  function closeDetail() {
    closeModal($('detailModal'));
    state.selected = null;
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }

  function openConfirm(action) {
    var f = CONFIG.FIELDS, i = state.selected;
    if (!i || !isApproved(i)) return;
    state.action = action;
    state.confirmFocus = document.activeElement;
    var name = display(i[f.name]) || display(i[f.email]) || 'this analyst';
    var on = action === 'activate';
    $('confirmTitle').textContent = on ? 'Activate this account?' : 'Deactivate this account?';
    $('confirmText').textContent = on
      ? 'Activating ' + name + ' restores their ability to sign in to the investigation workspace, subject to backend authorisation rules. Their approval status is not changed here.'
      : 'Deactivating ' + name + ' blocks their account access to the investigation workspace. Their approval status is not changed here.';
    var ok = $('confirmOk');
    ok.textContent = on ? 'Activate Account' : 'Deactivate Account';
    ok.className = 'btn ' + (on ? 'btn-primary' : 'btn-danger');
    $('confirmError').hidden = true;
    openModal($('confirmModal'));
  }
  function closeConfirm() {
    closeModal($('confirmModal'));
    if (state.confirmFocus && document.contains(state.confirmFocus)) state.confirmFocus.focus();
  }

  function submitAction() {
    if (state.busy || !state.selected || !isApproved(state.selected) || !actionsConfigured()) return;
    var f = CONFIG.FIELDS, a = CONFIG.STATUS_ACTION, i = state.selected, action = state.action;
    var body = {}; body[a.bodyField] = action === 'activate' ? a.activateValue : a.deactivateValue;
    var query = '?' + a.bodyField + '=' + body[a.bodyField];
    var path = CONFIG.ENDPOINTS.status.replace('{user_id}', encodeURIComponent(i[f.id]));
    var label = $('confirmOk').textContent;
    state.busy = true;
    $('confirmError').hidden = true;
    $('confirmOk').disabled = true; $('confirmCancel').disabled = true;
    $('activateBtn').disabled = true; $('deactivateBtn').disabled = true;
    $('confirmOk').textContent = 'Processing…';

    api(path + query, a.method, body).then(function (resp) {
      var name = display(i[f.name]) || 'Analyst';
      var serverMsg = resp && typeof resp === 'object' && typeof resp.message === 'string' ? resp.message : '';
      toast(serverMsg || (name + (action === 'activate' ? ' was activated.' : ' was deactivated.')), 'success');
      closeConfirm();
      state.busy = false;
      return load();
    }).catch(function (err) {
      if (err.status === 403) { showDenied(); return; }
      if (err.status === 401) return;
      $('confirmError').textContent = err.message;
      $('confirmError').hidden = false;
    }).then(function () {
      state.busy = false;
      $('confirmOk').disabled = false; $('confirmCancel').disabled = false;
      $('confirmOk').textContent = label;
      if (state.selected) renderDetail();
    });
  }

  /* ---------- navigation and init ---------- */
  function setSidebar(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('sidebarOverlay').hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', String(open));
    if (open) $('sidebar').querySelector('a, button').focus(); else $('menuBtn').focus();
  }
  function trapFocus(e) {
    var m = topModal();
    if (!m || e.key !== 'Tab') return;
    var els = m.querySelectorAll('button:not([disabled]):not([hidden]), textarea, input, select');
    if (!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function addOption(sel, value, text) {
    var o = document.createElement('option'); o.value = value; o.textContent = text; sel.appendChild(o);
  }

  function init() {
    $('logoutBtn').addEventListener('click', function () {
      if (!CONFIG.AUTH.loginPage || !CONFIG.AUTH.tokenKey) { toast('Logout needs AUTH.tokenKey and AUTH.loginPage in CONFIG.', 'error'); return; }
      clearSessionAndRedirect();
    });
    $('menuBtn').addEventListener('click', function () { setSidebar(true); });
    $('sidebarOverlay').addEventListener('click', function () { setSidebar(false); });

    var missing = missingConfig();
    if (missing.length) {
      $('integrationList').innerHTML = missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
      $('integrationPanel').hidden = false;
      $('dataArea').hidden = true;
      return;
    }
    if (!getToken()) { clearSessionAndRedirect(); return; }

    var s = CONFIG.STATUS_VALUES;
    [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']].forEach(function (p) {
      if (s[p[0]]) addOption($('approvalFilter'), s[p[0]], p[1]);
    });
    if (CONFIG.FIELDS.accountActive) { addOption($('accountFilter'), 'active', 'Active'); addOption($('accountFilter'), 'inactive', 'Inactive'); }
    else { $('accountFilter').disabled = true; }

    ['searchInput'].forEach(function (id) { $(id).addEventListener('input', renderTable); });
    ['approvalFilter', 'accountFilter'].forEach(function (id) { $(id).addEventListener('change', renderTable); });
    $('clearBtn').addEventListener('click', function () {
      $('searchInput').value = ''; $('approvalFilter').value = ''; $('accountFilter').value = '';
      renderTable(); $('searchInput').focus();
    });
    $('refreshBtn').addEventListener('click', load);
    $('retryBtn').addEventListener('click', load);
    $('tableBody').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-id]');
      if (b) openDetail(b.getAttribute('data-id'), b);
    });
    $('detailClose').addEventListener('click', closeDetail);
    $('detailCloseBtn').addEventListener('click', closeDetail);
    $('activateBtn').addEventListener('click', function () { if (!state.busy) openConfirm('activate'); });
    $('deactivateBtn').addEventListener('click', function () { if (!state.busy) openConfirm('deactivate'); });
    $('confirmCancel').addEventListener('click', function () { if (!state.busy) closeConfirm(); });
    $('confirmOk').addEventListener('click', submitAction);
    $('detailModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.busy) closeDetail(); });
    $('confirmModal').addEventListener('mousedown', function (e) { if (e.target === this && !state.busy) closeConfirm(); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !state.busy) {
        if (!$('confirmModal').hidden) closeConfirm();
        else if (!$('detailModal').hidden) closeDetail();
        else if ($('sidebar').classList.contains('is-open')) setSidebar(false);
      }
      trapFocus(e);
    });

    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

};

/* ===== analyst-profile.js ===== */
PAGE_SCRIPTS["analyst-profile.js"] = function (location, history) {
/* ==========================================================================
   FinIntel — Analyst Profile & Settings (vanilla JS)

   IMPORTANT — INTEGRATION STATUS
   No backend source files were supplied, so nothing below invents endpoint
   paths, HTTP methods, request keys, response fields or the token storage key.
   Every unknown value is `null` in CONFIG. Fill them from your FastAPI routes
   / Pydantic schemas (and from login.js / the Analyst Dashboard script for the
   token key). Until the access-critical values are filled the page shows a
   "configuration required" screen and keeps all profile content hidden.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Navigation (single source of truth) ---------- */
  const NAV = {
    dashboard: 'analyst-dashboard.html',
    queue: 'investigation-queue.html',
    cases: 'case-investigation.html',
    entity: 'entity-intelligence.html',
    reports: 'intelligence-reports.html',
    profile: 'analyst-profile.html',
    settings: 'analyst-settings.html',
    login: 'login.html'
  };

  /* ---------- Configuration ---------- */
  const CONFIG = {
    apiBaseUrl: 'http://127.0.0.1:8000',

    // Must match the Login Page and Analyst Dashboard token management exactly.
    auth: {
      storage: 'sessionStorage',   // 'localStorage' | 'sessionStorage' — match login.html
      tokenKey: 'finintel_token',            // CONFIGURE: key under which login stores the access token
      scheme: 'Bearer'           // Authorization header scheme
    },

    // CONFIGURE each: { path: '/your/path', method: 'GET' | 'PUT' | 'PATCH' | 'POST' }
    endpoints: {
      profile:        { path: '/api/v1/account/analyst/profile', method: 'GET' },  // authenticated analyst's account
      updateProfile:  { path: '/api/v1/account/analyst/profile', method: 'PATCH' },   // pending integration
      changePassword: { path: '/api/v1/account/analyst/change-password', method: 'POST' },   // pending integration
      notificationsRead:  { path: '/api/v1/account/analyst/preferences', method: 'GET' }, // pending integration
      notificationsWrite: { path: '/api/v1/account/analyst/preferences', method: 'PUT' }   // pending integration
    },

    // Response/request field mapping. `read` = dotted path in the response
    // (e.g. 'full_name' or 'user.full_name'); `write` = key in the update request.
    // A field is editable only if `write` is set AND endpoints.updateProfile is ready.
    fields: {
      fullName:       { read: 'full_name', write: 'full_name' },
      email:          { read: 'email' },
      mobile:         { read: 'mobile_number', write: 'mobile_number' },
      role:           { read: 'role' },
      createdAt:      { read: 'created_at' },
      approvalStatus: { read: 'approval_status' },   // named in the project brief
      isActive:       { read: 'is_active' },                // CONFIGURE (boolean or status string)
      lastLogin:      { read: 'last_login_at' }
    },

    // Access rules checked against the backend response (never browser storage).
    access: {
      requiredRole: 'analyst',              // CONFIGURE: exact role value for Financial Analyst
      approvedValue: 'approved',
      activeValues: [true, 'active']   // values of fields.isActive.read that mean "active"
    },

    // Request keys for the password-change endpoint.
    passwordFields: { currentPassword: 'current_password', newPassword: 'new_password' },

    // Notification preference mapping (response path + request key per preference).
    prefs: {
      emailNotifications:    { read: 'email_notifications', write: 'email_notifications' },
      caseAssignments: { read: 'case_assignments', write: 'case_assignments' },
      investigationUpdates: { read: 'investigation_updates', write: 'investigation_updates' },
      securityAlerts: { read: 'security_alerts', write: 'security_alerts' },
      platformAnnouncements: { read: 'platform_announcements', write: 'platform_announcements' }
    }
  };

  /* ---------- Helpers ---------- */
  const DASH = '—';
  const TABS = ['professional', 'security', 'notifications', 'account'];
  const PROFILE_INPUTS = ['fullName', 'email', 'mobile'];
  const PREF_KEYS = Object.keys(CONFIG.prefs);

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    profile: null,
    editing: false,
    busy: { profile: false, password: false, prefs: false },
    prefsBaseline: null,
    prefsReady: false,
    drawerReturnFocus: null
  };

  const isReady = (ep) => !!(ep && ep.path && ep.method);

  function getPath(obj, path) {
    if (!path || obj == null) return undefined;
    return String(path).split('.').reduce((acc, key) => (acc != null ? acc[key] : undefined), obj);
  }

  function isBlank(v) { return v === null || v === undefined || String(v).trim() === ''; }

  function display(v) {
    if (isBlank(v)) return DASH;
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }

  function humanize(v) {
    if (isBlank(v)) return DASH;
    const s = String(v).replace(/[_-]+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function fmtDate(v, withTime) {
    if (isBlank(v)) return DASH;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return DASH;
    try {
      return new Intl.DateTimeFormat(undefined, withTime
        ? { dateStyle: 'medium', timeStyle: 'short' }
        : { dateStyle: 'medium' }).format(d);
    } catch (e) { return d.toDateString(); }
  }

  function initials(name) {
    if (isBlank(name)) return DASH;
    const parts = String(name).trim().split(/\s+/);
    const first = parts[0].charAt(0);
    const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + last).toUpperCase();
  }

  /* ---------- Token management (must mirror login page) ---------- */
  const Token = {
    store() {
      try { return CONFIG.auth.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
      catch (e) { return null; }
    },
    get() {
      const s = this.store();
      if (!s || !CONFIG.auth.tokenKey) return null;
      try { return s.getItem(CONFIG.auth.tokenKey); } catch (e) { return null; }
    },
    clear() {
      const s = this.store();
      if (!s || !CONFIG.auth.tokenKey) return;
      try { s.removeItem(CONFIG.auth.tokenKey); } catch (e) { /* ignore */ }
    }
  };

  function redirectToLogin() { location.replace(NAV.login); }

  /* ---------- API client ---------- */
  class ApiError extends Error {
    constructor(kind, status, detail, fieldErrors) {
      super(kind);
      this.kind = kind;            // not-configured | unauthenticated | forbidden | not-found | validation | server | network | http
      this.status = status || 0;
      this.detail = detail || '';
      this.fieldErrors = fieldErrors || [];
    }
  }

  function buildError(status, data) {
    let detail = '';
    let fieldErrors = [];
    if (data && typeof data.detail === 'string') detail = data.detail;
    if (data && Array.isArray(data.detail)) {
      fieldErrors = data.detail.map((d) => {
        const loc = Array.isArray(d.loc) ? d.loc : [];
        return { field: String(loc[loc.length - 1] ?? ''), message: d.msg || 'Invalid value.' };
      });
    }
    let kind = 'http';
    if (status === 401) kind = 'unauthenticated';
    else if (status === 403) kind = 'forbidden';
    else if (status === 404) kind = 'not-found';
    else if (status === 422) kind = 'validation';
    else if (status >= 500) kind = 'server';
    return new ApiError(kind, status, detail, fieldErrors);
  }

  async function apiRequest(endpoint, body) {
    if (!isReady(endpoint)) throw new ApiError('not-configured');
    const token = Token.get();
    if (!token) throw new ApiError('unauthenticated', 401);

    const headers = { Accept: 'application/json', Authorization: CONFIG.auth.scheme + ' ' + token };
    const options = { method: endpoint.method.toUpperCase(), headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let res;
    try { res = await fetch(CONFIG.apiBaseUrl + endpoint.path, options); }
    catch (e) { throw new ApiError('network'); }

    let data = null;
    if (res.status !== 204) {
      try { data = await res.json(); } catch (e) { data = null; }
    }
    if (res.ok) return data;
    throw buildError(res.status, data);
  }

  function describeError(err, context) {
    switch (err && err.kind) {
      case 'network':
        return 'Unable to reach the FinIntel server. Check your connection and that the backend is running, then try again.';
      case 'unauthenticated':
        return 'Your session is no longer valid. Please log in again.';
      case 'forbidden':
        return 'You do not have permission to perform this action.';
      case 'not-found':
        return 'The requested ' + (context || 'resource') + ' could not be found.';
      case 'validation':
        return 'Some details are invalid. Please review the highlighted fields.';
      case 'server':
        return 'The server ran into a problem. Please try again shortly.';
      case 'not-configured':
        return 'This feature is pending backend integration.';
      default:
        return (err && err.detail) || 'Something went wrong. Please try again.';
    }
  }

  /* ---------- UI utilities ---------- */
  function toast(message, type) {
    const region = $('#toastRegion');
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.type = type || 'info';
    el.textContent = message;
    region.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }

  function formMessage(el, type, text) {
    if (!el) return;
    if (!text) { el.hidden = true; el.textContent = ''; return; }
    el.dataset.type = type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = text;
    el.hidden = false;
  }

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.classList.toggle('is-loading', busy);
    btn.setAttribute('aria-busy', busy ? 'true' : 'false');
    btn.disabled = busy;
  }

  function setFieldError(inputId, message) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(inputId + '-error');
    if (!input || !err) return;
    if (message) {
      err.textContent = message; err.hidden = false;
      input.setAttribute('aria-invalid', 'true');
    } else {
      err.textContent = ''; err.hidden = true;
      input.removeAttribute('aria-invalid');
    }
  }

  /* ---------- Page state (loading / config / error / forbidden) ---------- */
  function showState(kind, title, message, opts) {
    opts = opts || {};
    const card = $('#pageState');
    card.hidden = false;
    card.classList.toggle('is-config', kind === 'config');
    $('#profileContent').hidden = true;
    $('#stateSpinner').hidden = kind !== 'loading';
    $('#stateIcon').toggleAttribute('hidden', kind === 'loading');
    $('#stateTitle').textContent = title;
    $('#stateMessage').textContent = message;

    const list = $('#stateList');
    list.textContent = '';
    (opts.list || []).forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      list.appendChild(li);
    });
    list.hidden = !(opts.list && opts.list.length);

    const actions = $('#stateActions');
    actions.textContent = '';
    (opts.actions || []).forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ' + (a.primary ? 'btn-primary' : 'btn-ghost');
      b.textContent = a.label;
      b.addEventListener('click', a.onClick);
      actions.appendChild(b);
    });
  }

  function revealContent() {
    $('#pageState').hidden = true;
    $('#profileContent').hidden = false;
  }

  /* ---------- Config readiness & access verification ---------- */
  function configGaps() {
    const gaps = [];
    if (!CONFIG.auth.tokenKey) gaps.push('auth.tokenKey — the key your Login Page uses to store the token');
    if (!isReady(CONFIG.endpoints.profile)) gaps.push('endpoints.profile — path of the authenticated analyst profile endpoint');
    if (!CONFIG.fields.role.read) gaps.push('fields.role.read — response field holding the account role');
    if (!CONFIG.access.requiredRole) gaps.push('access.requiredRole — role value that means Financial Analyst');
    if (!CONFIG.fields.approvalStatus.read) gaps.push('fields.approvalStatus.read — response field holding approval status');
    if (!CONFIG.fields.isActive.read) gaps.push('fields.isActive.read — response field holding account activation');
    return gaps;
  }

  const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

  function isActiveValue(v) {
    return CONFIG.access.activeValues.some((a) =>
      typeof a === 'string' && typeof v === 'string' ? sameText(a, v) : a === v);
  }

  function verifyAccess(profile) {
    if (!profile || typeof profile !== 'object') {
      return { ok: false, title: 'Account could not be verified', message: 'The server returned an unexpected response.' };
    }
    const role = getPath(profile, CONFIG.fields.role.read);
    if (isBlank(role) || !sameText(role, CONFIG.access.requiredRole)) {
      return { ok: false, title: 'Analyst access only', message: 'This page is exclusively for Financial Analysts. Your account does not have analyst access.' };
    }
    const approval = getPath(profile, CONFIG.fields.approvalStatus.read);
    if (isBlank(approval) || !sameText(approval, CONFIG.access.approvedValue)) {
      return { ok: false, title: 'Account not approved', message: 'Your analyst account has not been approved by the Main Administrator yet.' };
    }
    const active = getPath(profile, CONFIG.fields.isActive.read);
    if (!isActiveValue(active)) {
      return { ok: false, title: 'Account inactive', message: 'Your analyst account is not currently active. Please contact the Main Administrator.' };
    }
    return { ok: true };
  }

  /* ---------- Rendering ---------- */
  function setBadge(el, label, tone) {
    el.textContent = label;
    if (tone) el.dataset.tone = tone; else delete el.dataset.tone;
  }

  function approvalTone(v) {
    if (isBlank(v)) return null;
    const s = String(v).toLowerCase();
    if (s === 'approved') return 'success';
    if (s === 'pending') return 'warn';
    if (s === 'rejected' || s === 'denied' || s === 'suspended') return 'danger';
    return null;
  }

  function renderProfile(p) {
    state.profile = p;
    const f = CONFIG.fields;
    const raw = {
      fullName: getPath(p, f.fullName.read),
      email: getPath(p, f.email.read),
      mobile: getPath(p, f.mobile.read),
      role: getPath(p, f.role.read),
      createdAt: getPath(p, f.createdAt.read),
      lastLogin: getPath(p, f.lastLogin.read),
      approval: getPath(p, f.approvalStatus.read),
      active: getPath(p, f.isActive.read)
    };

    const text = {
      fullName: display(raw.fullName),
      email: display(raw.email),
      role: humanize(raw.role),
      createdAt: fmtDate(raw.createdAt, false),
      lastLogin: fmtDate(raw.lastLogin, true),
      initials: initials(raw.fullName)
    };
    Object.keys(text).forEach((key) => {
      $$('[data-bind="' + key + '"]').forEach((el) => { el.textContent = text[key]; });
    });

    PROFILE_INPUTS.forEach((key) => {
      const input = $('[data-input="' + key + '"]');
      if (input) input.value = isBlank(raw[key]) ? '' : String(raw[key]);
    });

    $$('[data-badge="approval"]').forEach((el) => setBadge(el, humanize(raw.approval), approvalTone(raw.approval)));
    $$('[data-badge="active"]').forEach((el) => {
      if (isBlank(raw.active)) setBadge(el, DASH, null);
      else setBadge(el, isActiveValue(raw.active) ? 'Active' : 'Inactive', isActiveValue(raw.active) ? 'success' : 'danger');
    });

    refreshEditAvailability();
  }

  function clearRenderedData() {
    state.profile = null;
    $$('[data-bind]').forEach((el) => { el.textContent = DASH; });
    $$('[data-badge]').forEach((el) => setBadge(el, DASH, null));
    $$('[data-input]').forEach((el) => { el.value = ''; });
    $$('input[type="password"], input[data-toggled]').forEach((el) => { el.value = ''; });
  }

  /* ---------- Load account ---------- */
  async function loadAccount(silent) {
    if (!silent) showState('loading', 'Verifying your analyst account…', 'Please wait while we confirm your access.');
    try {
      const profile = await apiRequest(CONFIG.endpoints.profile);
      const check = verifyAccess(profile);
      if (!check.ok) {
        clearRenderedData();
        showState('forbidden', check.title, check.message, {
          actions: [{ label: 'Log out', primary: true, onClick: performLogout }]
        });
        return false;
      }
      renderProfile(profile);
      revealContent();
      return true;
    } catch (err) {
      handleLoadError(err);
      return false;
    }
  }

  function handleLoadError(err) {
    if (err.kind === 'unauthenticated') { Token.clear(); redirectToLogin(); return; }
    const retry = { label: 'Try again', primary: true, onClick: () => loadAccount(false) };
    if (err.kind === 'forbidden') {
      clearRenderedData();
      showState('forbidden', 'Access denied', 'The server did not allow this account to open the analyst workspace.', {
        actions: [{ label: 'Log out', primary: true, onClick: performLogout }]
      });
      return;
    }
    const titles = { 'not-found': 'Profile not found', network: 'Connection problem', server: 'Server error', validation: 'Unexpected response' };
    clearRenderedData();
    showState('error', titles[err.kind] || 'Unable to load your profile', describeError(err, 'profile'), { actions: [retry] });
  }

  /* ---------- Professional Information: edit / save ---------- */
  function editableKeys() {
    if (!isReady(CONFIG.endpoints.updateProfile)) return [];
    return PROFILE_INPUTS.filter((k) => !!CONFIG.fields[k].write);
  }

  function refreshEditAvailability() {
    const keys = editableKeys();
    const btn = $('#editProfileBtn');
    if (btn) btn.disabled = keys.length === 0;
    const pending = $('#profilePending');
    if (pending) pending.hidden = keys.length > 0;
  }

  function startEdit() {
    const keys = editableKeys();
    if (!keys.length) {
      formMessage($('#profileMsg'), 'error', 'Profile editing is not configured. Please contact the administrator.');
      return;
    }

    state.editing = true;
    keys.forEach((k) => {
      const input = $('[data-input="' + k + '"]');
      if (input) {
        input.readOnly = false;
        input.removeAttribute('aria-readonly');
      }
    });

    const actions = $('#profileActions');
    const editButton = $('#editProfileBtn');
    if (actions) actions.hidden = false;
    if (editButton) {
      editButton.hidden = true;
      editButton.disabled = false;
    }
    formMessage($('#profileMsg'), '', '');
    const firstInput = $('[data-input="' + keys[0] + '"]');
    if (firstInput) firstInput.focus();
  }

  function endEdit(restore) {
    state.editing = false;
    PROFILE_INPUTS.forEach((k) => {
      const i = $('[data-input="' + k + '"]');
      if (!i) return;
      i.readOnly = true;
      setFieldError(i.id, '');
    });
    $('#profileActions').hidden = true;
    $('#editProfileBtn').hidden = false;
    if (restore && state.profile) renderProfile(state.profile);
  }

  function validateProfile(keys) {
    let firstBad = null;
    const mark = (key, msg) => {
      const i = $('[data-input="' + key + '"]');
      setFieldError(i.id, msg);
      if (msg && !firstBad) firstBad = i;
    };
    PROFILE_INPUTS.forEach((k) => setFieldError('pf-' + k, ''));
    if (keys.includes('fullName')) {
      const v = $('[data-input="fullName"]').value.trim();
      if (v.length < 2) mark('fullName', 'Full name must contain at least 2 characters.');
      else if (v.length > 100) mark('fullName', 'Full name must be 100 characters or fewer.');
    }
    if (keys.includes('email')) {
      const v = $('[data-input="email"]').value.trim();
      if (!v) mark('email', 'Enter your email address.');
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) mark('email', 'Enter a valid email address.');
    }
    if (keys.includes('mobile')) {
      const v = $('[data-input="mobile"]').value.trim();
      // Keep this expression aligned with AnalystProfileIn.mobile_number.
      if (v && !/^\+?[0-9 ()-]{7,20}$/.test(v)) mark('mobile', 'Enter a valid mobile number.');
    }
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  async function saveProfile(e) {
    e.preventDefault();
    if (state.busy.profile || !state.editing) return;

    const keys = editableKeys();
    if (!keys.length || !validateProfile(keys)) return;

    // AnalystProfileIn accepts the complete profile payload. Always send both
    // writable fields: a partial payload can fail validation or clear the
    // unchanged mobile number because the backend schema defaults it to ''.
    const body = {
      full_name: $('[data-input="fullName"]').value.trim(),
      mobile_number: $('[data-input="mobile"]').value.trim()
    };

    const msg = $('#profileMsg');
    const currentName = String(getPath(state.profile, CONFIG.fields.fullName.read) ?? '').trim();
    const currentMobile = String(getPath(state.profile, CONFIG.fields.mobile.read) ?? '').trim();
    if (body.full_name === currentName && body.mobile_number === currentMobile) {
      formMessage(msg, 'info', 'No changes to save.');
      return;
    }

    const btn = $('#saveProfileBtn');
    state.busy.profile = true;
    setBusy(btn, true);
    formMessage(msg, '', '');

    try {
      // PATCH /api/v1/account/analyst/profile returns the updated analyst
      // profile after the backend commits and refreshes the SQLAlchemy user.
      const updated = await apiRequest(CONFIG.endpoints.updateProfile, body);
      if (!updated || typeof updated !== 'object' ||
          typeof updated.full_name !== 'string' || typeof updated.email !== 'string' ||
          !Object.prototype.hasOwnProperty.call(updated, 'mobile_number')) {
        throw new ApiError('validation', 200, 'The server returned an unexpected profile response.');
      }

      const access = verifyAccess(updated);
      if (!access.ok) {
        throw new ApiError('forbidden', 403, access.message);
      }

      // Render the authoritative response from the committed backend update.
      // A subsequent page refresh loads the same values through the GET route.
      renderProfile(updated);
      endEdit(false);
      formMessage($('#profileMsg'), 'success', updated.message || 'Your profile has been updated.');
      toast('Profile updated', 'success');
    } catch (err) {
      if (err.kind === 'unauthenticated') {
        Token.clear();
        redirectToLogin();
        return;
      }
      (err.fieldErrors || []).forEach((fe) => {
        const key = PROFILE_INPUTS.find((k) => CONFIG.fields[k].write === fe.field);
        if (key) setFieldError('pf-' + key, fe.message);
      });
      formMessage(msg, 'error', describeError(err, 'profile'));
    } finally {
      state.busy.profile = false;
      setBusy(btn, false);
    }
  }

  /* ---------- Account Security: password ---------- */
  const PW_RULES = {
    len: (p) => p.length >= 10,
    upper: (p) => /[A-Z]/.test(p),
    lower: (p) => /[a-z]/.test(p),
    digit: (p) => /\d/.test(p),
    symbol: (p) => /[^A-Za-z0-9]/.test(p)
  };

  function passwordScore(p) {
    if (!p) return 0;
    const met = Object.keys(PW_RULES).filter((k) => PW_RULES[k](p)).length;
    const total = met + (p.length >= 14 ? 1 : 0);
    if (total <= 2) return 1;
    if (total === 3) return 2;
    if (total === 4) return 3;
    return 4;
  }

  function updateStrength() {
    const p = $('#newPassword').value;
    const score = passwordScore(p);
    $('#strengthFill').dataset.level = String(score);
    $('#strengthText').textContent = ['—', 'Weak', 'Fair', 'Good', 'Strong'][score];
    $$('#reqList li').forEach((li) => {
      const ok = PW_RULES[li.dataset.req](p);
      li.classList.toggle('met', ok);
      li.querySelector('.req-state').textContent = ok ? ' (met)' : ' (not met)';
    });
  }

  function validatePasswordForm() {
    const cur = $('#currentPassword').value;
    const next = $('#newPassword').value;
    const conf = $('#confirmPassword').value;
    const errors = {};
    if (!cur) errors.currentPassword = 'Enter your current password.';
    if (!next) errors.newPassword = 'Enter a new password.';
    else if (!Object.keys(PW_RULES).every((k) => PW_RULES[k](next))) errors.newPassword = 'Your new password does not meet all the requirements below.';
    else if (cur && next === cur) errors.newPassword = 'Your new password must be different from your current password.';
    if (!conf) errors.confirmPassword = 'Confirm your new password.';
    else if (next && conf !== next) errors.confirmPassword = 'The passwords do not match.';
    return errors;
  }

  async function submitPassword(e) {
    e.preventDefault();
    if (state.busy.password) return;
    const msg = $('#passwordMsg');
    formMessage(msg, '', '');

    const errors = validatePasswordForm();
    ['currentPassword', 'newPassword', 'confirmPassword'].forEach((id) => setFieldError(id, errors[id] || ''));
    const firstBad = ['currentPassword', 'newPassword', 'confirmPassword'].find((id) => errors[id]);
    if (firstBad) { document.getElementById(firstBad).focus(); return; }

    if (!isReady(CONFIG.endpoints.changePassword) || !CONFIG.passwordFields.currentPassword || !CONFIG.passwordFields.newPassword) {
      formMessage(msg, 'info', 'Password change is pending backend integration. Your input is valid, but nothing was sent and your password has not changed.');
      return;
    }

    const btn = $('#passwordSubmit');
    state.busy.password = true; setBusy(btn, true);
    try {
      await changePassword($('#currentPassword').value, $('#newPassword').value);
      $('#passwordForm').reset();
      resetPasswordToggles();
      updateStrength();
      formMessage(msg, 'success', 'Your password has been changed.');
      toast('Password changed', 'success');
    } catch (err) {
      (err.fieldErrors || []).forEach((fe) => {
        const id = Object.keys(CONFIG.passwordFields).find((k) => CONFIG.passwordFields[k] === fe.field);
        if (id) setFieldError(id, fe.message);
      });
      // A 401/400 here may mean a wrong current password, so do not force a logout.
      let text = describeError(err, 'account');
      if (err.kind === 'unauthenticated') text = 'Your current password may be incorrect, or your session has expired. If this continues, log out and sign in again.';
      else if (err.detail && err.kind !== 'validation') text = err.detail;
      formMessage(msg, 'error', text);
    } finally {
      state.busy.password = false; setBusy(btn, false);
    }
  }

  // Isolated API call — pending integration until endpoints.changePassword and
  // passwordFields are configured. Passwords are never stored client-side.
  async function changePassword(currentPassword, newPassword) {
    const body = {};
    body[CONFIG.passwordFields.currentPassword] = currentPassword;
    body[CONFIG.passwordFields.newPassword] = newPassword;
    return apiRequest(CONFIG.endpoints.changePassword, body);
  }

  function resetPasswordToggles() {
    $$('[data-toggle-password]').forEach((btn) => {
      const input = document.getElementById(btn.dataset.togglePassword);
      input.type = 'password';
      btn.setAttribute('aria-pressed', 'false');
      btn.querySelector('use').setAttribute('href', '#i-eye');
      btn.setAttribute('aria-label', btn.getAttribute('aria-label').replace(/^Hide/, 'Show'));
    });
  }

  function wirePasswordToggles() {
    $$('[data-toggle-password]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.togglePassword);
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        btn.querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
        const label = btn.getAttribute('aria-label');
        btn.setAttribute('aria-label', show ? label.replace(/^Show/, 'Hide') : label.replace(/^Hide/, 'Show'));
      });
    });
  }

  /* ---------- Notification preferences ---------- */
  function prefConfigured(key) {
    return !!(CONFIG.prefs[key].read && CONFIG.prefs[key].write);
  }

  function readPrefs() {
    const out = {};
    $$('[data-pref]').forEach((el) => { out[el.dataset.pref] = el.checked; });
    return out;
  }

  function updatePrefsDirty() {
    const now = readPrefs();
    const dirty = state.prefsReady && state.prefsBaseline && PREF_KEYS.some((k) => now[k] !== state.prefsBaseline[k]);
    $('#notifSave').disabled = !dirty || state.busy.prefs;
  }

  async function loadNotificationPrefs() {
    const supported = isReady(CONFIG.endpoints.notificationsRead) && isReady(CONFIG.endpoints.notificationsWrite);
    const usable = PREF_KEYS.filter(prefConfigured);
    if (!supported || !usable.length) { $('#notifPending').hidden = false; return; }

    try {
      const data = await apiRequest(CONFIG.endpoints.notificationsRead);
      const baseline = {};
      $$('[data-pref]').forEach((el) => {
        const key = el.dataset.pref;
        if (!prefConfigured(key)) { el.disabled = true; return; }
        const v = getPath(data, CONFIG.prefs[key].read);
        if (typeof v === 'boolean') { el.checked = v; el.disabled = false; baseline[key] = v; }
        else { el.disabled = true; }
      });
      state.prefsBaseline = baseline;
      state.prefsReady = true;
      $('#notifPending').hidden = Object.keys(baseline).length > 0;
      updatePrefsDirty();
    } catch (err) {
      if (err.kind === 'unauthenticated') { Token.clear(); redirectToLogin(); return; }
      formMessage($('#notifMsg'), 'error', 'Your notification preferences could not be loaded. ' + describeError(err, 'preferences'));
    }
  }

  async function saveNotificationPrefs(e) {
    e.preventDefault();
    if (state.busy.prefs || !state.prefsReady) return;
    const btn = $('#notifSave');
    const msg = $('#notifMsg');
    const now = readPrefs();
    const body = {};
    Object.keys(state.prefsBaseline).forEach((k) => { body[CONFIG.prefs[k].write] = now[k]; });

    state.busy.prefs = true; setBusy(btn, true);
    formMessage(msg, '', '');
    try {
      await apiRequest(CONFIG.endpoints.notificationsWrite, body);
      state.prefsBaseline = Object.keys(state.prefsBaseline).reduce((acc, k) => { acc[k] = now[k]; return acc; }, {});
      formMessage(msg, 'success', 'Your notification preferences have been saved.');
      toast('Preferences saved', 'success');
    } catch (err) {
      if (err.kind === 'unauthenticated') { Token.clear(); redirectToLogin(); return; }
      formMessage(msg, 'error', 'Your preferences were not saved. ' + describeError(err, 'preferences'));
    } finally {
      state.busy.prefs = false; setBusy(btn, false); updatePrefsDirty();
    }
  }

  /* ---------- Tabs ---------- */
  function setTab(name, opts) {
    opts = opts || {};
    const settingsPage = /analyst-settings/.test(location.pathname + location.hash);
    if (!TABS.includes(name)) name = settingsPage ? 'security' : 'professional';
    $$('.tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && opts.focus) t.focus();
      if (on && opts.scroll && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    $$('.panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    if (opts.updateHash) {
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// or restricted */ }
    }
  }

  function wireTabs() {
    const settingsPage = /analyst-settings/.test(location.pathname + location.hash);
    if (settingsPage) {
      const professionalTab = $('#tab-professional');
      const professionalPanel = $('#panel-professional');
      if (professionalTab) professionalTab.hidden = true;
      if (professionalPanel) professionalPanel.hidden = true;
      const heading = $('.page-head h1'); if (heading) heading.textContent = 'Settings';
      const description = $('.page-head p'); if (description) description.textContent = 'Manage your account security, notification preferences and account controls.';
      const pageTitle = $('.topbar-page'); if (pageTitle) pageTitle.textContent = 'Settings';
      const profileLink = $('[data-nav=profile].side-link'); if (profileLink) profileLink.classList.remove('is-active');
      const settingsLink = $('[data-nav=settings].side-link'); if (settingsLink) settingsLink.classList.add('is-active');
    } else {
      // My Profile is intentionally limited to professional/account identity details.
      // Security, notification and account-management controls belong on Settings.
      ['security', 'notifications', 'account'].forEach((name) => {
        const tab = $('#tab-' + name);
        const panel = $('#panel-' + name);
        if (tab) tab.hidden = true;
        if (panel) panel.hidden = true;
      });
      const heading = $('.page-head h1'); if (heading) heading.textContent = 'My Profile';
      const description = $('.page-head p'); if (description) description.textContent = 'View and update your professional information and analyst account details.';
      const pageTitle = $('.topbar-page'); if (pageTitle) pageTitle.textContent = 'My Profile';
      const profileLink = $('[data-nav=profile].side-link'); if (profileLink) profileLink.classList.add('is-active');
      const settingsLink = $('[data-nav=settings].side-link'); if (settingsLink) settingsLink.classList.remove('is-active');
    }
    const tabs = $$('.tab').filter(t => !t.hidden);
    tabs.forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab, { updateHash: true })));
    $('.tablist').addEventListener('keydown', (e) => {
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0) return;
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      setTab(tabs[next].dataset.tab, { focus: true, updateHash: true, scroll: true });
    });
    window.addEventListener('hashchange', () => setTab(location.hash.slice(1), { scroll: true }));
    setTab(location.hash.slice(1));
  }

  /* ---------- Shell: nav links, drawer, user menu ---------- */
  function wireNavLinks() {
    $$('[data-nav]').forEach((a) => {
      const dest = NAV[a.dataset.nav];
      if (!dest) return;
      a.setAttribute('href', dest + (a.dataset.hash ? '#' + a.dataset.hash : ''));
    });
  }

  function openDrawer() {
    state.drawerReturnFocus = document.activeElement;
    document.body.classList.add('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'true');
    $('#mainWrap').inert = true;
    $('#drawerClose').focus();
  }

  function closeDrawer(returnFocus) {
    if (!document.body.classList.contains('drawer-open')) return;
    document.body.classList.remove('drawer-open');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    $('#mainWrap').inert = false;
    if (returnFocus !== false) {
      const target = state.drawerReturnFocus || $('#menuBtn');
      if (target && target.focus) target.focus();
    }
  }

  function closeUserMenu(returnFocus) {
    const menu = $('#userMenu');
    if (menu.hidden) return;
    menu.hidden = true;
    $('#userBtn').setAttribute('aria-expanded', 'false');
    if (returnFocus) $('#userBtn').focus();
  }

  function wireShell() {
    $('#menuBtn').addEventListener('click', openDrawer);
    $('#drawerClose').addEventListener('click', () => closeDrawer());
    $('#scrim').addEventListener('click', () => closeDrawer());
    // Same-page links (e.g. Settings) should close the drawer.
    $$('#sidebar a').forEach((a) => a.addEventListener('click', () => closeDrawer(false)));
    window.matchMedia('(min-width: 1025px)').addEventListener('change', (e) => { if (e.matches) closeDrawer(false); });

    const userBtn = $('#userBtn');
    userBtn.addEventListener('click', () => {
      const menu = $('#userMenu');
      const open = menu.hidden;
      menu.hidden = !open;
      userBtn.setAttribute('aria-expanded', String(open));
      if (open) { const first = menu.querySelector('a, button'); if (first) first.focus(); }
    });
    $$('#userMenu a').forEach((a) => a.addEventListener('click', () => closeUserMenu(false)));
    document.addEventListener('click', (e) => { if (!$('#userMenuWrap').contains(e.target)) closeUserMenu(false); });
    $('#userMenuWrap').addEventListener('focusout', (e) => {
      if (e.relatedTarget && !$('#userMenuWrap').contains(e.relatedTarget)) closeUserMenu(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#userMenu').hidden) closeUserMenu(true);
      else closeDrawer();
    });
  }

  /* ---------- Logout ---------- */
  function openLogoutDialog() {
    closeUserMenu(false);
    closeDrawer(false);
    const dlg = $('#logoutDialog');
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
      $('#logoutCancel').focus();
    } else if (window.confirm('Log out of FinIntel?')) {
      performLogout();
    }
  }

  function performLogout() {
    Token.clear();                       // same token store as Login Page / Dashboard
    clearRenderedData();
    $('#profileContent').hidden = true;  // nothing protected stays visible
    showState('loading', 'Signing you out…', 'Redirecting to the login page.');
    redirectToLogin();
  }

  function wireLogout() {
    $$('[data-action="logout"]').forEach((b) => b.addEventListener('click', openLogoutDialog));
    const dlg = $('#logoutDialog');
    $('#logoutCancel').addEventListener('click', () => dlg.close());
    $('#logoutConfirm').addEventListener('click', performLogout);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });  // backdrop click

    // Back/forward cache: never show protected content once the token is gone.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && !configGaps().length && !Token.get()) { clearRenderedData(); redirectToLogin(); }
    });
    // Token removed in another tab.
    window.addEventListener('storage', (e) => {
      if (CONFIG.auth.tokenKey && e.key === CONFIG.auth.tokenKey && !e.newValue) { clearRenderedData(); redirectToLogin(); }
    });
  }

  /* ---------- Boot ---------- */
  function wireForms() {
    // Delegate the Edit Profile click from the active SPA document. This avoids
    // binding to an inactive template when duplicate profile markup is retained.
    document.addEventListener('click', function (event) {
      const button = event.target && event.target.closest
        ? event.target.closest('#editProfileBtn')
        : null;
      if (!button || button.disabled || button.hidden) return;
      event.preventDefault();
      startEdit();
    }, true);

    $('#cancelProfileBtn').addEventListener('click', () => {
      formMessage($('#profileMsg'), '', '');
      endEdit(true);
      const editButton = $('#editProfileBtn');
      if (editButton) editButton.focus();
    });
    $('#profileForm').addEventListener('submit', saveProfile);

    wirePasswordToggles();
    $('#newPassword').addEventListener('input', () => { updateStrength(); setFieldError('newPassword', ''); });
    $('#currentPassword').addEventListener('input', () => setFieldError('currentPassword', ''));
    $('#confirmPassword').addEventListener('input', () => setFieldError('confirmPassword', ''));
    $('#passwordForm').addEventListener('submit', submitPassword);
    $('#passwordPending').hidden = isReady(CONFIG.endpoints.changePassword);

    $$('[data-pref]').forEach((el) => el.addEventListener('change', () => { formMessage($('#notifMsg'), '', ''); updatePrefsDirty(); }));
    $('#notifForm').addEventListener('submit', saveNotificationPrefs);
  }

  async function boot() {
    wireNavLinks();
    wireShell();
    wireTabs();
    wireForms();
    wireLogout();
    updateStrength();

    const gaps = configGaps();
    if (gaps.length) {
      showState('config', 'Backend configuration required',
        'This page cannot verify your analyst account yet. Set these values in the CONFIG object at the top of script.js (analyst-profile.js section) (no values were guessed):',
        { list: gaps });
      return;
    }
    if (!Token.get()) { redirectToLogin(); return; }

    const ok = await loadAccount(false);
    if (ok) loadNotificationPrefs();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

};

/* ===== audit-logs.js ===== */
PAGE_SCRIPTS["audit-logs.js"] = function (location, history) {
(function () {
  'use strict';

  /* =====================================================================
     CONFIGURATION — verify every value against the FastAPI audit routes and
     schemas. Values left as null are UNCONFIGURED. Nothing is requested
     until the required ones are set. This page is read-only: it only ever
     sends GET requests.
     ===================================================================== */
  var CONFIG = {
    API_BASE: 'http://127.0.0.1:8000',

    // Copy these exactly from your login page JavaScript.
    AUTH: {
      tokenKey: 'finintel_token',            // REQUIRED. Exact storage key the login page uses.
      storage: 'sessionStorage',   // 'localStorage' or 'sessionStorage' — match the login page.
      loginPage: 'login.html'            // REQUIRED. Actual login filename.
    },

    // REQUIRED. No audit endpoint has been confirmed yet — set the real path (GET only).
    ENDPOINT: { path: null },

    // '' = response body is itself an array; otherwise the property that holds the array.
    RESPONSE: { listKey: '' },

    // Field names in each audit record. Columns only appear for configured fields.
    FIELDS: {
      id: null,
      timestamp: null,           // REQUIRED.
      actor: null,
      actorRole: null,
      action: null,              // REQUIRED.
      category: null,            // Optional action category field.
      target: null,
      result: null,
      description: null,
      ip: null,                  // Shown in the details view only if set.
      metadata: null             // Optional object; shown with sensitive keys removed.
    },
    SHOW_IP_COLUMN: false,       // Keep false unless showing IP addresses in the table is appropriate.

    // Timestamps with an explicit zone (Z or ±hh:mm) are converted to the viewer's local time and the original
    // value is always kept in the details view. For timestamps WITHOUT a zone, the original text is shown
    // unchanged unless you confirm the backend stores UTC and set this to true.
    TIMESTAMP: { assumeUtcWhenNoZone: false },

    // Server-side filters. Set `param` ONLY to a query parameter the backend really supports.
    // A filter whose param is null is performed locally on the loaded records (and labelled as such),
    // if the matching FIELDS entry is set. Date filters appear only when a param is set.
    // `values`: fixed list of allowed values, or null to list the values seen in loaded records.
    FILTERS: {
      search:   { param: null },
      actorRole:{ param: null, values: null },
      category: { param: null, values: null },
      result:   { param: null, values: null },
      dateFrom: { param: null },
      dateTo:   { param: null }
    },

    // Pagination. mode: null (none), 'page' or 'offset'. Only set what the backend documents.
    PAGINATION: {
      mode: null,
      pageSize: null,            // Number sent as the size/limit.
      pageParam: null, sizeParam: null, firstPage: 1,   // mode 'page'
      offsetParam: null, limitParam: null,              // mode 'offset'
      totalPath: null,           // Path in the response to the total record count, if provided.
      hasMorePath: null          // Path in the response to a boolean "more pages" flag, if provided.
    },

    // Aggregate metrics. Set path to a real aggregate endpoint; leave null for "Unavailable".
    // Each field is a dotted path in that response. Counts are never derived from the paginated list.
    SUMMARY: {
      path: null,
      fields: { total: null, admin: null, accountChanges: null, security: null }
    }
  };

  /* ===================================================================== */

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], page: 1, total: null, hasMore: null, loading: false, reqId: 0, seen: { actorRole: {}, category: {}, result: {} }, visible: [], lastFocus: null, debounce: null };

  function storageObj() { return CONFIG.AUTH.storage === 'sessionStorage' ? window.sessionStorage : window.localStorage; }
  function getToken() { try { return storageObj().getItem(CONFIG.AUTH.tokenKey); } catch (e) { return null; } }
  function clearSessionAndRedirect() {
    try { if (CONFIG.AUTH.tokenKey) storageObj().removeItem(CONFIG.AUTH.tokenKey); } catch (e) { /* ignore */ }
    if (CONFIG.AUTH.loginPage) location.replace(CONFIG.AUTH.loginPage);
  }
  function missingConfig() {
    var m = [], P = CONFIG.PAGINATION;
    if (!CONFIG.AUTH.tokenKey) m.push('AUTH.tokenKey — exact token storage key used by the login page');
    if (!CONFIG.AUTH.loginPage) m.push('AUTH.loginPage — actual login page filename');
    if (!CONFIG.ENDPOINT.path) m.push('ENDPOINT.path — the verified audit log route');
    if (!CONFIG.FIELDS.timestamp) m.push('FIELDS.timestamp — timestamp field in each audit record');
    if (!CONFIG.FIELDS.action) m.push('FIELDS.action — action/event field in each audit record');
    if (P.mode === 'page' && (!P.pageParam || !P.sizeParam || !P.pageSize)) m.push('PAGINATION — mode "page" needs pageParam, sizeParam and pageSize');
    if (P.mode === 'offset' && (!P.offsetParam || !P.limitParam || !P.pageSize)) m.push('PAGINATION — mode "offset" needs offsetParam, limitParam and pageSize');
    return m;
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }
  function getPath(obj, path) {
    if (!path) return obj;
    return String(path).split('.').reduce(function (o, k) { return o !== null && o !== undefined ? o[k] : undefined; }, obj);
  }
  function humanize(k) {
    var s = String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  var SENSITIVE = /pass|hash|token|secret|credential|authorization|cookie|api[_-]?key|payload|request_body|response_body|otp|private/i;
  function toast(msg, type) {
    var t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    $('toastRegion').appendChild(t);
    setTimeout(function () { t.remove(); }, 6000);
  }

  var ZONE = /(Z|[+-]\d{2}:?\d{2})$/i;
  function fmtTime(raw) {
    if (isBlank(raw)) return null;
    var s = String(raw), hasZone = ZONE.test(s), d;
    if (hasZone) d = new Date(s);
    else if (CONFIG.TIMESTAMP.assumeUtcWhenNoZone) d = new Date(s.replace(' ', 'T') + 'Z');
    else return { text: s + ' (timezone not stated by backend)', raw: s };
    if (isNaN(d.getTime())) return { text: s, raw: s };
    return { text: d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZoneName: 'short' }), raw: s };
  }
  function timeHtml(raw) {
    var t = fmtTime(raw);
    return t ? '<time datetime="' + esc(t.raw) + '" title="Original: ' + esc(t.raw) + '">' + esc(t.text) + '</time>' : null;
  }
  function resultBadge(v) {
    if (isBlank(v)) return null;
    var s = String(v), cls = 'neutral';
    if (/^(success|succeeded|ok|allowed|granted|approved|completed)$/i.test(s)) cls = 'ok';
    else if (/(fail|denied|error|reject|block|forbid|invalid)/i.test(s)) cls = 'fail';
    return '<span class="badge badge-' + cls + '">' + esc(humanize(s)) + '</span>';
  }

  /* ---------- API (GET only) ---------- */
  function ApiError(status, message) { this.status = status; this.message = message; }
  function errorMessage(body, status) {
    if (body && body.detail) {
      if (typeof body.detail === 'string') return body.detail;
      if (Array.isArray(body.detail)) return body.detail.map(function (d) { return d && d.msg ? d.msg : 'Invalid value'; }).join('; ');
    }
    if (status === 404) return 'The audit log endpoint was not found (404). Check ENDPOINT.path.';
    if (status === 422) return 'The server rejected the request parameters (422). Check the filter and pagination settings in CONFIG.';
    if (status >= 500) return 'The server encountered an error (HTTP ' + status + '). Try again later.';
    return 'The server returned an error (HTTP ' + status + ').';
  }
  function apiGet(path, params) {
    var token = getToken();
    if (!token) { clearSessionAndRedirect(); return Promise.reject(new ApiError(401, 'Session missing.')); }
    var qs = params ? params.toString() : '';
    var url = CONFIG.API_BASE + path + (qs ? (path.indexOf('?') > -1 ? '&' : '?') + qs : '');
    return fetch(url, { method: 'GET', headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + token } }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        if (txt) { try { data = JSON.parse(txt); } catch (e) { data = null; } }
        if (res.status === 401) { clearSessionAndRedirect(); throw new ApiError(401, 'Your session has expired.'); }
        if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
        return data;
      });
    }, function () {
      throw new ApiError(0, 'Unable to reach the server at ' + CONFIG.API_BASE + '. Check that the backend is running.');
    });
  }
  function extractList(body) {
    var key = CONFIG.RESPONSE.listKey;
    if (Array.isArray(body)) return body;
    if (key && body && Array.isArray(body[key])) return body[key];
    throw new ApiError(0, 'Unexpected response format. Set RESPONSE.listKey in CONFIG to match the backend.');
  }

  /* ---------- filters ---------- */
  var FILTER_DEFS = [
    { key: 'actorRole', field: 'actorRole', el: 'roleFilter', wrap: 'roleField', label: 'actor role' },
    { key: 'category', field: 'category', el: 'categoryFilter', wrap: 'categoryField', label: 'action category' },
    { key: 'result', field: 'result', el: 'resultFilter', wrap: 'resultField', label: 'result' }
  ];
  function isServer(key) { return !!CONFIG.FILTERS[key].param; }
  function localFiltersActive() {
    var names = [], F = CONFIG.FIELDS;
    if (!isServer('search') && (F.actor || F.action || F.target)) names.push('search');
    FILTER_DEFS.forEach(function (d) { if (!isServer(d.key) && F[d.field]) names.push(d.label); });
    return names;
  }
  function serverFiltersActive() {
    return ['search', 'actorRole', 'category', 'result', 'dateFrom', 'dateTo'].filter(function (k) { return isServer(k); });
  }
  function buildFilterNote() {
    var l = localFiltersActive(), s = serverFiltersActive(), parts = [];
    if (s.length) parts.push('Filters sent to the server: ' + s.map(humanize).join(', ') + '.');
    if (l.length) parts.push('Filtering the currently loaded records only: ' + l.join(', ') + '.');
    $('filterNote').textContent = parts.join(' ');
  }
  function fillOptions(d) {
    var sel = $(d.el), cur = sel.value, cfg = CONFIG.FILTERS[d.key];
    var vals = cfg.values ? cfg.values.slice() : Object.keys(state.seen[d.key]);
    sel.innerHTML = '<option value="">All</option>' + vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(humanize(v)) + '</option>'; }).join('');
    if (vals.indexOf(cur) > -1) sel.value = cur;
  }
  function trackSeen() {
    var F = CONFIG.FIELDS;
    FILTER_DEFS.forEach(function (d) {
      if (!F[d.field]) return;
      state.items.forEach(function (i) { var v = i[F[d.field]]; if (!isBlank(v) && typeof v !== 'object') state.seen[d.key][String(v)] = 1; });
      fillOptions(d);
    });
  }
  function setupFilterUi() {
    var F = CONFIG.FIELDS;
    FILTER_DEFS.forEach(function (d) { $(d.wrap).hidden = !(isServer(d.key) || F[d.field]); });
    $('fromField').hidden = !CONFIG.FILTERS.dateFrom.param;
    $('toField').hidden = !CONFIG.FILTERS.dateTo.param;
    FILTER_DEFS.forEach(fillOptions);
    buildFilterNote();
  }

  function buildParams() {
    var p = new URLSearchParams(), Fl = CONFIG.FILTERS, P = CONFIG.PAGINATION;
    var add = function (param, v) { if (param && !isBlank(v)) p.set(param, v); };
    add(Fl.search.param, $('searchInput').value.trim());
    add(Fl.actorRole.param, $('roleFilter').value);
    add(Fl.category.param, $('categoryFilter').value);
    add(Fl.result.param, $('resultFilter').value);
    add(Fl.dateFrom.param, $('fromInput').value);
    add(Fl.dateTo.param, $('toInput').value);
    if (P.mode === 'page') { p.set(P.pageParam, String(state.page - 1 + (P.firstPage === 0 ? 0 : (P.firstPage || 1)))); p.set(P.sizeParam, String(P.pageSize)); }
    if (P.mode === 'offset') { p.set(P.offsetParam, String((state.page - 1) * P.pageSize)); p.set(P.limitParam, String(P.pageSize)); }
    return p;
  }

  function localMatches(i) {
    var F = CONFIG.FIELDS, q = $('searchInput').value.trim().toLowerCase();
    if (q && !isServer('search')) {
      var hay = [F.actor, F.action, F.target].filter(Boolean).map(function (k) { return String(i[k] === undefined || i[k] === null ? '' : i[k]).toLowerCase(); }).join(' ');
      if (hay.indexOf(q) < 0) return false;
    }
    for (var n = 0; n < FILTER_DEFS.length; n++) {
      var d = FILTER_DEFS[n], v = $(d.el).value;
      if (v && !isServer(d.key) && F[d.field] && String(i[F[d.field]]) !== v) return false;
    }
    return true;
  }

  /* ---------- rendering ---------- */
  function columns() {
    var F = CONFIG.FIELDS, c = [{ k: 'timestamp', label: 'Timestamp', f: F.timestamp }];
    if (F.actor) c.push({ k: 'actor', label: 'Actor', f: F.actor });
    if (F.actorRole) c.push({ k: 'role', label: 'Actor Role', f: F.actorRole });
    c.push({ k: 'action', label: 'Action', f: F.action });
    if (F.target) c.push({ k: 'target', label: 'Target / Resource', f: F.target });
    if (F.result) c.push({ k: 'result', label: 'Result', f: F.result });
    if (F.ip && CONFIG.SHOW_IP_COLUMN) c.push({ k: 'ip', label: 'IP Address', f: F.ip });
    c.push({ k: 'details', label: 'Details' });
    return c;
  }
  function showOnly(which) {
    ['loadingState', 'emptyState', 'errorState', 'tableWrap'].forEach(function (id) { $(id).hidden = id !== which; });
  }
  function renderPager(count) {
    var P = CONFIG.PAGINATION;
    if (!P.mode) { $('pager').hidden = true; return; }
    $('pager').hidden = false;
    var info = 'Page ' + state.page;
    if (state.total !== null && P.pageSize) info += ' of ' + Math.max(1, Math.ceil(state.total / P.pageSize));
    if (state.total !== null) info += ' · ' + state.total + ' total records';
    $('pagerInfo').textContent = info;
    $('prevBtn').disabled = state.loading || state.page <= 1;
    var more;
    if (state.total !== null) more = state.page * P.pageSize < state.total;
    else if (state.hasMore !== null) more = state.hasMore;
    else more = count >= P.pageSize;
    $('nextBtn').disabled = state.loading || !more;
  }
  function renderTable() {
    var cols = columns(), rows = state.items.filter(localMatches), nd = '<span class="muted">Not provided</span>';
    $('statusRegion').textContent = '';
    renderPager(state.items.length);
    if (!state.items.length) { $('emptyText').textContent = state.page > 1 ? 'This page has no audit events. Go back to the previous page.' : 'No audit events were returned by the backend.'; showOnly('emptyState'); return; }
    if (!rows.length) { $('emptyText').textContent = 'No loaded records match your search or filters.'; showOnly('emptyState'); return; }
    $('tableHead').innerHTML = cols.map(function (c) { return '<th scope="col">' + esc(c.label) + '</th>'; }).join('');
    $('tableBody').innerHTML = rows.map(function (i, idx) {
      return '<tr>' + cols.map(function (c) {
        var v = c.f ? i[c.f] : undefined, out;
        if (c.k === 'timestamp') out = timeHtml(v) || nd;
        else if (c.k === 'result') out = resultBadge(v) || nd;
        else if (c.k === 'details') out = '<button class="btn btn-secondary btn-sm" type="button" data-view="' + idx + '" aria-label="View details for event ' + esc(i[CONFIG.FIELDS.action] === undefined ? '' : i[CONFIG.FIELDS.action]) + '">View Details</button>';
        else out = isBlank(v) || typeof v === 'object' ? nd : esc(v);
        return '<td' + (c.k === 'details' ? ' class="cell-action"' : '') + ' data-label="' + esc(c.label) + '">' + out + '</td>';
      }).join('') + '</tr>';
    }).join('');
    state.visible = rows;
    showOnly('tableWrap');
    var local = localFiltersActive().length && rows.length !== state.items.length;
    $('statusRegion').textContent = 'Showing ' + rows.length + ' of ' + state.items.length + ' loaded records' + (local ? ' (local filters applied)' : '') + '.';
  }
  function showError(msg) { $('errorText').textContent = msg; showOnly('errorState'); $('pager').hidden = true; }
  function showDenied() {
    $('dataArea').hidden = true; $('deniedPanel').hidden = false;
    closeDetail(true);
    $('deniedPanel').focus();
  }

  function setStat(name, value, note) {
    var el = $('stat' + name);
    if (value === null || value === undefined) { el.textContent = 'Unavailable'; el.classList.add('is-unavailable'); $('note' + name).textContent = note || ''; }
    else { el.textContent = String(value); el.classList.remove('is-unavailable'); $('note' + name).textContent = ''; }
  }
  function loadSummary() {
    var S = CONFIG.SUMMARY, map = { Total: 'total', Admin: 'admin', Changes: 'accountChanges', Security: 'security' };
    var unavailable = function (note) { Object.keys(map).forEach(function (n) { setStat(n, null, note); }); };
    if (!S.path) { unavailable('No aggregate endpoint configured.'); return Promise.resolve(); }
    return apiGet(S.path).then(function (body) {
      Object.keys(map).forEach(function (n) {
        var path = S.fields[map[n]], v = path ? getPath(body, path) : undefined;
        setStat(n, typeof v === 'number' || typeof v === 'string' ? v : null, path ? 'Not returned by the backend.' : 'Field not configured.');
      });
    }).catch(function (err) {
      if (err.status === 403) { showDenied(); return; }
      if (err.status !== 401) unavailable('Aggregate data could not be loaded.');
    });
  }

  function load() {
    var id = ++state.reqId;
    state.loading = true; $('refreshBtn').disabled = true; showOnly('loadingState'); $('pager').hidden = true;
    return apiGet(CONFIG.ENDPOINT.path, buildParams()).then(function (body) {
      if (id !== state.reqId) return;
      $('deniedPanel').hidden = true; $('dataArea').hidden = false;
      state.items = extractList(body);
      var P = CONFIG.PAGINATION, t = P.totalPath ? getPath(body, P.totalPath) : undefined, h = P.hasMorePath ? getPath(body, P.hasMorePath) : undefined;
      state.total = typeof t === 'number' ? t : null;
      state.hasMore = typeof h === 'boolean' ? h : null;
      trackSeen();
      state.loading = false;
      renderTable();
    }).catch(function (err) {
      if (id !== state.reqId) return;
      state.loading = false;
      if (err.status === 401) return;
      if (err.status === 403) { showDenied(); return; }
      state.items = []; showError(err.message);
    }).then(function () { if (id === state.reqId) { state.loading = false; $('refreshBtn').disabled = false; } });
  }
  function reloadFromStart() { state.page = 1; load(); }

  /* ---------- details modal ---------- */
  function flat(obj, prefix, depth, out) {
    Object.keys(obj).forEach(function (k) {
      if (SENSITIVE.test(k)) return;
      var v = obj[k], label = prefix ? prefix + ' › ' + humanize(k) : humanize(k);
      if (v !== null && typeof v === 'object') { if (depth < 2 && !Array.isArray(v)) flat(v, label, depth + 1, out); return; }
      out.push([label, isBlank(v) ? null : String(v)]);
    });
    return out;
  }
  function openDetail(item, trigger) {
    var F = CONFIG.FIELDS, rows = [], used = {}, t = F.timestamp ? fmtTime(item[F.timestamp]) : null;
    var add = function (label, field, mono) { if (!field) return; used[field] = true; var v = item[field]; rows.push([label, isBlank(v) || typeof v === 'object' ? null : String(v), mono]); };
    add('Event ID', F.id, true);
    used[F.timestamp] = true;
    rows.push(['Timestamp', t ? t.text : null]);
    if (t) rows.push(['Original timestamp value', t.raw, true]);
    add('Actor', F.actor); add('Actor role', F.actorRole); add('Action', F.action); add('Category', F.category);
    add('Target / resource', F.target); add('Result', F.result); add('Description', F.description); add('IP address', F.ip, true);
    var html = rows.map(function (r) {
      return '<dt>' + esc(r[0]) + '</dt><dd' + (r[2] ? ' class="mono"' : '') + '>' + (r[1] !== null ? esc(r[1]) : '<span class="muted">Not provided</span>') + '</dd>';
    }).join('');
    var extra = [];
    if (F.metadata && item[F.metadata] && typeof item[F.metadata] === 'object') { used[F.metadata] = true; extra = extra.concat(flat(item[F.metadata], '', 0, [])); }
    var others = {};
    Object.keys(item).forEach(function (k) { if (!used[k]) others[k] = item[k]; });
    var more = flat(others, '', 0, []);
    if (extra.length || more.length) {
      html += '<dt class="detail-section">Additional information</dt>';
      html += extra.concat(more).map(function (r) {
        return '<dt>' + esc(r[0]) + '</dt><dd>' + (r[1] !== null ? esc(r[1]) : '<span class="muted">Not provided</span>') + '</dd>';
      }).join('');
    }
    $('detailList').innerHTML = html;
    state.lastFocus = trigger;
    $('detailModal').hidden = false;
    document.body.style.overflow = 'hidden';
    $('detailClose').focus();
  }
  function closeDetail(skipFocus) {
    if ($('detailModal').hidden) return;
    $('detailModal').hidden = true;
    document.body.style.overflow = '';
    if (!skipFocus && state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }

  /* ---------- navigation and init ---------- */
  function setSidebar(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('sidebarOverlay').hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', String(open));
    if (open) $('sidebar').querySelector('a, button').focus(); else $('menuBtn').focus();
  }
  function trapFocus(e) {
    if ($('detailModal').hidden || e.key !== 'Tab') return;
    var els = $('detailModal').querySelectorAll('button:not([disabled])');
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function onFilterChange(key) {
    if (isServer(key)) reloadFromStart(); else renderTable();
  }

  function init() {
    $('logoutBtn').addEventListener('click', function () {
      if (!CONFIG.AUTH.loginPage || !CONFIG.AUTH.tokenKey) { toast('Logout needs AUTH.tokenKey and AUTH.loginPage in CONFIG.', 'error'); return; }
      clearSessionAndRedirect();
    });
    $('menuBtn').addEventListener('click', function () { setSidebar(true); });
    $('sidebarOverlay').addEventListener('click', function () { setSidebar(false); });

    var missing = missingConfig();
    if (missing.length) {
      $('integrationList').innerHTML = missing.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
      $('integrationPanel').hidden = false; $('dataArea').hidden = true;
      return;
    }
    if (!getToken()) { clearSessionAndRedirect(); return; }

    setupFilterUi();
    $('filterForm').addEventListener('submit', function (e) { e.preventDefault(); });
    $('searchInput').addEventListener('input', function () {
      if (isServer('search')) { clearTimeout(state.debounce); state.debounce = setTimeout(reloadFromStart, 400); }
      else renderTable();
    });
    FILTER_DEFS.forEach(function (d) { $(d.el).addEventListener('change', function () { onFilterChange(d.key); }); });
    $('fromInput').addEventListener('change', reloadFromStart);
    $('toInput').addEventListener('change', reloadFromStart);
    $('clearBtn').addEventListener('click', function () {
      $('searchInput').value = ''; $('fromInput').value = ''; $('toInput').value = '';
      FILTER_DEFS.forEach(function (d) { $(d.el).value = ''; });
      reloadFromStart(); $('searchInput').focus();
    });
    $('refreshBtn').addEventListener('click', function () { load(); loadSummary(); });
    $('retryBtn').addEventListener('click', load);
    $('prevBtn').addEventListener('click', function () { if (state.page > 1) { state.page--; load(); } });
    $('nextBtn').addEventListener('click', function () { state.page++; load(); });
    $('tableBody').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-view]');
      if (b) { var item = state.visible[Number(b.getAttribute('data-view'))]; if (item) openDetail(item, b); }
    });
    $('detailClose').addEventListener('click', function () { closeDetail(); });
    $('detailCloseBtn').addEventListener('click', function () { closeDetail(); });
    $('detailModal').addEventListener('mousedown', function (e) { if (e.target === this) closeDetail(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('detailModal').hidden) closeDetail();
        else if ($('sidebar').classList.contains('is-open')) setSidebar(false);
      }
      trapFocus(e);
    });

    load();
    loadSummary();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

};

/* ===== case-investigation.js ===== */
PAGE_SCRIPTS["case-investigation.js"] = function (location, history) {
"use strict";

const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: 'finintel_token',                                  // MUST match login.js
  // Access rule, checked against GET /api/v1/auth/me (roles[], approval_status, is_active).
  analyst: { role: "analyst", approvalStatus: "approved" },
  endpoints: {
    me: "/api/v1/auth/me",
    list: "/api/v1/analyst/cases/mine",
    detail: "/api/v1/analyst/cases/{id}",
    assessment: "/api/v1/analyst/cases/{id}/assessment",
    evidenceFile: "/api/v1/analyst/cases/{id}/evidence/{fileId}",
    evidenceUpload: "/api/v1/analyst/cases/{id}/evidence",
    evidenceReview: "/api/v1/analyst/cases/{id}/evidence/{fileId}",
    entities: "/api/v1/analyst/entities",
    addNote: { path: "/api/v1/analyst/cases/{id}/notes", method: "POST" },
    update: { path: "/api/v1/analyst/cases/{id}", method: "PATCH" }
  },
  currency: "INR",
  nav: {
    dashboard: "analyst-dashboard.html", queue: "investigation-queue.html", cases: "case-investigation.html",
    entities: "entity-intelligence.html", reports: "intelligence-reports.html",
    profile: "analyst-profile.html", settings: "analyst-settings.html", login: "login.html"
  }
};

/* [field key, label, format, css class]. Keys are fields of the case response; report fields are merged in. */
const GROUPS = {
  header: [["case_reference", "Case Reference"], ["category", "Fraud Category"], ["status", "Investigation Status", "status", "status"], ["priority", "Priority", "status", "priority"], ["indicators", "Risk Indicators", "flags", "risk"], ["assigned_at", "Assigned Date", "date"], ["updated_at", "Last Updated", "time"]],
  overview: [["report_reference", "Report Reference"], ["incident_date", "Incident Date", "date"], ["incident_time", "Incident Time"], ["created_at", "Submitted Date", "date"], ["amount", "Amount Involved", "money"]],
  citizen: [["created_at", "Report Submission Date", "date"]],
  suspect: [["suspected_party", "Suspected Person or Organisation"], ["suspected_phone", "Phone Number"], ["suspected_email", "Email Address"], ["suspected_identifier", "UPI ID or Other Identifier"]],
  transaction: [["transaction_ref", "Transaction ID / UTR"], ["amount", "Amount", "money"], ["payment_method", "Payment Method"], ["provider", "Bank or Payment Provider"]]
};
const FLAGS = { repeated_transaction: "Repeated transaction", repeated_phone: "Repeated phone", repeated_email: "Repeated email",
  repeated_identifier: "Repeated identifier", high_amount: "High amount", has_evidence: "Has evidence" };
const KINDS = { assigned: "Assigned", note: "Note", findings: "Findings recorded", priority: "Priority changed", status: "Status changed", assessment: "Risk screening completed" };
const ENTITY_FIELDS = [["transaction", "transaction_ref", "Transaction"], ["phone", "suspected_phone", "Phone"], ["email", "suspected_email", "Email"],
  ["identifier", "suspected_identifier", "Identifier"], ["party", "suspected_party", "Party"]];

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const auth = {
  get: () => localStorage.getItem(CONFIG.tokenKey) || sessionStorage.getItem(CONFIG.tokenKey),
  clear() { localStorage.removeItem(CONFIG.tokenKey); sessionStorage.removeItem(CONFIG.tokenKey); }
};
const caseId = new URLSearchParams(location.search).get("id")?.trim();
const route = (path, fileId = "") => path.replace("{id}", encodeURIComponent(caseId)).replace("{fileId}", encodeURIComponent(fileId));
const label = value => String(value).replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
let currentCase = null, previewUrl = null;

function toLogin() {
  auth.clear();
  $("#content").hidden = true;
  location.replace(CONFIG.nav.login);
}

async function api(path, { method = "GET", body, file, query } = {}) {
  const token = auth.get();
  if (!token) { toLogin(); throw new Error("Your session has ended."); }
  const url = new URL(CONFIG.baseUrl + path);
  Object.entries(query || {}).forEach(([k, v]) => url.searchParams.set(k, v));
  let res;
  try {
    res = await fetch(url, {
      method, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) && { "Content-Type": "application/json" }) },
      body: body && (body instanceof FormData ? body : JSON.stringify(body))
    });
  } catch {
    throw new Error("Network error. Check your connection.");
  }
  if (res.status === 401) { toLogin(); throw new Error("Your session has expired."); }
  if (!res.ok) {
    const messages = {
      403: "You are not authorised to access this.",
      404: "Not found, or not available to your account.",
      422: "The server rejected the submitted value.",
      500: "The server had a problem."
    };
    const detail = await res.json().then(d => d?.detail).catch(() => null);
    const error = new Error(([409, 422].includes(res.status) && typeof detail === "string" && detail) || messages[res.status] || "The request failed.");
    error.status = res.status;
    throw error;
  }
  if (file) return res.blob();
  return res.status === 204 ? null : res.json();
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function show(value, format) {
  if (value === null || value === undefined || value === "") return "—";
  if (format === "flags") return Array.isArray(value) && value.length ? value.map(f => FLAGS[f] || label(f)).join(", ") : "None flagged";
  if (format === "status") return label(value);
  if (format === "date" || format === "time") {
    const date = new Date(value);
    if (isNaN(date)) return "—";
    return format === "time" ? date.toLocaleString() : date.toLocaleDateString(undefined, { dateStyle: "medium" });
  }
  if (format === "money" && Number.isFinite(Number(value)))
    return Number(value).toLocaleString(undefined, { style: "currency", currency: CONFIG.currency });
  return typeof value === "object" ? "—" : String(value);
}

function banner(text, isError) {
  const node = $("#banner");
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle("error", Boolean(isError));
}
const state = (name, text) => {
  const node = $(`[data-state="${name}"]`);
  node.textContent = text;
  node.hidden = !text;
};
function message(node, text, isError) {
  node.textContent = text;
  node.classList.toggle("error", Boolean(isError));
}

/* The case response keeps the report in a nested object; merge it so every field has one flat name */
const flatten = data => ({ ...data.report, ...data });

function renderCase(data) {
  currentCase = flatten(data);
  Object.entries(GROUPS).forEach(([group, rows]) => {
    $(`[data-group="${group}"]`).replaceChildren(...rows.map(([key, text, format, style]) => {
      const box = el("div");
      const dd = el("dd");
      dd.append(el("span", show(currentCase[key], format), style));
      box.append(el("dt", text), dd);
      return box;
    }));
  });
  state("transaction", "");
  $('[data-group="transaction"]').hidden = false;
  $("[data-title]").textContent = `Case ${show(currentCase.case_reference)}`;
  $("#description").textContent = show(currentCase.description);
  renderAssessment();
  renderActivity(data.history || []);
  renderControls();
}

function renderAssessment() {
  const a = currentCase.assessment;
  const host = $("#assessment");
  host.replaceChildren();
  if (!a) {
    state("assessment", "No assessment has been run for this case yet.");
    $("#runAssessment").textContent = "Run Risk Assessment";
    return;
  }

  const summary = el("div", null, "assessment-summary");
  const scoreText = a.classification === "insufficient_data"
    ? "Not scored — insufficient data"
    : `${show(a.score)} / 100`;
  summary.append(
    el("p", `Screening level: ${show(a.classification, "status")}`),
    el("p", `Screening score: ${scoreText}`),
    el("p", "Method: Transparent rule-based screening (not generative AI).")
  );
  host.append(summary);

  if (a.coverage) {
    const coverage = el(
      "p",
      `Data coverage: ${a.coverage.populated_fields}/${a.coverage.total_fields} structured fields populated; ${a.coverage.other_reports_checked} other visible reports checked.`,
      "text"
    );
    host.append(coverage);
  }

  host.append(el("h3", "Screening signals and contextual information"));
  if (Array.isArray(a.factors) && a.factors.length) {
    const list = el("ul", null, "list");
    a.factors.forEach(factor => {
      const item = el("li");
      const contribution = Number(factor.points) > 0
        ? `Score contribution: +${factor.points}`
        : "Context only — no score contribution";
      item.append(el("strong", `${factor.label} (${contribution})`),
        el("small", factor.detail));
      list.append(item);
    });
    host.append(list);
  } else {
    host.append(el("p", "No configured repeated-identifier screening signals were identified in the reports visible to this analyst."));
  }

  host.append(
    el("h3", "Assessment explanation"),
    el("p", show(a.explanation), "text"),
    el("small", "A screening score prioritises human review. It is not a probability of fraud or a finding of wrongdoing.")
  );
  if (a.assessed_at) host.append(el("small", `Last assessed: ${show(a.assessed_at, "time")}`));
  state("assessment", "");
  $("#runAssessment").textContent = "Re-run Risk Assessment";
}

/* Notes, findings and status are editable only while the case is open */
function renderControls() {
  const closed = currentCase.status === "closed";
  $("#runAssessment").disabled = closed;
  const allowed = currentCase.allowed_statuses || [];
  $("#note").disabled = $("#noteForm [type=submit]").disabled = $("#noteCancel").disabled = closed;
  if (closed) message($("#noteMsg"), "This case is closed.");
  const findings = $("#findings");
  if (document.activeElement !== findings) findings.value = currentCase.findings || "";
  findings.disabled = $("#findingsForm [type=submit]").disabled = closed;
  $("#currentStatus").textContent = show(currentCase.status, "status");
  const select = $("#nextStatus");
  select.replaceChildren(new Option(allowed.length ? "Select a status" : "No further status changes", ""));
  allowed.forEach(status => select.add(new Option(label(status), status)));
  select.disabled = $("#statusForm button").disabled = !allowed.length;
  $("#jumpStatus").hidden = !allowed.length;
}

function renderActivity(history) {
  const entry = (event, withKind) => {
    const li = el("li", withKind ? `${KINDS[event.kind] || label(event.kind)}: ${event.kind === "status" ? event.detail.replace(/_/g, " ") : event.detail}` : event.detail, "text");
    li.append(el("small", `${show(event.at, "time")}, ${event.by ?? "user not recorded"}`));
    return li;
  };
  const notes = history.filter(e => e.kind === "note").reverse();
  $("#notes").replaceChildren(...notes.map(e => entry(e, false)));
  state("notes", notes.length ? "" : "No investigation notes recorded.");
  $("#history").replaceChildren(...history.map(e => entry(e, true)));
  state("history", history.length ? "" : "No investigation history is available.");
}

function evidenceItem(item) {
  const li = el("li", null, "evidence-card");
  li.dataset.evidenceId = String(item.id);
  li.append(el("strong", item.name ?? "Unnamed file"),
    el("small", `Type: ${show(item.media_type)} · Size: ${Number.isFinite(item.size_bytes) ? Math.ceil(item.size_bytes / 1024) + " KB" : "—"}`));
  const meta = el("div", null, "evidence-meta");
  const statusLabel = { pending_review: "Pending review", verified: "Reviewed", rejected: "Rejected", needs_more_info: "More information needed" };
  const categoryLabel = { transaction_record: "Transaction record / receipt", bank_statement: "Bank statement", communication: "Communication / message", identity_document: "Identity document", other: "Other" };
  meta.append(el("span", `Category: ${categoryLabel[item.category] || "Other"}`),
    el("span", `Review status: ${statusLabel[item.review_status] || "Pending review"}`),
    el("span", `Integrity: ${item.integrity === "intact" ? "Hash matches baseline" : item.integrity === "mismatch" ? "HASH MISMATCH" : "File unavailable"}`, item.integrity === "mismatch" ? "integrity-warning" : ""));
  li.append(meta);
  if (item.sha256) {
    const hash = el("small", `SHA-256: ${item.sha256}`, "evidence-hash");
    hash.title = item.sha256;
    li.append(hash);
  }
  if (item.review_notes) li.append(el("p", `Analyst note: ${item.review_notes}`, "text"));
  const actions = el("div", null, "actions");
  const status = el("p", "", "msg");
  status.setAttribute("role", "status");
  ["Preview", "Download"].forEach(action => {
    const button = el("button", action, "btn ghost");
    button.type = "button";
    button.setAttribute("aria-label", `${action} ${item.name ?? "file"}`);
    button.addEventListener("click", async () => {
      button.disabled = true;
      message(status, "Fetching file…");
      try {
        const blob = await api(route(CONFIG.endpoints.evidenceFile, item.id), { file: true });
        message(status, "");
        if (action === "Download") {
          const link = el("a");
          link.href = URL.createObjectURL(blob);
          link.download = item.name ?? "evidence";
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        } else if (["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(blob.type)) {
          previewUrl = URL.createObjectURL(blob);
          const view = el(blob.type === "application/pdf" ? "iframe" : "img");
          view.src = previewUrl;
          view.title = view.alt = item.name ?? "Evidence";
          $("#previewBody").replaceChildren(view);
          $("#preview").showModal();
        } else message(status, "This file type cannot be previewed. Use Download.", true);
      } catch (error) {
        message(status, `File request failed. ${error.message}`, true);
      } finally {
        button.disabled = false;
      }
    });
    actions.append(button);
  });
  li.append(actions, status);

  const review = el("details", null, "evidence-review");
  const summary = el("summary", "Update evidence review");
  review.append(summary);
  const grid = el("div", null, "evidence-review-grid");
  const category = el("select");
  Object.entries(categoryLabel).forEach(([value, text]) => category.add(new Option(text, value)));
  category.value = item.category || "other";
  const reviewStatus = el("select");
  Object.entries(statusLabel).forEach(([value, text]) => reviewStatus.add(new Option(text, value)));
  reviewStatus.value = item.review_status || "pending_review";
  const notes = el("textarea");
  notes.rows = 2; notes.maxLength = 3000; notes.placeholder = "Record review observations or what needs verification.";
  notes.value = item.review_notes || "";
  const save = el("button", "Save review", "btn"); save.type = "button";
  const closed = currentCase?.status === "closed";
  category.disabled = reviewStatus.disabled = notes.disabled = save.disabled = closed;
  save.addEventListener("click", async () => {
    save.disabled = true; message(status, "Saving review…");
    try {
      await api(route(CONFIG.endpoints.evidenceReview, item.id), { method: "PATCH", body: {
        category: category.value, review_status: reviewStatus.value, notes: notes.value
      }});
      // Reload the case and evidence from the server before showing success.
      await refresh();
      message($("#evidenceUploadMsg"), "Evidence review saved and refreshed from the server.");
    } catch (error) {
      // Keep the error in the persistent message area; the evidence card may be re-rendered.
      message($("#evidenceUploadMsg"), `Review was not saved. ${error.message}`, true);
    } finally { save.disabled = currentCase?.status === "closed"; }
  });
  grid.append(category, reviewStatus, notes, save);
  review.append(grid, el("small", "‘Reviewed’ records an analyst decision; it does not independently authenticate the source or establish fraud."));
  li.append(review);

  if (Array.isArray(item.custody) && item.custody.length) {
    const custody = el("details", null, "evidence-custody");
    custody.append(el("summary", `Chain of custody (${item.custody.length} events)`));
    const list = el("ol");
    item.custody.forEach(entry => {
      const row = el("li", `${label(entry.action)} — ${entry.details}`);
      row.append(el("small", `${show(entry.at, "time")} · ${entry.by}`));
      list.append(row);
    });
    custody.append(list); li.append(custody);
  }
  return li;
}

function renderEvidence(items) {
  const container = $("#evidence");
  const scrollTop = window.scrollY;

  // Keep the expanded/collapsed state of each evidence panel across refreshes.
  const openById = new Map(
    [...container.querySelectorAll(":scope > .evidence-card")].map(card => [
      card.dataset.evidenceId,
      [...card.querySelectorAll("details")].map(panel => panel.open)
    ])
  );
  const activeCard = document.activeElement?.closest?.(".evidence-card");
  const activeId = activeCard?.dataset.evidenceId;
  const activeWasSave = !!document.activeElement?.matches?.(".evidence-review button");

  container.replaceChildren(...items.map(evidenceItem));

  for (const card of container.querySelectorAll(":scope > .evidence-card")) {
    const previous = openById.get(card.dataset.evidenceId);
    if (previous) {
      card.querySelectorAll("details").forEach((panel, index) => {
        panel.open = !!previous[index];
      });
    }
  }

  if (activeWasSave && activeId) {
    const updatedCard = [...container.querySelectorAll(":scope > .evidence-card")]
      .find(card => card.dataset.evidenceId === activeId);
    updatedCard?.querySelector(".evidence-review button")?.focus({ preventScroll: true });
  }

  // Restore after the browser has laid out the newly rendered evidence cards.
  requestAnimationFrame(() => window.scrollTo(0, scrollTop));

  state("evidence", items.length ? "" : "No supporting evidence has been attached to this case.");
  const closed = currentCase?.status === "closed";
  $("#evidenceUploadForm").querySelectorAll("input,select,textarea,button")
    .forEach(control => control.disabled = closed);
  if (closed) message($("#evidenceUploadMsg"), "This case is closed; evidence cannot be added or reviewed.");
}

$("#evidenceUploadForm").addEventListener("submit", async event => {
  event.preventDefault();
  const file = $("#evidenceUploadFile").files[0];
  if (!file) return message($("#evidenceUploadMsg"), "Choose an evidence file first.", true);
  if (file.size < 1 || file.size > 5 * 1024 * 1024) return message($("#evidenceUploadMsg"), "The file must be between 1 byte and 5 MB.", true);
  const form = event.currentTarget;
  const button = form.querySelector("[type=submit]");
  const data = new FormData();
  data.append("file", file);
  data.append("category", $("#evidenceUploadCategory").value);
  data.append("notes", $("#evidenceUploadNotes").value);
  button.disabled = true; message($("#evidenceUploadMsg"), "Uploading evidence…");
  try {
    await api(route(CONFIG.endpoints.evidenceUpload), { method: "POST", body: data });
    form.reset();
    await refresh();
    message($("#evidenceUploadMsg"), "Evidence uploaded. SHA-256 integrity baseline recorded.");
  } catch (error) {
    message($("#evidenceUploadMsg"), `Upload failed. ${error.message}`, true);
  } finally { button.disabled = currentCase?.status === "closed"; }
});

/* Other reports that mention the same value. A shared value is a prompt for review, not proof. */
async function loadEntities() {
  state("entities", "Loading…");
  const rows = [];
  try {
    for (const [type, field, text] of ENTITY_FIELDS) {
      const value = String(currentCase[field] ?? "").trim();
      if (value.length < 3) continue;
      const data = await api(CONFIG.endpoints.entities, { query: { q: value, type } });
      const others = Math.max(0, data.total_reports - 1);
      const li = el("li");
      li.append(el("strong", `${text}: ${value}`),
        el("small", others ? `Also mentioned in ${others} other report${others === 1 ? "" : "s"}` : "Not mentioned in any other report"));
      rows.push(li);
    }
    $("#entities").replaceChildren(...rows);
    state("entities", rows.length ? "" : "The report names no transaction, phone, email, identifier or party.");
  } catch (error) {
    $("#entities").replaceChildren();
    state("entities", `Could not load this section. ${error.message}`);
  }
}

/* Rule-based screening: transparent review prompts, never a fraud verdict. */
$("#runAssessment").addEventListener("click", async () => {
  const button = $("#runAssessment");
  if (!currentCase || currentCase.status === "closed") return;
  button.disabled = true;
  state("assessment", "Running screening rules against records visible to your account…");
  try {
    const result = await api(route(CONFIG.endpoints.assessment), { method: "POST" });
    const latest = await api(route(CONFIG.endpoints.detail));
    latest.assessment = result;
    renderCase(latest);
    renderEvidence(latest.evidence || []);
    state("assessment", "Risk screening completed and saved.");
  } catch (error) {
    state("assessment", `Assessment could not be completed. ${error.message}`);
    $("[data-state=assessment]").classList.add("error");
  } finally {
    button.disabled = currentCase?.status === "closed";
  }
});

/* Notes */
const note = $("#note");
const updateCount = () => $("#count").textContent = `${note.value.length} characters`;
note.addEventListener("input", updateCount);
$("#noteCancel").addEventListener("click", () => { note.value = ""; updateCount(); message($("#noteMsg"), ""); });

async function refresh() {
  const latest = await api(route(CONFIG.endpoints.detail));
  renderCase(latest);
  // Evidence is rendered separately from the case summary, so refresh it too.
  renderEvidence(Array.isArray(latest.evidence) ? latest.evidence : []);
  return latest;
}

$("#noteForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (note.disabled || !currentCase) return;
  const text = note.value.trim();
  if (text.length < 3) return message($("#noteMsg"), "A note needs at least 3 characters.", true);
  note.disabled = $("#noteForm [type=submit]").disabled = true;
  message($("#noteMsg"), "Saving…");
  try {
    const { path, method } = CONFIG.endpoints.addNote;
    await api(route(path), { method, body: { note: text } });
    note.value = "";
    updateCount();
    message($("#noteMsg"), "Note saved.");
    await refresh();
  } catch (error) {
    message($("#noteMsg"), `Note not saved. ${error.message}`, true);   // text is preserved
  } finally {
    if (currentCase.status !== "closed") note.disabled = $("#noteForm [type=submit]").disabled = false;
  }
});
addEventListener("beforeunload", event => {
  if ((note.value.trim() || ($("#findings").value.trim() !== (currentCase?.findings || "").trim())) && auth.get()) event.preventDefault();
});

/* Findings */
$("#findingsForm").addEventListener("submit", async event => {
  event.preventDefault();
  const box = $("#findings"), out = $("#findingsMsg");
  if (box.disabled || !currentCase) return;
  const text = box.value.trim();
  if (text.length < 10) return message(out, "Findings need at least 10 characters.", true);
  if (text === (currentCase.findings || "").trim()) return message(out, "These findings are already saved.");
  box.disabled = $("#findingsForm [type=submit]").disabled = true;
  message(out, "Saving…");
  try {
    const { path, method } = CONFIG.endpoints.update;
    await api(route(path), { method, body: { findings: text } });
    box.disabled = false;
    await refresh();
    message(out, "Findings saved.");
  } catch (error) {
    message(out, `Findings not saved. ${error.message}`, true);   // text is preserved
  } finally {
    if (currentCase.status !== "closed") box.disabled = $("#findingsForm [type=submit]").disabled = false;
  }
});

/* Confirmation dialog, used for status and logout */
function confirmAction(title) {
  const dialog = $("#confirm");
  $("#confirmTitle").textContent = title;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}

$("#statusForm").addEventListener("submit", async event => {
  event.preventDefault();
  const status = $("#nextStatus").value;
  const output = $("#statusForm .msg");
  const button = $("#statusForm button");
  if (button.disabled) return;
  if (!status) return message(output, "Select a status first.", true);
  if (!await confirmAction(`Change status to “${label(status)}”?`)) return;
  button.disabled = true;
  message(output, "Updating…");
  const { path, method } = CONFIG.endpoints.update;
  try {
    await api(route(path), { method, body: { status } });
  } catch (error) {
    button.disabled = false;
    return message(output, `Status not updated. ${error.message}`, true);
  }
  try {
    await refresh();
    message(output, "Status updated.");
  } catch {
    message(output, "Status updated, but the case could not be refreshed. Reload the page.", true);
  }
});

/* No case selected: list the cases assigned to this analyst */
async function loadAssigned() {
  $("#assigned").hidden = false;
  state("assigned", "Loading your assigned cases…");
  try {
    const data = await api(CONFIG.endpoints.list, { query: { sort: "updated_at", order: "desc", size: 100 } });
    const items = data.items.map(item => {
      const li = el("li");
      const link = el("a", `Case ${item.case_reference}`);
      link.href = `case-investigation.html?id=${encodeURIComponent(item.case_id)}`;
      li.append(el("strong"), el("small", `${item.category} · ${label(item.status)} · Priority ${label(item.priority)} · Assigned ${show(item.assigned_at, "date")} · Updated ${show(item.updated_at, "time")}`));
      li.firstChild.append(link);
      return li;
    });
    $("#assignedList").replaceChildren(...items);
    state("assigned", items.length ? (data.total > items.length ? `Showing the latest ${items.length} of ${data.total} cases.` : "")
      : "No cases are assigned to you. Claim a report from the Investigation Queue.");
  } catch (error) {
    state("assigned", `Could not load your cases. ${error.message}`);
  }
}

/* Fail closed: case data loads only after access and the case itself are confirmed */
async function start() {
  if (!auth.get()) return toLogin();
  $("#retry").hidden = true;
  $("#content").hidden = true;
  $("#assigned").hidden = true;
  banner("Loading…");
  try {
    const user = await api(CONFIG.endpoints.me);
    const roles = Array.isArray(user?.roles) ? user.roles.map(r => String(r).toLowerCase()) : [];
    const allowed = roles.includes(CONFIG.analyst.role) && user?.approval_status === CONFIG.analyst.approvalStatus && user?.is_active === true;
    if (!allowed) return banner("Access denied. An approved, active Financial Analyst account is required.", true);
    const name = String(user.full_name ?? "").trim();
    $("#initials").textContent = name.split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase() || "?";
    if (!caseId) { banner(""); return loadAssigned(); }
    const data = await api(route(CONFIG.endpoints.detail));
    $("#content").hidden = false;
    banner("");
    renderCase(data);
    renderEvidence(data.evidence || []);
    loadEntities();
  } catch (error) {
    banner(`Unable to open this case. ${error.message}`, true);
    $("#retry").hidden = false;
  }
}

/* Drawer, logout, preview cleanup */
const mobile = matchMedia("(max-width: 1024px)");
function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open;
  $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) setTimeout(() => $("#sidebar a").focus(), 220);
  else if (wasOpen) $("#menuBtn").focus();
}
$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));
$$("[data-logout]").forEach(button => button.addEventListener("click", async () => {
  setDrawer(false);
  if (await confirmAction("Log out of FinIntel?")) { note.value = ""; $("#findings").value = currentCase?.findings || ""; toLogin(); }
}));
$("#preview").addEventListener("close", () => { URL.revokeObjectURL(previewUrl); $("#previewBody").replaceChildren(); });
$("#retry").addEventListener("click", start);
$$("[data-nav]").forEach(link => link.href = CONFIG.nav[link.dataset.nav]);
addEventListener("pageshow", event => { if (event.persisted) start(); });
start();

};

/* ===== citizen-dashboard.js ===== */
PAGE_SCRIPTS["citizen-dashboard.js"] = function (location, history) {
'use strict';

const CONFIG = {
  baseUrl: 'http://127.0.0.1:8000',
  endpoints: { user: '/api/v1/auth/me', summary: '/api/v1/citizen/reports/summary', reports: '/api/v1/citizen/reports', notifications: '' },
  pages: {
    overview: 'citizen-dashboard.html', login: 'login.html',
    'report-fraud': 'report-fraud.html', 'my-reports': 'my-reports.html',
    'victim-assistance': 'victim-assistance.html',
    'citizen-profile': 'citizen-profile.html', 'citizen-settings': 'citizen-settings.html'
  }
};

// Match the verified FastAPI response models.
const ADAPTERS = {
  user: data => ({ name: data.full_name, role: Array.isArray(data.roles) ? data.roles[0] : data.role }),
  summary: data => ({ total: data.total ?? 0, review: data.review ?? 0, resolved: data.resolved ?? 0, pending: data.investigation ?? 0 }),
  reports: data => (Array.isArray(data.items) ? data.items : []).map(item => ({
    id: item.id, reference: item.reference, category: item.category,
    date: item.created_at, status: item.status
  })),
  notifications: data => null
};

// The only token access. Matches storeToken() in login.js.
const tokenStore = {
  get: () => sessionStorage.getItem('finintel_token'),
  clear: () => sessionStorage.removeItem('finintel_token')
};

const $ = id => document.getElementById(id);
const sidebar = $('sidebar');
const toggle = document.querySelector('.toggle');
const backdrop = document.querySelector('.backdrop');

function leave() {
  tokenStore.clear();
  document.body.hidden = true;
  location.replace(CONFIG.pages.login);
}

// Runs on first load and when the page is restored with the Back button
function guard() {
  if (!tokenStore.get()) { leave(); return false; }
  document.body.hidden = false;
  return true;
}

// Returns null when the endpoint is pending or the response is empty
async function api(name) {
  const path = CONFIG.endpoints[name];
  if (!path) return null;
  const response = await fetch(CONFIG.baseUrl + path, {
    headers: { Authorization: `Bearer ${tokenStore.get()}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 401 || response.status === 403) { leave(); throw new Error('auth'); }
  if (!response.ok) throw new Error('request');
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? ADAPTERS[name](JSON.parse(text)) : null;
}

function renderReports(reports) {
  if (!reports) {
    $('reports-state').textContent = 'Report data is not available yet.';
    return;
  }
  $('reports-state').hidden = true;
  if (!reports.length) { $('empty').hidden = false; return; }
  const body = $('table').querySelector('tbody');
  body.replaceChildren(...reports.map(report => {
    const row = document.createElement('tr');
    const cell = (label, content) => {
      const td = document.createElement('td');
      td.dataset.label = label;
      td.append(content);
      row.append(td);
    };
    const badge = document.createElement('span');
    badge.className = `badge ${String(report.status).toLowerCase().replace(/[\s_]+/g, '-')}`;
    badge.textContent = report.status;
    const link = document.createElement('a');
    link.href = `${CONFIG.pages['my-reports']}?id=${encodeURIComponent(report.id)}`;
    link.textContent = 'View Details';
    link.setAttribute('aria-label', `View details for report ${report.id}`);
    cell('Reference', report.reference || report.id);
    cell('Category', report.category);
    cell('Submitted', report.date);
    cell('Status', badge);
    cell('Action', link);
    return row;
  }));
  $('table').hidden = false;
}

function failed() {
  $('status').textContent = 'Some information could not be loaded. Check your connection and refresh.';
}

async function load() {
  // Confirm the role first, when the endpoint exists
  if (CONFIG.endpoints.user) {
    try {
      const user = await api('user');
      if (user?.role !== 'citizen') return leave();
      if (user.name) $('welcome').textContent = `Welcome, ${user.name}`;
    } catch {
      $('reports-state').textContent = 'Reports could not be loaded.';
      return failed();
    }
  }

  api('summary').then(summary => {
    ['total', 'review', 'resolved', 'pending'].forEach(key => {
      $(`stat-${key}`).textContent = summary?.[key] ?? '—';
    });
  }).catch(failed);

  api('reports').then(renderReports).catch(() => {
    $('reports-state').textContent = 'Reports could not be loaded.';
    failed();
  });

  api('notifications').then(data => {
    if (!data) return;
    document.querySelector('.dot').hidden = !(data.unread > 0);
    $('notices').textContent = data.items?.join(' • ') || 'No notifications.';
  }).catch(failed);
}

function setDrawer(open) {
  sidebar.classList.toggle('open', open);
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.shell').inert = open;
  if (open) sidebar.querySelector('nav a').focus();
}

document.querySelectorAll('[data-nav]').forEach(link => { link.href = CONFIG.pages[link.dataset.nav]; });
toggle.addEventListener('click', () => setDrawer(true));
backdrop.addEventListener('click', () => setDrawer(false));
sidebar.addEventListener('click', e => { if (e.target.closest('nav a, nav button')) setDrawer(false); });
matchMedia('(min-width: 921px)').addEventListener('change', () => setDrawer(false));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sidebar.classList.contains('open')) { setDrawer(false); toggle.focus(); }
  document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
});
document.addEventListener('click', e => {
  document.querySelectorAll('details[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  if (e.target.closest('[data-logout]')) {
    $('confirm').returnValue = '';
    $('confirm').showModal();
  }
});
$('confirm').addEventListener('close', () => { if ($('confirm').returnValue === 'logout') leave(); });

window.addEventListener('pageshow', e => { if (e.persisted) guard(); });
if (guard()) load();

};

/* ===== citizen-profile.js ===== */
PAGE_SCRIPTS["citizen-profile.js"] = function (location, history) {
"use strict";

/* Fill these from your FastAPI code. null = pending integration (no request is sent). */
const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: 'finintel_token',   // MUST match login.js and the dashboard
  citizenRole: "citizen",     // role value returned by your backend
  endpoints: {
    me: '/api/v1/auth/me',
    updateProfile: { path: null, method: null },
    changePassword: { path: null, method: null },
    getPreferences: null,
    savePreferences: null
  },
  // Fields returned by the currently implemented /auth/me endpoint.
  fields: { name: 'full_name', email: 'email', phone: null, role: 'roles', status: 'is_active', created: null },
  editable: [],                                 // e.g. ["name", "phone"]; never role or status
  passwordFields: { current: null, next: null },
  preferenceFields: { email: null, reports: null, security: null, announcements: null },
  nav: {
    dashboard: "citizen-dashboard.html", report: "report-fraud.html",
    reports: "my-reports.html", assistance: "victim-assistance.html", login: "login.html"
  }
};

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const getToken = () => localStorage.getItem(CONFIG.tokenKey) || sessionStorage.getItem(CONFIG.tokenKey);
let user = null;   // set only after the backend confirms a citizen

function toLogin() {
  localStorage.removeItem(CONFIG.tokenKey);
  sessionStorage.removeItem(CONFIG.tokenKey);
  location.replace(CONFIG.nav.login);
}

async function api(path, method = "GET", body) {
  const token = getToken();
  if (!token) { toLogin(); throw new Error("Your session has ended."); }
  let res;
  try {
    res = await fetch(CONFIG.baseUrl + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body)
    });
  } catch {
    throw new Error("Cannot reach the server. Check your connection and try again.");
  }
  if (res.status === 401) { toLogin(); throw new Error("Your session has expired."); }
  if (!res.ok) {
    const messages = {
      403: "You do not have permission to do this.",
      404: "The requested record or service was not found.",
      422: "Check the highlighted details and try again.",
      500: "The server had a problem. Try again later."
    };
    const error = new Error(messages[res.status] || "The request failed. Try again.");
    if (res.status === 422) error.detail = (await res.json().catch(() => ({}))).detail;
    throw error;
  }
  return res.status === 204 ? null : res.json();
}

function message(form, text, isError = false) {
  const el = $(".msg", form);
  el.textContent = text;
  el.classList.toggle("error", isError);
}

function fieldError(form, name, text = "") {
  const slot = $(`[data-error="${name}"]`, form);
  if (!slot) return;
  slot.textContent = text;
  form.elements[name].setAttribute("aria-invalid", String(Boolean(text)));
}

const clearErrors = form => $$("[data-error]", form).forEach(el => fieldError(form, el.dataset.error));

// FastAPI validation errors: detail[].loc ends with the field name
function serverErrors(form, detail, map) {
  if (!Array.isArray(detail)) return;
  detail.forEach(item => {
    const backendName = item.loc?.at(-1);
    const uiName = Object.keys(map).find(key => map[key] && map[key] === backendName);
    if (uiName) fieldError(form, uiName, item.msg);
  });
}

async function withLoading(button, label, task) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { await task(); }
  finally { button.disabled = false; button.textContent = original; }
}

function banner(text, isError = false) {
  const el = $("#banner");
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle("error", isError);
}

/* Profile */
const profileForm = $("#profileForm");

function renderProfile(data) {
  const raw = key => CONFIG.fields[key] ? data?.[CONFIG.fields[key]] : null;
  const value = key => {
    const v = raw(key);
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'boolean') return v ? 'Active' : 'Inactive';
    return v ?? '';
  };
  ["name", "email", "phone"].forEach(key => profileForm.elements[key].value = value(key));
  const created = new Date(value("created"));
  const shown = {
    name: value("name"), role: value("role"), status: value("status"),
    created: value("created") && !isNaN(created) ? created.toLocaleDateString(undefined, { dateStyle: "medium" }) : ""
  };
  $$("[data-value]").forEach(el => el.textContent = shown[el.dataset.value] || "Not available");
  const initials = value("name").trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase();
  $$("[data-initials]").forEach(el => el.textContent = initials || "?");
}

function setEditing(on) {
  CONFIG.editable
    .filter(key => ["name", "email", "phone"].includes(key))
    .forEach(key => profileForm.elements[key].readOnly = !on);
  $("#editBtn").hidden = on;
  $("#saveBtn").hidden = $("#cancelBtn").hidden = !on;
}

async function loadProfile() {
  if (!CONFIG.endpoints.me) {
    banner("Profile service is pending integration. No account information has been loaded.");
    return;
  }
  banner("Loading your profile…");
  try {
    const data = await api(CONFIG.endpoints.me);
    const role = String(data?.[CONFIG.fields.role] ?? "").toLowerCase();
    if (role !== CONFIG.citizenRole.toLowerCase()) {
      location.replace(CONFIG.nav.login);
      return;
    }
    user = data;
    renderProfile(user);
    const { path, method } = CONFIG.endpoints.updateProfile;
    $("#editBtn").disabled = !(path && method && CONFIG.editable.length);
    banner("");
  } catch (error) {
    banner(error.message, true);
  }
}

$("#editBtn").addEventListener("click", () => { message(profileForm, ""); setEditing(true); });
$("#cancelBtn").addEventListener("click", () => {
  clearErrors(profileForm); message(profileForm, ""); renderProfile(user); setEditing(false);
});

profileForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!user || $("#saveBtn").hidden) return;
  clearErrors(profileForm);
  const body = {};
  let valid = true;
  CONFIG.editable.filter(key => ["name", "email", "phone"].includes(key)).forEach(key => {
    const text = profileForm.elements[key].value.trim();
    const bad = !text
      || (key === "email" && !/^\S+@\S+\.\S+$/.test(text))
      || (key === "phone" && !/^\+?[\d\s-]{7,18}$/.test(text));
    if (bad) { fieldError(profileForm, key, "Enter a valid value."); valid = false; }
    body[CONFIG.fields[key]] = text;
  });
  if (!valid) return;
  withLoading($("#saveBtn"), "Saving…", async () => {
    try {
      const { path, method } = CONFIG.endpoints.updateProfile;
      await api(path, method, body);
      user = await api(CONFIG.endpoints.me);   // show what the server actually stored
      renderProfile(user);
      setEditing(false);
      message(profileForm, "Profile updated.");
    } catch (error) {
      serverErrors(profileForm, error.detail, CONFIG.fields);
      message(profileForm, error.message, true);
    }
  });
});

/* Password */
const passwordForm = $("#passwordForm");
const rules = {
  length: p => p.length >= 10,
  case: p => /[a-z]/.test(p) && /[A-Z]/.test(p),
  number: p => /\d/.test(p),
  symbol: p => /[^A-Za-z0-9\s]/.test(p)
};

passwordForm.elements.next.addEventListener("input", event => {
  $$("[data-rule]").forEach(li => li.classList.toggle("met", rules[li.dataset.rule](event.target.value)));
});

$$(".pw button").forEach(button => button.addEventListener("click", () => {
  const input = button.previousElementSibling;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  button.textContent = show ? "Hide" : "Show";
  button.setAttribute("aria-pressed", String(show));
  button.setAttribute("aria-label", button.getAttribute("aria-label").replace(/^(Show|Hide)/, button.textContent));
}));

/* PENDING INTEGRATION until endpoints.changePassword and passwordFields are filled in */
async function changePassword(current, next) {
  const { path, method } = CONFIG.endpoints.changePassword;
  const names = CONFIG.passwordFields;
  if (!path || !method || !names.current || !names.next || !user) {
    throw new Error("Password change is not connected yet. Your password was not changed.");
  }
  await api(path, method, { [names.current]: current, [names.next]: next });
}

passwordForm.addEventListener("submit", event => {
  event.preventDefault();
  clearErrors(passwordForm);
  message(passwordForm, "");
  const { current, next, confirm } = passwordForm.elements;
  const errors = {};
  if (!current.value) errors.current = "Enter your current password.";
  if (!Object.values(rules).every(test => test(next.value))) errors.next = "Meet all the password requirements.";
  else if (next.value === current.value) errors.next = "Choose a password different from your current one.";
  if (!confirm.value || confirm.value !== next.value) errors.confirm = "Passwords do not match.";
  Object.entries(errors).forEach(([name, text]) => fieldError(passwordForm, name, text));
  if (Object.keys(errors).length) return passwordForm.elements[Object.keys(errors)[0]].focus();

  withLoading($("[type=submit]", passwordForm), "Changing…", async () => {
    try {
      await changePassword(current.value, next.value);
      passwordForm.reset();
      $$("[data-rule]").forEach(li => li.classList.remove("met"));
      message(passwordForm, "Password changed.");
    } catch (error) {
      serverErrors(passwordForm, error.detail, CONFIG.passwordFields);
      message(passwordForm, error.message, true);
    }
  });
});

/* Notification preferences */
const prefForm = $("#prefForm");
const prefKeys = () => Object.entries(CONFIG.preferenceFields).filter(([, field]) => field);

async function loadPreferences() {
  const get = CONFIG.endpoints.getPreferences;
  const save = CONFIG.endpoints.savePreferences;
  if (!user || !get || !save.path || !save.method || !prefKeys().length) return;
  try {
    const data = await api(get);
    prefKeys().forEach(([key, field]) => {
      prefForm.elements[key].checked = Boolean(data?.[field]);
      prefForm.elements[key].disabled = false;
    });
    $("[type=submit]", prefForm).disabled = false;
    $("#prefNote").hidden = true;
  } catch (error) {
    message(prefForm, error.message, true);
  }
}

prefForm.addEventListener("submit", event => {
  event.preventDefault();
  const body = Object.fromEntries(prefKeys().map(([key, field]) => [field, prefForm.elements[key].checked]));
  withLoading($("[type=submit]", prefForm), "Saving…", async () => {
    try {
      const { path, method } = CONFIG.endpoints.savePreferences;
      await api(path, method, body);
      message(prefForm, "Preferences saved.");
    } catch (error) {
      message(prefForm, error.message, true);
    }
  });
});

prefForm.addEventListener("change", () => message(prefForm, "Unsaved changes."));

/* Sections */
const tabs = $$("[role=tab]");
const sections = tabs.map(tab => tab.getAttribute("aria-controls"));

function showSection(id) {
  if (!sections.includes(id)) id = "personal";
  $$("#sidebar nav a[data-tab]").forEach(a => {
    if ((a.dataset.tab === "notifications") === (id === "notifications")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  tabs.forEach(tab => {
    const active = tab.getAttribute("aria-controls") === id;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    $("#" + tab.getAttribute("aria-controls")).hidden = !active;
  });
  $("#sectionSelect").value = id;
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => showSection(sections[index]));
  tab.addEventListener("keydown", event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length];
    next.click();
    next.focus();
  });
});
$("#sectionSelect").addEventListener("change", event => showSection(event.target.value));
$$("[data-tab]").forEach(link => link.addEventListener("click", event => {
  event.preventDefault();
  showSection(link.dataset.tab);
  $(".account").open = false;
  setDrawer(false);
}));

/* Drawer */
const mobile = matchMedia("(max-width: 900px)");

function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open;
  $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) setTimeout(() => $("#sidebar a").focus(), 220);
  else if (wasOpen) $("#menuBtn").focus();
}

$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));

/* Logout */
const dialog = $("#logoutDialog");
$$("[data-logout]").forEach(button => button.addEventListener("click", () => {
  setDrawer(false);
  dialog.returnValue = "";
  dialog.showModal();
}));
dialog.addEventListener("close", () => { if (dialog.returnValue === "confirm") toLogin(); });

/* Start */
$$("[data-nav]").forEach(link => link.href = CONFIG.nav[link.dataset.nav]);
showSection(location.hash.slice(1));
if (!getToken()) toLogin();
else loadProfile().then(loadPreferences);

};

/* ===== entity-intelligence.js ===== */
PAGE_SCRIPTS["entity-intelligence.js"] = function (location, history) {
"use strict";

const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: "finintel_token",
  analyst: { role: "analyst", approvalStatus: "approved", active: true },
  endpoints: {
    me: "/api/v1/auth/me",
    search: "/api/v1/analyst/entities",
    detail: "/api/v1/analyst/entity-intelligence/detail"
  },
  typeValues: {
    "Transaction ID": "transaction",
    "Phone Number": "phone",
    "Email Address": "email",
    "UPI / Other Identifier": "identifier",
    "Person / Organisation": "party"
  },
  nav: {
    dashboard: "analyst-dashboard.html", queue: "investigation-queue.html", cases: "case-investigation.html",
    entities: "entity-intelligence.html", reports: "intelligence-reports.html",
    profile: "analyst-profile.html", settings: "analyst-settings.html", login: "login.html"
  }
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const auth = {
  get: () => localStorage.getItem(CONFIG.tokenKey) || sessionStorage.getItem(CONFIG.tokenKey),
  clear() { localStorage.removeItem(CONFIG.tokenKey); sessionStorage.removeItem(CONFIG.tokenKey); }
};
const display = value => value === null || value === undefined || value === "" ? "—" : String(value);
const date = value => value && !Number.isNaN(new Date(value).getTime())
  ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
let verified = false, selection = 0, searchRun = 0;
let graph = { nodes: [], edges: [] };
const view = { x: 0, y: 0, scale: 1 };

function toLogin() {
  auth.clear();
  if ($("#content")) $("#content").hidden = true;
  location.replace(CONFIG.nav.login);
}

async function api(path, query = {}) {
  const token = auth.get();
  if (!token) { toLogin(); throw new Error("Your session has ended. Sign in again."); }
  const url = new URL(CONFIG.baseUrl + path);
  Object.entries(query).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, value);
  });
  let response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new Error("Network error. Check that the FinIntel backend is running.");
  }
  if (response.status === 401) { toLogin(); throw new Error("Your session has expired. Sign in again."); }
  if (!response.ok) {
    let message = ({ 403: "Your account is not authorised for Entity Intelligence.",
      404: "The requested entity was not found in records available to your account.",
      422: "Enter a valid identifier (at least 3 characters) and choose a supported entity type.",
      503: "The database is currently unavailable." })[response.status] || `The server returned ${response.status}.`;
    try { const body = await response.json(); if (body.detail) message = typeof body.detail === "string" ? body.detail : message; } catch {}
    throw new Error(message);
  }
  return response.json();
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function svg(tag, attributes = {}, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  if (text !== null && text !== undefined) node.textContent = text;
  return node;
}
function state(name, message) {
  const node = $(`[data-state="${name}"]`);
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
}
function banner(message, isError = false) {
  const node = $("#banner");
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("error", isError);
}
function details(target, rows) {
  target.replaceChildren(...rows.map(([label, value]) => {
    const item = el("div");
    item.append(el("dt", label), el("dd", display(value)));
    return item;
  }));
}
function caseLink(id) {
  const link = el("a", "Open case");
  link.href = `${CONFIG.nav.cases}?id=${encodeURIComponent(id)}`;
  return link;
}

const STYLES = [
  ["Bank Account", "#1D4ED8", 4, 45], ["UPI / Other Identifier", "#0F766E", 4, 0],
  ["Investigation Case", "#7C2D12", 4, 45],
  ["Phone Number", "#7C3AED", 3, -90], ["Email Address", "#B45309", 6, 0],
  ["Person / Organisation", "#102A43", 8, 22.5], ["Transaction ID", "#047857", 0, 0], ["Other", "#64748B", 0, 0]
];
const styleFor = type => STYLES.find(([label]) => label.toLowerCase() === String(type).toLowerCase()) || STYLES.at(-1);
function shape(type, radius) {
  const [label, fill, sides, rotation] = styleFor(type);
  if (label === "Investigation Case") return svg("rect", { x: -radius * 1.35, y: -radius * 0.82,
    width: radius * 2.7, height: radius * 1.64, rx: 6, fill, stroke: "#fff", "stroke-width": 2 });
  if (!sides) return svg("circle", { r: radius, fill, ...(label === "Other" && { "stroke-dasharray": "4 3" }) });
  const points = Array.from({ length: sides }, (_, i) => {
    const angle = (rotation + 360 / sides * i) * Math.PI / 180;
    return `${radius * 1.15 * Math.cos(angle)},${radius * 1.15 * Math.sin(angle)}`;
  }).join(" ");
  return svg("polygon", { points, fill });
}

$("#legend").append(...STYLES.filter(([label]) => label !== "Bank Account" && label !== "Other").map(([label]) => {
  const item = el("li");
  const icon = svg("svg", { viewBox: "-12 -12 24 24", "aria-hidden": "true" });
  icon.append(shape(label, 9));
  item.append(icon, label);
  return item;
}));

function layout(centreId) {
  const centre = graph.nodes.find(node => node.id === String(centreId)) || graph.nodes[0];
  if (!centre) return;

  const near = new Set(graph.edges.flatMap(edge =>
    edge.source === centre.id ? [edge.target] :
    edge.target === centre.id ? [edge.source] : []
  ));
  const others = graph.nodes.filter(node => node.id !== centre.id);
  const inner = others.filter(node => near.has(node.id));
  const outer = others.filter(node => !near.has(node.id));

  // Keep the selected entity at the origin. For the common two-neighbour
  // case, put the connected entities left and right rather than vertically.
  Object.assign(centre, { x: 0, y: 0 });
  const placeRing = (ring, radius, startAngle = -Math.PI / 2) => {
    if (!ring.length) return;
    if (ring.length === 1) {
      Object.assign(ring[0], { x: radius, y: 0 });
      return;
    }
    const step = (Math.PI * 2) / ring.length;
    ring.forEach((node, index) => {
      const angle = startAngle + index * step;
      Object.assign(node, {
        x: radius * Math.cos(angle),
        y: radius * Math.sin(angle)
      });
    });
  };

  const innerRadius = Math.max(190, 105 + inner.length * 34);
  const innerStart = inner.length === 2 ? 0 : -Math.PI / 2;
  placeRing(inner, innerRadius, innerStart);

  // Entities not directly connected to the selected node are placed on an
  // outer ring, preserving only relationships actually returned by the API.
  if (outer.length) {
    const outerRadius = innerRadius + Math.max(165, outer.length * 42);
    placeRing(outer, outerRadius, -Math.PI / 2 + (inner.length ? Math.PI / inner.length : 0));
  }
}
const applyView = () => $("#graph > g")?.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.scale})`);
function syncGraphViewport() {
  const canvas = $("#graph");
  if (!canvas) return null;

  // The graph is sometimes initialized immediately after its parent is
  // revealed by the access check. In that frame, SVG can still report a
  // zero-sized box. Give it a real layout size and retry on the next frame.
  canvas.removeAttribute("hidden");
  canvas.style.setProperty("display", "block", "important");
  canvas.style.width = "100%";
  canvas.style.height = "min(65vh, 500px)";
  canvas.style.minHeight = "320px";

  const box = canvas.getBoundingClientRect();
  const parentWidth = canvas.parentElement?.getBoundingClientRect().width || 0;
  const width = Math.max(320, Math.round(box.width || parentWidth || 640));
  const height = Math.max(320, Math.round(box.height || Math.min(window.innerHeight * 0.65, 500) || 360));
  canvas.setAttribute("width", String(width));
  canvas.setAttribute("height", String(height));
  canvas.setAttribute("viewBox", `0 0 ${width} ${height}`);
  canvas.setAttribute("preserveAspectRatio", "xMidYMid meet");
  return { width, height };
}
function resetView() {
  const box = syncGraphViewport() || $("#graph").getBoundingClientRect();
  Object.assign(view, { x: box.width / 2, y: box.height / 2, scale: 1 });
  applyView();
}
function fitView() {
  if (!graph.nodes.length) return;
  const box = syncGraphViewport() || $("#graph").getBoundingClientRect();
  const xs = graph.nodes.map(node => node.x), ys = graph.nodes.map(node => node.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  view.scale = Math.min(1.5, box.width / (maxX - minX + 130), box.height / (maxY - minY + 110));
  view.x = box.width / 2 - (minX + maxX) / 2 * view.scale;
  view.y = box.height / 2 - (minY + maxY) / 2 * view.scale;
  applyView();
}
function zoom(factor) {
  const box = $("#graph").getBoundingClientRect();
  const next = Math.min(3, Math.max(0.15, view.scale * factor));
  const ratio = next / view.scale;
  view.x = box.width / 2 - (box.width / 2 - view.x) * ratio;
  view.y = box.height / 2 - (box.height / 2 - view.y) * ratio;
  view.scale = next;
  applyView();
}
const short = text => text.length > 20 ? `${text.slice(0, 19)}…` : text;

function selectNode(node) {
  $$(".node").forEach(item => item.classList.toggle("selected", item.dataset.id === node.id));
  const list = el("dl", null, "details");
  const rows = [["Entity Type", node.type], ["Identifier", node.label]];
  if (node.attributes && typeof node.attributes === "object") {
    Object.entries(node.attributes).forEach(([key, value]) => rows.push([key, value instanceof Date ? date(value) : value]));
  }
  details(list, rows);
  const links = el("ul", null, "links");
  graph.edges.filter(edge => edge.source === node.id || edge.target === node.id).forEach(edge => {
    const other = graph.nodes.find(item => item.id === (edge.source === node.id ? edge.target : edge.source));
    if (!other) return;
    const item = el("li");
    const button = el("button", `${other.type}: ${other.label}. ${edge.label || "Co-mentioned in a report"}`);
    button.type = "button";
    button.addEventListener("click", () => {
      if (other.caseId) location.href = `${CONFIG.nav.cases}?id=${encodeURIComponent(other.caseId)}`;
      else loadEntity(other.entityType, other.label);
    });
    item.append(button);
    links.append(item);
  });
  const open = el("button", node.caseId ? "Open investigation case" : "Explore this entity", "btn");
  open.type = "button";
  open.addEventListener("click", () => {
    if (node.caseId) location.href = `${CONFIG.nav.cases}?id=${encodeURIComponent(node.caseId)}`;
    else loadEntity(node.entityType, node.label);
  });
  $("#nodePanel").replaceChildren(list, el("h3", node.caseId ? "Connected Network" : "Connected Entities"),
    links.children.length ? links : el("p", "No connected entities in the visible records."), open);
}

function renderEntity(data) {
  if (!data) { $("#overview").replaceChildren(); $("#stats").replaceChildren(); return; }
  const entity = data.entity || {};
  details($("#overview"), [
    ["Entity Identifier", entity.identifier], ["Entity Type", entity.type],
    ["First Seen", date(entity.first_seen)], ["Last Seen", date(entity.last_seen)],
    ["Related Entities", entity.related_count], ["Related Cases", entity.case_count],
    ["Entity Risk Indicator", entity.risk]
  ]);
  details($("#stats"), [
    ["Total Connected Entities", data.stats?.connected], ["Related Transactions", data.stats?.transactions],
    ["Related Cases", data.stats?.cases], ["Entity Types Identified", data.stats?.types],
    ["Connected Reports", data.stats?.network_reports]
  ]);
}
function renderGraph(data, selectedId) {
  const nodes = data?.nodes, edges = data?.edges;
  if (!Array.isArray(nodes) || !nodes.length) {
    graph = { nodes: [], edges: [] };
    $("#graph").replaceChildren(); $("#graph").hidden = true;
    state("graph", "No relationship data is available for this entity in records visible to your account.");
    return;
  }
  graph = {
    nodes: nodes.map(node => ({ id: String(node.id), type: display(node.type), entityType: node.entity_type,
      caseId: node.case_id || null, label: display(node.label), attributes: node.attributes || {} })),
    edges: (Array.isArray(edges) ? edges : []).filter(edge => nodes.some(node => String(node.id) === String(edge.source))
      && nodes.some(node => String(node.id) === String(edge.target))).map(edge => ({
        source: String(edge.source), target: String(edge.target), label: edge.label, description: edge.description
      }))
  };
  drawGraph(selectedId);
  const selected = graph.nodes.find(node => node.id === selectedId) || graph.nodes[0];
  if (selected) selectNode(selected);
  state("graph", graph.edges.length ? "Connections show identifiers co-mentioned in the same visible report; they are not findings of fraud."
    : "No connected entities were found in the visible reports.");
}
function drawGraph(centreId) {
  layout(centreId);
  const root = svg("g");
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  graph.edges.forEach((edge, edgeIndex) => {
    const a = byId.get(edge.source), b = byId.get(edge.target);
    if (!a || !b) return;
    root.append(svg("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
    if (edge.label) {
      const centre = graph.nodes.find(node => node.id === String(centreId)) || graph.nodes[0];
      const aIsCentre = a.id === centre?.id;
      const bIsCentre = b.id === centre?.id;
      const neighbour = aIsCentre ? b : (bIsCentre ? a : null);

      let labelX, labelY, anchor = "middle";
      if (neighbour) {
        // Put each direct-edge label slightly nearer its outer node and make
        // it grow away from the graph centre. This prevents two long labels
        // on opposite spokes from colliding over the selected node.
        const outwardX = neighbour.x - centre.x;
        const outwardY = neighbour.y - centre.y;
        const outwardLength = Math.hypot(outwardX, outwardY) || 1;
        const t = 0.64;
        labelX = centre.x + outwardX * t;
        labelY = centre.y + outwardY * t;
        anchor = outwardX > 18 ? "start" : (outwardX < -18 ? "end" : "middle");
        const side = edgeIndex % 2 === 0 ? -1 : 1;
        labelX += (-outwardY / outwardLength) * 17 * side;
        labelY += (outwardX / outwardLength) * 17 * side;
      } else {
        // For non-central edges, keep captions near the midpoint and stagger
        // successive labels on opposite sides of their connecting lines.
        const dx = b.x - a.x, dy = b.y - a.y;
        const length = Math.hypot(dx, dy) || 1;
        const side = edgeIndex % 2 === 0 ? -1 : 1;
        labelX = (a.x + b.x) / 2 - (dy / length) * 19 * side;
        labelY = (a.y + b.y) / 2 + (dx / length) * 19 * side;
      }
      root.append(svg("text", {
        x: labelX, y: labelY, class: "edge",
        "text-anchor": anchor, "dominant-baseline": "middle"
      }, edge.label));
    }
  });
  graph.nodes.forEach(node => {
    const item = svg("g", { class: "node", transform: `translate(${node.x} ${node.y})`, tabindex: 0, role: "button",
      "aria-label": `${node.type}: ${node.label}`, "data-id": node.id });
    item.append(shape(node.type, 18), svg("title", {}, node.label), svg("text", { y: 36 }, short(node.label)));
    const activate = () => {
      if (node.caseId) location.href = `${CONFIG.nav.cases}?id=${encodeURIComponent(node.caseId)}`;
      else loadEntity(node.entityType, node.label);
    };
    item.addEventListener("click", activate);
    item.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activate(); }
    });
    root.append(item);
  });
  const canvas = $("#graph");
  canvas.replaceChildren(root);
  // Do not rely on the SVG hidden property being cleared by a stale CSS rule.
  // Explicitly reveal it and give it dimensions before calculating the view.
  canvas.hidden = false;
  canvas.removeAttribute("hidden");
  const viewport = syncGraphViewport();
  fitView();

  // If the SPA has just revealed the page, its first layout pass can still
  // report zero dimensions. Recalculate once layout has settled.
  requestAnimationFrame(() => {
    if (!canvas.isConnected || !graph.nodes.length) return;
    const next = syncGraphViewport();
    if (next) fitView();
  });
}
function renderCases(items) {
  const rows = Array.isArray(items) ? items : [];
  $("#casesTable tbody").replaceChildren(...rows.map(item => {
    const row = el("tr");
    const add = (label, value, className = "") => {
      const cell = el("td");
      cell.dataset.label = label;
      cell.append(el("span", display(value), className));
      row.append(cell);
    };

    add("Case Reference", item.reference || "—");
    add("Fraud Category", item.category || "—");
    add("Relationship to Entity", item.relationship || "—");
    add("Investigation Status",
      String(item.status || "—").replaceAll("_", " "),
      "status");
    add("Priority",
      item.priority ? String(item.priority).toUpperCase() : "—",
      "priority");
    add("Last Updated", date(item.updated_at));

    const action = el("td");
    action.dataset.label = "Action";
    if (item.id) {
      const link = caseLink(item.id);
      link.textContent = "Open Case";
      link.setAttribute("aria-label", `Open investigation case ${item.reference || ""}`);
      action.append(link);
    } else {
      action.append(el("span", "Case reference unavailable"));
    }
    row.append(action);
    return row;
  }));
  $("#casesTable").hidden = rows.length === 0;
  state("cases", rows.length
    ? ""
    : "No linked investigation cases are available in reports visible to your account. A report must have an investigation case before it can appear here.");
}
function renderInsights(items) {
  const list = $("#insights");
  list.replaceChildren();
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) {
    state("insights", "No stored analyst findings or report assessments are available for this entity.");
    return;
  }
  rows.forEach(insight => {
    const item = el("li", null, "insight-item");
    const title = insight && typeof insight === "object"
      ? (insight.title || insight.headline || insight.name || "Stored intelligence record")
      : "Stored intelligence record";
    const body = insight && typeof insight === "object"
      ? (insight.description || insight.content || insight.summary || insight.text || "")
      : String(insight);
    item.append(el("h3", String(title)));
    if (body) {
      // Older stored assessment rows may contain escaped newline characters.
      const paragraph = el("p", String(body).replace(/\\n/g, "\n"));
      paragraph.style.whiteSpace = "pre-line";
      item.append(paragraph);
    }
    if (insight && typeof insight === "object" && insight.source)
      item.append(el("small", `Source: ${insight.source}`));
    if (insight && typeof insight === "object" && insight.created_at)
      item.append(el("small", `Recorded: ${date(insight.created_at)}`));
    list.append(item);
  });
  state("insights", "");
}
function clearEntity(message) {
  graph = { nodes: [], edges: [] };
  $("#graph").replaceChildren(); $("#graph").hidden = true;
  $("#casesTable").hidden = true; $("#casesTable tbody").replaceChildren();
  $("#insights").replaceChildren();
  $("#nodePanel").replaceChildren(el("p", "Select an entity to inspect its relationships.", "state"));
  renderEntity(null);
  ["entity", "graph", "cases", "insights"].forEach(name => state(name, message));
}

async function loadEntity(type, identifier) {
  if (!verified) {
    state("entity", "Verify your analyst access before selecting an entity.");
    return;
  }
  if (!Object.values(CONFIG.typeValues).includes(type) || !String(identifier || "").trim()) {
    state("entity", "This entity selection is incomplete or unsupported.");
    return;
  }
  const selectedIdentifier = String(identifier).trim();
  const run = ++selection;
  clearEntity("Loading entity intelligence from the database…");
  try {
    const data = await api(CONFIG.endpoints.detail, { type, q: selectedIdentifier });
    if (run !== selection) return;
    if (!data || !data.entity || !data.entity.id || !data.entity.identifier) {
      throw new Error("The entity detail response did not contain a valid selected entity.");
    }
    renderEntity(data);
    state("entity", "");
    try {
      renderGraph(data.graph, data.entity.id);
    } catch (graphError) {
      const canvas = $("#graph");
      canvas.replaceChildren();
      canvas.hidden = true;
      state("graph", `The relationship data loaded, but the graph could not be rendered: ${graphError.message}`);
      console.error("FinIntel Relationship Explorer rendering failed:", graphError);
    }
    renderCases(data.cases);
    renderInsights(data.insights);
    const selectedResult = $$("#results li[data-entity-type]").find(item =>
      item.dataset.entityType === type && item.dataset.identifier?.toLocaleLowerCase() === selectedIdentifier.toLocaleLowerCase());
    $$("#results li[data-entity-type]").forEach(item => item.classList.toggle("selected", item === selectedResult));
  } catch (error) {
    if (run !== selection) return;
    ["entity", "graph", "cases", "insights"].forEach(name => state(name, ""));
    state("entity", `Unable to load this entity. ${error.message}`);
    state("graph", "Relationship data could not be loaded.");
    state("cases", "Related cases could not be loaded.");
  }
}

const typeSelect = $("#type");
typeSelect.add(new Option("All Entity Types", ""));
Object.entries(CONFIG.typeValues).forEach(([label, value]) => typeSelect.add(new Option(label, value)));

// Delegate selection from the stable result-list container. Result buttons are
// recreated after every search, so their behaviour must not depend on a stale
// per-result listener or on the current inner markup.
$("#results").addEventListener("click", event => {
  const result = event.target.closest("li[data-entity-type][data-identifier]");
  if (!result || !$("#results").contains(result)) return;
  event.preventDefault();
  const type = result.dataset.entityType;
  const identifier = result.dataset.identifier;
  if (!Object.values(CONFIG.typeValues).includes(type) || !identifier) {
    state("search", "This search result is missing a supported entity identifier.");
    return;
  }
  $$("#results li[data-entity-type]").forEach(item => item.classList.toggle("selected", item === result));
  loadEntity(type, identifier);
});

$("#searchForm").addEventListener("submit", async event => {
  event.preventDefault();
  const term = event.currentTarget.elements.term.value.trim();
  const type = typeSelect.value;
  $("#results").replaceChildren();
  if (term.length < 3) return state("search", "Enter at least 3 characters of an identifier to search.");
  if (!verified) return state("search", "Your analyst access has not been verified.");
  const run = ++searchRun;
  state("search", "Searching PostgreSQL records…");
  try {
    const data = await api(CONFIG.endpoints.search, { q: term, ...(type ? { type } : {}) });
    if (run !== searchRun) return;
    const matches = Array.isArray(data.entities) ? data.entities : [];
    state("search", matches.length ? `${matches.length} matching entity${matches.length === 1 ? "" : "ies"} found in records visible to your account.`
      : "No matching entities were found in records visible to your account.");
    $("#results").replaceChildren(...matches.map(entity => {
      const item = el("li");
      item.dataset.entityType = entity.entity_type;
      item.dataset.identifier = entity.identifier;
      item.className = "entity-result";
      const button = el("button", `${entity.type}: ${entity.identifier}`);
      button.type = "button";
      button.className = "entity-result-button";
      item.append(button, el("small", `${entity.report_count} matching report${entity.report_count === 1 ? "" : "s"}`));
      return item;
    }));
  } catch (error) {
    if (run === searchRun) state("search", `Search failed. ${error.message}`);
  }
});

$("#clear").addEventListener("click", () => {
  searchRun++; selection++;
  $("#searchForm").reset(); $("#results").replaceChildren();
  state("search", "Search for an entity to begin.");
  clearEntity("No entity selected.");
});

$("#zoomIn").addEventListener("click", () => zoom(1.25));
$("#zoomOut").addEventListener("click", () => zoom(0.8));
$("#reset").addEventListener("click", resetView);
$("#fit").addEventListener("click", fitView);
const canvas = $("#graph");
let drag = null;
canvas.addEventListener("pointerdown", event => { drag = { x: event.clientX, y: event.clientY }; });
canvas.addEventListener("pointermove", event => {
  if (!drag) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (Math.hypot(dx, dy) < 1) return;
  if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
  view.x += dx; view.y += dy; drag = { x: event.clientX, y: event.clientY }; applyView();
});
["pointerup", "pointercancel", "lostpointercapture"].forEach(name => canvas.addEventListener(name, () => { drag = null; }));
canvas.addEventListener("wheel", event => {
  if (event.ctrlKey) { event.preventDefault(); zoom(event.deltaY < 0 ? 1.1 : 0.9); }
}, { passive: false });
canvas.addEventListener("keydown", event => {
  const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
  if (!move) return;
  event.preventDefault(); view.x += move[0]; view.y += move[1]; applyView();
});
new ResizeObserver(() => {
  if (!graph.nodes.length || canvas.hidden) return;
  syncGraphViewport();
  fitView();
}).observe(canvas);

const mobile = matchMedia("(max-width: 1024px)");
function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open; $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) $("#sidebar a").focus(); else if (wasOpen) $("#menuBtn").focus();
}
$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));
const dialog = $("#logoutDialog");
$$("[data-logout]").forEach(button => button.addEventListener("click", () => {
  setDrawer(false); dialog.returnValue = ""; dialog.showModal();
}));
dialog.addEventListener("close", () => { if (dialog.returnValue === "confirm") toLogin(); });

async function start() {
  if (!auth.get()) return toLogin();
  verified = false;
  $("#retry").hidden = true; $("#content").hidden = true;
  banner("Verifying your analyst account…");
  try {
    const user = await api(CONFIG.endpoints.me);
    const roles = Array.isArray(user.roles) ? user.roles : [];
    if (!roles.includes(CONFIG.analyst.role) || user.approval_status !== CONFIG.analyst.approvalStatus || user.is_active !== true) {
      banner("Access denied. An active, approved Financial Analyst account is required.", true);
      $("#retry").hidden = false;
      return;
    }
    const name = String(user.full_name || "").trim();
    $("#initials").textContent = name.split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase() || "?";
    verified = true; $("#content").hidden = false; banner("");
    clearEntity("No entity selected.");
    const params = new URLSearchParams(location.search);
    const identifier = params.get("entity"), type = params.get("entityType");
    if (identifier && type && Object.values(CONFIG.typeValues).includes(type)) loadEntity(type, identifier);
  } catch (error) {
    banner(`Unable to verify your access. ${error.message}`, true);
    $("#retry").hidden = false;
  }
}
$("#retry").addEventListener("click", start);
$$("[data-nav]").forEach(link => link.href = CONFIG.nav[link.dataset.nav]);
addEventListener("pageshow", event => { if (event.persisted) start(); });
start();

};

/* ===== forgot-password.js ===== */
PAGE_SCRIPTS["forgot-password.js"] = function (location, history) {
'use strict';

const DESTINATIONS = { login: 'login.html' };

// PENDING BACKEND IMPLEMENTATION: add full URLs once the endpoints exist.
// While a URL is empty, nothing is sent.
const ENDPOINTS = { requestReset: 'http://127.0.0.1:8000/api/v1/auth/forgot-password', resetPassword: 'http://127.0.0.1:8000/api/v1/auth/reset-password' };
// Adjust these bodies to match your FastAPI schemas.
const requestPayload = email => ({ email });
const resetPayload = (token, password) => ({ token, new_password: password });
const TIMEOUT_MS = 15000;

async function postJson(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}
const requestPasswordReset = email => postJson(ENDPOINTS.requestReset, requestPayload(email));
const resetPassword = (token, password) => postJson(ENDPOINTS.resetPassword, resetPayload(token, password));

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const resetMode = params.has('token');
// Kept in memory only, then removed from the address bar
let token = (params.get('token') || '').trim();
if (resetMode) history.replaceState(null, '', location.pathname);

const RULES = {
  length: v => v.length >= 12,
  upper: v => /[A-Z]/.test(v),
  lower: v => /[a-z]/.test(v),
  number: v => /\d/.test(v),
  symbol: v => /[^A-Za-z0-9\s]/.test(v)
};

function showAlert(message) {
  $('alert').textContent = message;
  $('alert').hidden = !message;
}

function setError(input, message) {
  input.setAttribute('aria-invalid', String(Boolean(message)));
  $(`${input.id}-error`).textContent = message;
  if (message) input.focus();
  return !message;
}

function showDone(title, text) {
  $('request-view').hidden = true;
  $('reset-view').hidden = true;
  $('done-view').hidden = false;
  $('done-title').textContent = title;
  $('done-text').textContent = text;
  $('done-title').focus();
}

// Shared submit handling: blocks duplicates and shows the loading state
function onSubmit(form, loadingText, task) {
  const button = form.querySelector('[type="submit"]');
  const label = button.textContent;
  let busy = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    showAlert('');
    busy = button.disabled = true;
    button.textContent = loadingText;
    try {
      await task();
    } catch {
      showAlert('We could not complete the request. Check your connection and try again.');
    } finally {
      busy = button.disabled = false;
      button.textContent = label;
    }
  });
}

onSubmit($('request-form'), 'Sending…', async () => {
  const email = $('email');
  const value = email.value.trim();
  const message = !value ? 'Enter your email address.'
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? 'Enter a valid email address, like name@example.com.' : '';
  if (!setError(email, message)) return;

  if (!ENDPOINTS.requestReset) {
    showAlert('Password recovery is not available yet. No email has been sent.');
    return;
  }
  const { status } = await requestPasswordReset(value);
  if (status === 429) return showAlert('Too many attempts. Wait a few minutes, then try again.');
  if (status >= 500) return showAlert('The server had a problem. Try again shortly.');
  // Same message for every other reply, so account existence is never revealed
  showDone('Check your email', 'If an account exists for this email address and password recovery is available, instructions will be sent.');
});

onSubmit($('reset-form'), 'Resetting…', async () => {
  const password = $('password');
  const confirm = $('confirm');
  setError(confirm, '');
  const strong = Object.values(RULES).every(rule => rule(password.value));
  if (!setError(password, strong ? '' : 'Meet all the password requirements.')) return;
  if (!setError(confirm, confirm.value === password.value ? '' : 'Passwords do not match.')) return;

  if (!ENDPOINTS.resetPassword) {
    showAlert('Password reset is not available yet. Your password has not changed.');
    return;
  }
  const response = await resetPassword(token, password.value);
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    showAlert(response.status === 400 && typeof failure.detail === 'string' ? failure.detail
      : response.status === 429 ? 'Too many attempts. Wait a few minutes, then try again.'
      : response.status >= 500 ? 'The server had a problem. Try again shortly.'
      : 'Your password was not changed. The link may be invalid or expired, or the password was not accepted.');
    return;
  }
  token = '';
  $('reset-form').reset();
  showDone('Password reset', 'Your password has been changed. You can now sign in.');
});

document.querySelectorAll('.toggle').forEach(button => button.addEventListener('click', () => {
  const input = $(button.getAttribute('aria-controls'));
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.textContent = show ? 'Hide' : 'Show';
  button.setAttribute('aria-pressed', String(show));
  button.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${input.id === 'confirm' ? 'confirm new password' : 'new password'}`);
}));

document.addEventListener('input', ({ target }) => {
  if (!target.matches('input')) return;
  target.removeAttribute('aria-invalid');
  $(`${target.id}-error`).textContent = '';
  if (target.id === 'password') {
    document.querySelectorAll('[data-rule]').forEach(item =>
      item.classList.toggle('met', RULES[item.dataset.rule](target.value)));
  }
});

$('login-link').href = DESTINATIONS.login;
if (resetMode && !token) {
  showDone('Reset link incomplete', 'Open the full link from your email, or go back to sign in and choose "Forgot password" again.');
} else {
  $(resetMode ? 'reset-view' : 'request-view').hidden = false;
}

};

/* ===== intelligence-reports.js ===== */
PAGE_SCRIPTS["intelligence-reports.js"] = function (location, history) {
"use strict";

/* Fill from your FastAPI code. null = pending integration. Use {id} in paths. */
const nulls = keys => Object.fromEntries(keys.split("|").map(key => [key, null]));
const LEVELS = "Low|Medium|High|Critical";
const STATUSES = "Assigned|Pending Review|Under Investigation|Awaiting Information|Resolved|Closed";
const CATEGORIES = "UPI Fraud|Phishing|Credit/Debit Card Fraud|Internet Banking Fraud|Investment Scam|Loan or Job Scam|Identity Theft|Digital Payment Fraud|Other";
const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: 'finintel_token',                                  // MUST match login.js
  analyst: { role: "analyst", approved: "approved", active: true },
  endpoints: {
    ...nulls("statusChart|categoryChart|timeChart|riskChart|amountChart|insights"),
    me: "/api/v1/account/analyst/profile", summary: "/api/v1/analyst/analytics",
    reports: "/api/v1/analyst/intelligence-reports",
    report: "/api/v1/analyst/intelligence-reports/{id}",
    download: "/api/v1/analyst/intelligence-reports/{id}/download",
    generate: { path: "/api/v1/analyst/intelligence-reports", method: "POST" }
  },
  dateParams: { from: "date_from", to: "date_to" },
  // These filters are implemented by GET /api/v1/analyst/analytics.
  filters: {
    category: { title: "Fraud Category", param: "category", options: Object.fromEntries(CATEGORIES.split("|").map(v => [v, v])) },
    status: { title: "Investigation Status", param: "status", options: Object.fromEntries(STATUSES.split("|").map(v => [v, v.toLowerCase().replaceAll(" ", "_")])) },
    risk: { title: "Risk Indicator", param: "indicator", options: { "Repeated transaction": "repeated_transaction", "Repeated phone": "repeated_phone", "Repeated email": "repeated_email", "Repeated identifier": "repeated_identifier", "High amount": "high_amount", "Has evidence": "has_evidence" } },
    priority: { title: "Priority", param: "priority", options: Object.fromEntries(LEVELS.split("|").map(v => [v, v.toLowerCase()])) }
  },
  reportTypes: {
    "Investigation Summary": "investigation_summary",
    "Fraud Category Analysis": "fraud_category_analysis",
    "Risk Indicator Analysis": "risk_indicator_analysis",
    "Transaction Intelligence": "transaction_intelligence",
    "Custom Report": "custom_report"
  },
  reportBody: { title: "title", type: "report_type", from: "date_from", to: "date_to", description: "description" },
  fields: {
    user: { name: "full_name", role: "role", approved: "approval_status", active: "is_active" },
    summary: { reports: "eligible_reports", assigned: "assigned_cases", investigating: "under_investigation", resolved: "resolved", amount: "reported_amount_total" },
    point: { label: "label", value: "value" },
    insight: nulls("title|description|category|date|aiGenerated"),
    report: { id: "id", reference: "reference", title: "title", type: "type", date: "date", author: "author", status: "status", description: "description", findings: "findings", charts: "charts" },
    chart: { title: "title", points: "points" }
  },
  nav: {
    dashboard: "analyst-dashboard.html", queue: "investigation-queue.html", cases: "case-investigation.html",
    entities: "entity-intelligence.html", reports: "intelligence-reports.html",
    profile: "analyst-profile.html", settings: "analyst-settings.html", login: "login.html"
  }
};
const CHARTS = [
  ["statusChart", "Case Status Distribution"], ["categoryChart", "Fraud Category Distribution"],
  ["timeChart", "Reports Over Time", "line"], ["riskChart", "Risk Indicator Distribution", "", "Analytical indicators, not confirmed fraud classifications."],
  ["amountChart", "Priority Distribution"]
];

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const pick = (data, group, key) => {
  const field = CONFIG.fields[group][key];
  return field ? data?.[field] ?? null : null;
};
const show = value => (value === null || value === "" || typeof value === "object" ? "—" : String(value));
const date = value => (value && !isNaN(new Date(value)) ? new Date(value).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—");
const format = (value, kind) => (typeof value !== "number" ? "—" :
  value.toLocaleString("en-IN", kind === "money" ? { style: "currency", currency: "INR" } : {}));
const auth = {
  get: () => localStorage.getItem(CONFIG.tokenKey) || sessionStorage.getItem(CONFIG.tokenKey),
  clear() { localStorage.removeItem(CONFIG.tokenKey); sessionStorage.removeItem(CONFIG.tokenKey); }
};
const reportId = new URLSearchParams(location.search).get("id");
const withId = (path, id) => path.replace("{id}", encodeURIComponent(id));
let verified = false, query = {}, run = 0;

function toLogin() {
  auth.clear();
  $("#content").hidden = true;
  location.replace(CONFIG.nav.login);
}

async function api(path, { params = {}, method = "GET", body, file } = {}) {
  const token = auth.get();
  if (!token) { toLogin(); throw new Error("Your session has ended."); }
  const url = new URL(CONFIG.baseUrl + path);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  let res;
  try {
    res = await fetch(url, {
      method, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body)
    });
  } catch {
    throw new Error("Network error. Check your connection.");
  }
  if (res.status === 401) { toLogin(); throw new Error("Your session has expired."); }
  if (!res.ok) {
    const messages = { 403: "You are not authorised to access this.", 404: "Not found, or not available to your account.", 422: "The server rejected the submitted values.", 500: "The server had a problem." };
    throw new Error(messages[res.status] || "The request failed.");
  }
  if (file) return res.blob();
  return res.status === 204 ? null : res.json();
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function svg(tag, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  if (text != null) node.textContent = text;
  return node;
}
const state = (name, text) => {
  const node = $(`[data-state="${name}"]`);
  node.textContent = text;
  node.hidden = !text;
};
function banner(text, isError) {
  const node = $("#banner");
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle("error", Boolean(isError));
}
function message(selector, text, isError) {
  $(selector).textContent = text;
  $(selector).classList.toggle("error", Boolean(isError));
}
function asList(data) {
  if (!Array.isArray(data)) throw new Error("Unexpected response format.");
  return data;
}

/* Charts. Returns null if any point is incomplete, so nothing is guessed. */
function chart(data, title, type, kind) {
  if (!Array.isArray(data) || !data.length) return null;
  const points = data.map(item => [show(pick(item, "point", "label")), pick(item, "point", "value")]);
  if (!points.every(([, value]) => Number.isFinite(value) && value >= 0)) return null;
  const max = Math.max(...points.map(([, value]) => value)) || 1;
  const list = el("ul", null, "bars");
  points.forEach(([label, value]) => {
    const li = el("li");
    const track = el("span", null, "track");
    const bar = el("span");
    bar.style.width = `${(value / max) * 100}%`;
    track.setAttribute("aria-hidden", "true");
    track.append(bar);
    li.append(el("span", label), track, el("strong", format(value, kind)));
    list.append(li);
  });
  if (type !== "line") return list;
  const xy = points.map(([, value], i) => [points.length === 1 ? 200 : 20 + (i * 360) / (points.length - 1), 140 - (value / max) * 120]);
  const graphic = svg("svg", { viewBox: "0 0 400 170", class: "line", role: "img", "aria-label": `${title}: ${points.length} points, highest ${max}. Values are listed below.` });
  graphic.append(svg("polyline", { points: xy.join(" ") }), ...xy.map(([cx, cy]) => svg("circle", { cx, cy, r: 3.5 })),
    svg("text", { x: 4, y: 165 }, points[0][0]), svg("text", { x: 396, y: 165, "text-anchor": "end" }, points.at(-1)[0]));
  const summary = el("details");
  summary.append(el("summary", "Show values"), list);
  const box = el("div");
  box.append(graphic, summary);
  return box;
}

CHARTS.forEach(([key, title, , note]) => {
  const card = el("section", null, "card");
  const status = el("p", "Unavailable: pending backend integration.", "state");
  status.dataset.state = key;
  status.setAttribute("role", "status");
  const body = el("div");
  body.id = key;
  card.append(el("h2", title), el("p", note ?? "", "hint"), status, body);
  $("#charts").append(card);
});

/* Loads one section and ignores responses from an older filter run */
async function part(path, stateName, render, params = query) {
  if (!path) return stateName && state(stateName, "Unavailable: pending backend integration.");
  const current = run;
  if (stateName) state(stateName, "Loading…");
  try {
    const data = await api(path, { params });
    if (current !== run) return;
    if (stateName) state(stateName, "");
    render(data);
  } catch (error) {
    if (current !== run) return;
    if (stateName) state(stateName, `Could not load this section. ${error.message}`);
    else banner(`Key figures could not be loaded. ${error.message}`, true);
  }
}

function loadAnalytics() {
  run++;
  const current = run;
  const endpoint = CONFIG.endpoints.summary;
  $$('[data-kpi]').forEach(node => node.textContent = '—');
  $$('#charts .card > div').forEach(node => node.replaceChildren());
  $('#insights').replaceChildren();
  ['statusChart','categoryChart','timeChart','riskChart','amountChart'].forEach(key => state(key, 'Loading…'));
  if (!endpoint) { banner('Analytics endpoint is not configured.', true); return; }
  part(endpoint, null, data => {
    if (current !== run) return;
    const values = {
      reports: data.eligible_reports,
      assigned: data.assigned_cases,
      investigating: data.under_investigation,
      resolved: data.resolved,
      amount: data.reported_amount_total
    };
    $$('[data-kpi]').forEach(node => {
      const value = values[node.dataset.kpi];
      node.textContent = typeof value === 'number' ? format(value, node.dataset.kpi === 'amount' ? 'money' : '') : '—';
    });
    const groups = [
      ['statusChart', 'Case Status Distribution', data.by_status],
      ['categoryChart', 'Fraud Category Distribution', data.by_category],
      ['riskChart', 'Risk Indicator Distribution', data.by_indicator],
      ['amountChart', 'Cases by Priority', data.by_priority]
    ];
    groups.forEach(([key, title, source]) => {
      const rows = source && typeof source === 'object' ? Object.entries(source).map(([label, value]) => ({label, value: Number(value)})) : [];
      const node = chart(rows, title);
      if (node) { $(`#${key}`).replaceChildren(node); state(key, ''); }
      else state(key, 'No records are available for this chart.');
    });
    const timeSeries = Array.isArray(data.reports_over_time) ? data.reports_over_time : [];
    const timeChart = chart(timeSeries, "Reports Over Time", "line");
    if (timeChart) {
      $("#timeChart").replaceChildren(timeChart);
      state("timeChart", "");
    } else {
      $("#timeChart").replaceChildren();
      state("timeChart", "No report records are available for the selected date range.");
    }
    state('insights', 'Automated insight generation is not configured. These figures are descriptive statistics only.');
  }, query);
}

/* Downloads: authenticated, no storage URLs exposed */
async function download(id, name, button) {
  button.disabled = true;
  message("#downloadMsg", "");
  try {
    const blob = await api(withId(CONFIG.endpoints.download, id), { file: true });
    const extension = { "application/pdf": ".pdf", "text/csv": ".csv" }[blob.type.split(";")[0]] ?? "";
    const link = el("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${name}${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (error) {
    const text = `Download failed. ${error.message}`;
    message("#downloadMsg", text, true);
    banner(text, true);
  } finally {
    button.disabled = false;
  }
}

function actions(item) {
  const get = key => pick(item, "report", key);
  const box = el("span");
  const id = get("id");
  if (id !== null && CONFIG.endpoints.report && !reportId) {
    const link = el("a", "View Report");
    link.href = `${CONFIG.nav.reports}?id=${encodeURIComponent(id)}`;
    box.append(link);
  }
  if (id !== null && CONFIG.endpoints.download && !["Processing", "Failed"].includes(get("status"))) {
    const button = el("button", "Download Report", "btn ghost");
    button.type = "button";
    button.addEventListener("click", () => download(id, get("reference") ?? "report", button));
    box.append(button);
  }
  if (!box.children.length) box.textContent = "—";
  return box;
}

const loadReports = () => part(CONFIG.endpoints.reports, "list", data => {
  const rows = asList(data).map(item => {
    const row = el("tr");
    const get = key => pick(item, "report", key);
    [["Report Reference", show(get("reference"))], ["Report Title", show(get("title"))], ["Report Type", show(get("type"))], ["Generated Date", date(get("date"))], ["Generated By", show(get("author"))], ["Status", show(get("status"))], ["Action", actions(item)]].forEach(([label, value]) => {
      const cell = el("td");
      cell.dataset.label = label;
      cell.append(value);
      row.append(cell);
    });
    return row;
  });
  $("#reportsTable tbody").replaceChildren(...rows);
  $("#reportsTable").hidden = !rows.length;
  if (!rows.length) state("list", "No intelligence reports have been generated yet.");
}, {});

const loadDetail = () => part(CONFIG.endpoints.report && withId(CONFIG.endpoints.report, reportId), "detail", item => {
  const get = key => pick(item, "report", key);
  const info = el("p", `Reference: ${show(get("reference"))}. Type: ${show(get("type"))}. Generated: ${date(get("date"))}. Status: ${show(get("status"))}.`);
  const findings = [get("findings")].flat().filter(text => typeof text === "string" && text);
  const nodes = [el("h3", show(get("title"))), info, el("h3", "Description"), el("p", show(get("description")), "text"),
    el("h3", "Findings"), ...(findings.length ? findings.map(text => el("p", text, "text")) : [el("p", "No findings were provided.")])];
  [get("charts")].flat().filter(Boolean).forEach(entry => {
    const title = show(pick(entry, "chart", "title"));
    const node = chart(pick(entry, "chart", "points"), title);
    if (node) nodes.push(el("h3", title), node);
  });
  $("#detailBody").replaceChildren(...nodes, actions(item));
}, {});

/* Filters */
const filters = $("#filters");
const fields = filters.elements;
Object.entries(CONFIG.filters).forEach(([name, filter]) => {
  const label = el("label", filter.title);
  const select = el("select");
  select.name = name;
  select.add(new Option("All", ""));
  Object.entries(filter.options).forEach(([text, value]) => {
    const option = new Option(text, value ?? "");
    option.disabled = value === null;
    select.add(option);
  });
  select.disabled = !filter.param || Object.values(filter.options).every(value => value === null);
  label.append(select);
  $("#filterFields").append(label);
});
fields.range.disabled = !(CONFIG.dateParams.from && CONFIG.dateParams.to);
filters.querySelector("[type=submit]").disabled = [...fields].filter(c => c.name).every(c => c.disabled);

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function selectedRange() {
  const choice = fields.range.value;
  if (!choice) return null;
  if (choice === "custom") return [fields.from.value, fields.to.value];
  const to = new Date(), from = new Date();
  if (choice === "365") from.setFullYear(from.getFullYear() - 1);
  else from.setDate(from.getDate() - (Number(choice) - 1));
  return [iso(from), iso(to)];
}
const toggleCustom = () => $$("[data-custom]").forEach(node => node.hidden = fields.range.value !== "custom");
fields.range.addEventListener("change", toggleCustom);

filters.addEventListener("submit", event => {
  event.preventDefault();
  if (!verified) return;
  const range = selectedRange();
  const error = !range ? "" : !range[0] || !range[1] ? "Choose both a start date and an end date." : range[1] < range[0] ? "The end date cannot be earlier than the start date." : "";
  $("#filterError").textContent = error;
  if (error) return;
  query = {};
  if (range) [query[CONFIG.dateParams.from], query[CONFIG.dateParams.to]] = range;
  Object.entries(CONFIG.filters).forEach(([name, { param }]) => { if (param && fields[name].value) query[param] = fields[name].value; });
  $("#applied").textContent = `Applied date range: ${range ? `${date(range[0])} to ${date(range[1])}` : "all available data"}.`;
  loadAnalytics();
});
$("#resetFilters").addEventListener("click", () => {
  filters.reset();
  toggleCustom();
  query = {};
  $("#filterError").textContent = "";
  $("#applied").textContent = "Applied date range: all available data.";
  if (verified) loadAnalytics();
});

/* Report generation */
const form = $("#reportForm");
const submit = form.querySelector("[type=submit]");
Object.entries(CONFIG.reportTypes).forEach(([label, value]) => {
  const option = new Option(label, value ?? "");
  option.disabled = value === null;
  $("#reportType").add(option);
});
const canGenerate = () => Boolean(CONFIG.endpoints.generate.path && CONFIG.endpoints.generate.method &&
  ["title", "type", "from", "to"].every(key => CONFIG.reportBody[key]) && Object.values(CONFIG.reportTypes).some(Boolean));

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!verified || !canGenerate() || submit.disabled) return;
  const { title, type, from, to, description } = form.elements;
  const invalid = [[title, !title.value.trim(), "Enter a report title."], [type, !type.value, "Choose a report type."],
    [from, !from.value, "Choose a start date."], [to, !to.value || to.value < from.value, "Choose an end date on or after the start date."]];
  invalid.forEach(([input, bad]) => input.setAttribute("aria-invalid", String(bad)));
  const first = invalid.find(([, bad]) => bad);
  if (first) { first[0].focus(); return message("#reportMsg", first[2], true); }
  const values = { title: title.value.trim(), type: type.value, from: from.value, to: to.value, description: description.value.trim() };
  const body = Object.fromEntries(Object.entries(values).filter(([key, value]) => CONFIG.reportBody[key] && value).map(([key, value]) => [CONFIG.reportBody[key], value]));
  submit.disabled = true;
  submit.textContent = "Generating…";
  message("#reportMsg", "");
  try {
    await api(CONFIG.endpoints.generate.path, { method: CONFIG.endpoints.generate.method, body });
    form.reset();
    message("#reportMsg", "Report generated and saved. It is now available under Generated Reports.");
    loadReports();
  } catch (error) {
    message("#reportMsg", `Report not generated. ${error.message}`, true);
  } finally {
    submit.disabled = false;
    submit.textContent = "Generate Report";
  }
});

/* Drawer and logout */
const mobile = matchMedia("(max-width: 1024px)");
function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open;
  $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) setTimeout(() => $("#sidebar a").focus(), 220);
  else if (wasOpen) $("#menuBtn").focus();
}
$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));
const dialog = $("#logoutDialog");
$$("[data-logout]").forEach(button => button.addEventListener("click", () => {
  setDrawer(false);
  dialog.returnValue = "";
  dialog.showModal();
}));
dialog.addEventListener("close", () => { if (dialog.returnValue === "confirm") toLogin(); });

function showView() {
  $("#detail").hidden = !reportId;
  $("#overview").hidden = Boolean(reportId);
  $("#content").hidden = false;
}

/* Fail closed: nothing is requested until the backend confirms access */
async function start() {
  if (!auth.get()) return toLogin();
  verified = false;
  $("#retry").hidden = true;
  $("#content").hidden = true;
  if (!CONFIG.endpoints.me) {
    showView();
    ["insights", "list", "detail"].forEach(name => state(name, "Unavailable: pending backend integration."));
    message("#reportMsg", "Report generation is pending integration.");
    return banner("Preview: access is not verified and no data is loaded because the account service is pending integration.");
  }
  banner("Checking your access…");
  try {
    const user = await api(CONFIG.endpoints.me);
    if (!Object.entries(CONFIG.analyst).every(([key, expected]) => pick(user, "user", key) === expected))
      return banner("Access denied. An approved, active Financial Analyst account is required.", true);
    const name = String(pick(user, "user", "name") ?? "").trim();
    $("#initials").textContent = name.split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase() || "?";
    verified = true;
    banner("");
    showView();
    if (reportId) return loadDetail();
    submit.disabled = !canGenerate();
    message("#reportMsg", canGenerate() ? "Reports will be generated from records visible to your analyst account." : "Report generation is not configured.");
    loadAnalytics();
    loadReports();
  } catch (error) {
    banner(`Unable to verify your access. ${error.message}`, true);
    $("#retry").hidden = false;
  }
}
$("#retry").addEventListener("click", start);
$$("[data-nav]").forEach(link => link.href = CONFIG.nav[link.dataset.nav]);
addEventListener("pageshow", event => { if (event.persisted) start(); });
start();

};

/* ===== investigation-queue.js ===== */
PAGE_SCRIPTS["investigation-queue.js"] = function (location, history) {
"use strict";

const levels = ["Low", "Medium", "High", "Critical"];
const CONFIG = {
  baseUrl: "http://127.0.0.1:8000",
  tokenKey: 'finintel_token',                                  // MUST match login.js
  // Access rule, checked against GET /api/v1/auth/me (roles[], approval_status, is_active).
  analyst: { role: "analyst", approvalStatus: "approved" },
  endpoints: { me: "/api/v1/auth/me", summary: "/api/v1/analyst/analytics", cases: "/api/v1/analyst/queue",
               prioritisation: "/api/v1/analyst/prioritisation", claim: "/api/v1/analyst/reports/{id}/claim" },
  currency: "INR",
  searchParam: "q",
  // Each filter: query parameter name, then label -> backend value ("param:value" pairs for sort)
  filters: {
    status: { title: "Investigation Status", param: "status", options: {
      "Pending Review": "pending_review", "Under Investigation": "under_investigation",
      "Awaiting Information": "awaiting_information", "Resolved": "resolved", "Closed": "closed" } },
    priority: { title: "Priority", param: "priority", options: Object.fromEntries(levels.map(l => [l, l.toLowerCase()])) },
    risk: { title: "Risk Indicator", param: "indicator", options: {
      "Repeated transaction": "repeated_transaction", "Repeated phone": "repeated_phone",
      "Repeated email": "repeated_email", "Repeated identifier": "repeated_identifier",
      "High amount": "high_amount", "Has evidence": "has_evidence" } },
    category: { title: "Fraud Category", param: "category", options: Object.fromEntries(
      ["UPI Fraud", "Phishing", "Credit/Debit Card Fraud", "Internet Banking Fraud", "Investment Scam", "Loan or Job Scam", "Identity Theft", "Digital Payment Fraud", "Other"].map(c => [c, c])) },
    sort: { title: "Sort by", param: "sort", options: {
      "Newest submitted": "submitted_at:desc", "Oldest submitted": "submitted_at:asc",
      "Highest priority": "priority:desc", "Latest update": "updated_at:desc" } }
  },
  paging: { pageParam: "page", sizeParam: "size", sizes: [10, 20, 50] },
  response: { items: "items", page: "page", totalPages: "total_pages", hasNext: null },
  fields: {
    summary: { total: "eligible_reports", pending: "pending_review", investigating: "under_investigation", highPriority: "high_priority" },
    case: { id: "case_id", reportId: "report_id", reference: "report_reference", category: "category", assigned: "assigned_at",
            incident: "incident_date", amount: "amount", risk: "indicators", priority: "priority", status: "status",
            recommended_priority: "recommended_priority", priority_reasons: "priority_reasons" }
  }
};
const INDICATOR_LABELS = { repeated_transaction: "Repeated transaction", repeated_phone: "Repeated phone",
  repeated_email: "Repeated email", repeated_identifier: "Repeated identifier", high_amount: "High amount", has_evidence: "Has evidence" };
const titleCase = value => String(value).replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

const auth = {
  get: () => localStorage.getItem(CONFIG.tokenKey) || sessionStorage.getItem(CONFIG.tokenKey),
  clear() { localStorage.removeItem(CONFIG.tokenKey); sessionStorage.removeItem(CONFIG.tokenKey); }
};
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const pick = (data, key) => (key ? data?.[key] ?? null : null);

let verified = false, loading = false, page = 1, applied = {};

function toLogin() {
  auth.clear();
  $("#content").hidden = true;
  location.replace("login.html");
}

async function api(path, query = {}, method = "GET") {
  const token = auth.get();
  if (!token) { toLogin(); throw new Error("Your session has ended."); }
  const url = new URL(CONFIG.baseUrl + path);
  Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value));
  let res;
  try {
    res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new Error("Network error. Check your connection.");
  }
  if (res.status === 401) { toLogin(); throw new Error("Your session has expired."); }
  if (!res.ok) {
    const messages = {
      403: "Access denied for this account.",
      404: "The service was not found.",
      409: "This report is no longer available to claim.",
      422: "The server rejected these filters.",
      500: "The server had a problem."
    };
    throw new Error(messages[res.status] || "The request failed.");
  }
  return res.json();
}

function banner(text, isError) {
  const node = $("#banner");
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle("error", Boolean(isError));
}

/* One place controls every queue state */
function showState(text, { error, home, clear, retry } = {}) {
  $("#stateText").textContent = text;
  $("#state").hidden = !text;
  $("#state").classList.toggle("error", Boolean(error));
  $("#homeLink").hidden = !home;
  $("#noMatchClear").hidden = !clear;
  $("#retry").hidden = !retry;
}

/* Filter controls: enabled only where the backend mapping exists */
function buildFilters() {
  $("#selects").replaceChildren(...Object.entries(CONFIG.filters).map(([name, filter]) => {
    const label = document.createElement("label");
    const select = document.createElement("select");
    select.name = name;
    select.add(new Option(name === "sort" ? "Default order" : "All", ""));
    Object.entries(filter.options).forEach(([text, value]) => {
      const option = new Option(text, value ?? "");
      option.disabled = value === null;
      select.add(option);
    });
    select.disabled = !filter.param || Object.values(filter.options).every(v => v === null);
    label.append(filter.title, select);
    return label;
  }));
  const search = $("#filters").elements.search;
  search.disabled = !CONFIG.searchParam;
  const controls = [search, ...$$("#selects select")];
  $("#filterNote").hidden = !controls.some(c => c.disabled);
  $("#filters [type=submit]").disabled = controls.every(c => c.disabled);
}

function readFilters() {
  const elements = $("#filters").elements;
  const query = {};
  const term = elements.search.value.trim();
  if (CONFIG.searchParam && term) query[CONFIG.searchParam] = term;
  Object.entries(CONFIG.filters).forEach(([name, { param }]) => {
    const value = elements[name].value;
    if (!param || !value) return;
    if (name === "sort") [query.sort, query.order] = value.split(":");
    else query[param] = value;
  });
  return query;
}

const formatDate = value => {
  const date = new Date(value);
  return !value || isNaN(date) ? "—" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
};

function formatAmount(value) {
  const number = Number(value);
  if (value === null || value === "" || !Number.isFinite(number)) return "—";
  return number.toLocaleString(undefined, CONFIG.currency ? { style: "currency", currency: CONFIG.currency } : {});
}

function buildRow(item) {
  const get = key => pick(item, CONFIG.fields.case[key]);
  const row = document.createElement("tr");
  const add = (label, text, className, tag = "span") => {
    const cell = document.createElement("td");
    const content = document.createElement(tag);
    cell.dataset.label = label;
    content.textContent = text;
    if (className) content.className = className;
    cell.append(content);
    row.append(cell);
    return content;
  };
  add("Case Reference", get("reference") ?? "—", "", "strong");
  add("Fraud Category", get("category") ?? "—");
  add("Assigned Date", formatDate(get("assigned")));
  add("Incident Date", formatDate(get("incident")));
  add("Amount Involved", formatAmount(get("amount")));
  const flags = get("risk");
  add("Risk Indicator", Array.isArray(flags) && flags.length ? flags.map(f => INDICATOR_LABELS[f] || titleCase(f)).join(", ") : "None flagged", "risk");
  add("Analyst Priority", get("priority") ? titleCase(get("priority")) : "—", "priority");
  const recommended = get("recommended_priority") || "assessment_needed";
  const recommendationLabel = ({ critical: "Critical", high: "High", medium: "Medium",
    standard_review: "Standard review", assessment_needed: "Assessment needed" })[recommended] || titleCase(recommended);
  const recommendationCell = add("Recommended Priority", recommendationLabel, `recommendation ${recommended}`);
  recommendationCell.title = (get("priority_reasons") || []).join("\n");
  add("Investigation Status", get("status") ? titleCase(get("status")) : "—", "status");
  const id = get("id");
  if (id === null) {
    const claim = add("Action", "Claim Case", "btn ghost", "button");
    claim.type = "button";
    claim.setAttribute("aria-label", `Claim report ${get("reference") ?? ""}`);
    claim.addEventListener("click", () => claimReport(get("reportId"), claim));
  } else {
    const link = add("Action", "Review Case", "", "a");
    link.href = `case-investigation.html?id=${encodeURIComponent(id)}`;
    link.setAttribute("aria-label", `Review case ${get("reference") ?? id}`);
  }
  return row;
}

function setBusy(busy) {
  loading = busy;
  $("#results").setAttribute("aria-busy", String(busy));
  $$("#prev, #next, #size, #retry, [data-clear]").forEach(node => node.disabled = busy);
  const allOff = [...$("#filters").elements].filter(c => c.name).every(c => c.disabled);
  $("#filters [type=submit]").disabled = busy || allOff;
}

function renderPager(data) {
  const { paging, response } = CONFIG;
  const total = pick(data, response.totalPages);
  const hasNext = pick(data, response.hasNext);
  // Shown only when the backend supports paging and tells us where we are
  if (!paging.pageParam || (total === null && hasNext === null)) return;
  page = pick(data, response.page) ?? page;
  $("#pageInfo").textContent = total === null ? `Page ${page}` : `Page ${page} of ${Math.max(total, 1)}`;
  $("#prev").hidden = $("#next").hidden = false;
  $("#prev").dataset.off = String(page <= 1);
  $("#next").dataset.off = String(total === null ? hasNext !== true : page >= total);
  $("#pager").hidden = false;
}

async function loadCases() {
  if (loading || !verified) return;
  if (!CONFIG.endpoints.cases) return showState("The case list is pending backend integration.");
  setBusy(true);
  $("#table").hidden = $("#pager").hidden = true;
  showState("Loading investigation cases...");
  const { paging, response } = CONFIG;
  const query = { ...applied };
  if (paging.pageParam) query[paging.pageParam] = page;
  if (paging.sizeParam && $("#size").value) query[paging.sizeParam] = $("#size").value;
  let data;
  try {
    data = await api(CONFIG.endpoints.cases, query);
    const items = response.items ? data?.[response.items] : data;
    if (!Array.isArray(items)) throw new Error("Unexpected response format.");
    if (Number.isFinite(data.total) && data.size) data.total_pages = Math.max(1, Math.ceil(data.total / data.size));
    $("#table tbody").replaceChildren(...items.map(buildRow));
    $("#table").hidden = !items.length;
    if (items.length) showState("");
    else if (Object.keys(applied).some(key => key !== CONFIG.filters.sort.param))
      showState("No cases match the selected filters.", { clear: true });
    else showState("No reports are currently available in the queue.", { home: true });
  } catch (error) {
    data = null;
    showState(`Unable to load investigation cases. Please try again. ${error.message}`, { error: true, retry: true });
  } finally {
    setBusy(false);
  }
  if (data) renderPager(data);
  $$("#prev, #next").forEach(node => node.disabled = node.dataset.off === "true");
}

async function claimReport(reportId, button) {
  if (loading || !reportId) return;
  button.disabled = true;
  try {
    await api(CONFIG.endpoints.claim.replace("{id}", encodeURIComponent(reportId)), {}, "POST");
    banner("");
    loadSummary();
    loadPrioritisation();
    await loadCases();
  } catch (error) {
    button.disabled = false;
    banner(`Unable to claim this report. ${error.message}`, true);
  }
}

async function loadPrioritisation() {
  const totalNode = $("#priorityTotal");
  const countsNode = $("#priorityCounts");
  const listNode = $("#priorityList");
  if (!CONFIG.endpoints.prioritisation || !totalNode || !countsNode || !listNode) return;
  try {
    const data = await api(CONFIG.endpoints.prioritisation);
    totalNode.textContent = `${Number(data.total_active || 0)} active cases`;
    const labels = [
      ["critical", "Critical"], ["high", "High"], ["medium", "Medium"],
      ["standard_review", "Standard review"], ["assessment_needed", "Assessment needed"]
    ];
    countsNode.replaceChildren(...labels.map(([key, label]) => {
      const card = document.createElement("div");
      card.className = `priority-count ${key}`;
      const value = document.createElement("strong");
      value.textContent = String(data.summary?.[key] ?? 0);
      const caption = document.createElement("span");
      caption.textContent = label;
      card.append(value, caption);
      return card;
    }));
    const items = Array.isArray(data.items) ? data.items.slice(0, 5) : [];
    if (!items.length) {
      listNode.replaceChildren(Object.assign(document.createElement("p"), { textContent: "No active cases need prioritisation." }));
      return;
    }
    listNode.replaceChildren(...items.map(item => {
      const article = document.createElement("article");
      article.className = "priority-item";
      article.setAttribute("role", "listitem");
      const main = document.createElement("div");
      const ref = document.createElement(item.can_open && item.case_id ? "a" : "strong");
      ref.className = "priority-case-reference";
      ref.textContent = item.case_reference || item.report_reference || "Unreferenced report";
      if (ref.tagName === "A") ref.href = `case-investigation.html?id=${encodeURIComponent(item.case_id)}`;
      const meta = document.createElement("p");
      meta.className = "priority-meta";
      meta.textContent = `${item.category || "Uncategorised"} · ${titleCase(item.status || "pending_review")}`;
      main.append(ref, meta);
      const badge = document.createElement("span");
      badge.className = `recommendation ${item.recommended_priority || "assessment_needed"}`;
      badge.textContent = ({ critical: "Critical", high: "High", medium: "Medium",
        standard_review: "Standard review", assessment_needed: "Assessment needed" })[item.recommended_priority] || titleCase(item.recommended_priority || "assessment_needed");
      const why = document.createElement("ul");
      why.className = "priority-reasons";
      (item.priority_reasons || []).slice(0, 3).forEach(reason => {
        const li = document.createElement("li");
        li.textContent = reason;
        why.append(li);
      });
      article.append(main, badge, why);
      return article;
    }));
  } catch (error) {
    totalNode.textContent = "Unavailable";
    countsNode.replaceChildren();
    listNode.replaceChildren(Object.assign(document.createElement("p"), {
      textContent: `Priority recommendations could not be loaded. ${error.message}`
    }));
  }
}

async function loadSummary() {
  if (!CONFIG.endpoints.summary) return;
  try {
    const data = await api(CONFIG.endpoints.summary);
    const byPriority = data?.by_priority || {};
    data.high_priority = (byPriority.high || 0) + (byPriority.critical || 0);
    $$("[data-kpi]").forEach(node => {
      const value = pick(data, CONFIG.fields.summary[node.dataset.kpi]);
      node.textContent = Number.isInteger(value) ? value.toLocaleString() : "—";
    });
  } catch {
    banner("Queue summary is unavailable.", true);
  }
}

/* Fail closed: protected data is requested only after the backend confirms access */
async function start() {
  if (!auth.get()) return toLogin();
  verified = false;
  $("#accessRetry").hidden = true;
  if (!CONFIG.endpoints.me) {
    $("#content").hidden = false;
    banner("Preview: access is not verified because the account service is pending integration. No protected data is loaded.");
    showState("The case list is pending backend integration.");
    return;
  }
  $("#content").hidden = true;
  banner("Checking your access…");
  try {
    const user = await api(CONFIG.endpoints.me);
    const roles = Array.isArray(user?.roles) ? user.roles.map(r => String(r).toLowerCase()) : [];
    const allowed = roles.includes(CONFIG.analyst.role) && user?.approval_status === CONFIG.analyst.approvalStatus && user?.is_active === true;
    if (!allowed) return banner("Access denied. An approved, active Financial Analyst account is required.", true);
    const name = String(user.full_name ?? "").trim();
    $("#initials").textContent = name.split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase() || "?";
    verified = true;
    $("#content").hidden = false;
    banner("");
    loadSummary();
    loadPrioritisation();
    loadCases();
  } catch (error) {
    banner(`Unable to verify your access. ${error.message}`, true);
    $("#accessRetry").hidden = false;
  }
}

/* Events */
$("#filters").addEventListener("submit", event => {
  event.preventDefault();
  if (loading) return;
  applied = readFilters();
  page = 1;
  loadCases();
});
$$("[data-clear]").forEach(button => button.addEventListener("click", () => {
  if (loading) return;
  $("#filters").reset();
  applied = {};
  page = 1;
  loadCases();
}));
$("#prev").addEventListener("click", () => { if (!loading) { page -= 1; loadCases(); } });
$("#next").addEventListener("click", () => { if (!loading) { page += 1; loadCases(); } });
$("#size").addEventListener("change", () => { page = 1; loadCases(); });
$("#retry").addEventListener("click", loadCases);
$("#accessRetry").addEventListener("click", start);

const mobile = matchMedia("(max-width: 1024px)");
function setDrawer(open) {
  open = open && mobile.matches;
  const wasOpen = $("#sidebar").classList.contains("open");
  $("#sidebar").classList.toggle("open", open);
  $("#overlay").hidden = !open;
  $("#shell").inert = open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) setTimeout(() => $("#sidebar a").focus(), 220);
  else if (wasOpen) $("#menuBtn").focus();
}
$("#menuBtn").addEventListener("click", () => setDrawer(true));
$("#overlay").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", event => { if (event.key === "Escape") setDrawer(false); });
mobile.addEventListener("change", () => setDrawer(false));

const dialog = $("#logoutDialog");
$$("[data-logout]").forEach(button => button.addEventListener("click", () => {
  setDrawer(false);
  dialog.returnValue = "";
  dialog.showModal();
}));
dialog.addEventListener("close", () => { if (dialog.returnValue === "confirm") toLogin(); });
addEventListener("pageshow", event => { if (event.persisted) start(); });

buildFilters();
if (CONFIG.paging.sizeParam && CONFIG.paging.sizes.length) {
  CONFIG.paging.sizes.forEach(size => $("#size").add(new Option(size, size)));
  $("#sizeWrap").hidden = false;
}
start();

};

/* ===== login.js ===== */
PAGE_SCRIPTS["login.js"] = function (location, history) {
'use strict';

const API_URL = 'http://127.0.0.1:8000/api/v1/auth/login';
const TIMEOUT_MS = 15000;

const DESTINATIONS = {
  citizen: 'citizen-dashboard.html',
  analyst: 'analyst-dashboard.html',
  admin: 'admin-dashboard.html',
  register: 'register.html',
  forgot: 'forgot-password.html'
};

// Fill these from your FastAPI response model. While empty, nobody is redirected.
// Role values your backend returns, mapped to the choices on this page
const SERVER_ROLES = { citizen: 'citizen', analyst: 'analyst', admin: 'admin' };

// The only place that defines the request format
function buildRequest({ email, password, role }) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    // For cookie sessions add: credentials: 'include'
    body: JSON.stringify({ email, password, role })
  };
}

// The only place that stores the token. An HttpOnly cookie set by the server is safer.
function storeToken(token) {
  sessionStorage.setItem('finintel_token', token);
}

const $ = id => document.getElementById(id);
const form = $('login');
const email = $('email');
const password = $('password');
const submit = $('submit');
let busy = false;

const selectedRole = () => form.querySelector('[name="role"]:checked').value;
const read = (data, path) => path.split('.').reduce((value, key) => value?.[key], data);

function updateRole() {
  const role = selectedRole();
  const notes = {
    citizen: 'Report fraud and track your own cases.',
    analyst: 'Analyst access requires Main Administrator approval.',
    admin: 'For the authorised Main Administrator only.'
  };
  $('note').textContent = notes[role] || '';
  $('note').hidden = !notes[role];
  $('register').hidden = role !== 'citizen';
  $('analyst-action').hidden = role !== 'analyst';
  $('admin-action').hidden = role !== 'admin';
  showAlert('');
}

function showAlert(message) {
  $('alert').textContent = message;
  $('alert').hidden = !message;
}

function setError(input, message) {
  input.setAttribute('aria-invalid', String(Boolean(message)));
  $(`${input.id}-error`).textContent = message;
  return !message;
}

function validate() {
  const value = email.value.trim();
  const emailOk = setError(email,
    !value ? 'Enter your email address.' :
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? 'Enter a valid email address, like name@example.com.' : '');
  const passwordOk = setError(password, password.value ? '' : 'Enter your password.');
  if (!emailOk) email.focus();
  else if (!passwordOk) password.focus();
  return emailOk && passwordOk;
}

function setBusy(value) {
  busy = value;
  submit.disabled = value;
  submit.textContent = value ? 'Signing in…' : 'Sign In';
  form.setAttribute('aria-busy', String(value));
}

function errorFor(status) {
  if (status === 400 || status === 401) return 'Sign in failed. Check your email, password and role.';
  if (status === 403) return 'This account cannot sign in. Analyst accounts need administrator approval.';
  if (status === 422) return 'The server could not read the request. Check your details and try again.';
  if (status === 429) return 'Too many attempts. Wait a few minutes, then try again.';
  if (status >= 500) return 'The server had a problem. Try again shortly.';
  return 'Sign in failed. Try again.';
}

// Remembers only the email and role, never the password or token
function remember() {
  try {
    if ($('remember').checked) {
      localStorage.setItem('finintel_login', JSON.stringify({ email: email.value.trim(), role: selectedRole() }));
    } else {
      localStorage.removeItem('finintel_login');
    }
  } catch { /* storage unavailable */ }
}

async function completeSignIn(data, role, signal) {
  const token = data.access_token;
  if (!token) return showAlert('The server did not return an access token.');
  const me = await fetch(API_URL.replace(/login$/, 'me'), { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store', signal });
  if (!me.ok) return showAlert(`Your password was accepted, but loading your account failed (HTTP ${me.status}).`);
  const roles = (await me.json()).roles || [];
  if (!roles.includes(role)) return showAlert(`This account does not have the ${role} role. Its role: ${roles.join(', ') || 'none assigned'}.`);
  storeToken(token);
  sessionStorage.setItem('finintel_role', role);
  remember();
  password.value = '';
  location.assign(DESTINATIONS[role]);
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  showAlert('');
  if (!validate()) return;

  const role = selectedRole();
  const request = buildRequest({ email: email.value.trim(), password: password.value, role });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  setBusy(true);

  try {
    const response = await fetch(API_URL, { ...request, signal: controller.signal });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      showAlert(typeof failure.detail === 'string' ? failure.detail : errorFor(response.status));
      if (response.status === 403 && String(failure.detail).startsWith('Verify your email')) {
        const address = email.value.trim(), again = document.createElement('button');
        again.type = 'button'; again.className = 'btn'; again.textContent = 'Resend verification email';
        again.onclick = async () => {
          again.disabled = true;
          try {
            const r = await fetch(API_URL.replace(/login$/, 'resend-verification'), { method: 'POST',
              headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: address }) });
            const d = await r.json();
            showAlert(typeof d.message === 'string' ? d.message : d.detail);
          } catch { showAlert('Cannot reach the server. Try again shortly.'); }
        };
        $('alert').append(document.createElement('br'), again);
      }
      return;
    }
    await completeSignIn(await response.json(), role, controller.signal);
  } catch (error) {
    showAlert(error.name === 'AbortError'
      ? 'The request timed out. Try again.'
      : error instanceof TypeError
        ? 'Cannot reach the server at http://127.0.0.1:8000. Check that the backend is running and open this page with Live Server.'
        : 'Sign in could not be completed: ' + error.message);
  } finally {
    clearTimeout(timer);
    setBusy(false);
  }
});

$('toggle').addEventListener('click', () => {
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  $('toggle').textContent = show ? 'Hide' : 'Show';
  $('toggle').setAttribute('aria-pressed', String(show));
  $('toggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
});

form.addEventListener('change', e => { if (e.target.name === 'role') updateRole(); });
[email, password].forEach(input => input.addEventListener('input', () => setError(input, '')));

$('forgot').href = DESTINATIONS.forgot;
$('register-link').href = DESTINATIONS.register;

try {
  const saved = JSON.parse(localStorage.getItem('finintel_login'));
  if (saved) {
    email.value = saved.email;
    form.querySelector(`[name="role"][value="${saved.role}"]`).checked = true;
    $('remember').checked = true;
  }
} catch { /* nothing usable saved */ }
updateRole();

};

/* ===== my-reports.js ===== */
PAGE_SCRIPTS["my-reports.js"] = function (location, history) {
'use strict';

const CONFIG = {
  baseUrl: 'http://127.0.0.1:8000',
  // detail uses {id}, replaced with the report UUID returned by the list endpoint.
  endpoints: { summary: '/api/v1/citizen/reports/summary', list: '/api/v1/citizen/reports', detail: '/api/v1/citizen/reports/{id}' },
  // Server pagination: set the query names your API accepts.
  // While "page" is empty, the list is assumed complete and is filtered in the browser.
  params: { page: '', search: '', status: '', sort: '' },
  pages: {
    overview: 'citizen-dashboard.html', login: 'login.html',
    'report-fraud': 'report-fraud.html', 'my-reports': 'my-reports.html',
    'victim-assistance': 'victim-assistance.html',
    'citizen-profile': 'citizen-profile.html', 'citizen-settings': 'citizen-settings.html'
  }
};

// Translate the exact FastAPI payloads into the page's display model.
const ADAPTERS = {
  summary: data => ({ total: data.total ?? 0, review: data.review ?? 0, investigation: data.investigation ?? 0, resolved: data.resolved ?? 0 }),
  list: data => ({
    items: (Array.isArray(data.items) ? data.items : []).map(item => ({
      id: item.id, reference: item.reference, category: item.category,
      incidentDate: item.incident_date, submittedDate: item.created_at,
      amount: item.amount, status: item.status
    })),
    totalPages: data.totalPages || 1
  }),
  detail: data => ({
    id: data.id, reference: data.reference, category: data.category,
    incidentDate: data.incident_date, submittedDate: data.created_at,
    amount: data.amount, status: data.status, description: data.description,
    transaction: data.transaction_ref, method: data.payment_method,
    party: data.suspected_party, events: data.events || [],
    evidence: (data.evidence || []).map(item => item.name || item.original_name || 'Evidence file'),
    files: data.evidence || [],
    updates: data.updates || []
  })
};

const tokenStore = {
  get: () => sessionStorage.getItem('finintel_token'),
  clear: () => sessionStorage.removeItem('finintel_token')
};

const $ = id => document.getElementById(id);
const reportId = new URLSearchParams(location.search).get('id');
const serverPaging = Boolean(CONFIG.params.page);
let reports = null;
let page = 1;
let totalPages = 1;
let latest = 0;

function leave() {
  tokenStore.clear();
  document.body.hidden = true;
  location.replace(CONFIG.pages.login);
}
function guard() {
  if (!tokenStore.get()) { leave(); return false; }
  document.body.hidden = false;
  return true;
}

async function api(name, path, query) {
  if (!path) return null;
  const url = new URL(path, CONFIG.baseUrl);
  Object.entries(query || {}).forEach(([key, value]) => { if (key && value) url.searchParams.set(key, value); });
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${tokenStore.get()}`, Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 401) leave();
  if (!response.ok) throw Object.assign(new Error('request'), { status: response.status });
  const text = await response.text();
  return text ? ADAPTERS[name](JSON.parse(text)) : null;
}

function message(error) {
  const messages = {
    403: 'You do not have permission to view this.',
    404: 'That report was not found.',
    422: 'The request was not valid. Return to your reports and try again.'
  };
  if (messages[error.status]) return messages[error.status];
  return error.status >= 500 ? 'The server had a problem. Try again shortly.'
    : 'Could not load. Check your connection and refresh the page.';
}

const el = (tag, text, className = '') => {
  const node = document.createElement(tag);
  node.textContent = text ?? '—';
  node.className = className;
  return node;
};
const slug = status => String(status).toLowerCase().replace(/[\s_]+/g, '-');
const badge = status => el('span', status, `badge ${slug(status)}`);
const money = value => value === null || value === undefined || value === '' || isNaN(value)
  ? null : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
const overviewRows = r => [
  ['Report Reference', r.reference], ['Fraud Category', r.category], ['Incident Date', r.incidentDate],
  ['Submitted Date', r.submittedDate], ['Amount Involved', money(r.amount)], ['Current Status', r.status]
];

function render() {
  if (!reports) { $('state').textContent = 'Report data is not available yet.'; return; }
  const term = $('search').value.trim().toLowerCase();
  const status = $('filter').value;
  let rows = reports;
  if (!serverPaging) {
    const direction = $('sort').value === 'asc' ? 1 : -1;
    rows = reports
      .filter(r => `${r.reference} ${r.category}`.toLowerCase().includes(term))
      .filter(r => !status || slug(r.status) === slug(status))
      .sort((a, b) => direction * ((Date.parse(a.submittedDate) || 0) - (Date.parse(b.submittedDate) || 0)));
  }
  const filtering = Boolean(term || status);
  $('empty').hidden = !(reports.length === 0 && !filtering && page === 1);
  $('state').textContent = !rows.length && $('empty').hidden ? 'No reports match these filters.' : '';
  $('table').hidden = !rows.length;
  $('table').querySelector('tbody').replaceChildren(...rows.map(report => {
    const row = document.createElement('tr');
    const values = overviewRows(report);
    values[5][1] = badge(report.status);
    const link = el('a', 'View Details');
    link.href = `${CONFIG.pages['my-reports']}?id=${encodeURIComponent(report.id)}`;
    link.setAttribute('aria-label', `View details for report ${report.reference}`);
    [...values, ['Action', link]].forEach(([label, value]) => {
      const cell = document.createElement('td');
      cell.dataset.label = label;
      cell.append(value ?? '—');
      row.append(cell);
    });
    return row;
  }));
  $('pager').hidden = totalPages <= 1;
  $('page').textContent = `Page ${page} of ${totalPages}`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= totalPages;
}

async function loadList() {
  const request = ++latest; // ignore replies that arrive out of order
  $('state').textContent = 'Loading reports…';
  const p = CONFIG.params;
  const query = serverPaging ? {
    [p.page]: page, [p.search]: $('search').value.trim(),
    [p.status]: $('filter').value, [p.sort]: $('sort').value
  } : {};
  try {
    const data = await api('list', CONFIG.endpoints.list, query);
    if (request !== latest) return;
    reports = data?.items ?? null;
    totalPages = data?.totalPages || 1;
    render();
  } catch (error) {
    if (request !== latest) return;
    $('table').hidden = $('pager').hidden = $('empty').hidden = true;
    $('state').textContent = message(error);
  }
}

async function loadSummary() {
  let summary = null;
  try {
    summary = await api('summary', CONFIG.endpoints.summary);
  } catch (error) {
    $('status').textContent = `Summary unavailable. ${message(error)}`;
  }
  ['total', 'review', 'investigation', 'resolved'].forEach(key => {
    $(`stat-${key}`).textContent = summary?.[key] ?? '—';
  });
}

function fillList(id, rows) {
  $(id).replaceChildren(...rows.map(([label, value]) => {
    const group = document.createElement('div');
    group.append(el('dt', label), el('dd', value || 'Not provided'));
    return group;
  }));
}

function fillItems(id, items, emptyText, build) {
  $(id).replaceChildren(...(items?.length ? items.map(build) : [el('li', emptyText)]));
}

async function loadDetail() {
  try {
    const path = CONFIG.endpoints.detail.replace('{id}', encodeURIComponent(reportId));
    const report = await api('detail', path);
    if (!report) { $('detail-state').textContent = 'Report details are not available yet.'; return; }
    fillList('overview-list', overviewRows(report));
    fillList('incident-list', [
      ['Incident description', report.description], ['Transaction details', report.transaction],
      ['Payment method', report.method], ['Suspected party', report.party]
    ]);
    const entry = (title, date, note) => {
      const item = el('li', '');
      item.append(el('strong', title));
      if (date) item.append(el('small', date));
      if (note) item.append(el('p', note));
      return item;
    };
    fillItems('timeline', report.events, 'This report is awaiting further updates.',
      e => entry(e.title, e.date, e.note));
    // Show file names only, never storage paths or links
    fillItems('evidence', report.evidence, 'No evidence files to show.',
      name => el('li', String(name).split(/[?#]/)[0].split(/[\\/]/).pop()));
  report.files.forEach((file, i) => {
    const row = $('evidence').querySelectorAll('li')[i];
    if (!row) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Download';
    button.className = 'evidence-download';
    button.addEventListener('click', async () => {
      const res = await fetch(`${CONFIG.baseUrl}${CONFIG.endpoints.list}/${report.id}/evidence/${file.id}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } }).catch(() => null);
      if (!res?.ok) { button.textContent = 'Download failed. Retry'; return; }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(link.href);
    });
    row.append(' ', button);
  });
    fillItems('updates', report.updates, 'No analyst updates yet.',
      u => entry(u.message, u.date));
    $('detail-state').textContent = '';
    $('detail').hidden = false;
  } catch (error) {
    $('detail-state').textContent = message(error);
  }
}

let debounce;
$('filters').addEventListener('submit', e => e.preventDefault());
$('filters').addEventListener('input', () => {
  page = 1;
  clearTimeout(debounce);
  if (serverPaging) debounce = setTimeout(loadList, 300);
  else render();
});
$('filters').addEventListener('reset', () => setTimeout(() => {
  page = 1;
  serverPaging ? loadList() : render();
}));
$('prev').addEventListener('click', () => { page--; loadList(); });
$('next').addEventListener('click', () => { page++; loadList(); });

// Drawer, menus and logout
const sidebar = $('sidebar');
const toggle = document.querySelector('.toggle');
const backdrop = document.querySelector('.backdrop');
function setDrawer(open) {
  sidebar.classList.toggle('open', open);
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.shell').inert = open;
  if (open) sidebar.querySelector('nav a').focus();
}
toggle.addEventListener('click', () => setDrawer(true));
backdrop.addEventListener('click', () => setDrawer(false));
sidebar.addEventListener('click', e => { if (e.target.closest('nav a, nav button')) setDrawer(false); });
matchMedia('(min-width: 921px)').addEventListener('change', () => setDrawer(false));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sidebar.classList.contains('open')) { setDrawer(false); toggle.focus(); }
  document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
});
document.addEventListener('click', e => {
  document.querySelectorAll('details[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  if (e.target.closest('[data-logout]')) {
    $('confirm').returnValue = '';
    $('confirm').showModal();
  }
});
$('confirm').addEventListener('close', () => { if ($('confirm').returnValue === 'logout') leave(); });
document.querySelectorAll('[data-nav]').forEach(link => { link.href = CONFIG.pages[link.dataset.nav]; });
window.addEventListener('pageshow', e => { if (e.persisted) guard(); });

if (guard()) {
  if (reportId) {
    $('detail-view').hidden = false;
    loadDetail();
  } else {
    $('list-view').hidden = false;
    loadSummary();
    loadList();
  }
}

};

/* ===== register.js ===== */
PAGE_SCRIPTS["register.js"] = function (location, history) {
'use strict';

const invite = new URLSearchParams(location.search).get('invite');
const API_URL = 'http://127.0.0.1:8000/api/v1/auth/' + (invite ? 'analyst/register' : 'register');
if (invite) document.querySelector('main h2, h2').textContent = 'Create your analyst account';
const TIMEOUT_MS = 15000;
const DESTINATIONS = { login: 'login.html', privacy: 'privacy.html', terms: 'terms.html' };

// Adjust these keys to match your FastAPI schema.
// No role is sent: the server must always create a Citizen from this endpoint.
function buildPayload({ fullName, email, mobile, password }) {
  return { full_name: fullName, email, password, ...(invite ? { invitation_token: invite } : { mobile_number: mobile }) };
}
// Backend field name -> form input, used to place 422 validation errors
const SERVER_FIELDS = { full_name: 'fullName', email: 'email', mobile_number: 'mobile', password: 'password' };

const $ = id => document.getElementById(id);
const form = $('register-form');
const submit = $('submit');
let busy = false;

const PASSWORD_RULES = {
  length: v => v.length >= 8 && v.length <= 64,
  upper: v => /[A-Z]/.test(v),
  lower: v => /[a-z]/.test(v),
  number: v => /\d/.test(v),
  symbol: v => /[^A-Za-z0-9\s]/.test(v)
};

// Returns +91XXXXXXXXXX, or null if not a valid Indian mobile number
function normaliseMobile(value) {
  const match = value.replace(/[\s-]/g, '').match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return match ? `+91${match[1]}` : null;
}

const VALIDATORS = {
  fullName: v => v.trim().length >= 2 ? '' : 'Enter your full name.',
  email: v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? '' : 'Enter a valid email address, like name@example.com.',
  mobile: v => normaliseMobile(v) ? '' : 'Enter a valid Indian mobile number.',
  password: v => Object.values(PASSWORD_RULES).every(rule => rule(v)) ? '' : 'Meet all the password requirements.',
  confirm: v => !v ? 'Confirm your password.' : v === $('password').value ? '' : 'Passwords do not match.',
  terms: () => $('terms').checked ? '' : 'Accept the Terms and Privacy Policy to continue.'
};

function setError(id, message) {
  $(id).setAttribute('aria-invalid', String(Boolean(message)));
  $(`${id}-error`).textContent = message;
}

function validate() {
  let first;
  for (const [id, check] of Object.entries(VALIDATORS)) {
    const message = check($(id).value);
    setError(id, message);
    if (message && !first) first = $(id);
  }
  first?.focus();
  return !first;
}

function showAlert(message) {
  $('alert').textContent = message;
  $('alert').hidden = !message;
}

function setBusy(value) {
  busy = value;
  submit.disabled = value;
  submit.textContent = value ? 'Creating account…' : 'Create Account';
  form.setAttribute('aria-busy', String(value));
}

async function handleFailure(response) {
  if (invite && response.status === 400) {
    const failure = await response.json().catch(() => ({}));
    if (typeof failure.detail === 'string') return showAlert(failure.detail);
  }
  if (response.status === 409) return showAlert('An account with these details may already exist. Try signing in.');
  if (response.status === 429) return showAlert('Too many attempts. Wait a few minutes, then try again.');
  if (response.status >= 500) return showAlert('The server had a problem. Try again shortly.');
  if (response.status === 422) {
    // FastAPI's default validation error: { detail: [{ loc, msg }] }
    const body = await response.json().catch(() => null);
    const errors = Array.isArray(body?.detail) ? body.detail : [];
    errors.forEach(({ loc, msg }) => {
      const id = SERVER_FIELDS[loc?.[loc.length - 1]];
      if (id) setError(id, msg);
    });
  }
  showAlert('Your account was not created. Check your details and try again.');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  showAlert('');
  if (!validate()) return;

  const payload = buildPayload({
    fullName: $('fullName').value.trim(),
    email: $('email').value.trim(),
    mobile: normaliseMobile($('mobile').value),
    password: $('password').value
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  setBusy(true);

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!response.ok) {
      await handleFailure(response);
      return;
    }
    const result = await response.json().catch(() => ({}));
    const sent = result.email_sent === true;
    $('success').querySelector('h2').textContent = sent ? 'Verification pending' : 'Verification email not sent';
    $('success').querySelector('p').textContent = (sent
      ? 'Your account was created. Open the link we emailed you before signing in. Check your spam folder too.'
      : 'Your account was created, but the verification email could not be sent. Sign in later to receive a new link.')
      + (invite ? ' Analyst accounts also need Main Administrator approval.' : '');
    form.reset();
    $('signup').hidden = true;
    $('success').hidden = false;
    $('success').querySelector('h2').focus();
  } catch {
    // The server may have received the request, so do not claim it failed outright
    showAlert('We could not confirm your registration. Check your connection, then try signing in before registering again.');
  } finally {
    clearTimeout(timer);
    setBusy(false);
  }
});

form.addEventListener('input', event => {
  const { id, value } = event.target;
  if (VALIDATORS[id]) setError(id, '');
  if (id === 'password') {
    document.querySelectorAll('[data-rule]').forEach(item =>
      item.classList.toggle('met', PASSWORD_RULES[item.dataset.rule](value)));
  }
});
form.addEventListener('reset', () =>
  document.querySelectorAll('[data-rule]').forEach(item => item.classList.remove('met')));

document.querySelectorAll('.toggle').forEach(button => button.addEventListener('click', () => {
  const input = $(button.getAttribute('aria-controls'));
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.textContent = show ? 'Hide' : 'Show';
  button.setAttribute('aria-pressed', String(show));
  button.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${input.id === 'confirm' ? 'confirm password' : 'password'}`);
}));

document.querySelectorAll('.login-link').forEach(link => { link.href = DESTINATIONS.login; });
$('terms-link').href = DESTINATIONS.terms;
$('privacy-link').href = DESTINATIONS.privacy;

};

/* ===== report-fraud.js ===== */
PAGE_SCRIPTS["report-fraud.js"] = function (location, history) {
'use strict';

const CONFIG = {
  baseUrl: 'http://127.0.0.1:8000',
  endpoint: '/api/v1/citizen/reports',
  supportsEvidence: true,  // true: multipart/form-data. false: JSON, and files are refused.
  maxFiles: 5,
  maxFileBytes: 5 * 1024 * 1024,
  extensions: ['pdf', 'png', 'jpg', 'jpeg'],
  pages: {
    overview: 'citizen-dashboard.html', login: 'login.html',
    'report-fraud': 'report-fraud.html', 'my-reports': 'my-reports.html',
    'victim-assistance': 'victim-assistance.html',
    'citizen-profile': 'citizen-profile.html', 'citizen-settings': 'citizen-settings.html'
  }
};

// PENDING: match these names to your FastAPI schema
function buildPayload(values, files) {
  if (!CONFIG.supportsEvidence) return JSON.stringify(values);
  const data = new FormData();
  Object.entries(values).forEach(([key, value]) => { if (value !== null) data.append(key, value); });
  files.forEach(file => data.append('evidence', file));
  return data;
}
// Backend returns { message, id, reference, status, created_at }.
const readReference = data => data?.reference || null;

const tokenStore = {
  get: () => sessionStorage.getItem('finintel_token'),
  clear: () => sessionStorage.removeItem('finintel_token')
};

const $ = id => document.getElementById(id);
const form = $('report');
const fields = [...form.querySelectorAll('.field input, .field select, .field textarea, #declaration')];
let files = [];
let dirty = false;
let busy = false;

function leave(page = CONFIG.pages.login) {
  if (page === CONFIG.pages.login) {
    tokenStore.clear();
    document.body.hidden = true;
  }
  dirty = false;
  location.replace(page);
}

function guard() {
  if (!tokenStore.get()) { leave(); return; }
  document.body.hidden = false;
}

function ask(title, yes, action) {
  const dialog = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-yes').textContent = yes;
  dialog.returnValue = '';
  dialog.onclose = () => { if (dialog.returnValue === 'yes') action(); };
  dialog.showModal();
}

const today = () => {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function check(input) {
  const value = input.value.trim();
  if (input.id === 'declaration') return input.checked ? '' : 'Confirm the declaration to submit.';
  if (input.validity.badInput) return 'Enter a complete, valid value.';
  if (input.required && !value) return 'This field is required.';
  if (!value) return '';
  if (input.id === 'date' && value > today()) return 'The incident date cannot be in the future.';
  if (input.id === 'time' && $('date').value === today() && value > new Date().toTimeString().slice(0, 5)) return 'The incident time cannot be in the future.';
  if (input.id === 'amount' && !/^\d+(\.\d{1,2})?$/.test(value.replace(/,/g, ''))) return 'Enter an amount of 0 or more, with up to 2 decimals.';
  if (input.id === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Enter a valid email address.';
  if (input.id === 'phone' && !(/^\+?[\d\s()-]+$/.test(value) && /^\d{3,15}$/.test(value.replace(/\D/g, '')))) return 'Enter a valid phone number.';
  return '';
}

function setError(input, message) {
  input.setAttribute('aria-invalid', String(Boolean(message)));
  $(`${input.id}-error`).textContent = message;
}

function fileProblem(file) {
  if (!CONFIG.extensions.includes(file.name.split('.').pop().toLowerCase())) return 'File type not allowed';
  if (file.size > CONFIG.maxFileBytes) return 'File is too large';
  return file.size ? '' : 'File is empty';
}

const size = bytes => bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(2)} MB`;

function evidenceError() {
  if (files.length > CONFIG.maxFiles) return `Remove some files. The limit is ${CONFIG.maxFiles}.`;
  if (files.some(fileProblem)) return 'Remove the files marked with a problem.';
  if (files.length && !CONFIG.supportsEvidence) return 'Evidence upload is not available. Remove the files to continue.';
  return '';
}

function renderFiles() {
  $('files').replaceChildren(...files.map((file, index) => {
    const item = document.createElement('li');
    const text = document.createElement('span');
    const problem = fileProblem(file);
    text.textContent = `${file.name} (${size(file.size)})${problem ? `: ${problem}` : ''}`;
    if (problem) item.className = 'bad';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.onclick = () => { files.splice(index, 1); renderFiles(); $('evidence').focus(); };
    item.append(text, remove);
    return item;
  }));
  setError($('evidence'), evidenceError());
}

function showAlert(message) {
  $('alert').textContent = message;
  $('alert').hidden = !message;
}

async function handleFailure(response) {
  const { status } = response;
  if (status === 401) return leave();
  if (status === 403) return showAlert('Your account is not permitted to submit this report.');
  if (status === 413) return showAlert('The upload is too large. Remove or shrink some files.');
  if (status === 422) {
    const body = await response.json().catch(() => null);
    (Array.isArray(body?.detail) ? body.detail : []).forEach(({ loc, msg }) => {
      const input = fields.find(f => f.id === loc?.[loc.length - 1]);
      if (input) setError(input, msg);
    });
    return showAlert('The server did not accept some details. Check the form and try again.');
  }
  showAlert(status >= 500 ? 'The server had a problem. Your details are still here.' : 'The report was not submitted. Try again.');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  showAlert('');
  let first;
  fields.forEach(input => {
    const message = check(input);
    setError(input, message);
    if (message && !first) first = input;
  });
  setError($('evidence'), evidenceError());
  if (!first && evidenceError()) first = $('evidence');
  if (first) { first.focus(); return; }
  if (!tokenStore.get()) return leave();
  if (!CONFIG.endpoint) return showAlert('Report submission is not connected yet. Your report has NOT been sent.');

  const values = Object.fromEntries(fields.filter(f => f.id !== 'declaration')
    .map(f => [f.id, f.value.trim() || null]));
  if (values.amount) values.amount = values.amount.replace(/,/g, '');
  values.declaration = true;

  const headers = { Authorization: `Bearer ${tokenStore.get()}`, Accept: 'application/json' };
  // The browser sets the multipart boundary itself
  if (!CONFIG.supportsEvidence) headers['Content-Type'] = 'application/json';

  busy = $('submit').disabled = true;
  $('submit').textContent = 'Submitting…';
  try {
    const response = await fetch(CONFIG.baseUrl + CONFIG.endpoint, {
      method: 'POST', headers, body: buildPayload(values, files), signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) { await handleFailure(response); return; }
    const data = await response.json().catch(() => null);
    const reference = data && readReference(data);
    if (reference) {
      $('reference').textContent = `Report reference: ${reference}`;
      $('reference').hidden = false;
    }
    dirty = false;
    form.reset();
    files = [];
    renderFiles();
    $('content').hidden = true;
    $('success').hidden = false;
    $('success').querySelector('h2').focus();
  } catch {
    showAlert('We could not confirm the submission. Check My Reports before sending it again. Your details are still here.');
  } finally {
    busy = $('submit').disabled = false;
    $('submit').textContent = 'Submit Report';
  }
});

form.addEventListener('input', ({ target }) => {
  dirty = true;
  if (fields.includes(target)) setError(target, '');
});
$('evidence').addEventListener('change', event => {
  files.push(...event.target.files);
  event.target.value = '';
  dirty = true;
  renderFiles();
});
$('cancel').addEventListener('click', () => {
  if (!dirty) return leave(CONFIG.pages.overview);
  ask('Discard this report?', 'Discard', () => leave(CONFIG.pages.overview));
});
window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
window.addEventListener('pageshow', e => { if (e.persisted) guard(); });

// Sidebar drawer
const sidebar = $('sidebar');
const toggle = document.querySelector('.toggle');
const backdrop = document.querySelector('.backdrop');
function setDrawer(open) {
  sidebar.classList.toggle('open', open);
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.shell').inert = open;
  if (open) sidebar.querySelector('nav a').focus();
}
toggle.addEventListener('click', () => setDrawer(true));
backdrop.addEventListener('click', () => setDrawer(false));
sidebar.addEventListener('click', e => { if (e.target.closest('nav a, nav button')) setDrawer(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sidebar.classList.contains('open')) { setDrawer(false); toggle.focus(); }
});
matchMedia('(min-width: 921px)').addEventListener('change', () => setDrawer(false));
document.querySelector('[data-logout]').addEventListener('click', () => ask('Log out of FinIntel?', 'Log out', () => leave()));
document.querySelectorAll('[data-nav]').forEach(link => { link.href = CONFIG.pages[link.dataset.nav]; });

$('date').max = today();
$('limits').textContent = `PDF, PNG or JPG. Up to ${CONFIG.maxFiles} files, ${size(CONFIG.maxFileBytes)} each.`;
guard();

};

/* ===== script.js ===== */
PAGE_SCRIPTS["script.js"] = function (location, history) {
// Integration: add each page's URL here. Empty values show a placeholder message.
const ROUTES = {
  signin: 'login.html', register: 'register.html', citizen: 'register.html', analyst: 'login.html', admin: 'login.html',
  track: 'my-reports.html', safety: 'victim-assistance.html', privacy: '', terms: ''
};
const LABELS = {
  signin: 'Sign in', register: 'Registration', citizen: 'Activity reporting',
  analyst: 'Analyst access request', admin: 'Administrator sign in',
  track: 'Report tracking', safety: 'Safety guidance',
  privacy: 'Privacy Policy', terms: 'Terms and Conditions'
};

const menu = document.querySelector('.menu');
const nav = document.getElementById('menu');
const toast = document.querySelector('.toast');
let timer;

function setMenu(open) {
  nav.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
  menu.textContent = open ? 'Close' : 'Menu';
}

menu.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
nav.addEventListener('click', e => { if (e.target.closest('a, [data-action]')) setMenu(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); menu.focus(); }
});

document.addEventListener('click', e => {
  const button = e.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (ROUTES[action]) { location.href = ROUTES[action]; return; }
  toast.textContent = `${LABELS[action]} is not connected yet. Add its URL in script.js.`;
  toast.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => toast.classList.remove('show'), 3500);
});

document.getElementById('year').textContent = new Date().getFullYear();

};

/* ===== victim-assistance.js ===== */
PAGE_SCRIPTS["victim-assistance.js"] = function (location, history) {
'use strict';

// Static guidance needs no backend request.
const CONFIG = {
  baseUrl: 'http://127.0.0.1:8000',
  userEndpoint: '/api/v1/auth/me',
  pages: {
    overview: 'citizen-dashboard.html', login: 'login.html',
    'report-fraud': 'report-fraud.html', 'my-reports': 'my-reports.html',
    'victim-assistance': 'victim-assistance.html',
    'citizen-profile': 'citizen-profile.html', 'citizen-settings': 'citizen-settings.html'
  }
};
const readRole = data => Array.isArray(data?.roles) ? data.roles[0] : data?.role || null;

const tokenStore = {
  get: () => sessionStorage.getItem('finintel_token'),
  clear: () => sessionStorage.removeItem('finintel_token')
};

const $ = id => document.getElementById(id);

function leave() {
  tokenStore.clear();
  document.body.hidden = true;
  location.replace(CONFIG.pages.login);
}

// A token alone does not prove the citizen role. The server check runs once configured.
async function guard() {
  if (!tokenStore.get()) return leave();
  document.body.hidden = false;
  if (!CONFIG.userEndpoint) return;
  try {
    const response = await fetch(CONFIG.baseUrl + CONFIG.userEndpoint, {
      headers: { Authorization: `Bearer ${tokenStore.get()}` },
      signal: AbortSignal.timeout(15000)
    });
    if (response.status === 401 || response.status === 403) return leave();
    if (response.ok && readRole(await response.json()) !== 'citizen') leave();
  } catch {
    // Keep the public safety guidance readable if the server is unreachable
  }
}

const boxes = [...document.querySelectorAll('#checklist input')];
const count = () => { $('count').textContent = `${boxes.filter(b => b.checked).length} of ${boxes.length} collected`; };
$('checklist').addEventListener('change', count);

const sidebar = $('sidebar');
const toggle = document.querySelector('.toggle');
const backdrop = document.querySelector('.backdrop');
function setDrawer(open) {
  sidebar.classList.toggle('open', open);
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.shell').inert = open;
  if (open) sidebar.querySelector('nav a').focus();
}
toggle.addEventListener('click', () => setDrawer(true));
backdrop.addEventListener('click', () => setDrawer(false));
sidebar.addEventListener('click', e => { if (e.target.closest('nav a, nav button')) setDrawer(false); });
matchMedia('(min-width: 921px)').addEventListener('change', () => setDrawer(false));

const menus = () => document.querySelectorAll('.top details[open]');
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sidebar.classList.contains('open')) { setDrawer(false); toggle.focus(); }
  menus().forEach(d => { d.open = false; });
});
document.addEventListener('click', e => {
  menus().forEach(d => { if (!d.contains(e.target)) d.open = false; });
  if (e.target.closest('[data-logout]')) {
    $('confirm').returnValue = '';
    $('confirm').showModal();
  }
});
$('confirm').addEventListener('close', () => { if ($('confirm').returnValue === 'logout') leave(); });
document.querySelectorAll('[data-nav]').forEach(link => { link.href = CONFIG.pages[link.dataset.nav]; });
window.addEventListener('pageshow', e => { if (e.persisted) guard(); });

count();
guard();

};

PAGE_SCRIPTS["fraud-prevention.js"] = function (location, history) {
'use strict';
// Shared by the Fraud Prevention Centre and its checker pages. No backend request is made here.
const $ = id => document.getElementById(id);
const sidebar = $('sidebar'), toggle = document.querySelector('.toggle'), backdrop = document.querySelector('.backdrop');
const hasToken = () => Boolean(sessionStorage.getItem('finintel_token'));

function leave() {
  sessionStorage.removeItem('finintel_token');
  document.body.hidden = true;
  location.replace('login.html');
}
function guard() {
  if (!hasToken()) { leave(); return false; }
  document.body.hidden = false;
  return true;
}
function setDrawer(open) {
  sidebar.classList.toggle('open', open);
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.shell').inert = open;
  if (open) sidebar.querySelector('nav a').focus();
}

toggle.addEventListener('click', () => setDrawer(true));
backdrop.addEventListener('click', () => setDrawer(false));
sidebar.addEventListener('click', e => { if (e.target.closest('nav a, nav button')) setDrawer(false); });
matchMedia('(min-width: 921px)').addEventListener('change', () => setDrawer(false));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (sidebar.classList.contains('open')) { setDrawer(false); toggle.focus(); }
  document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
});
document.addEventListener('click', e => {
  document.querySelectorAll('details[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  if (e.target.closest('[data-logout]')) { $('confirm').returnValue = ''; $('confirm').showModal(); }
});
$('confirm').addEventListener('close', () => { if ($('confirm').returnValue === 'logout') leave(); });
window.addEventListener('pageshow', e => { if (e.persisted) guard(); });

// Citizen UPI / phone identifier screening.
const checkForm = $('upi-check-form');
if (checkForm) {
  const input = $('upi-identifier-input');
  const error = $('upi-form-error');
  const submit = $('upi-check-submit');
  const loading = $('upi-check-loading');
  const help = $('upi-input-help');
  const typeInputs = Array.from(checkForm.querySelectorAll('input[name="identifier-type"]'));
  const selectedType = () => typeInputs.find(x => x.checked)?.value || 'upi_id';
  const showError = message => { error.textContent = message; error.hidden = !message; };
  const updateInput = () => {
    const phone = selectedType() === 'phone';
    input.value = '';
    input.placeholder = phone ? 'Enter phone number (e.g. 9876543210)' : 'Enter UPI ID (e.g. name@bank)';
    input.inputMode = phone ? 'tel' : 'text';
    help.textContent = phone ? 'Enter a 10-digit Indian mobile number, optionally with +91.' : 'Enter the complete UPI ID, including the handle after @.';
    showError('');
  };
  typeInputs.forEach(x => x.addEventListener('change', updateInput));
  input.addEventListener('input', () => showError(''));
  checkForm.addEventListener('reset', () => { setTimeout(() => { updateInput(); showError(''); }, 0); });
  checkForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!guard()) return;
    const type = selectedType();
    const value = input.value.trim();
    if (!value) return showError('Enter a UPI ID or phone number to continue.');
    if (type === 'upi_id' && !/^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,64}$/.test(value))
      return showError('Enter a valid UPI ID, such as name@bank.');
    if (type === 'phone' && !/^(?:(?:\+?91)[ -]?)?[6-9]\d{9}$/.test(value.replace(/[()]/g, '').trim()))
      return showError('Enter a valid 10-digit Indian mobile number, optionally with +91.');
    submit.disabled = true; loading.hidden = false; showError('');
    try {
      const params = new URLSearchParams({ type, value });
      const response = await fetch('http://127.0.0.1:8000/api/v1/citizen/reports/identifier-check?' + params.toString(), {
        method: 'GET', headers: { 'Authorization': 'Bearer ' + sessionStorage.getItem('finintel_token'), 'Accept': 'application/json' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = typeof data.detail === 'string' ? data.detail : 'The identifier could not be checked. Please try again.';
        throw new Error(detail);
      }
      sessionStorage.setItem('finintel_screening_result', JSON.stringify({ source: 'identifier', checked_value: value, checked_type: type, data }));
      location.href = 'fraud-risk-results.html';
    } catch (err) {
      showError(err.message || 'Unable to connect to FinIntel. Check that the backend is running.');
    } finally {
      submit.disabled = false; loading.hidden = true;
    }
  });
}

const resultRoot = $('fp-result-content');
if (resultRoot) {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  // All checkers use one shared, versioned session key. Read legacy UPI data
  // only as a fallback, and do not discard the payload until it parses.
  const RESULT_KEY = 'finintel_screening_result';
  let result = null;
  let rawResult = sessionStorage.getItem(RESULT_KEY);
  let legacyResult = false;
  if (!rawResult) {
    rawResult = sessionStorage.getItem('finintel_identifier_result');
    legacyResult = Boolean(rawResult);
  }
  try {
    result = rawResult ? JSON.parse(rawResult) : null;
  } catch (_) {
    result = null;
  }
  if (result && typeof result === 'object') {
    sessionStorage.removeItem(RESULT_KEY);
    sessionStorage.removeItem('finintel_identifier_result');
  }
  if (result) {
    const source = result.source || 'identifier';
    const data = result.data || result;
    const count = Number(data.match_count || 0);
    const flags = Array.isArray(data.warning_signs) ? data.warning_signs : [];
    const recommendations = Array.isArray(data.recommendations) ? data.recommendations : [];
    const statuses = Object.entries(data.status_distribution || {}).filter(([,n]) => Number(n) > 0)
      .map(([name,n]) => '<span class="fp-status-chip">' + esc(name.replace(/_/g,' ')) + ': ' + Number(n) + '</span>').join('');
    let title = 'Identifier screening results', subtitle = '', label = data.concern_level || 'Screening complete';
    let subjectLabel = 'Identifier checked', subject = result.checked_value || data.checked_value || '';
    let recheck = 'fraud-upi-checker.html', details = '';
    if (source === 'link') {
      title = 'Fraudulent link screening results'; subtitle = 'Screening summary for the website address you submitted.';
      subjectLabel = 'URL checked'; subject = result.checked_value || data.url || '';
      recheck = 'fraud-link-checker.html';
      details = '<p><strong>Matching FinIntel reports:</strong> ' + count + '</p>';
    } else if (source === 'qr') {
      title = 'QR code screening results'; subtitle = 'Review the destination or payment information encoded in the QR code.';
      subjectLabel = result.qr_kind === 'upi' ? 'Payee UPI ID' : result.qr_kind === 'website' ? 'Encoded website' : 'Decoded QR content';
      subject = result.checked_value || '';
      recheck = 'fraud-qr-checker.html';
      details = result.qr_kind === 'upi'
        ? (result.payee_name ? '<p><strong>Payee name in QR:</strong> ' + esc(result.payee_name) + '</p>' : '') + '<p><strong>Encoded amount:</strong> ' + esc(result.amount ? (result.currency || 'INR') + ' ' + result.amount : 'Not specified') + '</p>'
        : result.qr_kind === 'website' ? '<p><strong>Matching FinIntel reports:</strong> ' + count + '</p>' : '';
    } else {
      const typeLabel = result.checked_type === 'phone' ? 'Phone number' : 'UPI ID';
      title = typeLabel + ' screening results'; subtitle = 'Screening summary for the ' + typeLabel.toLowerCase() + ' you entered.';
      label = count === 0 ? 'No matching reports found' : count === 1 ? 'Limited reported associations' : 'Multiple reported associations';
      details = '<p><strong>Matching reports:</strong> ' + count + '</p>';
    }
    const concern = data.concern_level || label;
    const badgeClass = /high/i.test(concern) ? 'fp-link-high' : /caution|limited|multiple|reported|unable|unrecognised/i.test(concern) || count > 0 || flags.length ? 'fp-link-caution' : 'fp-link-safe';
    $('fp-results-title').textContent = title;
    $('fp-result-subtitle').textContent = subtitle;
    $('fp-result-status').textContent = label;
    $('fp-result-status').className = 'fp-result-badge ' + badgeClass;
    const metrics = '<div class="fp-result-summary"><div class="fp-result-metric"><span>' + esc(subjectLabel) + '</span><strong style="font-size:1rem;overflow-wrap:anywhere">' + esc(subject) + '</strong></div><div class="fp-result-metric"><span>Matching reports</span><strong>' + count + '</strong></div><div class="fp-result-metric"><span>Concern level</span><strong style="font-size:1rem">' + esc(concern) + '</strong></div></div>';
    const statusSection = statuses ? '<h3>Report status summary</h3><div class="fp-status-list">' + statuses + '</div>' : '';
    const flagsSection = flags.length ? '<h3>Observed warning signs</h3><ul class="fp-link-flags">' + flags.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '<p class="fp-result-explanation">No additional warning signs were returned by this screening.</p>';
    const recSection = recommendations.length ? '<h3>Recommended precautions</h3><ul>' + recommendations.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '';
    resultRoot.innerHTML = metrics + details + statusSection + '<h3>Why this result was generated</h3><p class="fp-result-explanation">' + esc(data.explanation || 'This result is based on screening signals available to FinIntel. It is not a certification that the identifier, website or QR code is safe.') + '</p>' + flagsSection + recSection;
    const recheckLink = $('fp-result-recheck');
    if (recheckLink) { recheckLink.href = recheck; recheckLink.textContent = source === 'identifier' ? 'Check another identifier' : source === 'link' ? 'Check another link' : 'Check another QR code'; }
  } else {
    resultRoot.innerHTML = '<div class="fp-result-empty"><p>No screening result is available. Please return to the checker and submit an identifier.</p><a class="btn btn-primary" href="fraud-upi-checker.html" id="fp-result-empty-retry">Return to UPI &amp; Identifier Checker</a></div>';
    const retry = $('fp-result-empty-retry');
    if (retry) retry.addEventListener('click', event => { event.preventDefault(); location.href = 'fraud-upi-checker.html'; });
  }
}

// Citizen suspicious-link screening. The submitted URL is never fetched or opened.
const linkForm = $('link-check-form');
if (linkForm) {
  const input = $('link-check-input'), error = $('link-form-error'), submit = $('link-check-submit'), resultBox = $('link-check-result');
  const showError = message => { error.textContent = message; error.hidden = !message; };
  const normaliseForDisplay = raw => {
    let candidate = raw.trim();
    if (!/^https?:\/\//i.test(candidate)) throw new Error('Enter a URL beginning with http:// or https://.');
    let parsed; try { parsed = new URL(candidate); } catch (_) { throw new Error('Enter a valid website URL.'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw new Error('This URL format is not supported.');
    if (parsed.hostname.length > 253 || parsed.hostname.includes('..')) throw new Error('Enter a valid website hostname.');
    return parsed.href;
  };
  input.addEventListener('input', () => { showError(''); resultBox.hidden = true; });
  linkForm.addEventListener('reset', () => { showError(''); resultBox.hidden = true; resultBox.innerHTML = ''; });
  linkForm.addEventListener('submit', async event => {
    event.preventDefault(); if (!guard()) return; showError(''); resultBox.hidden = true;
    let url; try { url = normaliseForDisplay(input.value); } catch (err) { showError(err.message); return; }
    submit.disabled = true; submit.textContent = 'Checking…';
    try {
      const response = await fetch('http://127.0.0.1:8000/api/v1/citizen/reports/link-check?url=' + encodeURIComponent(url), {headers:{'Authorization':'Bearer ' + sessionStorage.getItem('finintel_token'),'Accept':'application/json'}});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The link could not be checked. Please try again.');
      sessionStorage.setItem('finintel_screening_result', JSON.stringify({source:'link',checked_value:url,data}));
      location.href = 'fraud-risk-results.html';
    } catch (err) { showError(err.message || 'Unable to connect to FinIntel. Check that the backend is running.'); }
    finally { submit.disabled = false; submit.textContent = 'Check Link'; }
  });
}

// QR code inspection: decode locally in the browser; never open the encoded destination.
const qrForm = $('qr-check-form');
if (qrForm) {
  const imageInput = $('qr-image-input'), payload = $('qr-payload-input');
  const imageError = $('qr-image-error'), formError = $('qr-form-error');
  const resultBox = $('qr-check-result'), submit = $('qr-check-submit');
  const show = (node, message) => { node.textContent = message; node.hidden = !message; };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  imageInput.addEventListener('change', async () => {
    show(imageError, ''); resultBox.hidden = true;
    const file = imageInput.files && imageInput.files[0]; if (!file) return;
    if (!file.type.startsWith('image/')) { show(imageError, 'Choose an image file containing a QR code.'); return; }
    if (!('BarcodeDetector' in window)) { show(imageError, 'Automatic QR image decoding is not supported in this browser. Paste the decoded QR contents into the field below instead.'); return; }
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap); bitmap.close?.();
      if (!codes.length || !codes[0].rawValue) throw new Error('No readable QR code was found. Try a clearer image or paste the decoded contents manually.');
      if (codes.length > 1) throw new Error('More than one QR code was found. Upload an image containing only the QR code you want to check.');
      payload.value = codes[0].rawValue;
      show(imageError, 'QR code decoded locally. Review its contents, then select Check QR Code.');
      show(formError, '');
    } catch (error) { show(imageError, error.message || 'Unable to decode this image.'); }
  });
  payload.addEventListener('input', () => { show(formError, ''); resultBox.hidden = true; });
  qrForm.addEventListener('reset', () => { setTimeout(() => { show(formError, ''); show(imageError, ''); resultBox.hidden = true; resultBox.innerHTML = ''; imageInput.value = ''; }, 0); });
  qrForm.addEventListener('submit', async event => {
    event.preventDefault(); if (!guard()) return;
    const raw = payload.value.trim(); if (!raw) { show(formError, 'Upload a QR image or paste its decoded contents first.'); return; }
    if (raw.length > 4096) { show(formError, 'The decoded content is too long to check.'); return; }
    show(formError, ''); resultBox.hidden = true; submit.disabled = true; submit.textContent = 'Checking…';
    try {
      let kind = 'unknown', data = null, target = '';
      if (/^https?:\/\//i.test(raw)) {
        kind = 'website';
        const response = await fetch('http://127.0.0.1:8000/api/v1/citizen/reports/link-check?url=' + encodeURIComponent(raw), {headers:{'Authorization':'Bearer ' + sessionStorage.getItem('finintel_token'),'Accept':'application/json'}});
        data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The QR destination could not be checked.');
        target = data.url || raw;
      } else if (/^upi:\/\/pay(?:\?|$)/i.test(raw)) {
        kind = 'upi';
        const parsed = new URL(raw);
        const payee = parsed.searchParams.get('pa') || '';
        const name = parsed.searchParams.get('pn') || '';
        const amount = parsed.searchParams.get('am') || '';
        const currency = parsed.searchParams.get('cu') || 'INR';
        const txnNote = parsed.searchParams.get('tn') || '';
        if (!/^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,64}$/.test(payee)) throw new Error('This UPI QR payload does not contain a valid payee UPI ID. Verify it directly in your payment app.');
        const response = await fetch('http://127.0.0.1:8000/api/v1/citizen/reports/identifier-check?' + new URLSearchParams({type:'upi_id',value:payee}), {headers:{'Authorization':'Bearer ' + sessionStorage.getItem('finintel_token'),'Accept':'application/json'}});
        data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The UPI ID could not be checked.');
        target = payee;
        data.qr_payee_name = name; data.qr_amount = amount; data.qr_currency = currency; data.qr_note = txnNote;
      } else {
        target = raw.slice(0, 500);
        data = {concern_level:'Unrecognised QR content',match_count:0,explanation:'FinIntel could not classify this QR payload for automated screening. Do not follow instructions or authorise a payment based only on this result.',warning_signs:['The QR content is not a supported website URL or standard UPI payment request.']};
      }
      if (kind === 'unknown') { data.concern_level = 'Unable to verify'; data.warning_signs = data.warning_signs || ['The QR content is not a supported website URL or standard UPI payment request.']; }
      sessionStorage.setItem('finintel_screening_result', JSON.stringify({source:'qr',qr_kind:kind,checked_value:target,data,payee_name:data.qr_payee_name || '',amount:data.qr_amount || '',currency:data.qr_currency || 'INR'}));
      location.href = 'fraud-risk-results.html';
    } catch (error) { show(formError, error.message || 'Unable to check the QR code. Make sure the backend is running.'); }
    finally { submit.disabled = false; submit.textContent = 'Check QR Code'; }
  });
}

guard();

};

const PAGE_JS = {"about": ["script.js"], "admin-dashboard": ["admin-dashboard.js"], "admin-settings": ["admin-settings.js"], "analyst-approvals": ["analyst-approvals.js"], "analyst-dashboard": ["analyst-dashboard.js"], "analyst-invitations": ["analyst-invitations.js"], "analyst-management": ["analyst-management.js"], "analyst-profile": ["analyst-profile.js"], "analyst-settings": ["analyst-profile.js"], "audit-logs": ["audit-logs.js"], "case-investigation": ["case-investigation.js"], "citizen-dashboard": ["citizen-dashboard.js"], "citizen-profile": [], "citizen-settings": [], "entity-intelligence": ["entity-intelligence.js"], "forgot-password": ["forgot-password.js"], "fraud-prevention": ["fraud-prevention.js"], "fraud-upi-checker": ["fraud-prevention.js"], "fraud-risk-results": ["fraud-prevention.js"], "fraud-link-checker": ["fraud-prevention.js"], "fraud-qr-checker": ["fraud-prevention.js"], "fraud-awareness": ["fraud-prevention.js"], "index": ["script.js"], "intelligence-reports": ["intelligence-reports.js"], "investigation-queue": ["investigation-queue.js"], "login": ["login.js"], "my-reports": ["my-reports.js"], "register": ["register.js"], "report-fraud": ["report-fraud.js"], "victim-assistance": ["victim-assistance.js"]};
/* ===== Router ===== */
(function () {
  const AREAS = {
    citizen: ['citizen-dashboard', 'citizen-profile', 'citizen-settings', 'report-fraud', 'my-reports', 'victim-assistance', 'fraud-prevention', 'fraud-upi-checker', 'fraud-risk-results', 'fraud-link-checker', 'fraud-qr-checker', 'fraud-awareness'],
    analyst: ['analyst-dashboard', 'analyst-profile', 'analyst-settings', 'investigation-queue', 'case-investigation', 'entity-intelligence', 'intelligence-reports'],
    admin: ['admin-dashboard', 'admin-settings', 'analyst-approvals', 'analyst-invitations', 'analyst-management', 'audit-logs']
  };
  const nativeHistory = window.history;
  let cleanup = [], current = null, generation = 0, query = '', anchor = '';

  // Track listeners and timers a page creates, so they are removed when it closes.
  [window, document, document.documentElement].forEach(target => {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type, fn, options) => {
      if (type === 'DOMContentLoaded') return queueMicrotask(fn);
      add(type, fn, options);
      cleanup.push(() => target.removeEventListener(type, fn, options));
    };
  });
  ['Timeout', 'Interval'].forEach(kind => {
    const set = window['set' + kind].bind(window), clear = window['clear' + kind].bind(window);
    window['set' + kind] = (...args) => { const id = set(...args); cleanup.push(() => clear(id)); return id; };
  });

  const read = () => {
    const [, page = 'index', q = '', a = ''] = location.hash.match(/^#\/([\w-]*)(\?[^#]*)?(?:#(.*))?$/) || [];
    return { page: page || 'index', q, a };
  };
  // Turns "page.html?x#y" into the in-app address "#/page?x#y".
  const toRoute = url => {
    const m = String(url).match(/^(?:\.?\/)?([\w-]+)\.html(\?[^#]*)?(#.*)?$/);
    return m ? '#/' + m[1] + (m[2] || '') + (m[3] || '') : null;
  };
  function notice(text) {
    const box = document.createElement('div');
    box.className = 'app-notice';
    box.setAttribute('role', 'status');
    box.textContent = text;
    document.body.append(box);
    setTimeout(() => box.remove(), 4000);
  }
  function go(url, replace) {
    if (String(url).startsWith('#')) return jump(String(url).slice(1));
    const route = toRoute(url);
    if (!route) return notice('This link is not available.');
    if (!document.getElementById('page-' + route.slice(2).split(/[?#]/)[0])) return notice('That page is not part of this frontend yet.');
    nativeHistory[replace ? 'replaceState' : 'pushState'](null, '', route);
    render();
  }
  function jump(id) {
    anchor = id;
    nativeHistory.replaceState(null, '', '#/' + current.split('?')[0] + query + (id ? '#' + id : ''));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    document.getElementById(id)?.scrollIntoView();
  }
  function allowed(page) {
    const area = Object.keys(AREAS).find(key => AREAS[key].includes(page));
    return !area || (sessionStorage.getItem('finintel_token') && sessionStorage.getItem('finintel_role') === area);
  }
  function render() {
    let { page, q, a } = read();
    let template = document.getElementById('page-' + page);
    let denied = false;
    if (!template) { page = 'index'; template = document.getElementById('page-index'); }
    if (!allowed(page)) {
      denied = true; page = 'login'; q = a = '';
      template = document.getElementById('page-login');
      nativeHistory.replaceState(null, '', '#/login');
    }
    if (current === page + q) { if (anchor !== a) { anchor = a; document.getElementById(a)?.scrollIntoView(); } return; }
    cleanup.splice(0).forEach(undo => undo());
    current = page + q; query = q; anchor = a;
    const mine = ++generation, live = () => mine === generation;

    document.documentElement.className = '';
    document.documentElement.dataset.page = page;
    document.title = template.dataset.title;
    const body = document.createElement('body');
    Object.entries(JSON.parse(template.dataset.body)).forEach(([k, v]) => body.setAttribute(k, v));
    body.append(...[...document.body.children].filter(el => el.matches('template, script, noscript')));
    body.prepend(template.content.cloneNode(true));
    document.body.replaceWith(body);
    window.scrollTo({ top: 0, behavior: 'instant' });

    const virtual = {
      get hash() { return anchor ? '#' + anchor : ''; },
      set hash(v) { if (live()) jump(String(v).replace(/^#/, '')); },
      get search() { return query; },
      get pathname() { return '/' + page + '.html'; },
      get href() { return window.location.href; },
      set href(v) { if (live()) go(v); },
      get origin() { return window.location.origin; },
      assign: v => { if (live()) go(v); },
      replace: v => { if (live()) go(v, true); },
      reload: () => window.location.reload()
    };
    const history = {
      back: () => nativeHistory.back(),
      pushState: (s, t, url) => virtualState(url),
      replaceState: (s, t, url) => virtualState(url)
    };
    function virtualState(url) {
      if (!live() || !url) return;
      const u = String(url);
      if (u.startsWith('#')) anchor = u.slice(1);
      else if (u.startsWith('?')) query = u;
      nativeHistory.replaceState(null, '', '#/' + page + query + (anchor ? '#' + anchor : ''));
    }

    (PAGE_JS[page] || []).forEach(file => {
      try { PAGE_SCRIPTS[file](virtual, history); } catch (error) { console.error(file, error); }
    });
    if (denied) notice('Sign in with an authorised account to open that page.');
    if (a) document.getElementById(a)?.scrollIntoView();
  }

  // Page handlers run first; links they did not handle are routed here.
  // Resolve workspace navigation from data-nav as well as href. This prevents
  // stale/legacy standalone .html links from escaping the single-index router.
  const DATA_NAV_ROUTES = {
    dashboard: 'analyst-dashboard', queue: 'investigation-queue',
    cases: 'case-investigation', entity: 'entity-intelligence',
    reports: 'intelligence-reports', profile: 'analyst-profile',
    settings: 'analyst-settings',
    'citizen-dashboard': 'citizen-dashboard', 'citizen-profile': 'citizen-profile',
    'citizen-settings': 'citizen-settings', 'report-fraud': 'report-fraud',
    'my-reports': 'my-reports', 'victim-assistance': 'victim-assistance',
    'admin-dashboard': 'admin-dashboard', 'admin-settings': 'admin-settings',
    approvals: 'analyst-approvals', management: 'analyst-management',
    invitations: 'analyst-invitations', auditLogs: 'audit-logs'
  };
  window.EventTarget.prototype.addEventListener.call(window, 'click', event => {
    const link = event.target.closest?.('a[href], a[data-nav]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey) return;
    const nav = link.getAttribute('data-nav');
    let navPage = nav && DATA_NAV_ROUTES[nav];
    const activePage = (current || '').split('?')[0];
    if (nav === 'settings' && AREAS.admin.includes(activePage)) navPage = 'admin-settings';
    if (nav === 'settings' && AREAS.citizen.includes(activePage)) navPage = 'citizen-settings';
    if (navPage && document.getElementById('page-' + navPage)) {
      event.preventDefault();
      go(navPage + '.html' + (link.dataset.hash ? '#' + link.dataset.hash : ''));
      return;
    }
    const href = link.getAttribute('href') || '';
    if (href.startsWith('#/')) return; // already an app route: the hashchange listener renders it
    if (href.startsWith('#')) { event.preventDefault(); jump(href.slice(1)); }
    else if (toRoute(href)) { event.preventDefault(); go(href); }
  });
  // Page scripts point links at "name.html", which are not real files. Show the app address instead,
  // so that "open in new tab", bookmarks and reloads work.
  function fixLinks() {
    document.querySelectorAll('a[href*=".html"]').forEach(link => {
      const route = toRoute(link.getAttribute('href'));
      if (route && document.getElementById('page-' + route.slice(2).split(/[?#]/)[0])) link.setAttribute('href', route);
    });
  }
  new MutationObserver(fixLinks).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  ['popstate', 'hashchange'].forEach(type => EventTarget.prototype.addEventListener.call(window, type, () => {
    if (window.location.hash.startsWith('#/') || !window.location.hash) render();
  }));
  render();
  fixLinks();
})();


/* ===== Fraud Prevention sidebar group ===== */
// Capture-phase so the toggle works on every citizen page without touching its script,
// and so the page's own "close drawer on nav click" handler does not close the mobile drawer.
(() => {
  window.EventTarget.prototype.addEventListener.call(window, 'click', event => {
    const button = event.target.closest?.('.fp-toggle');
    if (!button) return;
    event.stopPropagation();
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open));
    const menu = document.getElementById(button.getAttribute('aria-controls'));
    if (menu) menu.hidden = !open;
  }, true);
})();

/* ===== Main Administrator ownership ===== */
(() => {
  async function api(path, body, method) {
    const token = sessionStorage.getItem('finintel_token');
    const res = await fetch('http://127.0.0.1:8000/api/v1' + path, { method: method || (body ? 'POST' : 'GET'), body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(typeof data.detail === 'string' ? data.detail : 'Check the values entered');
    return data;
  }
  const el = (tag, text = '', props = {}) => Object.assign(document.createElement(tag), { textContent: text }, props);
  function form(title, fields, path, extra = {}, signOut) {
    const f = el('form'), msg = el('p', '', { role: 'status' });
    f.append(el('h3', title));
    fields.forEach(([name, label, type = 'text']) => {
      const l = el('label', label);
      const input = el('input', '', { name, type, required: true });
      if (type === 'password') {
        const row = el('span', '', { className: 'pw' });
        const show = el('button', 'Show', { type: 'button', onclick: () => { input.type = input.type === 'password' ? 'text' : 'password'; show.textContent = input.type === 'password' ? 'Show' : 'Hide'; } });
        row.append(input, show);
        l.append(row);
      } else l.append(input);
      f.append(l);
    });
    const submit = el('button', title);
    f.append(submit, msg);
    const state = (kind, text) => { msg.className = 'mail-state ' + kind; msg.textContent = text; };
    if (path === '/auth/verify-email') state('pending', 'Verification pending. Select the button to finish.');
    f.onsubmit = async e => {
      e.preventDefault();
      submit.disabled = true;
      let done = false;
      try {
        const values = Object.fromEntries(new FormData(f));
        if ('new_password' in values && 'confirm' in values && values.confirm !== values.new_password) throw Error('The new passwords do not match');
        state('pending', 'Please wait…');
        state('success', (await api(path, { ...values, ...extra })).message);
        done = Boolean(extra.token); // an emailed link works once
        f.reset();
        if (signOut) { sessionStorage.clear(); window.location.hash = '#/login'; }
      } catch (err) { state('failure', err.message); }
      submit.disabled = done;
    };
    return f;
  }
  const day = v => v ? new Date(v).toLocaleDateString() : '—', time = v => v ? new Date(v).toLocaleString() : '—';
  const badge = v => el('span', v || '—', { className: 'badge ' + String(v).toLowerCase().replace(/\W/g, '-') });
  const btn = (text, onclick, className = '') => el('button', text, { type: 'button', onclick, className });
  const card = (title, ...nodes) => { const c = el('section', '', { className: 'card' }); c.append(el('h2', title), ...nodes); return c; };
  const pairs = o => { const d = el('dl'); Object.entries(o).forEach(([k, v]) => d.append(el('dt', k.replace(/_/g, ' ')), el('dd', String(v ?? '—')))); return d; };
  const details = o => popup(pairs(o));
  function confirmAction(text, path, method, done) {
    const box = el('div'), msg = el('p', '', { role: 'status' });
    const go = btn('Confirm', async () => {
      go.disabled = true;
      try { const r = await api(path, undefined, method); msg.textContent = r.message + (r.email_sent === false ? '. Email not sent.' : ''); done(); }
      catch (err) { msg.textContent = err.message; go.disabled = false; }
    });
    box.append(el('h3', text), go, msg);
    popup(box);
  }
  // Table card with search, optional status filter, refresh and pagination
  function list(title, cols, load, filter) {
    const q = el('input', '', { placeholder: 'Search', ariaLabel: 'Search ' + title }), pick = el('select', '', { ariaLabel: 'Filter ' + title }), body = el('div');
    (filter?.[1] || []).forEach(v => pick.append(el('option', v || 'All', { value: v })));
    let rows = [], page = 0;
    function draw() {
      const found = rows.filter(r => JSON.stringify(r).toLowerCase().includes(q.value.toLowerCase()) && (!pick.value || r[filter[0]] === pick.value));
      page = Math.min(page, Math.max(0, Math.ceil(found.length / 10) - 1));
      const table = el('table'), head = el('tr');
      cols.forEach(c => head.append(el('th', c[0])));
      table.append(head);
      found.slice(page * 10, page * 10 + 10).forEach(r => {
        const tr = el('tr');
        cols.forEach(c => { const td = el('td'); td.append(...[c[1](r, reload)].flat()); tr.append(td); });
        table.append(tr);
      });
      const wrap = el('div', '', { className: 'scroll' });
      wrap.append(table);
      const prev = btn('Previous', () => { page--; draw(); }, 'ghost'), next = btn('Next', () => { page++; draw(); }, 'ghost');
      prev.disabled = !page; next.disabled = (page + 1) * 10 >= found.length;
      body.replaceChildren(found.length ? wrap : el('p', 'No records found.'), el('p', `${found.length} record(s) · page ${page + 1}`), prev, next);
    }
    async function reload() { try { rows = await load(); draw(); } catch (err) { body.textContent = err.message; } }
    q.oninput = pick.onchange = () => { page = 0; draw(); };
    const bar = el('div', '', { className: 'bar' });
    bar.append(q, ...(filter ? [pick] : []), btn('Refresh', reload, 'ghost'));
    reload();
    return card(title, bar, body);
  }
  const who = status => async () => (await api('/admin/directory')).filter(r => !status || r.status === status);
  const view = r => btn('View Details', () => details(r), 'ghost');
  const name = ['Name', r => r.name], mail = ['Email', r => r.email], org = ['Organization', r => r.organization || '—'];
  const VIEWS = {
    'admin-dashboard': ['Overview', 'Live figures from the platform database.', async root => {
      const o = await api('/admin/overview'), stats = el('div', '', { className: 'stats' });
      [['Citizens', o.citizens], ['Analysts', o.analysts], ['Pending analyst requests', o.pending], ['Approved analysts', o.approved], ['Fraud reports', o.reports],
        ['Awaiting investigation', (o.by_status.submitted || 0) + (o.by_status.under_review || 0)], ['Resolved reports', o.by_status.resolved || 0]]
        .forEach(([k, v]) => { const c = el('div', '', { className: 'card' }); c.append(el('span', k), el('strong', v)); stats.append(c); });
      root.append(stats, list('Recent administrative activity', [['Time', r => time(r.created_at)], ['User', r => r.actor], ['Action', r => r.action], ['Result', r => badge(r.outcome)]], async () => (await api('/admin/overview')).recent));
    }],
    'analyst-approvals': ['Analyst Approval Requests', 'Review applications and see past decisions.', root => {
      const sections = el('div');
      const draw = () => sections.replaceChildren(
        list('Pending Requests', [name, mail, org, ['Designation', r => r.designation || '—'], ['Applied', r => day(r.applied || r.registered)], ['Email status', r => badge(r.verified)], ['Status', r => badge(r.status)],
          ['Actions', r => [view(r), ...['approve', 'reject'].map(v => btn(v === 'approve' ? 'Approve' : 'Reject', () => confirmAction(`${v} ${r.name}?`, `/admin/analysts/${r.id}/${v}`, 'PATCH', draw), v === 'reject' ? 'danger' : ''))]]], who('pending')),
        list('Approved Analysts', [name, mail, org, ['Approved', r => day(r.decided)], ['Account', r => badge(r.account)], ['', view]], who('approved')),
        list('Rejected Requests', [['Applicant', r => r.name], mail, ['Rejected', r => day(r.decided)], ['Decision', r => badge(r.status)], ['', view]], who('rejected')));
      root.append(sections); draw();
    }],
    'analyst-management': ['Analyst Management', 'All analyst accounts.', root => root.append(list('Analysts', [name, mail, ['Approval', r => badge(r.status)], ['Email', r => badge(r.verified)], ['Account', r => badge(r.account)], ['Registered', r => day(r.registered)], ['Decided', r => day(r.decided)],
      ['Actions', (r, reload) => [view(r), ...(r.status === 'approved' ? [btn(r.account === 'active' ? 'Deactivate' : 'Activate', () => confirmAction(`${r.account === 'active' ? 'Deactivate' : 'Activate'} ${r.name}?`, `/admin/analysts/${r.id}/status?is_active=${r.account !== 'active'}`, 'PATCH', reload))] : [])]]], who(), ['account', ['', 'active', 'inactive']]))],
    'analyst-invitations': ['Analyst Invitations', 'Invite an analyst by email. Public access requests are listed under Approval Requests.', root => {
      const holder = el('div'), note = el('p', '', { role: 'status' }), input = el('input', '', { type: 'email', required: true, placeholder: 'analyst@organization.org', ariaLabel: 'Recipient email' }), f = el('form', '', { className: 'bar' });
      const draw = () => holder.replaceChildren(list('Invitations', [['Email', r => r.email], ['Created', r => time(r.created_at)], ['Expires', r => r.status === 'revoked' ? '—' : time(r.expires_at)], ['Status', r => badge(r.status)],
        ['Actions', r => r.status === 'pending' ? btn('Revoke', () => confirmAction(`Revoke invitation for ${r.email}?`, `/admin/analyst-invitations/${r.id}`, 'DELETE', draw), 'danger') : '—']],
        async () => (await api('/admin/analyst-invitations')).map(i => ({ ...i, status: i.is_used ? 'used' : new Date(i.expires_at).getFullYear() === 1970 ? 'revoked' : new Date(i.expires_at) < new Date() ? 'expired' : 'pending' })), ['status', ['', 'pending', 'used', 'expired', 'revoked']]));
      f.append(input, el('button', 'Send invitation'));
      f.onsubmit = async e => {
        e.preventDefault();
        try {
          const r = await api('/admin/analysts/invite?email=' + encodeURIComponent(input.value), undefined, 'POST');
          note.textContent = r.email_sent ? 'Invitation email accepted by the mail server.' : 'Email not sent. Share this code securely: ' + r.invitation_token;
          f.reset(); draw();
        } catch (err) { note.textContent = err.message; }
      };
      root.append(card('New invitation (valid 24 hours)', f, note), holder); draw();
    }],
    'audit-logs': ['Audit Logs', 'Read-only history of recorded events (latest 1000 matching).', root => {
      const f = el('form', '', { className: 'bar' }), action = el('select', '', { name: 'action', ariaLabel: 'Action' }), result = el('select', '', { name: 'result', ariaLabel: 'Result' }), holder = el('div');
      action.append(el('option', 'All actions', { value: '' }));
      ['', 'success', 'failed', 'denied'].forEach(v => result.append(el('option', v || 'All results', { value: v })));
      f.append(action, result, el('input', '', { type: 'date', name: 'start', ariaLabel: 'From date' }), el('input', '', { type: 'date', name: 'end', ariaLabel: 'To date' }), el('button', 'Apply'));
      const draw = () => holder.replaceChildren(list('Events', [['Timestamp', r => time(r.created_at)], ['User', r => r.actor], ['Current role', r => r.role], ['Action', r => r.action], ['Resource', r => r.target || '—'], ['Result', r => badge(r.outcome)], ['', view]], async () => {
        const data = await api('/admin/audit-events?' + new URLSearchParams([...new FormData(f)].filter(x => x[1])));
        if (action.options.length === 1) data.actions.forEach(a => action.append(el('option', a, { value: a })));
        return data.items;
      }));
      f.onsubmit = e => { e.preventDefault(); draw(); };
      root.append(card('Filters', f), holder); draw();
    }],
    'admin-settings': ['Admin Settings', 'Your account, the platform and ownership.', async root => {
      const [p, sys, own] = await Promise.all([api('/admin/profile'), api('/admin/platform'), api('/admin/ownership')]);
      const grid = el('div', '', { className: 'grid' });
      grid.append(card('Administrator Profile', pairs({ ...p, created_at: day(p.created_at), last_login_at: time(p.last_login_at), email_verified: p.email_verified ? 'Verified' : 'Unverified', active: p.active ? 'Active' : 'Inactive' })),
        card('Platform Configuration', pairs(sys)),
        card('Change Password', form('Change password', [['current_password', 'Current password', 'password'], ['new_password', 'New password', 'password'], ['confirm', 'Confirm new password', 'password']], '/admin/change-password', {}, true)),
        card('Change Email', form('Send verification link', [['new_email', 'New email address', 'email'], ['password', 'Current password', 'password']], '/admin/change-email')),
        card('Ownership Transfer', el('p', 'Only one active Main Administrator is permitted at a time. Ownership transfers require verified authorization.', { className: 'own-warn' }),
          form('Initiate transfer', [['email', "Successor's email", 'email'], ['reason', 'Reason for transfer'], ['password', 'Current password', 'password']], '/admin/ownership/transfers')));
      const transfers = card('Transfer status and history', btn('Refresh', () => render(true), 'ghost'));
      if (!own.transfers.length) transfers.append(el('p', 'No transfers yet.'));
      own.transfers.forEach(t => {
        const item = el('div', '', { className: 'item' }), base = `/admin/ownership/transfers/${t.id}`;
        item.append(el('strong', `${t.full_name} (${t.email}) `), badge(t.status), el('p', t.reason));
        if (t.status === 'accepted') item.append(form('Confirm transfer (I become analyst)', [['password', 'Current password', 'password']], base + '/confirm', {}, true));
        if (['pending', 'accepted'].includes(t.status)) item.append(form('Cancel transfer', [], base + '/cancel'));
        transfers.append(item);
      });
      root.append(grid, transfers);
    }]
  };
  VIEWS['citizen-profile'] = ['My Profile', 'Your personal information and account overview.', async root => {
    const p = await api('/account/profile');
    const profileInfo = pairs({
      full_name: p.full_name,
      email: p.email,
      mobile_number: p.mobile_number || 'Not provided',
      role: p.role,
      account_status: p.active ? 'Active' : 'Inactive',
      created: day(p.created_at),
      email_status: p.email_verified ? 'Verified' : 'Unverified'
    });
    const edit = el('form', '', { className: 'profile-edit' });
    const note = el('p', '', { role: 'status', className: 'form-message' });
    [['full_name', 'Full name', p.full_name || ''], ['mobile_number', 'Mobile number', p.mobile_number || '']].forEach(([name, label, value]) => {
      const l = el('label', label);
      l.append(el('input', '', { name, value, required: name === 'full_name', autocomplete: name === 'full_name' ? 'name' : 'tel' }));
      edit.append(l);
    });
    edit.append(el('button', 'Save profile'), note);
    edit.onsubmit = async e => {
      e.preventDefault();
      note.textContent = '';
      try {
        const updated = await api('/account/profile', Object.fromEntries(new FormData(edit)), 'PATCH');
        note.textContent = updated.message || 'Profile updated successfully.';
        await render(true);
      } catch (err) { note.textContent = err.message; note.classList.add('error'); }
    };
    const layout = el('div', '', { className: 'profile-layout' });
    layout.append(card('Account information', profileInfo), card('Edit profile', edit));
    root.append(layout);
  }];

  VIEWS['citizen-settings'] = ['Settings', 'Manage your security, email, notifications and account.', async root => {
    const prefs = await api('/account/preferences');

    const passwordForm = form('Change password', [
      ['current_password', 'Current password', 'password'],
      ['new_password', 'New password (12+ characters, upper, lower, digit)', 'password'],
      ['confirm', 'Confirm new password', 'password']
    ], '/admin/change-password', {}, true); // shared signed-in route

    const emailForm = form('Send verification link', [
      ['new_email', 'New email address', 'email'],
      ['password', 'Current password', 'password']
    ], '/account/change-email');

    const prefsForm = el('form', '', { className: 'preferences-form' });
    const prefsMessage = el('p', '', { role: 'status', className: 'form-message' });
    [['email_notifications', 'Email notifications'], ['report_updates', 'Report status updates'], ['announcements', 'Platform announcements']].forEach(([name, label]) => {
      const l = el('label', '', { className: 'check-row' });
      l.append(el('input', '', { type: 'checkbox', name, checked: Boolean(prefs[name]) }), el('span', label));
      prefsForm.append(l);
    });
    prefsForm.append(el('p', 'Important security alerts are always sent.', { className: 'muted-note' }), el('button', 'Save preferences'), prefsMessage);
    prefsForm.onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(['email_notifications', 'report_updates', 'announcements'].map(k => [k, prefsForm.elements[k].checked]));
      prefsMessage.textContent = '';
      try { const result = await api('/account/preferences', body, 'PUT'); prefsMessage.textContent = result.message || 'Preferences saved.'; }
      catch (err) { prefsMessage.textContent = err.message; prefsMessage.classList.add('error'); }
    };

    const deleteIntro = el('p', 'Closing your account signs you out and removes your personal profile details. Submitted reports, evidence and required audit records are retained. This action cannot be undone. A confirmation link will be sent to your registered email.');
    const deleteForm = form('Request account deletion', [
      ['password', 'Current password', 'password'],
      ['confirm', 'Type DELETE to confirm', 'text']
    ], '/account/delete-request');
    const grid = el('div', '', { className: 'settings-grid' });
    grid.append(
      card('Account security', passwordForm),
      card('Email settings', emailForm),
      card('Notification preferences', prefsForm),
      card('Account management', deleteIntro, deleteForm)
    );
    root.append(grid);
  }];
  async function render(force) {
    const main = document.querySelector('main.content, main#main'), v = VIEWS[document.documentElement.dataset.page];
    if (!v || !main || (main.querySelector(':scope > .adm') && !force)) return;
    main.querySelector(':scope > .adm')?.remove();
    main.classList.add('adm-on');
    const root = el('div', '', { className: 'adm' });
    root.append(el('h1', v[0]), el('p', v[1]));
    main.append(root);
    try { await v[2](root); } catch (err) { root.append(el('p', err.message, { role: 'alert' })); }
  }
  function accept() {
    const token = window.location.hash.match(/^#transfer=([\w-]+)/)?.[1];
    if (!token) return;
    window.history.replaceState(null, '', window.location.pathname);
    const d = el('dialog', '', { className: 'own' });
    d.append(form('Accept ownership', [['password', 'Your FinIntel password', 'password']], '/ownership/accept', { token }),
      form('Decline transfer', [['password', 'Your FinIntel password', 'password']], '/ownership/decline', { token }),
      el('button', 'Close', { type: 'button', onclick: () => d.remove() }));
    document.body.append(d);
    d.showModal();
  }
  function popup(node) {
    const d = el('dialog', '', { className: 'own' });
    d.append(node, el('button', 'Close', { type: 'button', onclick: () => d.remove() }));
    document.body.append(d);
    d.showModal();
  }
  function emailLink() {
    const [, kind, token] = window.location.hash.match(/^#(verify|reset|delete)=([\w-]+)/) || [];
    if (!token) return;
    window.history.replaceState(null, '', window.location.pathname);
    popup(kind === 'delete' ? form('Permanently close my account', [], '/account/delete', { token }, true)
      : kind === 'verify' ? form('Verify my email', [], '/auth/verify-email', { token })
      : form('Reset password', [['new_password', 'New password (12+ characters, upper, lower, digit)', 'password']], '/auth/reset-password', { token }));
  }
  function requestsPanel(main) {
    const box = el('section', '', { id: 'requests', className: 'panel own' }), list = el('div'), msg = el('p', '', { role: 'status' });
    const status = el('select', '', { ariaLabel: 'Status' }), q = el('input', '', { placeholder: 'Search name or email' });
    ['pending', 'approved', 'rejected', ''].forEach(v => status.append(el('option', v || 'all', { value: v })));
    async function load() {
      try {
        const rows = await api('/admin/analyst-requests?' + new URLSearchParams({ status: status.value, q: q.value }));
        list.replaceChildren(...(rows.length ? rows.map(x => {
          const d = el('details');
          d.append(el('summary', `${x.full_name} · ${x.email} · ${x.organization} · ${x.designation} · ${new Date(x.created_at).toLocaleDateString()} · ${x.verified ? 'Verified' : 'Unverified'} · ${x.status}`),
            el('p', `Phone: ${x.phone}`), el('p', `Reason: ${x.reason}`), el('p', `Previous requests: ${x.history}`));
          if (x.status === 'pending') ['approve', 'reject'].forEach(verb => d.append(el('button', verb === 'approve' ? 'Approve' : 'Reject', { type: 'button', onclick: async () => {
            try {
              const r = await api(`/admin/analysts/${x.id}/${verb}`, undefined, 'PATCH');
              msg.textContent = `${r.message}. ${r.email_sent ? 'Email sent.' : 'Email not sent.'}`;
              load();
            } catch (err) { msg.textContent = err.message; }
          } }), ' '));
          return d;
        }) : [el('p', 'No requests found.')]));
      } catch (err) { msg.textContent = err.message; }
    }
    status.onchange = q.oninput = load;
    box.append(el('h2', 'Analyst Access Requests'), status, ' ', q, msg, list);
    main.append(box);
    load();
  }
  EventTarget.prototype.addEventListener.call(document, 'click', e => {
    if (e.target.id === 'reqAccess') popup(form('Submit request', [['full_name', 'Full name'], ['email', 'Email address', 'email'], ['phone', 'Phone number', 'tel'], ['organization', 'Organization / Institution'], ['designation', 'Professional designation'], ['reason', 'Reason for requesting analyst access (10+ characters)'], ['password', 'Password (12+ characters, upper, lower, digit; reapplying: your original password)', 'password'], ['confirm_password', 'Confirm password', 'password'], ['accept_terms', 'I accept the terms and conditions', 'checkbox']], '/access-requests/analyst'));
  });
  EventTarget.prototype.addEventListener.call(document, 'click', e => {
    const logout = e.target.closest?.('[data-logout]');
    if (logout) {
      e.preventDefault();
      sessionStorage.removeItem('finintel_token');
      sessionStorage.removeItem('finintel_role');
      localStorage.removeItem('finintel_token');
      localStorage.removeItem('finintel_role');
      window.location.hash = '#/login';
      return;
    }
    const menu = e.target.closest?.('#menuBtn, .menu, .toggle');
    if (e.target.closest?.('#drawerClose')) document.getElementById('overlay')?.click();
    // Analyst pages open their own drawer; toggling again here would close it.
    const page = document.documentElement.dataset.page || '';
    const analystPage = /^(analyst-(dashboard|profile|settings)|case-investigation|entity-intelligence|intelligence-reports|investigation-queue)$/.test(page);
    // Citizen pages already bind their own drawer handlers in PAGE_SCRIPTS.
    // Do not toggle the same drawer again at document level: that immediately
    // closes it after the page-level handler opens it.
    const citizenPageOwnsDrawer = /^(citizen-dashboard|citizen-profile|citizen-settings|my-reports|report-fraud|victim-assistance|fraud-prevention|fraud-upi-checker|fraud-link-checker|fraud-qr-checker|fraud-awareness)$/.test(page);
    if (menu && !analystPage && !citizenPageOwnsDrawer) {
      const sidebar = document.getElementById('sidebar');
      const overlay = document.getElementById('overlay') || document.querySelector('.backdrop');
      if (sidebar) sidebar.classList.toggle('open');
      if (overlay) overlay.hidden = !sidebar?.classList.contains('open');
    }
    if (e.target.matches?.('#overlay, .backdrop')) {
      document.getElementById('sidebar')?.classList.remove('open');
      e.target.hidden = true;
    }
  });
  function emailHelp() {
    const page = document.documentElement.dataset.page;
    const main = document.querySelector('main') || document.body;
    if (page === 'register' && !document.getElementById('verifyNote'))
      (main.querySelector('form') || main).prepend(el('p', 'After registering, open the verification email before signing in. Signing in sends a new link if yours has expired.', { id: 'verifyNote', className: 'own own-warn' }));
  }
  new MutationObserver(() => { render(); emailHelp(); }).observe(document.documentElement, { childList: true, subtree: true });
  EventTarget.prototype.addEventListener.call(window, 'hashchange', () => { accept(); emailLink(); });
  render(); accept(); emailHelp(); emailLink();
})();
