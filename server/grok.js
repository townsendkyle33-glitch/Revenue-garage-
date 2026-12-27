const BASE = 'https://api.x.ai/v1';
const TICKS_PER_DOLLAR = 1e10;

// `charged` says whether xAI may have billed for the failed call.
export class GrokError extends Error {
  constructor(message, { charged = false, cost = null, retry = charged } = {}) { super(message); this.charged = charged; this.cost = cost; this.retry = retry; }
}

export const ticksToUsd = (usage) =>
  Number.isFinite(usage?.cost_in_usd_ticks) ? usage.cost_in_usd_ticks / TICKS_PER_DOLLAR : null;

// Pages Grok really opened or found, as reported by xAI's search tools, not by the model's prose.
export function retrievedUrls(data) {
  const urls = new Set();
  for (const item of data.output || []) {
    for (const s of item.action?.sources || []) if (s.url) urls.add(s.url);
    if (item.action?.url) urls.add(item.action.url);
    for (const c of item.content || []) for (const a of c.annotations || []) if (a.url) urls.add(a.url);
  }
  for (const c of data.citations || []) if (typeof c === 'string') urls.add(c);
  return urls;
}

export function createGrok({ key, textModel, videoModel, fetchFn = fetch }) {
  async function call(method, path, body, timeoutMs) {
    let res;
    try {
      res = await fetchFn(BASE + path, {
        method,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return await res.json();
    } catch (e) {
      throw new GrokError(`Lost contact with xAI: ${e.message}`, { charged: true });
    }
    const text = await res.text().catch(() => '');
    let msg = text;
    try { const j = JSON.parse(text); msg = j.error?.message || j.error || text; } catch {}
    throw new GrokError(`xAI said ${res.status}: ${String(msg).slice(0, 300)}`, { charged: res.status >= 500, retry: res.status >= 500 || res.status === 429 });
  }

  return {
    // Returns { data, cost, urls } where data matches `schema`.
    async json({ system, user, images = [], schema, search = false, maxTokens = 6000 }) {
      const d = await call('POST', '/responses', {
        model: textModel,
        input: [
          { role: 'system', content: system },
          { role: 'user', content: [{ type: 'input_text', text: user }, ...images.map((image_url) => ({ type: 'input_image', image_url }))] },
        ],
        ...(search ? { tools: [{ type: 'web_search' }, { type: 'x_search' }] } : {}),
        text: { format: { type: 'json_schema', name: 'result', strict: true, schema } },
        max_output_tokens: maxTokens,
        store: false,
      }, 300_000);
      const cost = ticksToUsd(d.usage);
      const text = (d.output || []).filter((o) => o.type === 'message')
        .flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
      if (d.status !== 'completed') throw new GrokError(`Grok stopped early (${d.incomplete_details?.reason || d.status}).`, { charged: true, cost });
      try { return { data: JSON.parse(text), cost, urls: retrievedUrls(d) }; }
      catch { throw new GrokError('Grok returned an answer that was not valid JSON.', { charged: true, cost }); }
    },
    async startVideo({ prompt, seconds, image }) {
      const d = await call('POST', '/videos/generations', {
        model: videoModel, prompt, duration: seconds, aspect_ratio: '9:16', resolution: '720p',
        ...(image ? { image: { url: image } } : {}),
      }, 60_000);
      if (!d.request_id) throw new GrokError('xAI accepted the video but gave no job id.', { charged: true });
      return d.request_id;
    },
    videoStatus: (id) => call('GET', `/videos/${encodeURIComponent(id)}`, null, 30_000),
  };
}
