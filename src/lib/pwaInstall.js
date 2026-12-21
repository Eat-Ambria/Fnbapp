// Ambria FnB — "Install app" support for the PWA.
//
// The app has been an installable PWA for a long time (vite.config.js's
// VitePWA manifest + src/sw.js), but nothing inside the app ever said so:
// staff only got Chrome's own occasional mini-infobar, and iPhone users got
// nothing at all (iOS Safari has no install prompt — only Share → "Add to
// Home Screen"). This module only feeds an "Install app" entry point; it does
// NOT touch the service worker, caching, or the manifest.
//
// Imported from main.jsx before React mounts: Chrome fires
// `beforeinstallprompt` once, early, and a listener registered later (inside
// a component's effect) can miss it.
//
// preventDefault() is deliberately NOT called on the event. Calling it would
// suppress Chrome's own mini-infobar; leaving it alone keeps that existing
// behaviour and the saved event can still be prompt()-ed from our button.

let deferredPrompt = null;
let justInstalled = false;
const listeners = new Set();

function emit() {
  listeners.forEach(function (fn) { try { fn(); } catch { /* a listener must never break the others */ } });
}

// Pure — unit-tested. Which install entry point (if any) to show.
//   'installed' — already running as the installed app (or just installed)
//   'prompt'    — Chromium handed us an install prompt we can trigger
//   'ios'       — iPhone/iPad in a browser tab: show the Add-to-Home-Screen steps
//   'none'      — nothing we can offer (already installed but opened in a tab,
//                 Firefox desktop, …) — the button stays hidden
function pwaInstallMode({ standalone, installed, hasPrompt, ios }) {
  if (standalone || installed) return 'installed';
  if (hasPrompt) return 'prompt';
  if (ios) return 'ios';
  return 'none';
}

// Pure — unit-tested. Same test as helpers.js's isIOSPrintBlocked: iPadOS
// reports itself as "MacIntel", so a touch-capable Mac is an iPad.
function isIOSUserAgent(ua, platform, maxTouchPoints) {
  return /iPad|iPhone|iPod/.test(ua || '') || (platform === 'MacIntel' && (maxTouchPoints || 0) > 1);
}

function isStandaloneDisplay() {
  if (typeof navigator !== 'undefined' && navigator.standalone === true) return true;
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
}

function currentPwaInstallMode() {
  return pwaInstallMode({
    standalone: isStandaloneDisplay(),
    installed: justInstalled,
    hasPrompt: !!deferredPrompt,
    ios: typeof navigator !== 'undefined' && isIOSUserAgent(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
  });
}

function subscribePwaInstall(fn) {
  listeners.add(fn);
  var mq = (typeof window !== 'undefined' && window.matchMedia) ? window.matchMedia('(display-mode: standalone)') : null;
  if (mq && mq.addEventListener) mq.addEventListener('change', fn);
  return function () {
    listeners.delete(fn);
    if (mq && mq.removeEventListener) mq.removeEventListener('change', fn);
  };
}

// Shows the browser's own install dialog. The saved event can only be used
// once, so it is cleared either way; Chrome fires a fresh one on a later
// visit if the user dismissed this one.
async function promptPwaInstall() {
  var e = deferredPrompt;
  if (!e) return 'unavailable';
  deferredPrompt = null;
  emit();
  try {
    await e.prompt();
    var choice = await e.userChoice;
    return (choice && choice.outcome) || 'dismissed';
  } catch {
    return 'error';
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', function (e) { deferredPrompt = e; emit(); });
  window.addEventListener('appinstalled', function () { deferredPrompt = null; justInstalled = true; emit(); });
}

export { pwaInstallMode, isIOSUserAgent, currentPwaInstallMode, subscribePwaInstall, promptPwaInstall };
