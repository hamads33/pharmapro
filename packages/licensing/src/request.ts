import { z } from 'zod';
import { b64u, fromB64u } from './encoding';
import { deviceIdFor, deviceSign, deviceVerify, randomId } from './device';

/**
 * Offline activation request (challenge-response, M5): generated on the pharmacy PC, carried to
 * the vendor (USB, e-mail, WhatsApp), answered with a signed .pplic file bound to the device key.
 * It contains only what activation needs: the device's public key, a random request id, the
 * licence key the customer typed (optional), the app version and an optional counter label.
 * No pharmacy records, no hardware serials, no user names.
 */
export const ACTIVATION_REQUEST_MAX_AGE_DAYS = 14;

export const ActivationRequestBody = z
  .object({
    format: z.literal('pharmapro-activation-request-v1'),
    requestId: z.string().regex(/^req_[A-Za-z0-9_-]{22}$/),
    createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/),
    deviceId: z.string().regex(/^dev_[0-9A-Z]{26}$/),
    devicePublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    licenseKey: z.string().max(40).nullable(),
    appVersion: z.string().max(40),
    label: z.string().max(60),
  })
  .strict();
export type ActivationRequestBody = z.infer<typeof ActivationRequestBody>;

export const ActivationRequestFile = z
  .object({ body: z.string().min(1).max(4096), signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) })
  .strict();
export type ActivationRequestFile = z.infer<typeof ActivationRequestFile>;

export function createActivationRequest(
  device: { publicKey: string; privateKeyPem: string },
  o: { licenseKey: string | null; appVersion: string; label: string; now: Date },
): ActivationRequestFile {
  const body: ActivationRequestBody = {
    format: 'pharmapro-activation-request-v1',
    requestId: randomId('req'),
    createdAt: o.now.toISOString(),
    deviceId: deviceIdFor(device.publicKey),
    devicePublicKey: device.publicKey,
    licenseKey: o.licenseKey,
    appVersion: o.appVersion.slice(0, 40),
    label: o.label.slice(0, 60),
  };
  const encoded = b64u(Buffer.from(JSON.stringify(body), 'utf8'));
  return {
    body: encoded,
    signature: deviceSign(device.privateKeyPem, 'activation-request', encoded),
  };
}

export type RequestFailure =
  'malformed' | 'bad_signature' | 'device_mismatch' | 'expired' | 'future';

/** Server side: checks the device's proof of possession and the request's age. */
export function verifyActivationRequest(
  input: unknown,
  now: Date,
): { ok: true; body: ActivationRequestBody } | { ok: false; reason: RequestFailure } {
  const file = ActivationRequestFile.safeParse(input);
  if (!file.success) return { ok: false, reason: 'malformed' };
  const raw = fromB64u(file.data.body);
  if (!raw) return { ok: false, reason: 'malformed' };
  let json: unknown;
  try {
    json = JSON.parse(raw.toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const body = ActivationRequestBody.safeParse(json);
  if (!body.success) return { ok: false, reason: 'malformed' };
  if (
    !deviceVerify(
      body.data.devicePublicKey,
      'activation-request',
      file.data.body,
      file.data.signature,
    )
  )
    return { ok: false, reason: 'bad_signature' };
  if (deviceIdFor(body.data.devicePublicKey) !== body.data.deviceId)
    return { ok: false, reason: 'device_mismatch' };
  const age = now.getTime() - Date.parse(body.data.createdAt);
  if (age > ACTIVATION_REQUEST_MAX_AGE_DAYS * 86_400_000) return { ok: false, reason: 'expired' };
  if (age < -86_400_000) return { ok: false, reason: 'future' };
  return { ok: true, body: body.data };
}

/** Text form for copy/paste (e-mail, chat): one line, no JSON quoting problems. */
export const encodeRequestText = (f: ActivationRequestFile) => `PPRQ1.${f.body}.${f.signature}`;
export function decodeRequestText(text: string): ActivationRequestFile | null {
  const m = /^PPRQ1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(text.trim());
  return m ? { body: m[1]!, signature: m[2]! } : null;
}
