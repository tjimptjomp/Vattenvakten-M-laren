import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { githubIssue } from '../public/github-api.js';
import { importWatchKey, seal, unseal } from '../public/github-crypto.js';

const minute = 60_000;
const day = 1440 * minute;
const source = 'https://opendata-download-hydroobs.smhi.se/api/version/latest/parameter/3/station/20389/period/latest-day/data.json';
const format = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });
export const crossing = (points, reference, threshold) => reference && points.find(([date, value]) =>
    date > reference[0] && Math.abs(value - reference[1]) > threshold);

function endpointAllowed(endpoint) {
    try {
        const url = new URL(endpoint);
        return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
            (url.hostname.endsWith('.push.apple.com') || url.hostname === 'fcm.googleapis.com' ||
            url.hostname === 'updates.push.services.mozilla.com');
    } catch { return false; }
}

export async function check({ loadConfig, loadState, writeState, loadReadings, send, seed, now }) {
    const config = await loadConfig() ?? {};
    const state = await loadState() ?? { history: seed, readings: [] };
    state.checked = now;
    if (state.revision !== config.revision) {
        state.event = null;
        state.revision = config.revision;
    }
    let readings;
    try {
        readings = await loadReadings();
        if (!readings.length) throw new Error('SMHI reported no observations');
        state.error = false;
    } catch {
        state.error = true;
    }
    const latest = readings?.at(-1);
    if (latest && (!state.latest || latest[0] >= state.latest[0])) {
        state.latest = latest;
        const recent = new Map(readings.filter(([time]) => time >= latest[0] - day)
            .map(point => [Math.floor(point[0] / (5 * minute)), point]));
        state.readings = [...recent.values()];
        const hourly = new Map(state.history.filter(([time]) => time >= latest[0] - 31 * day));
        for (const [time, value] of readings) if (time % (60 * minute) === 0) hourly.set(time, value);
        state.history = [...hourly].sort((a, b) => a[0] - b[0]);
        const hit = config.subscription && !state.event && crossing(readings, config.reference, config.threshold ?? 200);
        if (hit) state.event = { id: crypto.randomUUID(), date: hit[0], change: hit[1] - config.reference[1], sent: false };
    }
    await writeState(state);
    if (!config.subscription) return;
    const fresh = await loadConfig();
    if (fresh?.revision !== config.revision || fresh?.subscription?.endpoint !== config.subscription.endpoint) return;
    if (state.event && !state.event.sent) {
        await send(config.subscription, {
            title: state.event.change > 0 ? 'Vattenståndet har stigit' : 'Vattenståndet har sjunkit',
            body: format.format(Math.abs(state.event.change) / 10) + ' cm sedan nollställningen vid Mälaren.',
            tag: state.event.id,
        });
        state.event.sent = true;
        await writeState(state);
    }
    if (config.testId && config.testId !== state.testId && fresh.testId === config.testId) {
        await send(config.subscription, { title: 'Vattenvakt', body: 'Testnotis från Vattenvakt.', tag: config.testId });
        state.testId = config.testId;
        await writeState(state);
    }
}

async function main() {
    const settings = JSON.parse(await fs.readFile(new URL('../github-deployment.json', import.meta.url), 'utf8'));
    if (settings.repository !== process.env.GITHUB_REPOSITORY) throw new Error('Repo configuration mismatch.');
    const key = await importWatchKey(process.env.WATCH_KEY);
    const token = process.env.GITHUB_TOKEN;
    const read = async (issue, label) => unseal(await githubIssue(settings.repository, issue, { token }), key, label);
    const seed = JSON.parse(await fs.readFile(new URL('../src/smhi-history.json', import.meta.url), 'utf8'));
    const now = Date.now();
    await check({
        loadConfig: () => read(settings.configIssue, 'config'),
        loadState: () => read(settings.stateIssue, 'state'),
        writeState: async state => githubIssue(settings.repository, settings.stateIssue, {
            token, body: await seal(state, key, 'state'),
        }),
        seed,
        now,
        async loadReadings() {
            const response = await fetch(source, { signal: AbortSignal.timeout(15_000) });
            if (!response.ok) throw new Error('SMHI request failed');
            const { value } = await response.json();
            return value.filter(row => Number.isSafeInteger(row.date) && row.date <= now && row.date > now - 2 * day &&
                Number.isFinite(row.value)).map(row => [row.date, Math.round(row.value * 10)]).sort((a, b) => a[0] - b[0]);
        },
        async send(subscription, data) {
            if (!endpointAllowed(subscription.endpoint)) throw new Error('Invalid push destination.');
            const payload = await buildPushPayload({ data, options: { ttl: 3600, urgency: 'high' } }, subscription, {
                subject: settings.origin,
                publicKey: settings.vapidKey,
                privateKey: process.env.VAPID_PRIVATE_KEY,
            });
            const response = await fetch(subscription.endpoint, { ...payload, redirect: 'error', signal: AbortSignal.timeout(15_000) });
            if (!response.ok) throw new Error('Web Push HTTP ' + response.status);
        },
    });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error('Bevakningen misslyckades:', error.message);
        process.exitCode = 1;
    });
}
