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
        const message = response.status === 401 || response.status === 403 ?
            'GitHub nekade åtkomst. Kontrollera att nyckeln har tillgång till repot och Issues.' :
            'GitHub kunde inte läsa eller spara bevakningen (' + response.status + ').';
        throw Object.assign(new Error(message), { status: response.status });
    }
    return (await response.json()).body;
}
