import { readFileSync } from 'node:fs';
import type { UpdateConfig } from './update-service';
import { PRODUCTION_RELEASE_KEYS } from './update-service';
import { LICENSE_SERVER_URL, PRODUCTION_TRUSTED_KEYS } from '../licensing/policy';

// Public build inputs only. An unsigned build has no pins and never polls the server.
export const PRODUCTION_PUBLISHER_THUMBPRINTS: string[] = [];
export const CUSTOMER_CHANNEL: 'stable' | 'pilot' = 'stable';

export function productionConfig(
  updatesDir: string,
  feedUrl: string,
  keys: Record<string, string>,
  thumbprints: string[],
): UpdateConfig | null {
  let origin: string;
  try {
    const url = new URL(feedUrl);
    if (url.protocol !== 'https:' || url.origin !== feedUrl.replace(/\/$/, '')) return null;
    origin = url.origin;
  } catch {
    return null;
  }
  if (!thumbprints.length || thumbprints.some((t) => !/^[0-9a-f]{40}$/i.test(t))) return null;
  if (!Object.keys(keys).length) return null;
  for (const [id, key] of Object.entries(keys)) {
    if (
      !/^rel_prod_[A-Za-z0-9_-]{1,55}$/.test(id) ||
      !/^[A-Za-z0-9_-]{43}$/.test(key) ||
      Buffer.from(key, 'base64url').toString('base64url') !== key ||
      id in PRODUCTION_TRUSTED_KEYS ||
      Object.values(PRODUCTION_TRUSTED_KEYS).includes(key)
    )
      return null;
  }
  return {
    mode: 'production',
    packaged: true,
    feedUrl: origin,
    trustedReleaseKeys: keys,
    updatesDir,
    publisher: { requireTrustedRoot: true, thumbprints: thumbprints.map((t) => t.toUpperCase()) },
  };
}

/**
 * Update trust for this build. Customer builds: DISABLED (no production release key exists yet,
 * so there is nothing to trust; see docs/CODE_SIGNING_PLAN.md).
 *
 * Development trust is isolated and opt-in on one machine:
 *   PHARMAPRO_UPDATE_TRUST=development
 *   PHARMAPRO_UPDATE_TRUST_FILE=<path to dev-update-trust.json>   (PUBLIC data only)
 * The trust file holds the development feed URL, development release PUBLIC keys and the
 * development certificate thumbprint(s). It never contains a private key. Its kids must start
 * with `rel_dev_` so a development key can never be mistaken for (or reused as) a production
 * one, and development trust never requires a Windows-trusted root (self-signed).
 */
interface DevTrust {
  feedUrl: string;
  releaseKeys: Record<string, string>;
  publisherThumbprints: string[];
}

/** Strict validation of the development trust file (public data only). */
export function parseDevTrust(v: unknown): DevTrust | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys !== 'feedUrl,publisherThumbprints,releaseKeys') return null;
  const feed = o['feedUrl'];
  if (
    typeof feed !== 'string' ||
    !(feed.startsWith('https://') || /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(feed))
  )
    return null;
  const rk = o['releaseKeys'];
  if (!rk || typeof rk !== 'object' || Array.isArray(rk)) return null;
  const entries = Object.entries(rk as Record<string, unknown>);
  if (entries.length === 0) return null;
  for (const [kid, pub] of entries)
    if (
      !/^rel_dev_[A-Za-z0-9_]{1,40}$/.test(kid) ||
      typeof pub !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(pub)
    )
      return null;
  const th = o['publisherThumbprints'];
  if (
    !Array.isArray(th) ||
    th.length === 0 ||
    !th.every((t) => typeof t === 'string' && /^[0-9A-Fa-f]{40}$/.test(t))
  )
    return null;
  return {
    feedUrl: feed,
    releaseKeys: rk as Record<string, string>,
    publisherThumbprints: th as string[],
  };
}

export function loadUpdateConfig(
  env: Record<string, string | undefined>,
  updatesDir: string,
  read: (f: string) => string = (f) => readFileSync(f, 'utf8'),
  isPackaged = true,
): { config: UpdateConfig; warning: string | null } {
  const disabled: UpdateConfig = {
    mode: 'disabled',
    packaged: isPackaged,
    feedUrl: null,
    trustedReleaseKeys: PRODUCTION_RELEASE_KEYS,
    publisher: null,
    updatesDir,
  };
  if (isPackaged) {
    const pinned =
      process.platform === 'win32' && process.arch === 'x64'
        ? productionConfig(
            updatesDir,
            LICENSE_SERVER_URL,
            PRODUCTION_RELEASE_KEYS,
            PRODUCTION_PUBLISHER_THUMBPRINTS,
          )
        : null;
    return { config: pinned ?? disabled, warning: null };
  }
  if (env['PHARMAPRO_UPDATE_TRUST'] !== 'development') return { config: disabled, warning: null };
  const file = env['PHARMAPRO_UPDATE_TRUST_FILE'];
  if (!file)
    return {
      config: disabled,
      warning: 'Development update trust requested without a trust file.',
    };
  let parsed: DevTrust | null;
  try {
    parsed = parseDevTrust(JSON.parse(read(file)));
  } catch {
    return { config: disabled, warning: 'The development update trust file cannot be read.' };
  }
  if (!parsed)
    return {
      config: disabled,
      warning: 'The development update trust file is invalid; updates stay disabled.',
    };
  return {
    config: {
      mode: 'development',
      packaged: false,
      feedUrl: parsed.feedUrl.replace(/\/+$/, ''),
      trustedReleaseKeys: parsed.releaseKeys,
      publisher: {
        thumbprints: parsed.publisherThumbprints.map((t) => t.toUpperCase()),
        requireTrustedRoot: false,
      },
      updatesDir,
    },
    warning: 'DEVELOPMENT update trust is active on this computer. Not for customer use.',
  };
}
