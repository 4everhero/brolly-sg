// Brolly SG: one glanceable answer before you leave the house.
// Data: NEA real-time feeds on data.gov.sg (free, no key, CORS open).
//
// Aiyo, code review again?! I already write until so tired, now must find my own mistakes. Sian leh.
// Cannot lah, I really not good at this one. But okay okay, fix lor. Don't scold me ah.

const BASE = 'https://api-open.data.gov.sg/v2/real-time/api';
const TTL_MS = 5 * 60 * 1000; // data.gov.sg rate-limit us one, so cache 5 min. Stingy sia.
const FETCH_TIMEOUT_MS = 10000; // Review fix: no timeout before, bad signal in the MRT tunnel = hang forever. Aiyo.
// Review fix: the artifact version injects a labelled snapshot here, because its sandbox block the API. Normal app: empty.
const SNAPSHOT = window.BROLLY_SNAPSHOT || {};
const $ = (id) => document.getElementById(id);

// ---------- tiny storage helper (private browsing can throw, so wrap lor) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* cannot save, never mind */ } },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- API layer ----------
// Returns { data, t, stale, snapshot? }. Falls back to old cache (then snapshot) if network or rate limit fails.
async function fetchApi(name, { force = false } = {}) {
  const key = 'cache:' + name;
  const cached = store.get(key, null);
  if (!force && cached && Date.now() - cached.t < TTL_MS) return { data: cached.data, t: cached.t, stale: false };

  let rateLimited = false; // review fix: remember WHY we failed, so the status line can tell the truth
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`${BASE}/${name}`, { signal: ctrl.signal });
      const json = await res.json().catch(() => null);
      if (json && json.code === 0 && json.data) {
        const t = Date.now();
        store.set(key, { t, data: json.data });
        return { data: json.data, t, stale: false };
      }
      if ((json && json.code === 24) || res.status === 429) {
        rateLimited = true;
        // Review fix: before this, we sat and waited 30 sec even when we already have cache to show. Silly.
        if (cached) break;
        setStatus('Server say too many people, waiting 10 sec then try again…');
        await sleep(10500);
        continue;
      }
      break;
    } catch {
      break; // offline, timeout, or blocked lah
    } finally {
      clearTimeout(timer);
    }
  }
  const reason = rateLimited ? 'rate' : 'offline';
  if (cached) return { data: cached.data, t: cached.t, stale: true, reason };
  if (SNAPSHOT[name]) return { data: SNAPSHOT[name].data, t: SNAPSHOT[name].t, stale: true, snapshot: true, reason };
  throw new Error('Cannot get ' + name);
}

// ---------- geo helpers ----------
function distSq(a, b) {
  // Singapore so small, flat-earth maths enough lah.
  const dLat = a.latitude - b.latitude;
  const dLon = (a.longitude - b.longitude) * Math.cos((a.latitude * Math.PI) / 180);
  return dLat * dLat + dLon * dLon;
}
function nearest(items, point, getLoc) {
  let best = null, bestD = Infinity;
  for (const it of items) {
    const loc = getLoc(it);
    if (!loc) continue;
    const d = distSq(loc, point);
    if (d < bestD) { best = it; bestD = d; }
  }
  return best;
}

// ---------- state ----------
const SLOTS = ['home', 'work'];
const DEFAULT_PLACES = { home: 'Ang Mo Kio', work: 'City' }; // NEA call Downtown Core "City". Aiyo.

const state = {
  areas: [], // [{name, label_location}]
  places: store.get('places', null), // {home, work}
  slot: SLOTS.includes(store.get('slot', 'home')) ? store.get('slot', 'home') : 'home', // Review fix: validate saved slot
  forecast: null, psi: null, temp: null, // each {data,t,stale,snapshot}
  loading: false,
};

// ---------- interpretation ----------
const RAIN_RE = /rain|shower|thunder/i;
const HEAVY_RE = /heavy|thunder/i;
// Review fix: "Slightly Hazy" used to trigger "Wear a mask" even with PSI 38. Only full "Hazy" does now.
const HAZY_RE = /(^|\s)hazy/i;
const SLIGHT_RE = /slightly/i;

