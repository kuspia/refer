const SECRET_KEY = '';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

if (!SECRET_KEY.trim()) throw new Error('Set SECRET_KEY to the GitHub token saved on your phone.');
const prefix = Buffer.from('302e020100300506032b656e04220420', 'hex');
const seed = crypto.createHash('sha256').update(SECRET_KEY.trim()).digest();
const privateKey = crypto.createPrivateKey({ key: Buffer.concat([prefix, seed]), format: 'der', type: 'pkcs8' });
const publicKey = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');

const codecPath = path.join(__dirname, 'codec.js');
const source = fs.readFileSync(codecPath, 'utf8');
if (!/const RECIPIENT_PUBLIC_KEY = '[^']*';/.test(source)) throw new Error('RECIPIENT_PUBLIC_KEY line not found in codec.js.');
fs.writeFileSync(codecPath, source.replace(/const RECIPIENT_PUBLIC_KEY = '[^']*';/, `const RECIPIENT_PUBLIC_KEY = '${publicKey}';`));
console.log(`codec.js updated with public key ${publicKey}`);
