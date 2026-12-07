export async function githubIssue(repository, issue, { token, body } = {}) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !Number.isSafeInteger(issue) || issue < 1) {
        throw new Error('Ogiltig GitHub-konfiguration.');
    }
    const headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch('https://api.github.com/repos/' + repository + '/issues/' + issue, {
        method: body === undefined ? 'GET' : 'PATCH',
        headers,
        cache: 'no-store',
        body: body === undefined ? undefined : JSON.stringify({ body }),
    });
    if (!response.ok) {
        let message = 'GitHub kunde inte läsa eller spara bevakningen (HTTP ' + response.status + ').';
        if (response.status === 401) {
            message = 'GitHub godkände inte nyckeln (401). Logga in i Vattenvakt med en giltig GitHub-nyckel.';
        } else if (response.status === 429 || (response.status === 403 &&
            (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
            message = 'GitHub har tillfälligt begränsat antalet anrop. Försök igen senare.';
        } else if (response.status === 403 && body !== undefined) {
            message = 'GitHub nekade sparandet (403). Kontrollera att nyckeln har Issues: Read and write för ' + repository + '.';
        }
        throw Object.assign(new Error(message), { status: response.status });
    }
    return (await response.json()).body;
}
