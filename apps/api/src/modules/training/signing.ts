import crypto from 'node:crypto';
import type { SignatureVerificationStatus } from '@camera-intel/api-contracts';
import { AppError } from '../../common/errors.js';

export function validateEd25519PublicKeyPem(publicKeyPem: string): string {
  try {
    const keyObj = crypto.createPublicKey(publicKeyPem.trim());
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new AppError(422, 'INVALID_PUBLIC_KEY', 'Trusted signing key must be Ed25519');
    }
    const der = keyObj.export({ type: 'spki', format: 'der' });
    return crypto.createHash('sha256').update(der).digest('hex');
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(422, 'INVALID_PUBLIC_KEY', 'Invalid Ed25519 PEM public key');
  }
}

export function verifyEd25519FileSignature(
  fileBytes: Buffer,
  publicKeyPem: string,
  signatureB64: string
): boolean {
  try {
    const sig = Buffer.from(signatureB64.trim(), 'base64');
    if (sig.byteLength === 0) return false;
    return crypto.verify(null, fileBytes, publicKeyPem, sig);
  } catch {
    return false;
  }
}

export function evaluateSignatureStatus(input: {
  signingKeyId: string | null;
  signatureB64: string | null;
  keyStatus: string | null;
  publicKeyPem: string | null;
  fileBytes: Buffer | null;
  checksumIntact: boolean;
}): SignatureVerificationStatus {
  if (!input.signingKeyId || !input.signatureB64) {
    return 'unsigned_checksum_only';
  }
  if (input.keyStatus === 'revoked') {
    return 'revoked_key';
  }
  if (!input.publicKeyPem || !input.fileBytes || !input.checksumIntact) {
    return 'invalid_signature';
  }
  return verifyEd25519FileSignature(input.fileBytes, input.publicKeyPem, input.signatureB64)
    ? 'verified_signature'
    : 'invalid_signature';
}
