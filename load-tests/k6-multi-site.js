import http from 'k6/http';
import { sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';

const cfg = JSON.parse(open(__ENV.TARGETS || './targets.example.json'));
const run = __ENV.EXECUTE === 'YES';
const shares = { wordpress: 0.3, node: 0.25, next: 0.2, php: 0.15, static: 0.1 };
const validNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
if (!['isolated-staging', 'production'].includes(cfg.environment))
  throw Error('Invalid environment');
if (!Number.isInteger(cfg.totalUsers) || cfg.totalUsers < 1 || cfg.totalUsers > 600)
  throw Error('Invalid VUs');
if (!validNumber(cfg.globalRps) || !validNumber(cfg.durationScale) || cfg.durationScale > 2)
  throw Error('Invalid bounds');
if (
  cfg.environment === 'production' &&
  (cfg.totalUsers > 2 || cfg.globalRps > 0.2 || cfg.durationScale !== 1)
)
  throw Error('Production cap: 2 VUs / 0.2 RPS; no automatic ramp');
if (!Array.isArray(cfg.sites) || !cfg.sites.length) throw Error('No sites');
const ids = new Set();
const origins = new Set();
for (const site of cfg.sites) {
  if (!/^[a-z0-9-]+$/.test(site.id) || ids.has(site.id)) throw Error('Invalid/duplicate site ID');
  ids.add(site.id);
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?$/.test(site.origin) || origins.has(site.origin))
    throw Error('Unique HTTPS origins required');
  origins.add(site.origin);
  if (
    !(site.category in shares) ||
    !validNumber(site.weight) ||
    !validNumber(site.rps) ||
    site.rps > cfg.globalRps
  )
    throw Error('Invalid site limits');
  if (!Array.isArray(site.endpoints) || !site.endpoints.length) throw Error('No endpoints');
  for (const endpoint of site.endpoints) {
    if (
      !/^\/[A-Za-z0-9/_.,~-]*$/.test(endpoint.path) ||
      endpoint.path.includes('..') ||
      !validNumber(endpoint.weight)
    )
      throw Error('Exact query-free path required');
    if (run && endpoint.safeReadOnlyVerified !== true) throw Error('Endpoint review missing');
  }
  if (run && (!site.authorized || !site.authorizationReference || site.origin.endsWith('.invalid')))
    throw Error('Target authorization missing');
}
if (run && (!cfg.authorizationReference || __ENV.CONFIRM !== `RUN-${cfg.environment}`))
  throw Error('Explicit run confirmation required');
if (
  run &&
  cfg.environment === 'isolated-staging' &&
  (!cfg.isolatedEquivalentEnvironmentVerified || !cfg.productionIsolationVerified)
)
  throw Error('Equivalent isolated staging not verified');
const permit = __ENV.PERMIT_URL || '';
if (run && !/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(permit))
  throw Error('Local independent permit broker required');
const categories = Object.keys(shares).filter((c) => cfg.sites.some((s) => s.category === c));
const totalShare = categories.reduce((n, c) => n + shares[c], 0);
const allocation = {};
let assigned = 0;
categories.forEach((c, i) => {
  allocation[c] =
    i === categories.length - 1
      ? cfg.totalUsers - assigned
      : Math.floor((cfg.totalUsers * shares[c]) / totalShare);
  assigned += allocation[c];
});
const scenarios = {};
for (const category of categories) {
  const users = allocation[category];
  if (!users) continue;
  scenarios[category] = !run
    ? { executor: 'shared-iterations', vus: 1, iterations: 1, exec: 'browse' }
    : cfg.environment === 'production'
      ? {
          executor: 'constant-vus',
          vus: users,
          duration: '120s',
          gracefulStop: '0s',
          exec: 'browse',
        }
      : {
          executor: 'ramping-vus',
          startVUs: 0,
          gracefulRampDown: '0s',
          gracefulStop: '0s',
          exec: 'browse',
          stages: [
            [180, 50],
            [180, 150],
            [180, 300],
            [180, 500],
            [300, 600],
            [180, 0],
          ].map(([seconds, peak]) => ({
            duration: `${seconds * cfg.durationScale}s`,
            target: Math.round((users * peak) / 600),
          })),
        };
}
export const options = {
  scenarios,
  maxRedirects: 0,
  discardResponseBodies: true,
  batch: 1,
  batchPerHost: 1,
  summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '10s' }],
  },
};
const requests = new Counter('site_requests');
const denied = new Counter('rate_permits_denied');
const latency = new Trend('site_latency', true);
const errors = new Rate('site_errors');
const cached = new Counter('cache_observations');
function weighted(items) {
  let x = Math.random() * items.reduce((n, s) => n + s.weight, 0);
  for (const s of items) {
    x -= s.weight;
    if (x <= 0) return s;
  }
  return items[items.length - 1];
}
export function browse() {
  if (!run) return; // default: validation only, zero HTTP including broker
  sleep(3 + Math.random() * 12);
  const site = weighted(cfg.sites.filter((s) => s.category === exec.scenario.name));
  const endpoint = weighted(site.endpoints);
  const lease = http.post(`${permit}/permit`, JSON.stringify({ site: site.id }), {
    headers: { 'Content-Type': 'application/json' },
    timeout: '500ms',
    redirects: 0,
    responseType: 'text',
    tags: { name: 'local-permit', scope: 'control' },
  });
  if (lease.status === 429) {
    denied.add(1, { site: site.id });
    return;
  }
  if (lease.status !== 200) exec.test.abort('Independent watchdog/permit unavailable');
  const tags = {
    site: site.id,
    category: site.category,
    endpoint: endpoint.path,
    scope: 'target',
    name: site.id + endpoint.path,
  };
  const response = http.get(site.origin + endpoint.path, {
    timeout: '3s',
    redirects: 0,
    tags,
    headers: { 'User-Agent': 'Authorized-staging-capacity-test' },
  });
  requests.add(1, tags);
  latency.add(response.timings.duration, tags);
  errors.add(response.status < 200 || response.status >= 400, tags);
  const cache =
    response.headers['Cf-Cache-Status'] ||
    response.headers['X-Cache'] ||
    (response.headers.Age ? 'age-present' : 'unknown');
  cached.add(1, { site: site.id, cache });
  console.log(
    JSON.stringify({
      site: site.id,
      endpoint: endpoint.path,
      status: response.status,
      duration_ms: response.timings.duration,
      error_code: response.error_code || 0,
      cache,
      at: Date.now(),
    }),
  );
  if (
    response.status === 0 ||
    response.status >= 500 ||
    response.status === 429 ||
    response.timings.duration > 2000
  )
    exec.test.abort('Target conservative safety stop');
}
export default browse;
