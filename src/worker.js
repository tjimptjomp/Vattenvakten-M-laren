import { buildPushPayload } from '@block65/webcrypto-web-push';
import seed from './smhi-history.json';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const URL_SMHI = 'https://opendata-download-hydroobs.smhi.se/api/version/latest/parameter/3/station/20389/period/latest-day/data.json';
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const number = units => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(units / 10);

function validSubscription(value) {
    try {
        const endpoint = new URL(value.endpoint);
        return endpoint.protocol === 'https:' && !endpoint.username && !endpoint.password &&
            !endpoint.port && !endpoint.hash && (
                endpoint.hostname.endsWith('.push.apple.com') ||
                endpoint.hostname === 'fcm.googleapis.com' ||
                endpoint.hostname === 'updates.push.services.mozilla.com'
            ) && /^[\w-]{87}$/.test(value.keys.p256dh) && /^[\w-]{22}$/.test(value.keys.auth);
    } catch { return false; }
}

export function crossing(readings, reference, threshold) {
    return reference && readings.find(([date, value]) => date > reference[0] &&
        Math.abs(value - reference[1]) > threshold);
}

async function liveReadings() {
    const response = await fetch(URL_SMHI, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error('SMHI HTTP ' + response.status);
    const { value } = await response.json();
    const now = Date.now();
    const points = value.filter(row => Number.isSafeInteger(row.date) && row.date <= now &&
        row.date >= now - 2 * DAY && Number.isFinite(row.value))
        .map(row => [row.date, Math.round(row.value * 10)]).sort((a, b) => a[0] - b[0]);
    if (!points.length) throw new Error('No current SMHI readings');
    return points;
}

export class WaterWatch {
    constructor(ctx, env) {
        this.storage = ctx.storage;
        this.env = env;
    }

    async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/tick') {
            try { await this.poll(); return json({ ok: true }); }
            catch { return json({ error: 'Bevakningen kunde inte slutföras.' }, 503); }
        }
        try {
            if (request.method === 'GET' && path === '/api/watch') {
                const state = await this.state();
                if (!state.checked || Date.now() - state.checked > 2 * MINUTE) {
                    try { await this.poll(); } catch { /* return the cached reading */ }
                }
                return json(await this.snapshot());
            }
            if (request.method === 'PUT' && path === '/api/threshold') {
                const { threshold } = await request.json();
                if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 10_000) {
                    return json({ error: 'Ange en larmgräns mellan 0,1 och 1 000 cm.' }, 400);
                }
                await this.update(state => { state.threshold = threshold; });
                return json(await this.snapshot());
            }
            if (request.method === 'POST' && path === '/api/reset') {
                const reset = await this.update(state => {
                    if (!state.latest) return false;
                    state.reference = state.latest;
                    state.event = null;
                    return true;
                });
                return reset ? json(await this.snapshot()) : json({ error: 'Mätvärde saknas.' }, 409);
            }
            if (request.method === 'PUT' && path === '/api/subscription') {
                const subscription = await request.json();
                if (!validSubscription(subscription)) return json({ error: 'Ogiltig notisprenumeration.' }, 400);
                await this.update(state => {
                    state.subscription = subscription;
                    state.pushSubject = new URL(request.url).origin;
                });
                return json({ ok: true });
            }
            if (request.method === 'POST' && path === '/api/test') {
                const { subscription, pushSubject } = await this.state();
                if (!subscription) return json({ error: 'Aktivera notiser först.' }, 409);
                await this.push(subscription, { title: 'Vattenvakt', body: 'Testnotis från Vattenvakt.', tag: 'vattenvakt-test' }, pushSubject);
                return json({ ok: true });
            }
            return json({ error: 'Sidan finns inte.' }, 404);
        } catch {
            return json({ error: 'Tjänsten kunde inte slutföra åtgärden. Försök igen.' }, 503);
        }
    }

    async state(store = this.storage) {
        return await store.get('state') ?? { threshold: 200 };
    }

    update(change) {
        return this.storage.transaction(async store => {
            const state = await this.state(store);
            const result = change(state);
            await store.put('state', state);
            return result;
        });
    }

    async snapshot() {
        const state = await this.state();
        const readings = await this.storage.get('readings') ?? [];
        const history = await this.storage.get('hours') ?? seed;
        const { threshold, latest, reference, checked, error, event, subscription } = state;
        return { threshold, latest, reference, checked, error, event,
            subscribed: Boolean(subscription), readings, history, vapidKey: this.env.VAPID_PUBLIC_KEY ?? null };
    }

    poll() {
        if (!this.pending) this.pending = this.check().finally(() => { this.pending = null; });
        return this.pending;
    }

    async check() {
        try {
            const points = await liveReadings();
            const latest = points.at(-1);
            const windowStart = latest[0] - DAY;
            const limit = 30 * DAY + DAY;
            await this.storage.transaction(async store => {
                const state = await this.state(store);
                state.checked = Date.now();
                state.error = false;
                if (!state.latest || latest[0] >= state.latest[0]) {
                    state.latest = latest;
                    const hours = new Map((await store.get('hours') ?? seed)
                        .filter(([date]) => date >= latest[0] - limit));
                    for (const [date, level] of points) {
                        if (date % (60 * MINUTE) === 0) hours.set(date, level);
                    }
                    const hit = !state.event && crossing(points, state.reference, state.threshold);
                    if (hit && state.subscription) {
                        state.event = { id: crypto.randomUUID(), date: hit[0],
                            change: hit[1] - state.reference[1], sent: false };
                    }
                    await store.put('readings', points.filter(([date]) => date >= windowStart));
                    await store.put('hours', [...hours].sort((a, b) => a[0] - b[0]));
                }
                await store.put('state', state);
            });
        } catch {
            await this.update(state => { state.checked = Date.now(); state.error = true; });
        }
        const { event, subscription, pushSubject } = await this.state();
        if (!event || event.sent || !subscription) return;
        try {
            await this.push(subscription, {
                title: event.change > 0 ? 'Vattenståndet har stigit' : 'Vattenståndet har sjunkit',
                body: number(Math.abs(event.change)) + ' cm sedan nollställningen vid Mälaren.',
                tag: event.id,
            }, pushSubject);
            await this.update(state => {
                if (state.event?.id === event.id) state.event.sent = true;
            });
        } catch (error) {
            if (error.status === 404 || error.status === 410) {
                await this.update(state => {
                    if (state.subscription?.endpoint === subscription.endpoint) delete state.subscription;
                });
            } else {
                throw error;
            }
        }
    }

    async push(subscription, data, subject) {
        const payload = await buildPushPayload({ data, options: { ttl: 3600, urgency: 'high' } }, subscription, {
            subject,
            publicKey: this.env.VAPID_PUBLIC_KEY,
            privateKey: this.env.VAPID_PRIVATE_KEY,
        });
        const response = await fetch(subscription.endpoint, { ...payload, redirect: 'error' });
        if (!response.ok) throw Object.assign(new Error('Web Push HTTP ' + response.status), { status: response.status });
    }
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
        if (!env.ACCESS_CODE || request.headers.get('Authorization') !== 'Bearer ' + env.ACCESS_CODE) {
            return json({ error: 'Ange webbappens åtkomstkod.' }, 401);
        }
        return env.WATCH.getByName('skeppsholmen').fetch(request);
    },
    async scheduled(_event, env) {
        if (!env.ACCESS_CODE) return;
        const response = await env.WATCH.getByName('skeppsholmen').fetch('https://watch.internal/tick');
        if (!response.ok) throw new Error('Vattenvakt tick failed');
    },
};
