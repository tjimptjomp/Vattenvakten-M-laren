import { createGitHubClient } from './github-client.js';

const field = id => document.getElementById(id);
const format = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });
const dateFormat = options => new Intl.DateTimeFormat('sv-SE', { ...options, timeZone: 'Europe/Stockholm' });
const shortDate = dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dateOnly = dateFormat({ day: 'numeric', month: 'short' });
const timeOnly = dateFormat({ hour: '2-digit', minute: '2-digit' });
const day = 86_400_000;
const codeKey = 'vattenvakt-access';
const supportsPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const deployment = await fetch('./deployment.json', { cache: 'no-store' }).then(response =>
    response.ok ? response.json() : null).catch(() => null);
const github = deployment ? await createGitHubClient(deployment) : null;
const githubLoginKey = deployment ? 'vattenvakt-login:' + deployment.repository : null;
let code = github ? null : localStorage.getItem(codeKey);
if (github) {
    field('github-token-label').hidden = field('github-token').hidden = false;
    field('remember-login-label').hidden = false;
    const keyLink = field('create-github-token');
    const params = new URLSearchParams({ name: 'Vattenvakt Mälaren iPhone', target_name: deployment.repository.split('/')[0], issues: 'write' });
    keyLink.href = 'https://github.com/settings/personal-access-tokens/new?' + params;
    keyLink.hidden = false;
    field('github-token').required = true;
}

function savedLogin() {
    try { return JSON.parse(localStorage.getItem(githubLoginKey)); }
    catch { return null; }
}

function saveLogin(credentials) {
    try {
        if (credentials) localStorage.setItem(githubLoginKey, JSON.stringify(credentials));
        else localStorage.removeItem(githubLoginKey);
    } catch { feedback('Det gick inte att ändra den sparade inloggningen på enheten.'); }
}
let period = 1;
let state;
let currentSubscription;
let pushRegistration;
const registration = 'serviceWorker' in navigator ? navigator.serviceWorker.register('./sw.js')
    .then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);
let feedbackTimer;

function feedback(message) {
    const target = field('feedback');
    target.textContent = message;
    target.hidden = !message;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { target.hidden = true; }, 6500);
}

