// Resume reading: file → text → { roles, skills, experience, location }. Everything runs on-device.
import * as pdfjs from 'pdfjs-dist';
import mammoth from 'mammoth/mammoth.browser';
import { SKILLS, ROLES, CITIES } from './skills.js';
import { hasTerm } from './util.js';

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');

export async function extractText(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (file.size > 10 * 1024 * 1024) throw new Error('Please choose a file smaller than 10 MB.');
  if (ext === 'txt') return file.text();
  const buffer = await file.arrayBuffer();
  if (ext === 'docx') return (await mammoth.extractRawText({ arrayBuffer: buffer })).value;
  if (ext === 'pdf') {
    const task = pdfjs.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await task.promise;
    let text = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      for (const item of content.items) text += (item.str || '') + (item.hasEOL ? '\n' : ' ');
      text += '\n';
    }
    await task.destroy();
    return text;
  }
  throw new Error('Choose a PDF, DOCX or TXT file.');
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Total months worked, from dated ranges like "Jan 2019 – Present" (overlaps counted once). */
function experienceFromDates(text) {
  const now = new Date();
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?,?\\s+';
  const re = new RegExp(`\\b${mon}((?:19|20)\\d{2})\\s*(?:-|–|—|to)\\s*(?:(?:${mon})?((?:19|20)\\d{2})|(present|current|now|till date|ongoing|today))`, 'gi');
  const spans = [];
  for (const m of text.matchAll(re)) {
    const start = Number(m[2]) * 12 + MONTHS[m[1].slice(0, 3).toLowerCase()];
    const end = m[6] ? now.getFullYear() * 12 + now.getMonth()
      : Number(m[5]) * 12 + (m[4] ? MONTHS[m[4].slice(0, 3).toLowerCase()] : 11);
    if (end >= start && end - start < 12 * 45) spans.push([start, end + 1]);
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0, [s, e] = spans[0];
  for (const [a, b] of spans.slice(1)) {
    if (a <= e) e = Math.max(e, b); else { total += e - s; [s, e] = [a, b]; }
  }
  total += e - s;
  return total / 12;
}

function detectExperience(text) {
  const m = text.match(/\b(\d{1,2}(?:\.\d)?)\+?\s*(?:years?|yrs?)\b[^.\n]{0,40}?\bexperience\b/i)
    || text.match(/\bexperience\b[^.\n]{0,20}?\b(\d{1,2}(?:\.\d)?)\+?\s*(?:years?|yrs?)\b/i);
  if (m && Number(m[1]) <= 50) return Number(m[1]);
  const dated = experienceFromDates(text);
  return dated ? Math.min(50, Math.round(dated * 2) / 2) : null;
}

function detectRoles(text) {
  const lower = text.toLowerCase();
  const scored = [];
  for (const role of ROLES) {
    const re = new RegExp(`(^|[^a-z0-9])${role.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?=$|[^a-z0-9])`, 'g');
    const hits = [...lower.matchAll(re)];
    if (!hits.length) continue;
    scored.push({ role, score: hits.length * 2 + (hits[0].index < 500 ? 4 : 0) });
  }
  // A role fully contained in a longer detected one ("developer" in "full stack developer") adds nothing.
  const names = scored.map(s => s.role.toLowerCase());
  const kept = scored.filter(s => !names.some(n => n !== s.role.toLowerCase() && n.includes(s.role.toLowerCase())));
  const roles = kept.sort((a, b) => b.score - a.score).map(s => s.role);
  // A short headline near the top ("Senior .NET Developer | 5 yrs") is usually the best title.
  const headline = text.split('\n').slice(0, 12).map(l => l.trim())
    .find(l => l.length >= 5 && l.length <= 50 && /\b(developer|engineer|analyst|manager|designer|consultant|architect|scientist|administrator|tester|lead)\b/i.test(l) && !/@|\d{5,}/.test(l));
  if (headline) {
    const h = headline.toLowerCase();
    const rest = roles.filter(r => !h.includes(r.toLowerCase()));
    return [headline, ...rest].slice(0, 4);
  }
  return roles.slice(0, 4);
}

function detectLocation(text) {
  const head = text.slice(0, 1200).toLowerCase();
  for (const [city, ...aliases] of CITIES) {
    if ([city, ...aliases].some(a => hasTerm(head, a.toLowerCase()))) return city;
  }
  return '';
}

export function parseResume(text) {
  const clean = text.replace(/ /g, ' ');
  const skills = SKILLS.filter(([name, ...aliases]) => [name, ...aliases].some(t => hasTerm(clean, t))).map(s => s[0]);
  return { roles: detectRoles(clean), skills, experience: detectExperience(clean), location: detectLocation(clean) };
}