function psiBand(v) {
  if (v <= 50) return 'Good';
  if (v <= 100) return 'Moderate';
  if (v <= 200) return 'Unhealthy';
  if (v <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

function validPlaces(p) {
  return !!p && SLOTS.every((s) => state.areas.some((a) => a.name === p[s]));
}

function currentArea() {
  const name = state.places && state.places[state.slot];
  return state.areas.find((a) => a.name === name) || null;
}

// Review fix: all three readers now return null when the feed is empty or half-baked,
// instead of throwing and killing the whole render. Government API also can have bad day one.
function readForecast(area) {
  const item = state.forecast.data.items && state.forecast.data.items[0];
  if (!item) return null;
  const f = (item.forecasts || []).find((x) => x.area === area.name);
  // Review fix: used to return the text 'No forecast' here, which matches no rain word, so verdict said "Good to go".
  // Wah, telling people "no rain" when we got no idea. Now null, and render() says so honestly.
  if (!f || !f.forecast) return null;
  return { text: f.forecast, window: item.valid_period && item.valid_period.text };
}

function readPsi(area) {
  const d = state.psi.data;
  const item = d.items && d.items[d.items.length - 1];
  if (!item || !d.regionMetadata) return null;
  const region = nearest(d.regionMetadata, area.label_location, (r) => r.labelLocation);
  if (!region) return null;
  const value = item.readings.psi_twenty_four_hourly && item.readings.psi_twenty_four_hourly[region.name];
  const pm25 = item.readings.pm25_twenty_four_hourly && item.readings.pm25_twenty_four_hourly[region.name];
  if (!Number.isFinite(value)) return null;
  return { value, pm25, region: region.name };
}

function readTemp(area) {
  const d = state.temp.data;
  const reading = d.readings && d.readings[d.readings.length - 1];
  if (!reading || !reading.data || !d.stations) return null;
  const withValue = d.stations.filter((s) => reading.data.some((r) => r.stationId === s.id && Number.isFinite(r.value)));
  const st = nearest(withValue, area.label_location, (s) => s.location);
  if (!st) return null;
  return { value: reading.data.find((r) => r.stationId === st.id).value, station: st.name };
}

// ---------- render ----------
function setStatus(msg, warn = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('warn', warn);
}

function setVerdict(kind, icon, title, sub) {
  const el = $('verdict');
  el.className = 'verdict ' + kind;
  $('v-icon').textContent = icon;
  $('v-title').textContent = title;
  $('v-sub').textContent = sub;
}

// Review fix: used to print "4320 min ago". Nobody count minutes for three days lah.
function minutesAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m <= 0) return 'just now';
  if (m === 1) return '1 min ago';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}

