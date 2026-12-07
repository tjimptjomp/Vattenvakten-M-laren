import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const { x, y, d } = privateKey.export({ format: 'jwk' });
const publicKey = Buffer.concat([Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
const settings = {
    ACCESS_CODE: randomBytes(18).toString('base64url'),
    VAPID_PUBLIC_KEY: publicKey.toString('base64url'),
    VAPID_PRIVATE_KEY: d,
};
const contents = Object.entries(settings).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
writeFileSync(new URL('../.dev.vars', import.meta.url), contents, { flag: 'wx', mode: 0o600 });
console.log('Created .dev.vars with a fresh access code and Web Push keys.');
