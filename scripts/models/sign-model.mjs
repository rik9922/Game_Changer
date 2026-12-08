#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--') && i + 1 < argv.length) {
      args[k.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

const [cmd, ...rest] = process.argv.slice(2);
const opts = parseArgs(rest);

if (cmd === 'keygen') {
  const outDir = path.resolve(opts['out-dir'] || '.');
  const prefix = opts.prefix || 'model-signing-key';
  fs.mkdirSync(outDir, { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privPath = path.join(outDir, `${prefix}.private.pem`);
  const pubPath = path.join(outDir, `${prefix}.public.pem`);
  fs.writeFileSync(privPath, privPem, { mode: 0o600 });
  fs.writeFileSync(pubPath, pubPem, { mode: 0o644 });
  console.log(JSON.stringify({ ok: true, private_key_path: privPath, public_key_path: pubPath }));
  process.exit(0);
}

if (cmd === 'sign') {
  if (!opts.key || !opts.file) {
    console.error('Usage: sign-model.mjs sign --key <private.pem> --file <weights.json>');
    process.exit(1);
  }
  const privPem = fs.readFileSync(path.resolve(opts.key), 'utf8');
  const data = fs.readFileSync(path.resolve(opts.file));
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  const signatureB64 = crypto.sign(null, data, privPem).toString('base64');
  console.log(JSON.stringify({ ok: true, sha256, signature_b64: signatureB64 }));
  process.exit(0);
}

if (cmd === 'verify') {
  if (!opts.pub || !opts.file || !opts.sig) {
    console.error(
      'Usage: sign-model.mjs verify --pub <public.pem> --file <weights.json> --sig <base64>'
    );
    process.exit(1);
  }
  const pubPem = fs.readFileSync(path.resolve(opts.pub), 'utf8');
  const data = fs.readFileSync(path.resolve(opts.file));
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  const valid = crypto.verify(null, data, pubPem, Buffer.from(opts.sig, 'base64'));
  console.log(JSON.stringify({ ok: valid, sha256 }));
  process.exit(valid ? 0 : 2);
}

console.error('Usage: sign-model.mjs <keygen|sign|verify> ...');
process.exit(1);
