const encoding = new TextEncoder();
const decoding = new TextDecoder();

export function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
export function fromBase64url(value) {
    return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}
export async function importWatchKey(value) {
    const bytes = fromBase64url(value.trim());
    if (bytes.length !== 32) throw new Error('Åtkomstkoden ska vara 32 byte i base64url-format.');
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(value, key, label) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoding.encode(label) }, key,
        encoding.encode(JSON.stringify(value)));
    return 'vattenvakt-v1.' + base64url(iv) + '.' + base64url(new Uint8Array(data));
}
export async function unseal(body, key, label) {
    if (!body) return null;
    const [version, iv, data] = body.trim().split('.');
    if (version !== 'vattenvakt-v1' || !iv || !data) throw new Error('Ogiltiga bevakningsdata.');
    const clear = await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: fromBase64url(iv), additionalData: encoding.encode(label),
    }, key, fromBase64url(data));
    return JSON.parse(decoding.decode(clear));
}