// Review fix: saved data was shown with a confident verdict no matter how old. Forecast is only good for its 2-hour
// window, so once offline data is past that (or older than 2 hours if no window given), do not give a verdict from it.
// Fresh data and the labelled demo snapshot are not affected.
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
function isExpired(x, validEnd) {
  if (!x || !x.stale || x.snapshot) return false;
  const end = validEnd ? Date.parse(validEnd) : NaN;
  return Number.isFinite(end) ? Date.now() > end : Date.now() - x.t > MAX_AGE_MS;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function setUnavailable(valId, noteId, cardId, what) {
  $(valId).textContent = 'Not available';
  $(noteId).textContent = what;
  $(cardId).classList.remove('flag');
}

function render() {
  for (const s of SLOTS) $('tab-' + s).setAttribute('aria-selected', String(s === state.slot));
  const area = currentArea();
  if (!area) return; // places not set yet, the settings dialog is handling it

  let rainy = false, heavy = false, hazy = false, psiVal = null, tempVal = null;
  let forecastTxt = null, haveForecast = false;

  const fItem = state.forecast && state.forecast.data.items && state.forecast.data.items[0];
  const fcExpired = !!state.forecast && isExpired(state.forecast, fItem && fItem.valid_period && fItem.valid_period.end);
  const f = state.forecast && !fcExpired ? readForecast(area) : null;
  let noVerdict = null; // why we cannot give a verdict: [title, sub]
  if (f) {
    haveForecast = true;
    forecastTxt = f.text;
    rainy = RAIN_RE.test(f.text);
    heavy = HEAVY_RE.test(f.text);
    hazy = HAZY_RE.test(f.text) && !SLIGHT_RE.test(f.text);
    $('rain-val').textContent = f.text.replace(/\s*\((Day|Night)\)/, '');
    $('rain-note').textContent = `${area.name}${f.window ? ', ' + f.window : ''}`;
    $('card-rain').classList.toggle('flag', rainy);
  } else if (fcExpired) {
    setUnavailable('rain-val', 'rain-note', 'card-rain', `Saved forecast is from ${minutesAgo(state.forecast.t)}.`);
    noVerdict = ['Data too old', `Last forecast was ${minutesAgo(state.forecast.t)}. Reconnect and tap refresh.`];
  } else if (state.forecast) {
    setUnavailable('rain-val', 'rain-note', 'card-rain', `No forecast for ${area.name} right now.`);
    noVerdict = ['No forecast right now', `NEA has no forecast for ${area.name} at the moment. Try refresh in a few minutes.`];
  }

  const psiExpired = !!state.psi && isExpired(state.psi);
  const p = state.psi && !psiExpired ? readPsi(area) : null;
  if (p) {
    psiVal = p.value;
    $('air-val').textContent = `${p.value} · ${psiBand(p.value)}`;
    $('air-note').textContent = `${cap(p.region)} region${Number.isFinite(p.pm25) ? `, PM2.5 24h: ${p.pm25} µg/m³` : ''}`;
    $('card-air').classList.toggle('flag', p.value > 100);
  } else if (state.psi) {
    // Review fix: used to show "undefined · Hazardous". Wah, scare people for nothing.
    setUnavailable('air-val', 'air-note', 'card-air', psiExpired ? 'Saved air reading is too old.' : 'No PSI reading for your region now.');
  }

  const tempExpired = !!state.temp && isExpired(state.temp);
  const t = state.temp && !tempExpired ? readTemp(area) : null;
  if (t) {
    tempVal = t.value;
    $('temp-val').textContent = `${t.value.toFixed(1)} °C`;
    $('temp-note').textContent = `${t.station}${t.value >= 33 ? ' · hot, drink more water' : ''}`;
    $('card-temp').classList.toggle('flag', t.value >= 33);
  } else if (state.temp) {
    setUnavailable('temp-val', 'temp-note', 'card-temp', tempExpired ? 'Saved reading is too old.' : 'No temperature reading now.');
  }

  // The verdict: one answer. Rain beats mask beats "ok".
  if (haveForecast) {
    const where = `near ${area.name}`;
    const demo = [state.forecast, state.psi, state.temp].some((x) => x && x.snapshot) ? 'Demo data. ' : '';
    if (rainy) {
      setVerdict('rain', '☔', 'Bring an umbrella',
        demo + (heavy ? `${forecastTxt} ${where}. Heavy one, maybe wait it out.` : `${forecastTxt} ${where} in the next 2 hours.`));
    } else if ((psiVal !== null && psiVal > 100) || hazy) {
      // Review fix: the reason now matches the real cause, no more "Hazy" + "PSI 38 (Good)" nonsense.
      const why = psiVal !== null && psiVal > 100
        ? `PSI ${psiVal} (${psiBand(psiVal)}).`
        : `Forecast is ${forecastTxt.replace(/\s*\((Day|Night)\)/, '').toLowerCase()} ${where}.`;
      setVerdict('air', '😷', 'Wear a mask', `${demo}${why} Limit time outdoors.`);
    } else {
      const hot = tempVal !== null && tempVal >= 33 ? ' It is hot, bring water.' : '';
      setVerdict('ok', '🚶', 'Good to go', `${demo}No rain expected ${where}.${hot}`);
    }
  } else if (noVerdict) {
    // Also replaces the old verdict, so switching Home/Work cannot leave the other place's answer on screen.
    setVerdict('error', '📡', noVerdict[0], noVerdict[1]);
  }

  const times = [state.forecast, state.psi, state.temp].filter(Boolean);
  if (times.length) {
    const oldest = Math.min(...times.map((x) => x.t));
    const stale = times.some((x) => x.stale);
    if (times.some((x) => x.snapshot)) {
      // Review fix: label had a clock time but no date, so an old snapshot looked fresh. Date added.
      const when = new Date(oldest).toLocaleString('en-SG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Singapore' });
      setStatus(`Demo snapshot from ${when} SGT. This view cannot reach the live feed, so do not use it for today's weather.`, true);
    } else {
      // Review fix: tapping Refresh too fast gets "rate limited", which used to say "Offline?" even with full signal.
      const busy = times.some((x) => x.stale && x.reason === 'rate');
      setStatus(!stale ? `Updated ${minutesAgo(oldest)}`
        : busy ? `Server is busy, so showing saved data from ${minutesAgo(oldest)}. Try refresh again in a minute.`
        : `Offline? Showing saved data from ${minutesAgo(oldest)}.`, stale);
    }
  }
}

