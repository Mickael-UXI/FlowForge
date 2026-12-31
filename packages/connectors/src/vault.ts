import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export interface SealedSecret {
  ciphertext: string;
  keyId: string;
}

export interface Vault {
  keyId: string;
  /** `context` (workspace and connection) is authenticated but not encrypted. */
  seal: (plain: string, context: string) => SealedSecret;
  open: (sealed: SealedSecret, context: string) => string;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM. The key lives in the environment, never in the database. */
export function createVault(base64Key: string | undefined): Vault {
  const key = Buffer.from(base64Key ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error('FLOWFORGE_SECRET_KEY precisa ter 32 bytes em base64 (rode pnpm setup:local).');
  }
  const keyId = createHash('sha256').update(key).digest('hex').slice(0, 8);
  return {
    keyId,
    seal(plain, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(context));
      const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return { ciphertext: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64'), keyId };
    },
    open(sealed, context) {
      if (sealed.keyId !== keyId) throw new Error('O segredo foi cifrado com outra chave.');
      const raw = Buffer.from(sealed.ciphertext, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
    },
  };
}
