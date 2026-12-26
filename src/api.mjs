// Careful client for an old system: spaced requests, retries, never throws on 4xx.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function createApi({ base, key, gap = 230, onError = () => {} }) {
  let next = 0;
  async function call(method, path, body) {
    let shaky = false;
    for (let i = 0; ; i++) {
      const t = Date.now(), at = Math.max(t, next); next = at + gap; if (at > t) await sleep(at - t);
      let status = 0, data = null;
      try {
        const c = new AbortController(), timer = setTimeout(() => c.abort(), 6000);
        const r = await fetch(`${base}/${path}`, { method, signal: c.signal, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
        status = r.status; const txt = await r.text(); clearTimeout(timer);
        try { data = JSON.parse(txt); } catch { status = 599; }
      } catch (e) { data = { error: String(e.message || e) }; }
      if (status >= 200 && status < 300) return { ok: true, status, body: data, shaky };
      if (status >= 400 && status < 500 && status !== 429) return { ok: false, status, body: data, shaky };
      shaky = true; onError(`${method} ${path} -> ${status} ${data?.error || ''}`);
      if (i >= 12) return { ok: false, status, body: data, shaky };
      await sleep(status === 429 ? 1000 : Math.min(300 * (i + 1), 1500));
    }
  }
  return {
    get: async (p) => { const r = await call('GET', p); if (!r.ok) throw Object.assign(new Error(r.body?.error || 'request failed'), { status: r.status }); return r.body; },
    post: (p, b) => call('POST', p, b),
  };
}
