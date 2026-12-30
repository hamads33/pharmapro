import { randomUUID } from 'node:crypto';
import { request } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { fingerprintOf } from './cert';
import type { LanIdentity } from './cert';
import {
  DEFAULT_LAN_PORT,
  pairingKey,
  pairingProof,
  PROTOCOL_VERSION,
  sameProof,
} from './protocol';
import type { CallResponse } from './protocol';

/**
 * A LAN counter's connection to its branch's main counter (M6B). TLS 1.3 with this counter's own
 * certificate; the main counter's certificate is PINNED (fingerprint stored at pairing), so a
 * rogue PC on the network can neither impersonate the main counter nor read the traffic.
 */
export interface ClientConfig {
  version: 1;
  address: string;
  port: number;
  serverCertPem: string;
  serverFingerprint: string;
  counterId: string;
  counterCode: string;
  counterName: string;
  branchName: string;
  branchCode: string;
  pairedAt: string;
  /** Windows printer this counter prints receipts on (chosen on this PC). */
  printerName: string | null;
}

/** A failure to talk to the main counter. `sent`: the request may have reached it. */
export class TransportError extends Error {
  constructor(
    message: string,
    readonly sent: boolean,
  ) {
    super(message);
  }
}

export function parseAddress(address: string): { host: string; port: number } {
  const m = /^(.*?)(?::(\d{1,5}))?$/.exec(address.trim())!;
  return { host: m[1]!, port: m[2] ? Number(m[2]) : DEFAULT_LAN_PORT };
}

function post(
  target: { host: string; port: number },
  identity: LanIdentity,
  path: string,
  body: unknown,
  pin: { certPem: string; fingerprint: string } | null,
  timeoutMs: number,
): Promise<{ response: CallResponse; serverFingerprint: string }> {
  return new Promise((resolve, reject) => {
    let sent = false;
    let settled = false;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      reject(new TransportError(message, sent));
    };
    const payload = Buffer.from(JSON.stringify(body));
    const req = request(
      {
        host: target.host,
        port: target.port,
        method: 'POST',
        path,
        key: identity.keyPem,
        cert: identity.certPem,
        minVersion: 'TLSv1.3',
        // Pinned: the main counter's own certificate is the only trusted "CA", and its exact
        // fingerprint must match. Before pairing there is no pin; the pairing proofs bind the
        // exchange to the certificate actually seen (lan/protocol.ts).
        ...(pin
          ? {
              ca: [pin.certPem],
              checkServerIdentity: (_host: string, cert: { raw: Buffer }) =>
                fingerprintOf(cert.raw) === pin.fingerprint
                  ? undefined
                  : new Error('The main counter’s certificate changed. Pair this counter again.'),
            }
          : { rejectUnauthorized: false }),
        headers: { 'content-type': 'application/json', 'content-length': payload.length },
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          try {
            const cert = (res.socket as TLSSocket).getPeerX509Certificate?.();
            resolve({
              response: JSON.parse(Buffer.concat(chunks).toString('utf8')) as CallResponse,
              serverFingerprint: cert ? fingerprintOf(cert.raw) : '',
            });
          } catch {
            reject(new TransportError('The main counter sent an unreadable answer.', true));
          }
        });
        res.on('error', () => fail('The connection to the main counter was interrupted.'));
      },
    );
    req.on('finish', () => (sent = true));
    req.on('timeout', () => {
      req.destroy();
      fail('The main counter did not answer in time.');
    });
    req.on('error', (e: NodeJS.ErrnoException) =>
      fail(
        e.code === 'ECONNREFUSED' ||
          e.code === 'EHOSTUNREACH' ||
          e.code === 'ETIMEDOUT' ||
          e.code === 'ENOTFOUND'
          ? 'The main counter cannot be reached. Check that it is switched on, Behtreen POS is open there, and both PCs are on the same network.'
          : e.message.includes('certificate changed')
            ? e.message
            : 'The connection to the main counter failed.',
      ),
    );
    req.end(payload);
  });
}

/**
 * Pairs this PC with a main counter using the one-time code shown there. Returns the config to
 * store; throws a plain-language Error on a wrong code or a machine in the middle.
 */
export async function pairWithMainCounter(
  address: string,
  code: string,
  identity: LanIdentity,
): Promise<Omit<ClientConfig, 'printerName'>> {
  const target = parseAddress(address);
  // First contact: learn the certificate the "main counter" presents, then prove the code bound
  // to it. An impostor's certificate makes the proofs fail on both sides.
  const probe = await post(target, identity, '/v1/pair', { proof: '' }, null, 15_000);
  const seenFp = probe.serverFingerprint;
  if (!seenFp) throw new Error('The main counter did not identify itself.');
  const key = await pairingKey(code, seenFp);
  const { response, serverFingerprint } = await post(
    target,
    identity,
    '/v1/pair',
    { proof: pairingProof(key, 'client', identity.fingerprint, seenFp) },
    null,
    15_000,
  );
  if (!response.ok) throw new Error(response.error.message);
  const data = response.data as {
    protocol: number;
    serverProof: string;
    serverCertPem: string;
    counterId: string;
    counterCode: string;
    counterName: string;
    branchName: string;
    branchCode: string;
  };
  if (
    serverFingerprint !== seenFp ||
    fingerprintOf(data.serverCertPem) !== seenFp ||
    !sameProof(data.serverProof, pairingProof(key, 'server', identity.fingerprint, seenFp))
  )
    throw new Error(
      'The PC that answered could not prove it is your main counter. Pairing was stopped. Check the address and ask a manager.',
    );
  if (data.protocol !== PROTOCOL_VERSION)
    throw new Error(
      'The main counter runs a different Behtreen POS version. Update both PCs to the same version.',
    );
  return {
    version: 1,
    address: target.host,
    port: target.port,
    serverCertPem: data.serverCertPem,
    serverFingerprint: seenFp,
    counterId: data.counterId,
    counterCode: data.counterCode,
    counterName: data.counterName,
    branchName: data.branchName,
    branchCode: data.branchCode,
    pairedAt: new Date().toISOString(),
  };
}

export class BranchClient {
  constructor(
    private readonly config: Pick<
      ClientConfig,
      'address' | 'port' | 'serverCertPem' | 'serverFingerprint'
    >,
    private readonly identity: LanIdentity,
    private readonly timeoutMs = 15_000,
  ) {}

  /** One call. Resolves with the engine's answer; rejects with TransportError on a network failure. */
  async call(
    method: string,
    input: unknown,
    session: string | null,
    requestId: string = randomUUID(),
  ): Promise<CallResponse> {
    const { response } = await post(
      { host: this.config.address, port: this.config.port },
      this.identity,
      '/v1/call',
      { method, requestId, session, input },
      { certPem: this.config.serverCertPem, fingerprint: this.config.serverFingerprint },
      this.timeoutMs,
    );
    return response;
  }
}
