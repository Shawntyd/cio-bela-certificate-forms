// Cio Bela: no-deposit Client Forms storage (lash + waxing)
// Separate from the booking system and the onboarding storage.
// Needs: KV binding CERT_WAIVERS. For the nightly backup: secret GITHUB_TOKEN
// and a Cron Trigger. Backups go to the private repo below.

const ALLOWED_ORIGIN = 'https://shawntyd.github.io';
const BACKUP_REPO = 'Shawntyd/cio-bela-client-forms-backup';
const ARTISTS = { Lashes: ['Londyn Cook'], Waxing: ['Zoey Faith Varner', 'Mia Anahi Tello'] };

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key',
    'Content-Type': 'application/json'
  };
}
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const json = (o, h, s) => new Response(JSON.stringify(o), { status: s || 200, headers: h });

async function allRecords(env) {
  const out = []; let cursor;
  do {
    const page = await env.CERT_WAIVERS.list({ prefix: 'waiver:', cursor });
    for (const k of page.keys) { const v = await env.CERT_WAIVERS.get(k.name); if (v) out.push(JSON.parse(v)); }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  out.sort((a, b) => b.signedAt.localeCompare(a.signedAt));
  return out;
}

async function backup(env) {
  if (!env.GITHUB_TOKEN) return { ok: false, error: 'GITHUB_TOKEN not set' };
  const recs = await allRecords(env);
  const day = new Date().toISOString().slice(0, 10);
  const gh = { 'Authorization': 'Bearer ' + env.GITHUB_TOKEN, 'Accept': 'application/vnd.github+json', 'User-Agent': 'cio-bela-client-forms', 'Content-Type': 'application/json' };
  const body = JSON.stringify({ backedUpAt: new Date().toISOString(), count: recs.length, records: recs }, null, 2);
  const b64 = btoa(unescape(encodeURIComponent(body)));
  const results = [];
  for (const path of ['backups/' + day + '.json', 'latest.json']) {
    const url = 'https://api.github.com/repos/' + BACKUP_REPO + '/contents/' + path;
    let sha;
    const cur = await fetch(url, { headers: gh });
    if (cur.ok) sha = (await cur.json()).sha;
    const put = await fetch(url, { method: 'PUT', headers: gh, body: JSON.stringify({ message: 'Backup ' + day + ' (' + recs.length + ' records)', content: b64, sha }) });
    results.push(path + ':' + put.status);
  }
  const ok = results.every(r => /:(200|201)$/.test(r));
  await env.CERT_WAIVERS.put('meta:lastBackup', JSON.stringify({ at: new Date().toISOString(), ok, count: recs.length, results }));
  return { ok, count: recs.length, results };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const h = cors(request.headers.get('Origin') || '');
    if (request.method === 'OPTIONS') return new Response(null, { headers: h });

    // Save a signed form
    if (request.method === 'POST' && url.pathname === '/submit') {
      let b;
      try { b = await request.json(); } catch { return json({ error: 'Bad data' }, h, 400); }
      for (const k of ['firstName', 'lastName', 'email', 'phone', 'signature'])
        if (!b[k] || String(b[k]).trim() === '') return json({ error: 'Missing ' + k }, h, 400);
      if (!b.policyAgreed || !b.salonWaiverSigned || !b.artistWaiverSigned) return json({ error: 'All agreements must be checked' }, h, 400);
      const service = b.service ? clip(b.service, 20) : 'Lashes';
      if (!ARTISTS[service]) return json({ error: 'Unknown service' }, h, 400);
      const artistName = service === 'Lashes' && !b.artistName ? 'Londyn Cook' : clip(b.artistName, 80);
      if (!ARTISTS[service].includes(artistName)) return json({ error: 'Unknown artist' }, h, 400);

      let consultation = null;
      if (b.consultation) {
        const c = b.consultation;
        if (!c.acknowledged || clip(c.signature, 120).length < 3) return json({ error: 'Consultation not complete' }, h, 400);
        consultation = {
          medications: (Array.isArray(c.medications) ? c.medications : []).slice(0, 10).map(x => clip(x, 120)),
          conditions: (Array.isArray(c.conditions) ? c.conditions : []).slice(0, 10).map(x => clip(x, 120)),
          allergies: clip(c.allergies, 500), negativeReaction: !!c.negativeReaction,
          lastWax: clip(c.lastWax, 120), acknowledged: true, signature: clip(c.signature, 120)
        };
      }

      const signedAt = new Date().toISOString();
      const id = signedAt.replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 8);
      const rec = {
        id, signedAt, service, artistName,
        firstName: clip(b.firstName, 80), lastName: clip(b.lastName, 80),
        email: clip(b.email, 120).toLowerCase(), phone: clip(b.phone, 40),
        notes: clip(b.notes, 1000), certificateCode: clip(b.certificateCode, 60),
        appointmentDate: clip(b.appointmentDate, 20),
        clientType: clip(b.clientType, 40), consultation,
        agreedText: clip(b.agreedText, 80000),
        signature: clip(b.signature, 120),
        policyAgreed: true, salonWaiverSigned: true, artistWaiverSigned: true,
        waiverVersion: clip(b.waiverVersion, 40) || 'lash-cert-v1.0',
        ipAddress: request.headers.get('CF-Connecting-IP') || 'unknown',
        userAgent: clip(request.headers.get('User-Agent'), 300)
      };
      await env.CERT_WAIVERS.put('waiver:' + id, JSON.stringify(rec));
      return json({ success: true, id, signedAt }, h);
    }

    // Records view: who has signed. No contact details, IP, or health answers.
    if (request.method === 'GET' && url.pathname === '/list') {
      const recs = await allRecords(env);
      const lb = await env.CERT_WAIVERS.get('meta:lastBackup');
      return json({
        lastBackup: lb ? JSON.parse(lb) : null,
        records: recs.map(r => ({ id: r.id, signedAt: r.signedAt, service: r.service || 'Lashes', artistName: r.artistName,
          firstName: r.firstName, lastName: r.lastName, certificateCode: r.certificateCode, appointmentDate: r.appointmentDate,
          notes: r.notes, signature: r.signature, waiverVersion: r.waiverVersion, clientType: r.clientType || '',
          consultationOnFile: !!r.consultation }))
      }, h);
    }

    // Full signed form (passcode required: contains contact + health info)
    if (request.method === 'GET' && url.pathname === '/record') {
      if (!env.ADMIN_KEY || request.headers.get('X-Admin-Key') !== env.ADMIN_KEY) return json({ error: 'Wrong passcode' }, h, 401);
      const v = await env.CERT_WAIVERS.get('waiver:' + clip(url.searchParams.get('id'), 80));
      return v ? new Response(v, { headers: h }) : json({ error: 'Not found' }, h, 404);
    }

    // Run a backup now (safe to call; at most once every 10 minutes)
    if (url.pathname === '/backup-now') {
      const lb = await env.CERT_WAIVERS.get('meta:lastBackup');
      if (lb && JSON.parse(lb).ok && Date.now() - Date.parse(JSON.parse(lb).at) < 600000) return json({ skipped: 'ran in the last 10 minutes', last: JSON.parse(lb) }, h);
      return json(await backup(env), h);
    }

    return json({ ok: true, service: 'cio-bela-client-forms' }, h);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(backup(env));
  }
};
