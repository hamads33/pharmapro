import { execFile } from 'node:child_process';
import type { PublisherCheck } from './update-service';

/**
 * Windows Authenticode check of an installer, with the built-in Get-AuthenticodeSignature.
 * Maps Windows' answer to PublisherCheck. A self-signed DEVELOPMENT certificate reports
 * 'UnknownError' (root not trusted): accepted only by development builds, and only for the
 * exact development thumbprint. Production builds require 'Valid' (a publicly trusted chain).
 */
export function checkAuthenticode(file: string): Promise<PublisherCheck> {
  if (process.platform !== 'win32')
    return Promise.resolve({ status: 'unsupported', thumbprint: null, subject: null });
  const script = `$s = Get-AuthenticodeSignature -LiteralPath $env:PP_FILE; [pscustomobject]@{ status = [string]$s.Status; message = [string]$s.StatusMessage; thumbprint = $s.SignerCertificate.Thumbprint; subject = $s.SignerCertificate.Subject; productName = (Get-Item -LiteralPath $env:PP_FILE).VersionInfo.ProductName; productVersion = (Get-Item -LiteralPath $env:PP_FILE).VersionInfo.ProductVersion } | ConvertTo-Json -Compress`;
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, PP_FILE: file }, timeout: 30_000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve({ status: 'invalid', thumbprint: null, subject: null });
        try {
          const r = JSON.parse(stdout) as {
            status: string;
            message: string;
            thumbprint: string | null;
            subject: string | null;
            productName: string | null;
            productVersion: string | null;
          };
          resolve({
            status: mapStatus(r.status, r.message),
            thumbprint: r.thumbprint,
            subject: r.subject,
            productName: r.productName,
            productVersion: r.productVersion,
          });
        } catch {
          resolve({ status: 'invalid', thumbprint: null, subject: null });
        }
      },
    );
  });
}

export function mapStatus(status: string, message: string): PublisherCheck['status'] {
  if (status === 'Valid') return 'valid';
  if (status === 'NotSigned') return 'unsigned';
  // Signed and intact, but chained to a root this PC does not trust (self-signed dev cert).
  if (
    status === 'UnknownError' &&
    /root certificate.*not trusted|terminated in a root certificate/i.test(message)
  )
    return 'untrusted_root';
  return 'invalid'; // HashMismatch, NotTrusted (revoked/explicitly distrusted), Incompatible …
}
