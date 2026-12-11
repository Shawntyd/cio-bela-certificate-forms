// Cio Bela: Certificate Client Forms storage
// Separate from the booking system and the onboarding storage.
// Needs: KV binding named CERT_WAIVERS.

const ALLOWED_ORIGIN = 'https://shawntyd.github.io';

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const h = cors(request.headers.get('Origin') || '');
    if (request.method === 'OPTIONS') return new Response(null, { headers: h });

    // Save a signed form
    if (request.method === 'POST' && url.pathname === '/submit') {
      let b;
      try { b = await request.json(); } catch { return new Response(JSON.stringify({ error: 'Bad data' }), { status: 400, headers: h }); }
      const need = ['firstName', 'lastName', 'email', 'phone', 'signature'];
      for (const k of need) if (!b[k] || String(b[k]).trim() === '') return new Response(JSON.stringify({ error: 'Missing ' + k }), { status: 400, headers: h });
      if (!b.policyAgreed || !b.salonWaiverSigned || !b.artistWaiverSigned) return new Response(JSON.stringify({ error: 'All agreements must be checked' }), { status: 400, headers: h });

      const signedAt = new Date().toISOString();
      const id = signedAt.replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 8);
      const clip = (v, n) => String(v || '').trim().slice(0, n);
      const rec = {
        id, signedAt,
        firstName: clip(b.firstName, 80), lastName: clip(b.lastName, 80),
        email: clip(b.email, 120).toLowerCase(), phone: clip(b.phone, 40),
        notes: clip(b.notes, 1000), certificateCode: clip(b.certificateCode, 60),
        appointmentDate: clip(b.appointmentDate, 20),
        artistName: 'Londyn Cook', service: 'Lashes',
        signature: clip(b.signature, 120),
        policyAgreed: true, salonWaiverSigned: true, artistWaiverSigned: true,
        waiverVersion: clip(b.waiverVersion, 40) || 'lash-cert-v1.0',
        ipAddress: request.headers.get('CF-Connecting-IP') || 'unknown',
        userAgent: clip(request.headers.get('User-Agent'), 300)
      };
      await env.CERT_WAIVERS.put('waiver:' + id, JSON.stringify(rec));
      return new Response(JSON.stringify({ success: true, id, signedAt }), { headers: h });
    }

    // Records view: confirms who has signed (no contact details or IP shown)
    if (request.method === 'GET' && url.pathname === '/list') {
      const out = []; let cursor;
      do {
        const page = await env.CERT_WAIVERS.list({ prefix: 'waiver:', cursor });
        for (const k of page.keys) { const v = await env.CERT_WAIVERS.get(k.name); if (v) { const r = JSON.parse(v); out.push({ id: r.id, signedAt: r.signedAt, firstName: r.firstName, lastName: r.lastName, certificateCode: r.certificateCode, appointmentDate: r.appointmentDate, notes: r.notes, signature: r.signature, artistName: r.artistName, waiverVersion: r.waiverVersion }); } }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      out.sort((a, b) => b.signedAt.localeCompare(a.signedAt));
      return new Response(JSON.stringify(out), { headers: h });
    }

    return new Response(JSON.stringify({ ok: true, service: 'cio-bela-cert-forms' }), { headers: h });
  }
};
