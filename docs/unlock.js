const form = document.querySelector('#unlock');
const password = document.querySelector('#password');
const remember = document.querySelector('#remember');
const status = document.querySelector('#unlock-status');
const error = document.querySelector('#unlock-error');
const submit = form.querySelector('button');
const gateStylesheet = document.querySelector('link[rel="stylesheet"]');
const text = new TextDecoder();
let encrypted;
let savedOnDevice = false;

async function deviceAccess(mode, operate) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('kales-kreations-preview', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('access');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('access', mode);
      const request = operate(transaction.objectStore('access'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function forgetDevice() {
  await deviceAccess('readwrite', store => store.delete('gallery'));
  savedOnDevice = false;
}

async function loadBundle() {
  const response = await fetch('./preview.bin', { cache: 'no-store' });
  if (!response.ok) throw new Error('Preview download failed');
  const bundle = new Uint8Array(await response.arrayBuffer());
  if (bundle.length < 49 || text.decode(bundle.subarray(0, 4)) !== 'KKP1') {
    throw new Error('Unexpected preview format');
  }
  return bundle;
}

async function deriveKey(salt, phrase) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(phrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey({
    name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256',
  }, keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

async function decryptBundle(bundle, aesKey) {
  const plaintext = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bundle.subarray(20, 32),
  }, aesKey, bundle.subarray(32));
  return JSON.parse(text.decode(plaintext));
}

function announce(container, message) {
  let notice = container.querySelector('.preview-notice');
  if (!notice) {
    notice = document.createElement('p');
    notice.className = 'preview-notice';
    notice.setAttribute('role', 'status');
    container.prepend(notice);
  }
  notice.textContent = message;
}

async function showGallery(bundle, notice = '') {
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
  gateStylesheet.remove();
  document.title = bundle.title;
  document.body.replaceChildren(template.content);
  const main = document.querySelector('main');
  if (notice) announce(main, notice);
  const lock = document.querySelector('#lock-preview');
  lock.hidden = false;
  lock.addEventListener('click', async () => {
    lock.disabled = true;
    try {
      await forgetDevice();
    } catch {
      if (savedOnDevice) {
        announce(lock.closest('footer'), 'Saved access couldn’t be cleared. Try Lock preview again.');
        lock.disabled = false;
        return;
      }
    }
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  });
  const galleryScript = URL.createObjectURL(new Blob([bundle.js], {type: 'text/javascript'}));
  await import(galleryScript);
  URL.revokeObjectURL(galleryScript);
  const destination = document.getElementById(location.hash.slice(1));
  (destination ?? main).focus({preventScroll: true});
  if (destination) destination.scrollIntoView();
  else window.scrollTo(0, 0);
}

async function reveal(gallery, notice) {
  try {
    await showGallery(gallery, notice);
  } catch {
    if (form.isConnected) {
      error.textContent = 'The gallery couldn’t open. Please try again.';
      password.focus();
    } else {
      announce(document.querySelector('main'), 'Some gallery controls couldn’t load. You can still open individual images.');
    }
  }
}

async function restoreAccess() {
  submit.disabled = true;
  try {
    const saved = await deviceAccess('readonly', store => store.get('gallery')).catch(() => null);
    if (!saved) return;
    savedOnDevice = true;
    status.textContent = 'Opening the preview…';
    encrypted = await loadBundle();
    const salt = encrypted.subarray(4, 20);
    if (!salt.every((byte, i) => byte === saved.salt?.[i])) {
      await forgetDevice();
      return;
    }
    await reveal(await decryptBundle(encrypted, saved.key));
  } catch (problem) {
    if (problem.name === 'OperationError') {
      await forgetDevice().catch(() => {});
    } else {
      error.textContent = 'Saved access couldn’t open the preview. Try reloading or enter the password.';
    }
  } finally {
    status.textContent = '';
    submit.disabled = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  status.textContent = 'Opening the preview…';
  error.textContent = '';
  password.removeAttribute('aria-invalid');
  let gallery;
  let key;
  let salt;
  try {
    encrypted ??= await loadBundle();
    salt = encrypted.slice(4, 20);
    key = await deriveKey(salt, password.value);
    gallery = await decryptBundle(encrypted, key);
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
  let notice = '';
  try {
    if (remember?.checked) {
      await deviceAccess('readwrite', store => store.put({ salt, key }, 'gallery'));
      savedOnDevice = true;
    } else if (savedOnDevice) {
      await forgetDevice();
    }
  } catch {
    notice = savedOnDevice
      ? 'This browser couldn’t clear saved access. You can try again with Lock preview.'
      : 'This browser couldn’t save access. You can still view the gallery.';
  }
  await reveal(gallery, notice);
  if (!form.isConnected) password.value = '';
  status.textContent = '';
  submit.disabled = false;
});

restoreAccess();
