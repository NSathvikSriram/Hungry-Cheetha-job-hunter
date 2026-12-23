// State kept in chrome.storage.local (on this device only, not encrypted).
import { PLATFORMS, DEFAULT_CAREER_PAGES } from './providers.js';

export const STATUSES = ['Saved', 'Applied', 'Interview', 'Offer', 'Rejected'];

export const state = {
  profile: null,      // { roles[], skills[], experience, location, confirmedAt }
  saved: [],          // job objects + { status, savedAt, appliedAt, interviewAt, offerAt, notes }
  cache: null,        // { fetchedAt, hours, location, jobs[], status{} }
  seen: [],           // ids of jobs already shown, to mark new ones
  settings: { hours: 24, minMatch: 40, sort: 'match', platforms: Object.fromEntries(PLATFORMS.map(p => [p.id, p.on])), careerPages: DEFAULT_CAREER_PAGES,
    ai: { provider: 'gemini', gemini: { model: 'gemini-3.5-flash-lite', key: '' }, claude: { model: 'claude-haiku-5-5', key: '' } } }
};

const KEYS = ['profile', 'saved', 'cache', 'seen', 'settings'];

export async function load() {
  const data = await chrome.storage.local.get(KEYS);
  state.profile = data.profile && data.profile.confirmedAt ? data.profile : null;
  state.saved = Array.isArray(data.saved) ? data.saved : [];
  state.cache = data.cache || null;
  state.seen = Array.isArray(data.seen) ? data.seen : [];
  const s = data.settings || {};
  state.settings = { ...state.settings, ...s, platforms: { ...state.settings.platforms, ...(s.platforms || {}) },
    ai: { ...state.settings.ai, ...(s.ai || {}), gemini: { ...state.settings.ai.gemini, ...(s.ai?.gemini || {}) }, claude: { ...state.settings.ai.claude, ...(s.ai?.claude || {}) } } };
  // gemini-2.5-flash was retired for new users; move anyone who saved it to the current default.  
  if (state.settings.ai.gemini.model === 'gemini-2.5-flash') state.settings.ai.gemini.model = 'gemini-3.5-flash-lite';
}

export const persist = (...keys) => chrome.storage.local.set(Object.fromEntries((keys.length ? keys : KEYS).map(k => [k, state[k]])));

export async function wipe() {
  await chrome.storage.local.remove([...KEYS, 'tracked', 'agentLog']);
  state.profile = null; state.saved = []; state.cache = null; state.seen = [];
}
