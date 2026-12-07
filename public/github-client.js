import { githubIssue } from './github-api.js';
import { importWatchKey, seal, unseal } from './github-crypto.js';

const defaults = { threshold: 200, reference: null };

export async function createGitHubClient(deployment) {
    let accessKey, token;
    const { repository, configIssue, stateIssue, vapidKey } = deployment;

    async function read(issue, label) {
        const encrypted = await githubIssue(repository, issue, { token });
        return await unseal(encrypted, accessKey, label);
    }

    async function write(config) {
        await githubIssue(repository, configIssue, { token, body: await seal(config, accessKey, 'config') });
    }

    async function watch() {
        const [config, status] = await Promise.all([read(configIssue, 'config'), read(stateIssue, 'state')]);
        return {
            readings: [], history: [], ...status, threshold: config?.threshold ?? defaults.threshold,
            reference: config?.reference ?? null, event: config?.revision === status?.revision ? status?.event : null,
            subscribed: Boolean(config?.subscription), vapidKey,
        };
    }

    return {
        async login(code, githubToken) {
            if (!/^github_pat_[A-Za-z0-9_]+$/.test(githubToken)) {
                throw new Error('Ange en fine-grained GitHub-nyckel för Vattenvakts repo.');
            }
            accessKey = await importWatchKey(code);
            token = githubToken;
            return watch();
        },
        async api(path, _method, body) {
            if (path === 'watch') return watch();
            const config = await read(configIssue, 'config') ?? structuredClone(defaults);
            if (path === 'threshold') {
                if (!Number.isSafeInteger(body.threshold) || body.threshold < 1 || body.threshold > 10_000) {
                    throw new Error('Ange en larmgräns mellan 0,1 och 1 000 cm.');
                }
                config.threshold = body.threshold;
            } else if (path === 'reset') {
                const state = await read(stateIssue, 'state');
                if (!state?.latest) throw new Error('Vänta på den första SMHI-mätningen.');
                config.reference = state.latest;
                config.revision = crypto.randomUUID();
            } else if (path === 'subscription') {
                config.subscription = body;
            } else if (path === 'test') {
                if (!config.subscription) throw new Error('Aktivera notiser först.');
                config.testId = crypto.randomUUID();
            }
            await write(config);
            return watch();
        },
    };
}
