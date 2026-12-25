import { describe, it, expect, vi } from 'vitest';
import { OwnerApi, normaliseServer } from './api';
describe('owner API safeguards', () => {
  it('rejects ambiguous destinations and public cleartext servers', () => {
    for (const input of [
      'https://shop.example@other.example',
      'ftp://shop.example',
      'http://shop.example',
      'shop.example?x',
      'shop.example/other',
      'http://192.168.1.5.example.org',
    ])
      expect(() => normaliseServer(input)).toThrow();
    expect(normaliseServer('http://127.0.0.1:46517')).toBe('http://127.0.0.1:46517');
  });
  it('expires sessions even when a gateway sends a non-JSON 401', async () => {
    const api = new OwnerApi(
      'https://shop.example',
      async () => new Response('Unauthorized', { status: 401 }),
    );
    api.onExpired = vi.fn();
    await expect(api.me()).resolves.toBeNull();
    expect(api.onExpired).toHaveBeenCalledOnce();
  });
  it('times out when only headers arrive', async () => {
    const api = new OwnerApi(
      'https://shop.example',
      async (_, init) =>
        ({
          status: 200,
          text: () =>
            new Promise<string>((_, reject) =>
              init!.signal!.addEventListener('abort', () => reject(Error('timeout'))),
            ),
        }) as Response,
      15,
    );
    await expect(api.me()).rejects.toThrow('Cannot reach');
  });
});
