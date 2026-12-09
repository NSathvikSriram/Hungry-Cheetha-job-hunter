// Small shared helpers: DOM, escaping, text matching, time and toasts.

export const $ = id => document.getElementById(id);

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const norm = s => String(s ?? '').trim().toLowerCase();

export const enc = encodeURIComponent;

export const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Only http(s) URLs are ever put into href attributes or opened. */
export function safeUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '';
  } catch { return ''; }
}

export function openUrl(url) {
  const u = safeUrl(url);
  if (u) chrome.tabs.create({ url: u });
}

export function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const escRe = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Whole-term match that also works for terms like C#, .NET, C++, Node.js. */
export function hasTerm(text, term) {
  return new RegExp(`(^|[^a-z0-9])${escRe(term)}(?=$|[^a-z0-9])`, 'i').test(text);
}

export function titleCase(s) {
  return s.replace(/\b([a-z])([a-z]*)/g, (m, a, b) => a.toUpperCase() + b);
}

export function ago(ms) {
  if (!ms) return 'Date not shown';
  const d = Date.now() - ms;
  if (d < 60e3) return 'Just now';
  const m = Math.floor(d / 60e3);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/** "3 hours ago", "Few Hours Ago", "1 Day Ago", "30+ days ago" → epoch ms, or null. */
export function parseRelative(text, now = Date.now()) {
  const t = norm(text);
  if (!t) return null;
  if (/just now|moments? ago|few (seconds|minutes)/.test(t)) return now;
  if (/few hours|today/.test(t)) return now - 3 * 3600e3;
  if (/yesterday/.test(t)) return now - 30 * 3600e3;
  const m = t.match(/(\d+)\+?\s*(second|sec|minute|min|hour|hr|day|week|month)s?/);
  if (!m) return null;
  const unit = { second: 1e3, sec: 1e3, minute: 60e3, min: 60e3, hour: 3600e3, hr: 3600e3, day: 86400e3, week: 604800e3, month: 2592000e3 }[m[2]];
  return now - Number(m[1]) * unit;
}

export function htmlToText(html, max = 700) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let toastTimer;
export function toast(message, action) {
  const box = $('toasts');
  box.replaceChildren();
  const el = document.createElement('div');
  el.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  el.append(span);
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.addEventListener('click', () => { action.run(); el.remove(); });
    el.append(b);
  }
  box.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), action ? 9000 : 3500);
}
