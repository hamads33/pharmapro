export function server(input: string) {
  const value = input.trim().toLowerCase();
  const match = /^https:\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(?:\/vendor)?\/?$/.exec(value);
  if (
    !match ||
    !match[1] ||
    !match[1].includes('.') ||
    match[1].length > 253 ||
    match[1]
      .split('.')
      .some((label) => !/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(label)) ||
    Number(match[2]) > 65535
  )
    return null;
  return 'https://' + match[1] + (match[2] && match[2] !== '443' ? ':' + match[2] : '');
}
export function allowed(base: string, url: string) {
  const path = url.split(/[?#]/)[0] || '';
  return (
    server(base) === base &&
    path.startsWith(base + '/vendor/') &&
    !/[\s\\%]|\/\.{1,2}(\/|$)/.test(path)
  );
}
export const areas = [
  ['customers', 'Clients & licences', 'Manage pharmacies and linked devices', 'users'],
  ['transfers', 'Device transfers', 'Review replacement requests', 'smartphone'],
  ['customers', 'Client support', 'Choose a client to review access', 'life-buoy'],
  ['overview', 'Overview', 'Check service activity', 'activity'],
  ['deployments', 'Deployments', 'Review installations', 'server'],
  ['audit', 'Audit log', 'Trace staff actions', 'list'],
  ['releases', 'Software updates', 'Verify releases and manage staged rollouts', 'download-cloud'],
  ['company', 'Company & sign-in ads', 'Manage branding and sign-in advertising', 'image'],
] as const;
