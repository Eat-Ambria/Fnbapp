// Ambria FnB — "Install app" entry point (see src/lib/pwaInstall.js).
//
// useInstallApp(T2) → { visible, onInstall, sheetNode }
//   visible   — show the "Install app" button/menu item at all
//   onInstall — Android/desktop Chrome: opens the browser's install dialog;
//               iPhone/iPad: opens the Add-to-Home-Screen steps below
//   sheetNode — render once, anywhere (KModal portals itself to <body>);
//               kept out of any dropdown so closing the menu can't unmount it
import { useState, useSyncExternalStore } from "react";
import { K } from '../utils/theme.js';
import { Icon, KModal } from './KitchenUI.jsx';
import { currentPwaInstallMode, subscribePwaInstall, promptPwaInstall } from '../lib/pwaInstall.js';

function useInstallApp(T2) {
  const mode = useSyncExternalStore(subscribePwaInstall, currentPwaInstallMode, () => 'none');
  const [stepsOpen, setStepsOpen] = useState(false);

  const visible = mode === 'prompt' || mode === 'ios';
  const onInstall = () => {
    if (mode === 'prompt') { promptPwaInstall(); return; }
    if (mode === 'ios') setStepsOpen(true);
  };

  const step = (n, text, icon) => (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 0", borderTop: n > 1 ? `1px solid ${K.lineSoft}` : "none" }}>
      <span style={{ width: 26, height: 26, borderRadius: 999, flexShrink: 0, background: K.brandBg, color: K.brand,
        border: `1px solid ${K.brandBorder}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700 }}>{n}</span>
      <span style={{ flex: 1, minWidth: 0, paddingTop: 3, whiteSpace: "normal" }}>
        {text}
        {icon && <Icon name={icon} size={16} strokeWidth={1.9} color={K.brand}
          style={{ display: "inline-block", verticalAlign: "-3px", marginLeft: 6 }} />}
      </span>
    </div>
  );

  const sheetNode = (
    <KModal open={stepsOpen} onClose={() => setStepsOpen(false)}
      toneName="brand" icon="download" width={440}
      title={T2("Install app")}
      subhead={<span style={{ fontSize: 13, color: K.hdrMeta }}>{T2("Open Ambria FnB straight from your home screen")}</span>}
      body={<div>
        {step(1, T2("Tap the Share button in Safari"), "share")}
        {step(2, T2("Scroll down and tap \u201cAdd to Home Screen\u201d"))}
        {step(3, T2("Tap \u201cAdd\u201d \u2014 the Ambria FnB icon appears on your home screen"))}
      </div>}
      confirmLabel={T2("Got it")}
      cancelLabel={T2("Close")} />
  );

  return { visible, onInstall, sheetNode };
}

export { useInstallApp };