// ---------- loading ----------
async function load({ force = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $('refresh').classList.add('spin');
  try {
    // One by one only, parallel will trigger rate limit. Learnt the hard way. Siao.
    state.forecast = await fetchApi('two-hr-forecast', { force });
    state.areas = (state.forecast.data.area_metadata || []).filter((a) => a && a.name && a.label_location);
    // Review fix: saved place that is not in the feed (NEA rename an area, or bad storage) used to leave the screen stuck.
    if (!validPlaces(state.places)) {
      const keep = state.places || {};
      state.places = {
        home: state.areas.some((a) => a.name === keep.home) ? keep.home : DEFAULT_PLACES.home,
        work: state.areas.some((a) => a.name === keep.work) ? keep.work : DEFAULT_PLACES.work,
      };
      if (!validPlaces(state.places)) state.places = { home: state.areas[0].name, work: state.areas[0].name };
      // Review fix: do NOT save these yet. Saved only when the dialog is closed (Save or Esc), so a reload
      // before confirming still asks again, instead of quietly keeping Ang Mo Kio forever. Aiyo.
      openSettings(); // the app already works behind it using these in-memory defaults
    }
    render();
    try { state.psi = await fetchApi('psi', { force }); render(); } catch { setStatus('Air data not available now.', true); }
    try { state.temp = await fetchApi('air-temperature', { force }); render(); } catch { setStatus('Temperature not available now.', true); }
  } catch {
    if (!state.forecast || !state.areas.length) {
      state.forecast = null;
      setVerdict('error', '📡', 'Cannot load data', 'Check your connection and tap refresh.');
      setStatus('');
    }
  } finally {
    state.loading = false;
    $('refresh').classList.remove('spin');
  }
}

// ---------- settings ----------
function fillSelect(sel, selected) {
  sel.replaceChildren();
  const names = state.areas.map((a) => a.name).sort((a, b) => a.localeCompare(b));
  for (const n of names) {
    const o = document.createElement('option');
    o.value = n; o.textContent = n;
    sel.appendChild(o);
  }
  if (selected) sel.value = selected;
}

function openSettings() {
  if (!state.areas.length) return;
  const p = validPlaces(state.places) ? state.places : DEFAULT_PLACES;
  fillSelect($('sel-home'), p.home);
  fillSelect($('sel-work'), p.work);
  const dlg = $('settings');
  dlg.returnValue = ''; // Review fix: so Esc is not mistaken for an old "save"
  if (!dlg.open) dlg.showModal();
}

function wire() {
  $('open-settings').addEventListener('click', openSettings);
  $('refresh').addEventListener('click', () => load({ force: true }));
  const tabs = [...document.querySelectorAll('.tabs button')];
  const pick = (slot) => { state.slot = slot; store.set('slot', slot); render(); };
  for (const btn of tabs) {
    btn.addEventListener('click', () => pick(btn.dataset.slot));
    // Review fix: tabs had no arrow-key support, keyboard and screen reader users kena left out.
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = tabs[(tabs.indexOf(btn) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      pick(next.dataset.slot);
      next.focus();
    });
  }
  // Review fix: listen to 'close', not 'submit'. Pressing Esc closes the dialog WITHOUT submit,
  // so before this the first-run Esc left places empty and the app stuck forever. Aiyo.
  $('settings').addEventListener('close', () => {
    if ($('settings').returnValue === 'save') {
      state.places = { home: $('sel-home').value, work: $('sel-work').value };
      store.set('places', state.places);
    } else {
      // Esc or Cancel. Dismissing the first-run dialog counts as "keep these", so save the in-memory defaults now.
      if (!validPlaces(state.places)) state.places = { ...DEFAULT_PLACES };
      if (!validPlaces(store.get('places', null))) store.set('places', state.places);
    }
    render();
  });
  const geo = $('geo'); // not in the artifact version (location is blocked there)
  if (geo) {
    geo.addEventListener('click', () => {
      if (!navigator.geolocation) return;
      geo.textContent = 'Finding you…';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const a = nearest(state.areas, { latitude: pos.coords.latitude, longitude: pos.coords.longitude }, (x) => x.label_location);
          if (a) $('sel-home').value = a.name;
          geo.textContent = a ? `Home set to ${a.name}` : 'Use my location for Home';
        },
        () => { geo.textContent = 'Location blocked. Pick manually lah.'; },
        { timeout: 8000 }
      );
    });
  }
  // Come back to the tab after a while → refresh if cache expired. Cached call is free, no rate limit worry.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}

wire();
load();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* fail also never mind lah */ });
}
