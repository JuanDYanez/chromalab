(function () {
  'use strict';

  // -------------------- Configuración y constantes --------------------
  const API_URL = 'api/api.php';
  const LOGO_SRC = 'LogoHBlanco_2.png';

  const SHEET_WIDTH = 816;
  const SHEET_HEIGHT = 1056;

  const DEFAULT_CONFIG = {
    issuerName: 'Karol Hernández',
    issuerId: 'CC 1030554500',
    issuerPhone: '3233054665',
    payMethod: 'Nequi',
    payAccount: '3233054665',
    payHolder: 'Karol Hernández'
  };

  // -------------------- Estado en memoria --------------------
  let csrfToken = '';
  let cachedConfig = Object.assign({}, DEFAULT_CONFIG);
  let cachedInvoices = [];

  let currentServices = [];
  let editingInvoiceId = null;
  let editingInvoiceStatus = null;  // 'draft' | 'final' | null
  let historyFilter = 'all';        // 'all' | 'final' | 'draft'
  let mobileGeneratorView = 'form'; // 'form' | 'preview'
  let isFitMode = true;
  let currentZoom = 0.72;
  let previewResizeObserver = null;
  let appInitialized = false;

  // -------------------- Cliente API (PHP + MySQL) --------------------
  async function apiRequest(action, method, payload) {
    const httpMethod = method || 'GET';
    const headers = { 'Accept': 'application/json' };

    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    if (payload !== undefined && payload !== null) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${API_URL}?action=${encodeURIComponent(action)}`, {
      method: httpMethod,
      credentials: 'same-origin',
      headers: headers,
      body: payload !== undefined && payload !== null ? JSON.stringify(payload) : undefined
    });

    const data = await res.json().catch(() => ({
      ok: false,
      error: 'Respuesta inválida del servidor.'
    }));

    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `Error HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    if (data.csrfToken) {
      csrfToken = data.csrfToken;
    }
    return data;
  }

  async function syncFromServer() {
    const [cfgRes, invRes] = await Promise.all([
      apiRequest('config', 'GET'),
      apiRequest('invoices', 'GET')
    ]);

    if (cfgRes.config) {
      cachedConfig = {
        issuerName: cfgRes.config.issuerName || DEFAULT_CONFIG.issuerName,
        issuerId: cfgRes.config.issuerId || DEFAULT_CONFIG.issuerId,
        issuerPhone: cfgRes.config.issuerPhone || DEFAULT_CONFIG.issuerPhone,
        payMethod: cfgRes.config.payMethod || DEFAULT_CONFIG.payMethod,
        payAccount: cfgRes.config.payAccount || DEFAULT_CONFIG.payAccount,
        payHolder: cfgRes.config.payHolder || DEFAULT_CONFIG.payHolder
      };
    }

    cachedInvoices = Array.isArray(invRes.invoices) ? invRes.invoices : [];
    updateHistoryBadge();
  }

  // -------------------- Caché de configuración e historial --------------------
  function getConfig() {
    return Object.assign({}, cachedConfig);
  }

  function saveConfig(cfg) {
    const clean = {
      issuerName: String(cfg.issuerName || '').trim() || DEFAULT_CONFIG.issuerName,
      issuerId: String(cfg.issuerId || '').trim() || DEFAULT_CONFIG.issuerId,
      issuerPhone: String(cfg.issuerPhone || '').trim() || DEFAULT_CONFIG.issuerPhone,
      payMethod: String(cfg.payMethod || '').trim() || DEFAULT_CONFIG.payMethod,
      payAccount: String(cfg.payAccount || '').trim() || DEFAULT_CONFIG.payAccount,
      payHolder: String(cfg.payHolder || '').trim() || DEFAULT_CONFIG.payHolder
    };
    cachedConfig = Object.assign({}, clean);

    apiRequest('config', 'POST', clean).catch((err) => {
      console.error('Error guardando configuración:', err);
      showToast(err.message || 'No se pudo guardar la configuración en el servidor.', 'error');
    });

    return clean;
  }

  function getInvoices() {
    return cachedInvoices;
  }

  function setCachedInvoices(list) {
    cachedInvoices = Array.isArray(list) ? list : [];
    updateHistoryBadge();
  }

  function getInvoiceStatus(inv) {
    return inv && inv.status === 'draft' ? 'draft' : 'final';
  }

  // -------------------- Utilidades de formato y fecha local --------------------
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function generateId() {
    return 'inv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  }

  function formatCOP(value) {
    const num = Math.round(Number(value) || 0);
    const absStr = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (num < 0 ? '-$' : '$') + absStr;
  }

  function getTodayLocalISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatDateDDMMYYYY(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const parts = isoDate.split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function getPrefixFromDate(isoDate) {
    const source = isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : getTodayLocalISO();
    const parts = source.split('-');
    return `${parts[0]}${parts[1]}-`;
  }

  function normalizeSeq(rawSeq) {
    const digits = String(rawSeq == null ? '' : rawSeq).replace(/\D/g, '').slice(0, 3);
    const num = parseInt(digits, 10);
    if (!digits || isNaN(num) || num <= 0) return '001';
    return String(Math.min(999, num)).padStart(3, '0');
  }

  function parseOrderNumber(orderNumber) {
    const match = /^(\d{6}-)(\d{1,3})$/.exec(String(orderNumber || '').trim());
    if (!match) return null;
    return { prefix: match[1], seq: normalizeSeq(match[2]) };
  }

  function getNextConsecutiveForPrefix(prefix) {
    const invoices = getInvoices();
    let maxNum = 0;
    invoices.forEach((inv) => {
      const parsed = parseOrderNumber(inv.orderNumber);
      if (parsed && parsed.prefix === prefix) {
        const val = parseInt(parsed.seq, 10);
        if (val > maxNum) maxNum = val;
      }
    });
    return String(Math.min(999, maxNum + 1)).padStart(3, '0');
  }

  function getCurrentOrderNumber() {
    const prefixEl = document.getElementById('doc-prefix');
    const seqEl = document.getElementById('doc-seq');
    const prefix = prefixEl ? prefixEl.textContent.trim() : getPrefixFromDate(getTodayLocalISO());
    const seq = normalizeSeq(seqEl ? seqEl.value : '001');
    return prefix + seq;
  }

  function calculateInvoiceTotal(services) {
    if (!Array.isArray(services)) return 0;
    return services.reduce((sum, item) => {
      const unit = Number(item.unitPrice) || 0;
      const qty = Number(item.qty) || 0;
      return sum + (unit * qty);
    }, 0);
  }

  // -------------------- Manejo CC / NIT --------------------
  function parseClientId(raw) {
    const text = String(raw || '').trim();
    const match = /^(CC|NIT)\s*[:.-]?\s*(.*)$/i.exec(text);
    if (match) {
      return {
        type: match[1].toUpperCase() === 'NIT' ? 'NIT' : 'CC',
        number: match[2].trim()
      };
    }
    return { type: 'CC', number: text };
  }

  function composeClientId(type, number) {
    const cleanNum = String(number || '').trim();
    if (!cleanNum) return '';
    const cleanType = type === 'NIT' ? 'NIT' : 'CC';
    return `${cleanType} ${cleanNum}`;
  }

  function updateClientIdPlaceholder() {
    const typeEl = document.getElementById('client-id-type');
    const numEl = document.getElementById('client-id-num');
    if (!typeEl || !numEl) return;
    numEl.placeholder = typeEl.value === 'NIT' ? 'Ej. 901372377-5' : 'Ej. 1030554500';
  }

  // -------------------- Logo LogoHBlanco_2.png con fallback SVG fiel --------------------
  function buildBrandLogoSvg(uid) {
    const p = String(uid || 'logo');
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 380 100" role="img" aria-label="Chroma Laboratorio Dental" style="height:100%;width:auto;display:block;">
        <defs>
          <linearGradient id="${p}-badge-grad" x1="0%" y1="0%" x2="90%" y2="100%">
            <stop offset="0%" stop-color="#8c007d"/>
            <stop offset="48%" stop-color="#4e005e"/>
            <stop offset="100%" stop-color="#05083f"/>
          </linearGradient>
          <pattern id="${p}-dots" width="6" height="6" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.05" fill="#e630d0" fill-opacity="0.45"/>
          </pattern>
          <pattern id="${p}-lines" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(42)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="#5b6cff" stroke-opacity="0.28" stroke-width="1.3"/>
          </pattern>
          <clipPath id="${p}-shield-clip">
            <path d="M18 10 Q42 6 66 13 Q81 17 82 32 L78 68 Q76 86 58 88 L26 90 Q10 88 9 71 L6 29 Q5 12 18 10 Z"/>
          </clipPath>
        </defs>
        <g>
          <path d="M18 10 Q42 6 66 13 Q81 17 82 32 L78 68 Q76 86 58 88 L26 90 Q10 88 9 71 L6 29 Q5 12 18 10 Z" fill="url(#${p}-badge-grad)" stroke="rgba(255,255,255,0.22)" stroke-width="1.2"/>
          <g clip-path="url(#${p}-shield-clip)">
            <rect x="0" y="0" width="90" height="44" fill="url(#${p}-dots)"/>
            <rect x="0" y="42" width="90" height="54" fill="url(#${p}-lines)"/>
          </g>
          <g fill="rgba(255,255,255,0.18)" stroke="#ffffff" stroke-width="1.15" stroke-linejoin="round">
            <polygon points="24,25 36,20 45,27 32,34"/>
            <polygon points="36,20 51,21 45,27"/>
            <polygon points="51,21 63,25 56,35 45,27"/>
            <polygon points="24,25 32,34 23,43 19,33"/>
            <polygon points="63,25 68,34 62,45 56,35"/>
            <polygon points="32,34 45,27 44,44 33,47"/>
            <polygon points="45,27 56,35 55,47 44,44"/>
            <polygon points="23,43 32,34 33,47 26,58"/>
            <polygon points="62,45 56,35 55,47 59,59"/>
            <polygon points="33,47 44,44 43,58 32,62"/>
            <polygon points="44,44 55,47 54,61 43,58"/>
            <polygon points="26,58 33,47 32,62 29,76 26,70"/>
            <polygon points="59,59 55,47 54,61 55,77 58,69"/>
            <polygon points="32,62 39,60 35,77 29,76"/>
            <polygon points="54,61 47,60 51,77 55,77"/>
          </g>
          <g fill="#ffffff">
            <circle cx="24" cy="25" r="1.4"/><circle cx="36" cy="20" r="1.4"/><circle cx="51" cy="21" r="1.4"/>
            <circle cx="63" cy="25" r="1.4"/><circle cx="45" cy="27" r="1.6"/><circle cx="32" cy="34" r="1.5"/>
            <circle cx="56" cy="35" r="1.5"/><circle cx="44" cy="44" r="1.6"/><circle cx="33" cy="47" r="1.4"/>
            <circle cx="55" cy="47" r="1.4"/><circle cx="32" cy="62" r="1.4"/><circle cx="54" cy="61" r="1.4"/>
          </g>
        </g>
        <text x="104" y="57" fill="#ffffff" font-family="Fira Sans, system-ui, sans-serif" font-size="45" font-weight="800" letter-spacing="-0.025em">Chroma</text>
        <text x="106" y="79" fill="rgba(255,255,255,0.88)" font-family="Fira Sans, system-ui, sans-serif" font-size="18.5" font-weight="400" letter-spacing="0.06em">Laboratorio Dental</text>
      </svg>
    `;
  }

  function renderLogoInto(containerId, uid, imgAlt) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '';
    const img = document.createElement('img');
    img.src = LOGO_SRC;
    img.alt = imgAlt || 'Chroma Laboratorio Dental';
    img.decoding = 'async';
    img.style.display = 'block';
    img.onerror = function () {
      container.innerHTML = buildBrandLogoSvg(uid);
    };
    container.appendChild(img);
  }

  function applyLogoAssets() {
    renderLogoInto('login-brand-logo', 'login', 'Chroma Laboratorio Dental');
    renderLogoInto('brand-header-logo', 'header', 'Chroma Laboratorio Dental');
    renderLogoInto('pv-brand-logo', 'pdf', 'Chroma Laboratorio Dental');
  }

  // -------------------- Notificaciones (Toast) y Modal --------------------
  function showToast(message, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const palette = {
      success: { bg: '#065f46', border: '#10b981', icon: '✓' },
      error: { bg: '#991b1b', border: '#f87171', icon: '!' },
      info: { bg: '#3b0764', border: '#c013ad', icon: 'i' }
    };
    const style = palette[type] || palette.info;

    const el = document.createElement('div');
    el.className = 'toast-enter pointer-events-auto flex items-center gap-2.5 text-white text-xs sm:text-sm font-semibold px-3.5 py-2.5 rounded-xl shadow-xl border';
    el.style.background = style.bg;
    el.style.borderColor = style.border;
    el.innerHTML = `
      <span class="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-xs font-extrabold shrink-0">${style.icon}</span>
      <span class="leading-snug">${escapeHtml(message)}</span>
    `;
    container.appendChild(el);

    setTimeout(() => {
      el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function closeModal() {
    const modal = document.getElementById('app-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function showModal(options) {
    const modal = document.getElementById('app-modal');
    const titleEl = document.getElementById('modal-title');
    const msgEl = document.getElementById('modal-message');
    const actionsEl = document.getElementById('modal-actions');
    if (!modal || !titleEl || !msgEl || !actionsEl) return;

    titleEl.textContent = options.title || 'Confirmación';
    if (options.html) {
      msgEl.innerHTML = options.html;
    } else {
      msgEl.textContent = options.message || '';
    }

    actionsEl.innerHTML = '';
    const buttons = Array.isArray(options.buttons) && options.buttons.length
      ? options.buttons
      : [{ label: 'Aceptar', variant: 'primary' }];

    buttons.forEach((btnCfg) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = btnCfg.label;
      if (btnCfg.variant === 'danger') {
        btn.className = 'w-full sm:w-auto min-h-[44px] sm:min-h-[38px] text-xs sm:text-sm font-bold px-4 py-2 rounded-xl bg-red-600 text-white hover:bg-red-700 transition';
      } else if (btnCfg.variant === 'primary') {
        btn.className = 'w-full sm:w-auto min-h-[44px] sm:min-h-[38px] text-xs sm:text-sm font-bold px-4 py-2 rounded-xl text-white chroma-gradient-btn';
      } else {
        btn.className = 'w-full sm:w-auto min-h-[44px] sm:min-h-[38px] text-xs sm:text-sm font-semibold px-4 py-2 rounded-xl border bg-white hover:bg-gray-50 transition';
        btn.style.borderColor = 'var(--line)';
        btn.style.color = 'var(--text)';
      }
      btn.addEventListener('click', () => {
        closeModal();
        if (typeof btnCfg.onClick === 'function') btnCfg.onClick();
      });
      actionsEl.appendChild(btn);
    });

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  // -------------------- Navegación entre vistas y pestañas --------------------
  function showAppView() {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    updateHistoryBadge();
    setMobileGeneratorView(mobileGeneratorView);
    requestAnimationFrame(() => applyPreviewZoom());
  }

  function showLoginView() {
    document.getElementById('app-view').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
  }

  function setMobileGeneratorView(view) {
    mobileGeneratorView = view === 'preview' ? 'preview' : 'form';
    const formCol = document.getElementById('generator-form-col');
    const previewCol = document.getElementById('preview-col');
    const toggleLabel = document.getElementById('mobile-bar-toggle-label');
    const toggleIcon = document.getElementById('mobile-bar-toggle-icon');

    if (formCol) {
      formCol.classList.toggle('hidden', mobileGeneratorView === 'preview');
      formCol.classList.add('lg:block');
    }
    if (previewCol) {
      previewCol.classList.toggle('hidden', mobileGeneratorView !== 'preview');
      previewCol.classList.add('lg:block');
    }

    document.querySelectorAll('.mobile-gen-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mobile-view') === mobileGeneratorView);
    });

    if (toggleLabel && toggleIcon) {
      if (mobileGeneratorView === 'preview') {
        toggleLabel.textContent = 'Editar';
        toggleIcon.innerHTML = '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>';
      } else {
        toggleLabel.textContent = 'Ver PDF';
        toggleIcon.innerHTML = '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>';
      }
    }

    if (mobileGeneratorView === 'preview') {
      requestAnimationFrame(() => applyPreviewZoom());
    }
  }

  function switchTab(tabName) {
    const tabs = ['generator', 'history'];
    tabs.forEach((t) => {
      const sec = document.getElementById('tab-' + t);
      const btn = document.getElementById('nav-tab-' + t);
      if (sec) sec.classList.toggle('hidden', t !== tabName);
      if (btn) btn.classList.toggle('active', t === tabName);
    });

    if (tabName === 'history') {
      renderHistory();
    } else if (tabName === 'generator') {
      setMobileGeneratorView(mobileGeneratorView);
      requestAnimationFrame(() => applyPreviewZoom());
    }
  }

  // -------------------- Sincronización del formulario --------------------
  function fillIssuerInputs(issuer) {
    const data = issuer || getConfig();
    document.getElementById('issuer-name').value = data.issuerName || '';
    document.getElementById('issuer-id').value = data.issuerId || '';
    document.getElementById('issuer-phone').value = data.issuerPhone || '';
    document.getElementById('pay-method').value = data.payMethod || '';
    document.getElementById('pay-account').value = data.payAccount || '';
    document.getElementById('pay-holder').value = data.payHolder || '';
  }

  function updateModeIndicator() {
    const modeEl = document.getElementById('form-mode-indicator');
    const pillEl = document.getElementById('form-status-pill');
    if (!modeEl || !pillEl) return;

    if (!editingInvoiceId) {
      modeEl.textContent = 'Nueva cuenta · Sin guardar';
      pillEl.classList.add('hidden');
      return;
    }

    const orderNum = getCurrentOrderNumber();
    pillEl.classList.remove('hidden');
    if (editingInvoiceStatus === 'draft') {
      modeEl.textContent = `Continuando borrador ${orderNum}`;
      pillEl.textContent = 'Borrador';
      pillEl.style.background = '#fef3c7';
      pillEl.style.color = '#92400e';
      pillEl.style.border = '1px solid #f59e0b';
    } else {
      modeEl.textContent = `Editando cuenta definitiva ${orderNum}`;
      pillEl.textContent = 'Definitiva';
      pillEl.style.background = '#d1fae5';
      pillEl.style.color = '#065f46';
      pillEl.style.border = '1px solid #10b981';
    }
  }

  function updateSeqHint() {
    const prefixEl = document.getElementById('doc-prefix');
    const seqEl = document.getElementById('doc-seq');
    const hintEl = document.getElementById('seq-hint-text');
    const useBtn = document.getElementById('use-suggested-seq-btn');
    if (!prefixEl || !seqEl || !hintEl || !useBtn) return;

    const prefix = prefixEl.textContent.trim();
    const currentSeq = normalizeSeq(seqEl.value);
    const suggestedSeq = getNextConsecutiveForPrefix(prefix);

    if (currentSeq !== suggestedSeq) {
      hintEl.textContent = `Siguiente consecutivo disponible para ${prefix.slice(0, 6)}: ${prefix}${suggestedSeq}`;
      useBtn.classList.remove('hidden');
      useBtn.onclick = function () {
        seqEl.value = suggestedSeq;
        updateSeqHint();
        updatePreview();
      };
    } else {
      hintEl.textContent = `Consecutivo automático activo (${prefix}${suggestedSeq}).`;
      useBtn.classList.add('hidden');
    }
  }

  function renderServicesForm() {
    const container = document.getElementById('services-list');
    if (!container) return;

    if (!currentServices.length) {
      currentServices = [{ name: '', unitPrice: 0, qty: 1 }];
    }

    container.innerHTML = '';
    currentServices.forEach((item, index) => {
      const qtyVal = Number(item.qty) || 0;
      const rowTotal = (Number(item.unitPrice) || 0) * qtyVal;
      const card = document.createElement('div');
      card.className = 'rounded-2xl border p-3 space-y-2.5 bg-[#fcfafd]';
      card.style.borderColor = 'var(--line)';
      card.innerHTML = `
        <div class="flex items-start gap-2">
          <div class="flex-1 min-w-0">
            <label class="block text-[10.5px] font-bold uppercase tracking-wider mb-0.5" style="color: var(--soft);">Servicio #${index + 1}</label>
            <input type="text" data-idx="${index}" data-field="name" class="chroma-input py-1.5" placeholder="Nombre del servicio" value="${escapeHtml(item.name)}">
          </div>
          <button type="button" data-remove="${index}" class="mt-4 min-w-[40px] min-h-[40px] sm:min-w-[34px] sm:min-h-[34px] flex items-center justify-center p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition" title="Eliminar ítem" aria-label="Eliminar ítem">
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>
            </svg>
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-12 gap-2.5 sm:gap-2 items-end">
          <div class="col-span-1 sm:col-span-4">
            <label class="block text-[10.5px] font-semibold mb-0.5" style="color: var(--soft);">$ Unidad (COP)</label>
            <input type="number" min="0" step="100" data-idx="${index}" data-field="unitPrice" class="chroma-input py-1.5" value="${Number(item.unitPrice) || 0}">
          </div>
          <div class="col-span-1 sm:col-span-4">
            <label class="block text-[10.5px] font-semibold mb-0.5" style="color: var(--soft);">Cant.</label>
            <div class="qty-stepper">
              <input type="number" min="0" step="any" data-idx="${index}" data-field="qty" class="qty-input" value="${qtyVal}" aria-label="Cantidad del servicio ${index + 1}">
              <div class="qty-arrows">
                <button type="button" class="qty-step-btn" data-qty-step="1" data-idx="${index}" title="Aumentar cantidad" aria-label="Aumentar cantidad del servicio ${index + 1}">
                  <svg class="w-3.5 h-3.5 sm:w-3 sm:h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="m18 15-6-6-6 6"/>
                  </svg>
                </button>
                <button type="button" class="qty-step-btn" data-qty-step="-1" data-qty-down="${index}" data-idx="${index}" title="Disminuir cantidad" aria-label="Disminuir cantidad del servicio ${index + 1}" ${qtyVal <= 0 ? 'disabled' : ''}>
                  <svg class="w-3.5 h-3.5 sm:w-3 sm:h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="m6 9 6 6 6-6"/>
                  </svg>
                </button>
              </div>
            </div>
          </div>
          <div class="col-span-2 sm:col-span-4 flex sm:block items-center justify-between pt-2 mt-0.5 border-t sm:border-t-0 sm:pt-0 sm:mt-0 sm:text-right sm:pb-1.5" style="border-color: var(--line);">
            <div class="text-[10px] font-bold uppercase tracking-wider" style="color: var(--soft);">Subtotal</div>
            <div data-subtotal="${index}" class="text-sm font-extrabold truncate tabular-nums" style="color: var(--violet);">${formatCOP(rowTotal)}</div>
          </div>
        </div>
      `;
      container.appendChild(card);
    });

    function updateRowFeedback(idx) {
      if (!currentServices[idx]) return;
      const qty = Number(currentServices[idx].qty) || 0;
      const subEl = container.querySelector(`[data-subtotal="${idx}"]`);
      if (subEl) {
        subEl.textContent = formatCOP((Number(currentServices[idx].unitPrice) || 0) * qty);
      }
      const downBtn = container.querySelector(`button[data-qty-down="${idx}"]`);
      if (downBtn) {
        downBtn.disabled = qty <= 0;
      }
    }

    function stepServiceQty(idx, delta) {
      if (!currentServices[idx]) return;
      const current = Number(currentServices[idx].qty) || 0;
      const next = Math.max(0, Math.round((current + delta) * 1000) / 1000);
      currentServices[idx].qty = next;
      const qtyInput = container.querySelector(`input[data-idx="${idx}"][data-field="qty"]`);
      if (qtyInput) qtyInput.value = String(next);
      updateRowFeedback(idx);
      updatePreview();
    }

    container.querySelectorAll('input[data-idx]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        const field = e.target.getAttribute('data-field');
        if (!currentServices[idx]) return;
        if (field === 'name') {
          currentServices[idx].name = e.target.value;
        } else {
          currentServices[idx][field] = Math.max(0, Number(e.target.value) || 0);
        }
        updateRowFeedback(idx);
        updatePreview();
      });

      if (inp.getAttribute('data-field') === 'qty') {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const idx = parseInt(e.target.getAttribute('data-idx'), 10);
            stepServiceQty(idx, e.key === 'ArrowUp' ? 1 : -1);
          }
        });
      }
    });

    container.querySelectorAll('button[data-qty-step]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-idx'), 10);
        const delta = parseInt(e.currentTarget.getAttribute('data-qty-step'), 10);
        stepServiceQty(idx, delta);
      });
    });

    container.querySelectorAll('button[data-remove]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-remove'), 10);
        if (currentServices.length <= 1) {
          currentServices = [{ name: '', unitPrice: 0, qty: 1 }];
          showToast('Debe existir al menos una fila de servicio.', 'info');
        } else {
          currentServices.splice(idx, 1);
        }
        renderServicesForm();
        updatePreview();
      });
    });
  }

  // -------------------- Actualización en vivo de la vista previa --------------------
  function updatePreview() {
    const orderNum = getCurrentOrderNumber();
    const dateVal = document.getElementById('doc-date').value;
    const clientName = document.getElementById('client-name').value.trim();
    const clientType = document.getElementById('client-id-type').value;
    const clientNum = document.getElementById('client-id-num').value.trim();
    const clientId = composeClientId(clientType, clientNum);

    const cfg = getConfig();
    const issuerName = document.getElementById('issuer-name').value.trim() || cfg.issuerName;
    const issuerId = document.getElementById('issuer-id').value.trim() || cfg.issuerId;
    const issuerPhone = document.getElementById('issuer-phone').value.trim() || cfg.issuerPhone;
    const payMethod = document.getElementById('pay-method').value.trim() || cfg.payMethod;
    const payAccount = document.getElementById('pay-account').value.trim() || cfg.payAccount;
    const payHolder = document.getElementById('pay-holder').value.trim() || cfg.payHolder;

    document.getElementById('pv-order-number').textContent = orderNum;
    document.getElementById('preview-order-badge').textContent = orderNum;
    document.getElementById('pv-date').textContent = formatDateDDMMYYYY(dateVal);
    document.getElementById('pv-client-name').textContent = clientName || 'Nombre del cliente';
    document.getElementById('pv-client-id').textContent = clientId || `${clientType} —`;

    document.getElementById('pv-issuer-name').textContent = issuerName;
    document.getElementById('pv-issuer-id').textContent = issuerId;
    document.getElementById('pv-issuer-phone').textContent = issuerPhone;
    document.getElementById('pv-pay-method').textContent = payMethod;
    document.getElementById('pv-pay-account').textContent = payAccount;
    document.getElementById('pv-pay-holder').textContent = payHolder;

    const tbody = document.getElementById('pv-services-body');
    tbody.innerHTML = '';
    if (!currentServices.length) {
      const emptyRow = document.createElement('tr');
      emptyRow.innerHTML = '<td colspan="4" style="text-align:center;color:#6d6477;padding:24px;">Sin servicios agregados</td>';
      tbody.appendChild(emptyRow);
    } else {
      currentServices.forEach((item) => {
        const unit = Number(item.unitPrice) || 0;
        const qty = Number(item.qty) || 0;
        const rowTotal = unit * qty;
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="col-service">${escapeHtml(item.name || 'Servicio sin especificar')}</td>
          <td class="col-price">${formatCOP(unit)}</td>
          <td class="col-qty">${escapeHtml(qty)}</td>
          <td class="col-total">${formatCOP(rowTotal)}</td>
        `;
        tbody.appendChild(tr);
      });
    }

    const grandTotal = calculateInvoiceTotal(currentServices);
    document.getElementById('pv-grand-total').textContent = formatCOP(grandTotal);
    document.getElementById('form-grand-total').textContent = formatCOP(grandTotal);
    document.getElementById('form-items-count').textContent = `${currentServices.length} ${currentServices.length === 1 ? 'ítem' : 'ítems'}`;

    const mobileOrderEl = document.getElementById('mobile-bar-order');
    const mobileTotalEl = document.getElementById('mobile-bar-total');
    if (mobileOrderEl) mobileOrderEl.textContent = orderNum;
    if (mobileTotalEl) mobileTotalEl.textContent = formatCOP(grandTotal);

    updateModeIndicator();
  }

  // -------------------- Escalado seguro de la vista previa --------------------
  function applyPreviewZoom() {
    const viewport = document.getElementById('preview-viewport');
    const scaleBox = document.getElementById('preview-scale-box');
    const sheet = document.getElementById('invoice-sheet');
    const zoomLabel = document.getElementById('zoom-label');
    if (!viewport || !scaleBox || !sheet) return;

    if (viewport.clientWidth === 0) return;

    const pad = window.innerWidth < 640 ? 24 : 40;
    const rawWidth = Math.max(220, viewport.clientWidth - pad);

    if (isFitMode) {
      const fitScale = rawWidth / SHEET_WIDTH;
      currentZoom = Math.max(0.28, Math.min(1.0, fitScale));
    } else {
      currentZoom = Math.max(0.28, Math.min(1.3, currentZoom));
    }

    sheet.style.transform = `scale(${currentZoom})`;
    scaleBox.style.width = `${Math.round(SHEET_WIDTH * currentZoom)}px`;
    scaleBox.style.height = `${Math.round(sheet.scrollHeight * currentZoom)}px`;

    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(currentZoom * 100)}%`;
    }
  }

  function setupResizeObserver() {
    const viewport = document.getElementById('preview-viewport');
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    if (previewResizeObserver) previewResizeObserver.disconnect();
    previewResizeObserver = new ResizeObserver(() => {
      if (isFitMode) applyPreviewZoom();
    });
    previewResizeObserver.observe(viewport);
  }

  // -------------------- Lectura / carga de cuenta --------------------
  function readInvoiceFromForm(status) {
    const cfg = getConfig();
    return {
      id: editingInvoiceId || generateId(),
      status: status === 'draft' ? 'draft' : 'final',
      orderNumber: getCurrentOrderNumber(),
      date: document.getElementById('doc-date').value || getTodayLocalISO(),
      clientName: document.getElementById('client-name').value.trim(),
      clientId: composeClientId(
        document.getElementById('client-id-type').value,
        document.getElementById('client-id-num').value
      ),
      services: currentServices.map((s) => ({
        name: String(s.name || '').trim(),
        unitPrice: Number(s.unitPrice) || 0,
        qty: Number(s.qty) || 0
      })),
      issuer: {
        issuerName: document.getElementById('issuer-name').value.trim() || cfg.issuerName,
        issuerId: document.getElementById('issuer-id').value.trim() || cfg.issuerId,
        issuerPhone: document.getElementById('issuer-phone').value.trim() || cfg.issuerPhone,
        payMethod: document.getElementById('pay-method').value.trim() || cfg.payMethod,
        payAccount: document.getElementById('pay-account').value.trim() || cfg.payAccount,
        payHolder: document.getElementById('pay-holder').value.trim() || cfg.payHolder
      },
      updatedAt: new Date().toISOString()
    };
  }

  function loadInvoiceIntoForm(invoice, isExistingRecord) {
    editingInvoiceId = isExistingRecord ? invoice.id : null;
    editingInvoiceStatus = isExistingRecord ? getInvoiceStatus(invoice) : null;

    const dateVal = invoice.date && /^\d{4}-\d{2}-\d{2}$/.test(invoice.date) ? invoice.date : getTodayLocalISO();
    document.getElementById('doc-date').value = dateVal;

    const parsedOrder = parseOrderNumber(invoice.orderNumber);
    const prefix = parsedOrder ? parsedOrder.prefix : getPrefixFromDate(dateVal);
    const seq = parsedOrder ? parsedOrder.seq : getNextConsecutiveForPrefix(prefix);
    document.getElementById('doc-prefix').textContent = prefix;
    document.getElementById('doc-seq').value = seq;

    document.getElementById('client-name').value = invoice.clientName || '';
    const parsedId = parseClientId(invoice.clientId);
    document.getElementById('client-id-type').value = parsedId.type;
    document.getElementById('client-id-num').value = parsedId.number;
    document.getElementById('client-id-error').classList.add('hidden');
    updateClientIdPlaceholder();

    currentServices = Array.isArray(invoice.services) && invoice.services.length
      ? invoice.services.map((s) => ({
          name: String(s.name || ''),
          unitPrice: Number(s.unitPrice) || 0,
          qty: Number(s.qty) || 0
        }))
      : [{ name: '', unitPrice: 0, qty: 1 }];

    fillIssuerInputs(invoice.issuer || getConfig());
    renderServicesForm();
    updateSeqHint();
    updatePreview();
    requestAnimationFrame(() => applyPreviewZoom());
  }

  function startNewInvoice(options) {
    const opts = options || {};
    editingInvoiceId = null;
    editingInvoiceStatus = null;

    const today = getTodayLocalISO();
    const prefix = getPrefixFromDate(today);
    const nextSeq = getNextConsecutiveForPrefix(prefix);

    document.getElementById('doc-date').value = today;
    document.getElementById('doc-prefix').textContent = prefix;
    document.getElementById('doc-seq').value = nextSeq;
    document.getElementById('client-name').value = '';
    document.getElementById('client-id-type').value = 'CC';
    document.getElementById('client-id-num').value = '';
    document.getElementById('client-id-error').classList.add('hidden');
    updateClientIdPlaceholder();

    currentServices = [{ name: '', unitPrice: 0, qty: 1 }];
    fillIssuerInputs(getConfig());
    renderServicesForm();
    updateSeqHint();
    updatePreview();
    setMobileGeneratorView('form');
    switchTab('generator');
    if (opts.toast !== false) {
      showToast(opts.toast || `Nueva cuenta ${prefix}${nextSeq} lista.`, 'info');
    }
  }

  function hasUnsavedInput() {
    const clientName = document.getElementById('client-name').value.trim();
    const clientNum = document.getElementById('client-id-num').value.trim();
    const hasServiceData = currentServices.some((s) => String(s.name || '').trim() || (Number(s.unitPrice) || 0) > 0);
    return Boolean(clientName || clientNum || hasServiceData);
  }

  // -------------------- Validación --------------------
  function validateForm() {
    const dateEl = document.getElementById('doc-date');
    const seqEl = document.getElementById('doc-seq');
    const clientNameEl = document.getElementById('client-name');
    const clientIdTypeEl = document.getElementById('client-id-type');
    const clientIdNumEl = document.getElementById('client-id-num');
    const clientIdErrEl = document.getElementById('client-id-error');

    const revealFormIfMobile = () => {
      if (window.innerWidth < 1024 && mobileGeneratorView === 'preview') {
        setMobileGeneratorView('form');
      }
    };

    if (!dateEl.value) {
      revealFormIfMobile();
      showToast('Selecciona la fecha de la cuenta de cobro.', 'error');
      dateEl.focus();
      return false;
    }

    seqEl.value = normalizeSeq(seqEl.value);

    if (!clientNameEl.value.trim()) {
      revealFormIfMobile();
      showToast('Ingresa el nombre o razón social del cliente.', 'error');
      clientNameEl.focus();
      return false;
    }

    if (!clientIdNumEl.value.trim()) {
      revealFormIfMobile();
      const docType = clientIdTypeEl.value === 'NIT' ? 'NIT' : 'CC';
      clientIdErrEl.textContent = `Ingresa el número de ${docType} del cliente.`;
      clientIdErrEl.classList.remove('hidden');
      showToast(`Ingresa el número de ${docType} del cliente.`, 'error');
      clientIdNumEl.focus();
      return false;
    }
    clientIdErrEl.classList.add('hidden');

    if (!Array.isArray(currentServices) || currentServices.length === 0) {
      revealFormIfMobile();
      showToast('Agrega al menos un servicio a la cuenta de cobro.', 'error');
      return false;
    }

    for (let i = 0; i < currentServices.length; i += 1) {
      const item = currentServices[i];
      const label = `ítem #${i + 1}`;
      if (!String(item.name || '').trim()) {
        revealFormIfMobile();
        showToast(`Ingresa el nombre del servicio en el ${label}.`, 'error');
        return false;
      }
      if ((Number(item.unitPrice) || 0) <= 0) {
        revealFormIfMobile();
        showToast(`El valor por unidad debe ser mayor a $0 en el ${label}.`, 'error');
        return false;
      }
      if ((Number(item.qty) || 0) <= 0) {
        revealFormIfMobile();
        showToast(`La cantidad debe ser mayor a 0 en el ${label}.`, 'error');
        return false;
      }
    }

    return true;
  }

  // -------------------- Guardado (Borrador / Definitivo + PDF) --------------------
  async function upsertInvoice(record) {
    const res = await apiRequest('save_invoice', 'POST', record);
    const idx = cachedInvoices.findIndex((i) => i.id === record.id);
    if (idx >= 0) {
      cachedInvoices[idx] = record;
    } else {
      cachedInvoices.unshift(record);
    }
    updateHistoryBadge();
    return res;
  }

  async function saveDraft() {
    document.getElementById('doc-seq').value = normalizeSeq(document.getElementById('doc-seq').value);
    updatePreview();

    if (editingInvoiceId && editingInvoiceStatus === 'final') {
      const prefix = document.getElementById('doc-prefix').textContent.trim();
      const nextSeq = getNextConsecutiveForPrefix(prefix);
      showModal({
        title: 'Cuenta definitiva protegida',
        message: `La cuenta ${getCurrentOrderNumber()} ya está guardada como definitiva y no puede bajarse a borrador. ¿Deseas guardar estos cambios como un nuevo borrador (${prefix}${nextSeq})?`,
        buttons: [
          { label: 'Cancelar', variant: 'secondary' },
          {
            label: 'Guardar como borrador nuevo',
            variant: 'primary',
            onClick: async () => {
              try {
                editingInvoiceId = null;
                editingInvoiceStatus = null;
                document.getElementById('doc-seq').value = nextSeq;
                const newDraft = readInvoiceFromForm('draft');
                await upsertInvoice(newDraft);
                editingInvoiceId = newDraft.id;
                editingInvoiceStatus = 'draft';
                updateSeqHint();
                updatePreview();
                showToast(`Nuevo borrador ${newDraft.orderNumber} guardado.`, 'success');
              } catch (err) {
                showToast(err.message || 'No se pudo guardar el borrador.', 'error');
              }
            }
          }
        ]
      });
      return;
    }

    try {
      const draft = readInvoiceFromForm('draft');
      await upsertInvoice(draft);
      editingInvoiceId = draft.id;
      editingInvoiceStatus = 'draft';
      updateSeqHint();
      updatePreview();
      showToast(`Borrador ${draft.orderNumber} guardado correctamente.`, 'success');
    } catch (err) {
      showToast(err.message || 'No se pudo guardar el borrador.', 'error');
    }
  }

  function confirmFinalSave(record) {
    const total = calculateInvoiceTotal(record.services);
    const itemsText = `${record.services.length} ${record.services.length === 1 ? 'servicio' : 'servicios'}`;

    showModal({
      title: 'Confirmar guardado definitivo',
      html: `
        <p class="mb-3">¿Deseas guardar esta cuenta de cobro de forma <strong>definitiva</strong> y descargar el archivo PDF?</p>
        <div class="rounded-xl p-3.5 border space-y-1.5 text-xs" style="background: var(--mist); border-color: var(--line);">
          <div class="flex justify-between gap-2"><span style="color: var(--soft);">Orden:</span><strong class="font-mono" style="color: var(--violet);">${escapeHtml(record.orderNumber)}</strong></div>
          <div class="flex justify-between gap-2"><span style="color: var(--soft);">Fecha:</span><strong>${escapeHtml(formatDateDDMMYYYY(record.date))}</strong></div>
          <div class="flex justify-between gap-2"><span style="color: var(--soft);">Cliente:</span><strong class="text-right">${escapeHtml(record.clientName)}</strong></div>
          <div class="flex justify-between gap-2"><span style="color: var(--soft);">Identificación:</span><strong>${escapeHtml(record.clientId)}</strong></div>
          <div class="flex justify-between gap-2"><span style="color: var(--soft);">Ítems:</span><strong>${escapeHtml(itemsText)}</strong></div>
          <div class="flex justify-between gap-2 pt-1.5 mt-1 border-t" style="border-color: var(--line);"><span style="color: var(--ink); font-weight: 700;">Gran Total:</span><strong class="text-sm" style="color: var(--violet);">${formatCOP(total)}</strong></div>
        </div>
      `,
      buttons: [
        { label: 'Cancelar', variant: 'secondary' },
        {
          label: 'Confirmar y descargar PDF',
          variant: 'primary',
          onClick: async () => {
            try {
              await upsertInvoice(record);
              editingInvoiceId = record.id;
              editingInvoiceStatus = 'final';
              updateSeqHint();
              updatePreview();
              showToast(`Cuenta ${record.orderNumber} guardada definitivamente.`, 'success');
              await exportCurrentSheetToPDF(`Cuenta-de-Cobro-${record.orderNumber}.pdf`);
            } catch (err) {
              showToast(err.message || 'No se pudo guardar la cuenta en la base de datos.', 'error');
            }
          }
        }
      ]
    });
  }

  function saveFinalAndDownload() {
    if (!validateForm()) return;

    const record = readInvoiceFromForm('final');
    const list = getInvoices();
    const duplicate = list.find((inv) => inv.orderNumber === record.orderNumber && inv.id !== editingInvoiceId);

    if (duplicate) {
      const parsed = parseOrderNumber(record.orderNumber);
      const prefix = parsed ? parsed.prefix : getPrefixFromDate(record.date);
      const nextSeq = getNextConsecutiveForPrefix(prefix);
      showModal({
        title: 'Número de orden duplicado',
        message: `Ya existe una cuenta registrada con el número ${record.orderNumber}. Puedes actualizar la existente o asignar el siguiente consecutivo disponible (${prefix}${nextSeq}).`,
        buttons: [
          { label: 'Cancelar', variant: 'secondary' },
          {
            label: 'Actualizar existente',
            variant: 'secondary',
            onClick: () => {
              record.id = duplicate.id;
              editingInvoiceId = duplicate.id;
              confirmFinalSave(record);
            }
          },
          {
            label: `Usar ${prefix}${nextSeq}`,
            variant: 'primary',
            onClick: () => {
              document.getElementById('doc-prefix').textContent = prefix;
              document.getElementById('doc-seq').value = nextSeq;
              record.orderNumber = prefix + nextSeq;
              updateSeqHint();
              updatePreview();
              confirmFinalSave(record);
            }
          }
        ]
      });
      return;
    }

    confirmFinalSave(record);
  }

  function clearFormWithConfirm() {
    if (!hasUnsavedInput()) {
      startNewInvoice({ toast: 'Formulario limpio con consecutivo actualizado.' });
      return;
    }
    showModal({
      title: 'Limpiar formulario',
      message: 'Se borrarán los datos ingresados en el formulario actual y se preparará una nueva cuenta con el siguiente consecutivo disponible. Las cuentas ya guardadas en el Historial no se verán afectadas.',
      buttons: [
        { label: 'Cancelar', variant: 'secondary' },
        {
          label: 'Sí, limpiar',
          variant: 'danger',
          onClick: () => startNewInvoice({ toast: 'Formulario limpio.' })
        }
      ]
    });
  }

  // -------------------- Exportación a PDF --------------------
  function uniquifySvgIdsInClone(container, suffix) {
    const svgs = container.querySelectorAll('svg');
    svgs.forEach((svg, sIdx) => {
      const ids = [];
      svg.querySelectorAll('[id]').forEach((el) => {
        const oldId = el.getAttribute('id');
        const newId = `${oldId}-${suffix}-${sIdx}`;
        ids.push({ oldId, newId });
        el.setAttribute('id', newId);
      });
      if (!ids.length) return;
      svg.querySelectorAll('[fill],[stroke],[clip-path]').forEach((el) => {
        ['fill', 'stroke', 'clip-path'].forEach((attr) => {
          const val = el.getAttribute(attr);
          if (!val || val.indexOf('url(#') === -1) return;
          let next = val;
          ids.forEach((pair) => {
            next = next.split(`url(#${pair.oldId})`).join(`url(#${pair.newId})`);
          });
          el.setAttribute(attr, next);
        });
      });
    });
  }

  async function exportCurrentSheetToPDF(customFileName) {
    const btn = document.getElementById('save-download-btn');
    const mobileSaveBtn = document.getElementById('mobile-bar-save-btn');
    const spinner = document.getElementById('save-download-spinner');
    const icon = document.getElementById('save-download-icon');
    const label = document.getElementById('save-download-label');

    const fileName = customFileName || `Cuenta-de-Cobro-${getCurrentOrderNumber()}.pdf`;

    if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
      showToast('Abriendo diálogo de impresión para guardar en PDF...', 'info');
      setTimeout(() => window.print(), 180);
      return;
    }

    btn.disabled = true;
    if (mobileSaveBtn) mobileSaveBtn.disabled = true;
    spinner.classList.remove('hidden');
    icon.classList.add('hidden');
    label.textContent = 'Generando PDF...';

    let offscreen = null;
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const original = document.getElementById('invoice-sheet');
      offscreen = document.createElement('div');
      offscreen.style.position = 'fixed';
      offscreen.style.left = '-99999px';
      offscreen.style.top = '0';
      offscreen.style.width = `${SHEET_WIDTH}px`;
      offscreen.style.background = '#ffffff';
      offscreen.style.zIndex = '-1';

      const clone = original.cloneNode(true);
      clone.id = 'invoice-sheet-export-clone';
      clone.style.display = 'flex';
      clone.style.visibility = 'visible';
      clone.style.transform = 'none';
      clone.style.boxShadow = 'none';
      clone.style.borderRadius = '0';
      clone.style.width = `${SHEET_WIDTH}px`;
      clone.style.minHeight = `${SHEET_HEIGHT}px`;
      uniquifySvgIdsInClone(clone, 'exp');

      // Compensación vertical exclusiva para el motor de renderizado de html2canvas
      const pill = clone.querySelector('.inv-doc-number-pill');
      if (pill) {
        pill.style.display = 'inline-block';
        pill.style.padding = '5px 16px 9px';
        pill.style.lineHeight = '1';
        pill.querySelectorAll('span').forEach((sp) => {
          sp.style.display = 'inline-block';
          sp.style.position = 'relative';
          sp.style.top = '-4px';
          sp.style.lineHeight = '1';
          sp.style.verticalAlign = 'middle';
        });
      }

      const footer = clone.querySelector('.inv-footer');
      if (footer) {
        footer.style.padding = '15px 34px 19px';
        footer.querySelectorAll('.inv-footer-item').forEach((item) => {
          item.style.display = 'inline-block';
          item.style.position = 'relative';
          item.style.top = '-3px';
          item.style.lineHeight = '1';
          item.style.verticalAlign = 'middle';
          const svg = item.querySelector('svg');
          if (svg) {
            svg.style.display = 'inline-block';
            svg.style.position = 'relative';
            svg.style.top = '3px';
            svg.style.marginRight = '6px';
            svg.style.verticalAlign = 'middle';
          }
        });
        footer.querySelectorAll('.inv-footer-sep').forEach((sep) => {
          sep.style.display = 'inline-block';
          sep.style.position = 'relative';
          sep.style.top = '-2px';
          sep.style.verticalAlign = 'middle';
        });
      }

      const origLogoImg = original.querySelector('#pv-brand-logo img');
      const cloneLogoImg = clone.querySelector('#pv-brand-logo img');
      if (origLogoImg && cloneLogoImg && origLogoImg.complete && origLogoImg.naturalWidth > 0 && origLogoImg.naturalHeight > 0) {
        const natRatio = origLogoImg.naturalWidth / origLogoImg.naturalHeight;
        let drawH = 76;
        let drawW = drawH * natRatio;
        if (drawW > 310) {
          drawW = 310;
          drawH = drawW / natRatio;
        }
        cloneLogoImg.style.width = `${Math.round(drawW)}px`;
        cloneLogoImg.style.height = `${Math.round(drawH)}px`;
        cloneLogoImg.style.maxWidth = 'none';
        cloneLogoImg.style.maxHeight = 'none';
      }

      offscreen.appendChild(clone);
      document.body.appendChild(offscreen);

      const canvas = await window.html2canvas(clone, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        logging: false,
        width: SHEET_WIDTH,
        windowWidth: SHEET_WIDTH
      });

      const imgData = canvas.toDataURL('image/png', 1.0);
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'pt',
        format: 'letter'
      });

      const pdfW = pdf.internal.pageSize.getWidth();
      const pdfH = pdf.internal.pageSize.getHeight();
      const imgProps = pdf.getImageProperties(imgData);
      const ratio = Math.min(pdfW / imgProps.width, pdfH / imgProps.height);
      const renderW = imgProps.width * ratio;
      const renderH = imgProps.height * ratio;
      const offsetX = (pdfW - renderW) / 2;

      pdf.addImage(imgData, 'PNG', offsetX, 0, renderW, renderH, undefined, 'FAST');
      pdf.save(fileName);
      showToast(`PDF descargado: ${fileName}`, 'success');
    } catch (err) {
      console.error('Error generando PDF:', err);
      showToast('No se pudo generar el archivo directo. Abriendo impresión PDF...', 'error');
      setTimeout(() => window.print(), 250);
    } finally {
      if (offscreen && offscreen.parentNode) {
        offscreen.parentNode.removeChild(offscreen);
      }
      btn.disabled = false;
      if (mobileSaveBtn) mobileSaveBtn.disabled = false;
      spinner.classList.add('hidden');
      icon.classList.remove('hidden');
      label.textContent = 'Guardar y descargar';
    }
  }

  // -------------------- Historial, filtros y KPIs --------------------
  function updateHistoryBadge() {
    const badge = document.getElementById('history-count-badge');
    if (badge) badge.textContent = String(getInvoices().length);
  }

  function renderHistory() {
    const all = getInvoices();
    const dateFrom = (document.getElementById('history-date-from').value || '').trim();
    const dateTo = (document.getElementById('history-date-to').value || '').trim();
    const query = (document.getElementById('history-search').value || '').trim().toLowerCase();

    // Cuentas dentro del rango de fechas seleccionado
    const inPeriod = all.filter((inv) => {
      const d = String(inv.date || '');
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });

    const periodFinals = inPeriod.filter((i) => getInvoiceStatus(i) === 'final');
    const periodDrafts = inPeriod.filter((i) => getInvoiceStatus(i) === 'draft');

    // KPIs según el período seleccionado
    const totalDef = periodFinals.reduce((acc, inv) => acc + calculateInvoiceTotal(inv.services), 0);

    // Mes en curso: siempre solo el mes calendario actual
    const allFinals = all.filter((i) => getInvoiceStatus(i) === 'final');
    const nowPrefix = getTodayLocalISO().slice(0, 7);
    const monthDef = allFinals
      .filter((inv) => String(inv.date || '').startsWith(nowPrefix))
      .reduce((acc, inv) => acc + calculateInvoiceTotal(inv.services), 0);

    document.getElementById('kpi-count').textContent = String(inPeriod.length);
    document.getElementById('kpi-count-detail').textContent = `${periodFinals.length} definitivas · ${periodDrafts.length} borradores`;
    document.getElementById('kpi-total').textContent = formatCOP(totalDef);
    document.getElementById('kpi-month').textContent = formatCOP(monthDef);

    const periodLabelEl = document.getElementById('kpi-period-label');
    if (periodLabelEl) {
      if (dateFrom && dateTo) {
        periodLabelEl.textContent = `${formatDateDDMMYYYY(dateFrom)} al ${formatDateDDMMYYYY(dateTo)}`;
      } else if (dateFrom) {
        periodLabelEl.textContent = `Desde ${formatDateDDMMYYYY(dateFrom)}`;
      } else if (dateTo) {
        periodLabelEl.textContent = `Hasta ${formatDateDDMMYYYY(dateTo)}`;
      } else {
        periodLabelEl.textContent = 'Todo el historial';
      }
    }

    document.getElementById('filter-count-all').textContent = String(inPeriod.length);
    document.getElementById('filter-count-final').textContent = String(periodFinals.length);
    document.getElementById('filter-count-draft').textContent = String(periodDrafts.length);

    document.querySelectorAll('.history-filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-history-filter') === historyFilter);
    });

    const filtered = inPeriod.filter((inv) => {
      const status = getInvoiceStatus(inv);
      if (historyFilter !== 'all' && status !== historyFilter) return false;
      if (!query) return true;
      const servicesText = Array.isArray(inv.services) ? inv.services.map((s) => s.name || '').join(' ') : '';
      const haystack = `${inv.orderNumber} ${inv.clientName} ${inv.clientId} ${inv.date} ${servicesText}`.toLowerCase();
      return haystack.includes(query);
    });

    const tbody = document.getElementById('history-table-body');
    const mobileList = document.getElementById('history-mobile-list');
    const emptyState = document.getElementById('history-empty-state');
    tbody.innerHTML = '';
    mobileList.innerHTML = '';

    if (!filtered.length) {
      emptyState.classList.remove('hidden');
      return;
    }
    emptyState.classList.add('hidden');

    filtered.forEach((inv) => {
      const isDraft = getInvoiceStatus(inv) === 'draft';
      const total = calculateInvoiceTotal(inv.services);
      const clientLabel = inv.clientName || 'Sin cliente';
      const idLabel = inv.clientId || 'Sin identificación';
      const editLabel = isDraft ? 'Continuar' : 'Editar';
      const statusBadge = isDraft
        ? '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">Borrador</span>'
        : '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">Definitiva</span>';

      const tr = document.createElement('tr');
      tr.className = 'hover:bg-purple-50/40 transition';
      tr.innerHTML = `
        <td class="py-3.5 px-4 font-mono font-bold text-sm whitespace-nowrap" style="color: var(--violet);">${escapeHtml(inv.orderNumber)}</td>
        <td class="py-3.5 px-4 text-sm whitespace-nowrap" style="color: var(--text);">${escapeHtml(formatDateDDMMYYYY(inv.date))}</td>
        <td class="py-3.5 px-4">
          <p class="text-sm font-bold leading-snug" style="color: var(--ink);">${escapeHtml(clientLabel)}</p>
          <p class="text-xs" style="color: var(--soft);">${escapeHtml(idLabel)}</p>
        </td>
        <td class="py-3.5 px-4 whitespace-nowrap">${statusBadge}</td>
        <td class="py-3.5 px-4 text-right font-extrabold text-sm whitespace-nowrap tabular-nums" style="color: var(--ink);">${formatCOP(total)}</td>
        <td class="py-3.5 px-4 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            <button type="button" data-action="edit" data-id="${escapeHtml(inv.id)}" class="text-xs font-bold px-2.5 py-1.5 rounded-lg border hover:bg-purple-50 transition" style="border-color: var(--line); color: var(--violet);">${editLabel}</button>
            <button type="button" data-action="pdf" data-id="${escapeHtml(inv.id)}" class="text-xs font-bold px-2.5 py-1.5 rounded-lg text-white chroma-gradient-btn">PDF</button>
            <button type="button" data-action="delete" data-id="${escapeHtml(inv.id)}" class="text-xs font-bold px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 transition">Eliminar</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);

      const card = document.createElement('div');
      card.className = 'bg-white rounded-2xl border p-4 shadow-sm flex flex-col justify-between gap-3';
      card.style.borderColor = 'var(--line)';
      card.innerHTML = `
        <div class="flex items-start justify-between gap-2.5">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <p class="font-mono font-extrabold text-sm" style="color: var(--violet);">${escapeHtml(inv.orderNumber)}</p>
              ${statusBadge}
            </div>
            <p class="font-bold text-sm mt-1 truncate" style="color: var(--ink);">${escapeHtml(clientLabel)}</p>
            <p class="text-xs mt-0.5" style="color: var(--soft);">${escapeHtml(idLabel)} · ${escapeHtml(formatDateDDMMYYYY(inv.date))}</p>
          </div>
          <p class="font-extrabold text-base shrink-0 tabular-nums" style="color: var(--ink);">${formatCOP(total)}</p>
        </div>
        <div class="grid grid-cols-3 gap-2 pt-2.5 border-t" style="border-color: var(--line);">
          <button type="button" data-action="edit" data-id="${escapeHtml(inv.id)}" class="min-h-[40px] text-xs font-bold px-3 py-1.5 rounded-xl border hover:bg-purple-50" style="border-color: var(--line); color: var(--violet);">${editLabel}</button>
          <button type="button" data-action="pdf" data-id="${escapeHtml(inv.id)}" class="min-h-[40px] text-xs font-bold px-3 py-1.5 rounded-xl text-white chroma-gradient-btn">PDF</button>
          <button type="button" data-action="delete" data-id="${escapeHtml(inv.id)}" class="min-h-[40px] text-xs font-bold px-3 py-1.5 rounded-xl border border-red-200 text-red-600 hover:bg-red-50">Eliminar</button>
        </div>
      `;
      mobileList.appendChild(card);
    });

    [tbody, mobileList].forEach((container) => {
      container.querySelectorAll('button[data-action]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          const action = e.currentTarget.getAttribute('data-action');
          const id = e.currentTarget.getAttribute('data-id');
          const target = getInvoices().find((i) => i.id === id);
          if (!target) return;

          if (action === 'edit') {
            loadInvoiceIntoForm(target, true);
            setMobileGeneratorView('form');
            switchTab('generator');
            const isDraft = getInvoiceStatus(target) === 'draft';
            showToast(isDraft ? `Continuando borrador ${target.orderNumber}` : `Editando cuenta ${target.orderNumber}`, 'info');
          } else if (action === 'pdf') {
            loadInvoiceIntoForm(target, false);
            if (window.innerWidth < 1024) setMobileGeneratorView('preview');
            switchTab('generator');
            setTimeout(() => {
              exportCurrentSheetToPDF(`Cuenta-de-Cobro-${target.orderNumber}.pdf`);
            }, 260);
          } else if (action === 'delete') {
            showModal({
              title: 'Eliminar cuenta de cobro',
              message: `¿Seguro que deseas eliminar permanentemente la cuenta ${target.orderNumber}? Esta acción no se puede deshacer.`,
              buttons: [
                { label: 'Cancelar', variant: 'secondary' },
                {
                  label: 'Eliminar',
                  variant: 'danger',
                  onClick: async () => {
                    try {
                      await apiRequest('delete_invoice', 'POST', { id: target.id });
                      const updated = getInvoices().filter((i) => i.id !== target.id);
                      setCachedInvoices(updated);
                      if (editingInvoiceId === target.id) {
                        editingInvoiceId = null;
                        editingInvoiceStatus = null;
                        updateModeIndicator();
                      }
                      renderHistory();
                      updateSeqHint();
                      showToast(`Cuenta ${target.orderNumber} eliminada.`, 'info');
                    } catch (err) {
                      showToast(err.message || 'No se pudo eliminar la cuenta.', 'error');
                    }
                  }
                }
              ]
            });
          }
        });
      });
    });
  }

  function formatDateISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function applyQuickDateRange(range) {
    const now = new Date();
    let from = '';
    let to = '';

    if (range === 'today') {
      from = formatDateISO(now);
      to = from;
    } else if (range === 'week') {
      // Semana lunes a domingo
      const day = now.getDay();
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
      const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
      from = formatDateISO(monday);
      to = formatDateISO(sunday);
    } else if (range === 'month') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      from = formatDateISO(firstDay);
      to = formatDateISO(lastDay);
    } else if (range === 'year') {
      const firstDay = new Date(now.getFullYear(), 0, 1);
      const lastDay = new Date(now.getFullYear(), 11, 31);
      from = formatDateISO(firstDay);
      to = formatDateISO(lastDay);
    }

    const fromEl = document.getElementById('history-date-from');
    const toEl = document.getElementById('history-date-to');
    if (fromEl) fromEl.value = from;
    if (toEl) toEl.value = to;

    document.querySelectorAll('.quick-range-btn').forEach((btn) => {
      const isActive = btn.getAttribute('data-quick-range') === range;
      btn.style.background = isActive ? 'linear-gradient(120deg, var(--violet) 0%, var(--magenta) 100%)' : '#ffffff';
      btn.style.color = isActive ? '#ffffff' : 'var(--violet)';
      btn.style.borderColor = isActive ? 'transparent' : 'var(--line)';
    });

    renderHistory();
  }

  // -------------------- Registro de eventos --------------------
  function bindEvents() {
    document.getElementById('modal-close-x').addEventListener('click', closeModal);
    document.getElementById('app-modal').addEventListener('click', (e) => {
      if (e.target.id === 'app-modal') closeModal();
    });

    document.getElementById('toggle-pass-btn').addEventListener('click', () => {
      const inp = document.getElementById('login-pass');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    // Login real contra PHP + MySQL
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const u = document.getElementById('login-user').value.trim();
      const p = document.getElementById('login-pass').value;
      const errEl = document.getElementById('login-error');
      const submitBtn = e.currentTarget.querySelector('button[type="submit"]');

      if (!u || !p) {
        errEl.textContent = 'Ingresa tu usuario y contraseña.';
        errEl.classList.remove('hidden');
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      try {
        await apiRequest('login', 'POST', { username: u, password: p });
        errEl.classList.add('hidden');
        document.getElementById('login-pass').value = '';
        await syncFromServer();
        startNewInvoice({ toast: false });
        showAppView();
        showToast('Sesión iniciada. ¡Bienvenido a Chroma!', 'success');
      } catch (err) {
        errEl.textContent = err.message || 'No se pudo iniciar sesión.';
        errEl.classList.remove('hidden');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    // Logout real en PHP
    document.getElementById('logout-btn').addEventListener('click', async () => {
      try {
        await apiRequest('logout', 'POST', {});
      } catch (err) {
        console.error('Error al cerrar sesión:', err);
      }
      csrfToken = '';
      cachedInvoices = [];
      updateHistoryBadge();
      showLoginView();
      showToast('Sesión cerrada correctamente.', 'info');
    });

    document.getElementById('header-new-btn').addEventListener('click', () => startNewInvoice());
    document.getElementById('history-new-btn').addEventListener('click', () => startNewInvoice());

    document.querySelectorAll('.nav-tab[data-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => switchTab(tabBtn.getAttribute('data-tab')));
    });

    document.querySelectorAll('.mobile-gen-tab[data-mobile-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setMobileGeneratorView(btn.getAttribute('data-mobile-view'));
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    document.getElementById('mobile-bar-toggle-btn').addEventListener('click', () => {
      setMobileGeneratorView(mobileGeneratorView === 'preview' ? 'form' : 'preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('mobile-bar-save-btn').addEventListener('click', saveFinalAndDownload);

    document.getElementById('doc-date').addEventListener('change', (e) => {
      const newPrefix = getPrefixFromDate(e.target.value);
      const prefixEl = document.getElementById('doc-prefix');
      const oldPrefix = prefixEl.textContent.trim();
      prefixEl.textContent = newPrefix;

      if (newPrefix !== oldPrefix) {
        document.getElementById('doc-seq').value = getNextConsecutiveForPrefix(newPrefix);
      }
      updateSeqHint();
      updatePreview();
    });

    document.getElementById('doc-seq').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3);
      updateSeqHint();
      updatePreview();
    });

    document.getElementById('doc-seq').addEventListener('blur', (e) => {
      e.target.value = normalizeSeq(e.target.value);
      updateSeqHint();
      updatePreview();
    });

    document.getElementById('client-name').addEventListener('input', updatePreview);

    document.getElementById('client-id-type').addEventListener('change', () => {
      updateClientIdPlaceholder();
      updatePreview();
    });

    document.getElementById('client-id-num').addEventListener('input', (e) => {
      const raw = e.target.value;
      const match = /^(CC|NIT)\s+(.+)$/i.exec(raw.trim());
      if (match) {
        document.getElementById('client-id-type').value = match[1].toUpperCase() === 'NIT' ? 'NIT' : 'CC';
        e.target.value = match[2].trim();
        updateClientIdPlaceholder();
      }
      document.getElementById('client-id-error').classList.add('hidden');
      updatePreview();
    });

    document.getElementById('add-service-btn').addEventListener('click', () => {
      currentServices.push({ name: '', unitPrice: 0, qty: 1 });
      renderServicesForm();
      updatePreview();
    });

    document.getElementById('toggle-issuer-btn').addEventListener('click', () => {
      const panel = document.getElementById('issuer-panel');
      const chevron = document.getElementById('issuer-chevron');
      const isHidden = panel.classList.toggle('hidden');
      chevron.style.transform = isHidden ? 'rotate(0deg)' : 'rotate(180deg)';
    });

    ['issuer-name', 'issuer-id', 'issuer-phone', 'pay-method', 'pay-account', 'pay-holder'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updatePreview);
    });

    document.getElementById('save-issuer-default-btn').addEventListener('click', () => {
      saveConfig({
        issuerName: document.getElementById('issuer-name').value,
        issuerId: document.getElementById('issuer-id').value,
        issuerPhone: document.getElementById('issuer-phone').value,
        payMethod: document.getElementById('pay-method').value,
        payAccount: document.getElementById('pay-account').value,
        payHolder: document.getElementById('pay-holder').value
      });
      showToast('Datos de pago guardados como predeterminados.', 'success');
    });

    document.getElementById('reset-issuer-default-btn').addEventListener('click', () => {
      const saved = saveConfig(DEFAULT_CONFIG);
      fillIssuerInputs(saved);
      updatePreview();
      showToast('Datos de pago restaurados a los valores base.', 'info');
    });

    document.getElementById('save-draft-btn').addEventListener('click', saveDraft);
    document.getElementById('save-download-btn').addEventListener('click', saveFinalAndDownload);
    document.getElementById('clear-form-btn').addEventListener('click', clearFormWithConfirm);

    document.getElementById('zoom-out-btn').addEventListener('click', () => {
      isFitMode = false;
      currentZoom = Math.max(0.28, currentZoom - 0.1);
      applyPreviewZoom();
    });

    document.getElementById('zoom-in-btn').addEventListener('click', () => {
      isFitMode = false;
      currentZoom = Math.min(1.3, currentZoom + 0.1);
      applyPreviewZoom();
    });

    document.getElementById('zoom-fit-btn').addEventListener('click', () => {
      isFitMode = true;
      applyPreviewZoom();
    });

    document.getElementById('history-search').addEventListener('input', renderHistory);
    document.getElementById('history-date-from').addEventListener('change', () => {
      document.querySelectorAll('.quick-range-btn').forEach((btn) => {
        btn.style.background = '#ffffff';
        btn.style.color = 'var(--violet)';
        btn.style.borderColor = 'var(--line)';
      });
      renderHistory();
    });
    document.getElementById('history-date-to').addEventListener('change', () => {
      document.querySelectorAll('.quick-range-btn').forEach((btn) => {
        btn.style.background = '#ffffff';
        btn.style.color = 'var(--violet)';
        btn.style.borderColor = 'var(--line)';
      });
      renderHistory();
    });
    document.querySelectorAll('.quick-range-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyQuickDateRange(btn.getAttribute('data-quick-range'));
      });
    });
    document.getElementById('history-date-clear').addEventListener('click', () => {
      applyQuickDateRange('all');
    });

    document.querySelectorAll('.history-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        historyFilter = btn.getAttribute('data-history-filter') || 'all';
        renderHistory();
      });
    });

    window.addEventListener('resize', () => {
      if (isFitMode) applyPreviewZoom();
    });
  }

  // -------------------- Arranque --------------------
  async function initApp() {
    if (appInitialized) return;
    appInitialized = true;

    try {
      applyLogoAssets();
      bindEvents();
      setupResizeObserver();

      const sess = await apiRequest('session', 'GET');
      if (sess.authenticated) {
        await syncFromServer();
        applyQuickDateRange('month');
        startNewInvoice({ toast: false });
        showAppView();
      } else {
        showLoginView();
      }
    } catch (err) {
      console.error('Error al inicializar la aplicación:', err);
      showLoginView();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();