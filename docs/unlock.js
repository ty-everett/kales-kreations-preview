const form = document.querySelector('#unlock');
const password = document.querySelector('#password');
const status = document.querySelector('#unlock-status');
const error = document.querySelector('#unlock-error');
const submit = form.querySelector('button');
const text = new TextDecoder();

async function loadBundle() {
  const response = await fetch('./preview.bin', { cache: 'no-store' });
  if (!response.ok) throw new Error('Preview download failed');
  const bundle = new Uint8Array(await response.arrayBuffer());
  if (bundle.length < 49 || text.decode(bundle.subarray(0, 4)) !== 'KKP1') {
    throw new Error('Unexpected preview format');
  }
  return bundle;
}

async function decryptBundle(bundle, phrase) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(phrase), 'PBKDF2', false, ['deriveKey'],
  );
  const aesKey = await crypto.subtle.deriveKey({
    name: 'PBKDF2', salt: bundle.subarray(4, 20), iterations: 600000, hash: 'SHA-256',
  }, keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bundle.subarray(20, 32),
  }, aesKey, bundle.subarray(32));
  return JSON.parse(text.decode(plaintext));
}

async function showGallery(bundle) {
  const assets = new Map(Object.entries(bundle.assets).map(([name, asset]) => [
    name, URL.createObjectURL(new Blob([Uint8Array.from(atob(asset.data), ch => ch.charCodeAt(0))], {type: asset.type})),
  ]));
  const template = document.createElement('template');
  template.innerHTML = bundle.body;
  for (const item of template.content.querySelectorAll('img[src], a[data-artwork][href]')) {
    const attribute = item.localName === 'img' ? 'src' : 'href';
    item.setAttribute(attribute, assets.get(item.getAttribute(attribute)));
  }
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  const style = bundle.css.replace(/url\(['"]?(\/assets\/[^)'"]+)['"]?\)/g,
    (_, name) => `url("${assets.get(name)}")`);
  stylesheet.href = URL.createObjectURL(new Blob([style], {type: 'text/css'}));
  await new Promise((resolve, reject) => {
    stylesheet.addEventListener('load', resolve, {once: true});
    stylesheet.addEventListener('error', reject, {once: true});
    document.head.append(stylesheet);
  });
  document.querySelector('link[href="./gate.css"]').remove();
  document.title = bundle.title;
  document.body.replaceChildren(template.content);
  const galleryScript = URL.createObjectURL(new Blob([bundle.js], {type: 'text/javascript'}));
  await import(galleryScript);
  URL.revokeObjectURL(galleryScript);
  const destination = document.getElementById(location.hash.slice(1));
  (destination ?? document.querySelector('main')).focus({preventScroll: true});
  if (destination) destination.scrollIntoView();
  else window.scrollTo(0, 0);
}

let encrypted;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submit.disabled = true;
  status.textContent = 'Opening the preview…';
  error.textContent = '';
  password.removeAttribute('aria-invalid');
  let gallery;
  try {
    encrypted ??= await loadBundle();
    gallery = await decryptBundle(encrypted, password.value);
  } catch (problem) {
    status.textContent = '';
    submit.disabled = false;
    if (problem.name === 'OperationError') {
      error.textContent = 'That password didn’t work. Try again.';
      password.setAttribute('aria-invalid', 'true');
      password.select();
    } else {
      error.textContent = 'The preview couldn’t open. Check your connection or try a current browser.';
    }
    password.focus();
    return;
  }
  password.value = '';
  try {
    await showGallery(gallery);
  } catch {
    if (form.isConnected) {
      status.textContent = '';
      error.textContent = 'The gallery couldn’t open. Please reload and try again.';
      submit.disabled = false;
      password.focus();
    } else {
      document.querySelector('main').insertAdjacentText('afterbegin', 'Some gallery controls couldn’t load. You can still open individual images.');
    }
  }
});
