/**
 * Where the device credential lives. In the app it is encrypted by the operating system
 * (Electron safeStorage → Windows DPAPI, bound to the Windows user). Only development and tests
 * may use the clearly-labelled insecure store; packaged builds refuse to pair without OS
 * protection.
 */
export interface SecretStore {
  readonly kind: 'os' | 'insecure_dev' | 'unavailable';
  protect(secret: string): string;
  reveal(blob: string): string;
}

export class UnavailableSecretStore implements SecretStore {
  readonly kind = 'unavailable' as const;
  protect(): string {
    throw new Error('Credential protection is not available on this computer.');
  }
  reveal(): string {
    throw new Error('Credential protection is not available on this computer.');
  }
}

/** Development/tests only: NOT encrypted. Never used by a packaged build. */
export class InsecureDevSecretStore implements SecretStore {
  readonly kind = 'insecure_dev' as const;
  protect(secret: string): string {
    return `dev:${Buffer.from(secret, 'utf8').toString('base64')}`;
  }
  reveal(blob: string): string {
    if (!blob.startsWith('dev:'))
      throw new Error('This credential was protected by another store.');
    return Buffer.from(blob.slice(4), 'base64').toString('utf8');
  }
}

/** Electron safeStorage (DPAPI on Windows). Passed in so tests never load Electron. */
export class OsSecretStore implements SecretStore {
  readonly kind = 'os' as const;
  constructor(
    private readonly safe: {
      encryptString(s: string): Buffer;
      decryptString(b: Buffer): string;
    },
  ) {}
  protect(secret: string): string {
    return `os:${this.safe.encryptString(secret).toString('base64')}`;
  }
  reveal(blob: string): string {
    if (!blob.startsWith('os:')) throw new Error('This credential was protected by another store.');
    return this.safe.decryptString(Buffer.from(blob.slice(3), 'base64'));
  }
}
