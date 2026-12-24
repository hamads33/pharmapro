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
  const file = document.querySelector('#logo-file');
  if (file) {
    const preview = document.querySelector('#logo-preview');
    const data = file.form.elements.logo;
    const message = document.querySelector('#logo-error');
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
      if (!/^image\/(png|jpeg|webp)$/.test(selected.type) || selected.size > 200000) {
        message.textContent = 'Use a PNG, WebP or JPEG file up to 200 KB.';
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
    document.querySelector('#logo-remove').addEventListener('click', () => {
      file.value = '';
      update('');
    });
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