async function api(path, method = 'GET', body) {
    if (github) return github.api(path, method, body);
    const response = await fetch('/api/' + path, {
        method, headers: { Authorization: 'Bearer ' + code, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
}

function render(next, resetInput = false) {
    state = next;
    field('login').hidden = true;
    field('watch').hidden = field('refresh').hidden = false;
    field('reset').disabled = !state.latest;
    field('level').value = state.latest ? format.format(state.latest[1] / 10) : '–';
    field('measured').textContent = state.latest ? shortDate.format(state.latest[0]) : '';
    const delta = state.latest && state.reference ? (state.latest[1] - state.reference[1]) / 10 : null;
    field('delta').textContent = delta === null ? 'Vattenstånd i RH 2000' :
        (delta > 0 ? '+' : '') + format.format(delta) + ' cm sedan nollställning';
    if (resetInput || document.activeElement !== field('limit')) {
        field('limit').value = format.format(state.threshold / 10);
    }
    field('watch-status').textContent = state.event ?
        state.event.sent ? 'Larm skickat. Nollställ för att bevaka igen.' : 'Larm registrerat. Väntar på pushleverans.' :
        state.reference ? 'Referens ' + format.format(state.reference[1] / 10) + ' cm' :
            'Nollställ för att starta bevakningen.';
    const status = state.error ? 'SMHI kunde inte nås just nu.' :
        state.latest && Date.now() - state.latest[0] > 36 * 3_600_000 ? 'Senaste mätningen är äldre än 36 timmar.' : '';
    field('data-status').textContent = status;
    field('data-status').hidden = !status;
    updatePushStatus();
    chart();
}

function updatePushStatus() {
    const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    const iPhone = /iPhone|iPad/.test(navigator.userAgent);
    const needsInstall = iPhone && !installed;
    let message = '';
    if (needsInstall) message = 'Öppna i Safari och välj Dela, sedan Lägg till på hemskärmen.';
    else if (!supportsPush) message = 'Webbnotiser är inte tillgängliga i den här webbläsaren.';
    else if (!pushRegistration) message = 'Förbereder webbnotiser …';
    else if (!state?.vapidKey) message = 'Webbnotiser väntar på serverns konfiguration.';
    else if (Notification.permission === 'denied') message = 'Tillåt notiser för Vattenvakt i enhetens inställningar.';
    else if (state.subscribed && currentSubscription) message = 'Notiser är aktiverade på den här enheten.';
    else message = 'Aktivera notiser på den här enheten för att ta emot larm.';
    field('push-status').textContent = message;
    field('subscribe').hidden = needsInstall || !supportsPush || !pushRegistration || !state?.vapidKey ||
        Notification.permission === 'denied' || Boolean(state.subscribed && currentSubscription);
    field('test').hidden = needsInstall || !supportsPush || !state?.subscribed || !currentSubscription;
}

function chart() {
    if (!state || field('watch').hidden) return;
    field('period-title').textContent = { 1: 'Senaste dygnet', 7: 'Senaste veckan', 30: 'Senaste 30 dagarna' }[period];
    const canvas = field('chart');
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    canvas.width = width * dpr; canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const end = state.latest?.[0] ?? state.history.at(-1)?.[0] ?? Date.now();
    const start = end - period * day;
    const historicalEnd = state.history.at(-1)?.[0] ?? 0;
    const data = (period === 1 ? state.readings : [
        ...state.history, ...state.readings.filter(point => point[0] > historicalEnd && point[0] % 3_600_000 === 0),
        ...(state.latest && state.latest[0] > historicalEnd && state.latest[0] % 3_600_000 !== 0 ? [state.latest] : []),
    ]).filter(point => point[0] >= start && point[0] <= end);
    ctx.font = '12px system-ui';
    ctx.fillStyle = '#a7bcc9';
    if (!data.length) {
        canvas.setAttribute('aria-label', 'Inga mätvärden för perioden');
        ctx.fillText('Inga mätvärden för perioden', 4, height / 2);
        return;
    }
    const values = data.map(point => point[1]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const low = min - 25;
    const high = max + 25;
    const right = width - 36;
    const bottom = height - 23;
    const x = t => (t - start) / (end - start) * right;
    const y = v => 8 + (high - v) / (high - low) * (bottom - 8);
    for (let i = 0; i < 4; i++) {
        const val = low + (high - low) * i / 3;
        ctx.strokeStyle = '#ffffff17';
        ctx.beginPath(); ctx.moveTo(0, y(val)); ctx.lineTo(right, y(val)); ctx.stroke();
        ctx.fillText(Math.round(val / 10), right + 6, y(val) + 4);
        const t = start + (end - start) * i / 3;
        const label = (period === 1 ? timeOnly : dateOnly).format(t);
        ctx.fillText(label, Math.min(x(t), right - ctx.measureText(label).width), height - 4);
    }
    const segments = [];
    for (const point of data) {
        const previous = segments.at(-1)?.at(-1);
        if (!previous || point[0] - previous[0] > 36 * 3_600_000) segments.push([]);
        segments.at(-1).push(point);
    }
    const fill = ctx.createLinearGradient(0, 0, 0, bottom);
    fill.addColorStop(0, '#6ae6d94d'); fill.addColorStop(1, '#6ae6d900');
    for (const segment of segments) {
        const path = new Path2D();
        segment.forEach(([date, value], i) => i ? path.lineTo(x(date), y(value)) : path.moveTo(x(date), y(value)));
        const area = new Path2D(path);
        area.lineTo(x(segment.at(-1)[0]), bottom); area.lineTo(x(segment[0][0]), bottom); area.closePath();
        ctx.fillStyle = fill; ctx.fill(area);
        ctx.strokeStyle = '#6ae6d9'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke(path);
        if (segment.length === 1) {
            ctx.beginPath(); ctx.arc(x(segment[0][0]), y(segment[0][1]), 2.5, 0, 2 * Math.PI);
            ctx.fillStyle = '#6ae6d9'; ctx.fill();
        }
    }
    const maxLabel = 'Max ' + format.format(max / 10) + ' cm';
    const minLabel = 'Min ' + format.format(min / 10) + ' cm';
    canvas.setAttribute('aria-label', 'Historik för vattenståndet. ' + maxLabel + '. ' + minLabel + '.');
    ctx.font = '600 14px system-ui';
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top';
    ctx.fillText(maxLabel, 12, 17);
    ctx.fillText(minLabel, 12, 35);
}

async function refresh(showError = true) {
    try { render(await api('watch')); }
    catch (error) {
        if (error.status === 401) {
            if (github) saveLogin(null);
            else localStorage.removeItem(codeKey);
            code = null;
            field('login').hidden = false;
            field('watch').hidden = field('refresh').hidden = true;
        }
        if (showError) feedback(error.message || 'Anslutningen misslyckades.');
    }
}
async function run(button, action) {
    button.disabled = true;
    try { await action(); }
    catch (error) { feedback(error.message || 'Försök igen.'); }
    finally { button.disabled = false; if (button === field('reset') && !state?.latest) button.disabled = true; }
}
field('login').addEventListener('submit', event => {
    event.preventDefault();
    const enteredCode = field('key').value.trim();
    run(event.submitter, async () => {
        const token = field('github-token').value.trim();
        if (github) {
            render(await github.login(enteredCode, token));
            code = 'github-session';
            saveLogin(field('remember-login').checked ? { code: enteredCode, token } : null);
        } else {
            code = enteredCode;
            render(await api('watch'));
            localStorage.setItem(codeKey, code);
        }
        field('github-token').value = '';
        field('key').value = '';
    });
});
field('logout').addEventListener('click', () => {
    if (github) saveLogin(null);
    else localStorage.removeItem(codeKey);
    location.reload();
});
field('refresh').addEventListener('click', () => run(field('refresh'), refresh));
field('reset').addEventListener('click', () => run(field('reset'), async () => render(await api('reset', 'POST'))));
field('limit-form').addEventListener('submit', event => {
    event.preventDefault();
    run(event.submitter, async () => {
        const raw = field('limit').value.trim().replace(',', '.');
        if (!/^\d+(?:\.\d)?$/.test(raw)) throw new Error('Ange ett tal med högst en decimal.');
        render(await api('threshold', 'PUT', { threshold: Math.round(Number(raw) * 10) }), true);
        feedback('Larmgränsen sparades.');
    });
});
for (const button of document.querySelectorAll('[data-days]')) {
    button.addEventListener('click', () => {
        period = Number(button.dataset.days);
        for (const other of document.querySelectorAll('[data-days]')) other.setAttribute('aria-pressed', other === button);
        chart();
    });
}
field('subscribe').addEventListener('click', () => {
    const bytes = Uint8Array.from(atob(state.vapidKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const requested = currentSubscription ??
        pushRegistration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    run(field('subscribe'), async () => {
        try {
            currentSubscription = await requested;
            await api('subscription', 'PUT', currentSubscription.toJSON());
            await refresh();
        } finally {
            updatePushStatus();
        }
    });
});
field('test').addEventListener('click', () => run(field('test'), async () => {
    await api('test', 'POST');
    feedback(github ? 'Testnotisen väntar på nästa körning i GitHub Actions.' :
        'Testnotisen skickades till push-tjänsten.');
}));
new ResizeObserver(chart).observe(field('chart'));
if (supportsPush) registration.then(async sw => {
    pushRegistration = sw;
    currentSubscription = await sw?.pushManager.getSubscription();
    if (state) updatePushStatus();
}).catch(() => {});
if (github) {
    const saved = savedLogin();
    if (typeof saved?.code === 'string' && typeof saved.token === 'string') {
        field('remember-login').checked = true;
        const submit = field('login').querySelector('button');
        run(submit, async () => {
            try {
                render(await github.login(saved.code, saved.token));
                code = 'github-session';
            } catch (error) {
                if (error.status === 401) saveLogin(null);
                throw error;
            }
        });
    }
} else if (code) refresh();
setInterval(() => { if (code && !document.hidden) refresh(false); }, 60_000);
document.addEventListener('visibilitychange', () => { if (code && !document.hidden) refresh(false); });
