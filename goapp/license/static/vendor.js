// Legacy setup links keep one-time secrets in the fragment. Never forward it in a request URL.
(() => {
  const setup = /^#\/setup\/([\w-]{43})$/.exec(location.hash);
  const token = document.querySelector('input[name=token]');
  if (setup && token) {
    token.value = setup[1];
    token.closest('details').open = true;
    history.replaceState(null, '', location.pathname);
    token.form.querySelector('input[name=password]').focus();
  }
  if (location.pathname === '/vendor/' && location.hash && !setup) {
    const path = location.hash.slice(1);
    let target = '';
    if (
      /^\/(overview|offline|company|customers|deployments|releases|staff|audit|transfers)$/.test(
        path,
      )
    )
      target = '/vendor' + path;
    if (/^\/customer\/cus_[\w-]{8,40}$/.test(path)) target = '/vendor/customers/' + path.slice(10);
    if (/^\/owner-support\/cus_[\w-]{8,40}$/.test(path))
      target = '/vendor/support?customerId=' + path.slice(15);
    if (target) {
      const entry = document.querySelector('#stage');
      if (entry?.dataset.session === 'full') location.replace(target);
      else if (entry)
        document.cookie =
          'pp_vendor_return=' +
          encodeURIComponent(target) +
          '; Path=/vendor/; Max-Age=900; Secure; SameSite=Strict';
    }
  }
  document.addEventListener('htmx:afterSwap', () => {
    const canvas = document.querySelector('canvas[data-totp]');
    if (!canvas || !canvas.dataset.totp) return;
    const uri = canvas.dataset.totp;
    delete canvas.dataset.totp;
    const script = document.createElement('script');
    script.src = '/vendor/static/qr.min.js';
    script.onload = () =>
      globalThis.PharmaQR.toCanvas(canvas, uri, { width: 228, margin: 4 }, (error) => {
        canvas.hidden = !!error;
      });
    document.head.append(script);
  });
  for (const id of ['logo', 'ad']) {
    const file = document.getElementById(id + '-file');
    if (file) {
      const preview = document.getElementById(id + '-preview');
      const data = file.form.elements[id === 'logo' ? 'logo' : 'artwork'];
      const message = document.getElementById(id + '-error');
      const save = file.form.querySelector('button[type=submit]');
      const update = (value) => {
        data.value = value;
        if (value) preview.src = value;
        else preview.removeAttribute('src');
        preview.hidden = !value;
      };
      file.addEventListener('change', () => {
        const selected = file.files[0];
        if (!selected) return;
        if (
          !/^image\/(png|jpeg|webp)$/.test(selected.type) ||
          (id === 'ad' && selected.type === 'image/webp') ||
          selected.size > 200000
        ) {
          message.textContent =
            id === 'ad'
              ? 'Use a PNG or JPEG up to 200 KB.'
              : 'Use a PNG, WebP or JPEG file up to 200 KB.';
          file.value = '';
          return;
        }
        message.textContent = '';
        const reader = new FileReader();
        save.disabled = true;
        reader.onload = () => {
          if (file.files[0] === selected) update(reader.result);
        };
        reader.onerror = () => {
          message.textContent = 'Could not read the image.';
        };
        reader.onloadend = () => {
          save.disabled = false;
        };
        reader.readAsDataURL(selected);
      });
      document.getElementById(id + '-remove').addEventListener('click', () => {
        file.value = '';
        update('');
      });
    }
  }
  function showError(event) {
    const xhr = event.detail.xhr;
    if (xhr?.status === 401 && location.pathname !== '/vendor/') {
      location.replace('/vendor/');
      return;
    }
    let text = 'The request failed. Check the record before retrying.';
    try {
      text = JSON.parse(xhr.responseText).message || text;
    } catch {
      /* Non-JSON proxy failures use the safe fallback above. */
    }
    let error = document.querySelector('#request-error');
    if (!error) {
      error = document.createElement('p');
      error.id = 'request-error';
      error.setAttribute('role', 'alert');
      error.tabIndex = -1;
      document.body.prepend(error);
    }
    error.textContent = text;
    error.focus();
  }
  for (const name of ['htmx:responseError', 'htmx:sendError', 'htmx:timeout'])
    document.addEventListener(name, showError);
  document.addEventListener('htmx:beforeRequest', () =>
    document.querySelector('#request-error')?.remove(),
  );
})();
for (const link of document.querySelectorAll('nav[aria-label="Vendor"] a')) {
  if (link.pathname === location.pathname) link.setAttribute('aria-current', 'page');
}

// Keep the server-rendered permission checks and all links intact on small screens.
const navigation = document.querySelector('nav[aria-label="Vendor"]');
if (navigation) {
  const icons = {
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    customers:
      'M3 21v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3 M6 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M17 4q6 3 0 6 M19 14q3 1 3 6',
    staff: 'M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2 M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
    transfers: 'M3 7h18l-5-5 M21 17H3l5 5',
    releases: 'M12 3v12m-5-5 5 5 5-5 M3 15v6h18v-6',
    deployments: 'M2 4h20v13H2z M12 17v4 M7 21h10',
    support: 'M3 14v-3a9 9 0 0 1 18 0v7q0 4-8 4 M3 12h4v6H3z M17 12h4v6h-4z',
    company: 'M4 21V3h16v18z M8 8h2m4 0h2m-8 4h2m4 0h2 M10 21v-5h4v5',
    offline: 'M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6',
    audit: 'M4 3h16v18H4z M8 8h8 M8 12h8 M8 16h5',
  };
  for (const link of navigation.querySelectorAll('a')) {
    const d = icons[link.pathname.split('/').pop()];
    if (!d) continue;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    link.prepend(svg);
  }
  const menu = document.createElement('details');
  menu.className = 'menu';
  const summary = document.createElement('summary');
  const current = navigation.querySelector('[aria-current]');
  summary.textContent = current ? 'Menu · ' + current.textContent : 'Menu';
  menu.append(summary);
  const narrow = matchMedia('(max-width: 48rem)');
  function adaptNavigation() {
    if (narrow.matches) {
      navigation.before(menu);
      menu.append(navigation);
    } else if (menu.isConnected) {
      menu.replaceWith(navigation);
    }
  }
  adaptNavigation();
  narrow.addEventListener('change', adaptNavigation);
}
