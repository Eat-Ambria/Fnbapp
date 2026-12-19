// Ambria FnB — client-side PDF export, for iOS Home Screen installs where
// window.print() silently does nothing (see isIOSPrintBlocked in helpers.js).
// Renders already print-laid-out DOM nodes to a PDF via html2canvas+jsPDF,
// then hands the file to the user, since there's no reliable JS way to make
// window.print() itself work in that mode.
//
// Delivery is a fallback chain, not a single call, because of how this one
// WebKit limitation actually plays out across delivery mechanisms once a
// page is installed to the Home Screen (confirmed against WebKit bug
// reports before writing this): the Web Share API's file-sharing is a
// separate, OS-level code path from WebKit's download handling and isn't
// reported broken; a data: URI download still works there; a blob: URL +
// <a download> is the one reported broken in standalone mode specifically
// (works fine in a normal Safari tab, silently fails once installed) — so
// that's used only as a last resort for any other browser.
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { isIOSPrintBlocked } from './helpers.js';

var PAGE_MM = {
  a4: { portrait: [210, 297], landscape: [297, 210] },
};

// The browser's print engine maps CSS px to physical paper 1:1 at 96 CSS px
// per inch (this is what every one of this app's own @page-based page-
// budget comments — e.g. DayDishSheetPrint.jsx's "A4 (297mm) minus 2x10mm
// margin = ~1047px usable height" — already assumes). A FIRST version of
// this file instead derived px-per-mm from the captured canvas's own width
// divided by the full page width, which silently re-scaled the content to
// fill the page — decoupling the PDF's per-page pixel budget from the exact
// 96dpi budget the source view's own JS pagination was computed against,
// so a chunk already sized to fit one real printed page could overflow the
// PDF page and get hard-sliced mid-row (the bug this comment replaced).
// Fixed by using this SAME fixed conversion everywhere instead, and by
// forcing html2canvas's own layout width (windowWidth) to the exact
// printable width in CSS px, so a view's grid/column layout renders
// identically to a real print regardless of the phone's actual screen
// width when this capture happens.
var CSS_PX_PER_MM = 96 / 25.4;

function mmToPx(mm) { return Math.round(mm * CSS_PX_PER_MM); }

function nodeToCanvas(node, windowWidthPx) {
  return html2canvas(node, { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: windowWidthPx });
}

// Splits one tall canvas into same-width slices at most maxPxHeight tall —
// for a single "page" node whose real content runs taller than one physical
// page (e.g. the Manpower Plan's one growing table on a busy day, or Day
// Sheet's own per-chunk budget occasionally running a little long). Slices
// at a fixed pixel height rather than at a row boundary, so a row can in
// rare cases print split across two PDF pages — an acceptable trade for
// staying generic across very different print layouts, rather than
// reimplementing each view's own pagination a second time just for PDF
// export. Should now trigger far less often than before this file's own
// px-per-mm fix, since a chunk's real height finally matches the budget it
// was computed against.
function sliceCanvas(canvas, maxPxHeight) {
  if (canvas.height <= maxPxHeight) return [canvas];
  var slices = [];
  var y = 0;
  while (y < canvas.height) {
    var h = Math.min(maxPxHeight, canvas.height - y);
    var c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = h;
    c.getContext('2d').drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    slices.push(c);
    y += h;
  }
  return slices;
}

// pageItems: either a bare DOM element (ALREADY laid out as one physical
// page's worth of content — e.g. Day Sheet's own per-chunk divs — or a
// single element whose content may run longer than one page, sliced
// automatically unless `fitToOnePage` says otherwise), or
// {node, orientation} to give THAT one page its own orientation, different
// from defaultOrientation — e.g. Day Sheet's own appended landscape
// Manpower Summary page(s) mixed in after its portrait ones (see
// DayDishSheetPrint.jsx). jsPDF's own addPage(format, orientation) already
// supports a per-page orientation; this just threads a per-item one through
// instead of assuming the same orientation for the whole document.
async function buildPdf(pageItems, defaultOrientation, pageSize, marginMm, fitToOnePage) {
  var doc = null;
  var first = true;
  for (var i = 0; i < pageItems.length; i++) {
    var item = pageItems[i];
    var node = (item && item.node) ? item.node : item;
    var orientation = (item && item.orientation) || defaultOrientation;
    var dims = PAGE_MM[pageSize][orientation];
    var pageWmm = dims[0], pageHmm = dims[1];
    var printableWmm = pageWmm - 2 * marginMm;
    var printableHmm = pageHmm - 2 * marginMm;
    var windowWidthPx = mmToPx(printableWmm);
    if (!doc) {
      // The FIRST page's own orientation sets the document's initial one —
      // every later page (including a later page back in this SAME
      // orientation) goes through addPage below instead.
      doc = new jsPDF({ orientation: orientation, unit: 'mm', format: pageSize });
    }
    var canvas = await nodeToCanvas(node, windowWidthPx);
    // scale:2 above, so 2 canvas px == 1 CSS px == 1/CSS_PX_PER_MM mm.
    var mmPerPx = 1 / (CSS_PX_PER_MM * 2);
    var maxPagePxHeight = Math.floor(printableHmm / mmPerPx);
    if (fitToOnePage && canvas.height > maxPagePxHeight) {
      // For a report that's meant to be one at-a-glance sheet (unlike Day
      // Sheet's own per-chunk pagination, which can legitimately span
      // several real pages), slicing mid-row onto a second page — just to
      // carry over one footer row — is worse than shrinking the whole page
      // slightly to keep it in one piece. Scales both dimensions by the
      // same factor (never stretches) and centers the result horizontally.
      if (!first) doc.addPage(pageSize, orientation);
      first = false;
      var shrink = maxPagePxHeight / canvas.height;
      var wMm = canvas.width * mmPerPx * shrink;
      var hMm = canvas.height * mmPerPx * shrink;
      var xMm = marginMm + (printableWmm - wMm) / 2;
      var imgData = canvas.toDataURL('image/jpeg', 0.92);
      doc.addImage(imgData, 'JPEG', xMm, marginMm, wMm, hMm);
      continue;
    }
    var slices = sliceCanvas(canvas, maxPagePxHeight);
    for (var s = 0; s < slices.length; s++) {
      var slice = slices[s];
      if (!first) doc.addPage(pageSize, orientation);
      first = false;
      var sliceImgData = slice.toDataURL('image/jpeg', 0.92);
      var sliceWMm = slice.width * mmPerPx;
      var sliceHMm = slice.height * mmPerPx;
      doc.addImage(sliceImgData, 'JPEG', marginMm, marginMm, sliceWMm, sliceHMm);
    }
  }
  return doc;
}

async function deliverPdf(doc, filename, previewWindow) {
  var blob = doc.output('blob');
  // Web Share's file-sharing is ONLY preferred on iOS Home Screen installs —
  // the one case (per this file's header comment) where window.print() is
  // truly, unfixably broken and a blob: URL + <a download> is also reported
  // broken, so the OS share sheet is the sole working delivery mechanism.
  // navigator.canShare({files}) is ALSO supported by plain desktop Chrome/
  // Edge (Windows/Mac/ChromeOS), where window.print() works perfectly fine —
  // taking this branch there used to hijack every desktop user into the OS's
  // generic Share flyout (Mail/Nearby Share/OneDrive, no Print target),
  // which looks like "it downloaded the file instead of printing" (the exact
  // bug this gate fixes). Everywhere else, prefer the preview-tab + print()
  // path below.
  if (isIOSPrintBlocked() && typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
    try {
      var file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        if (previewWindow && !previewWindow.closed) previewWindow.close();
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch (e) {
      // AbortError = user dismissed the share sheet — respect that, don't
      // also pop a second delivery attempt right behind it.
      if (e && e.name === 'AbortError') { if (previewWindow && !previewWindow.closed) previewWindow.close(); return; }
    }
  }
  // Load the PDF into the tab opened SYNCHRONOUSLY back in
  // exportPrintNodesToPdf (reused rather than a fresh window.open(), which
  // popup blockers would swallow this late — several awaits have already
  // let the event loop turn over), then call .print() on it once it's
  // loaded: the browser's own PDF viewer hooks window.print() to pop the
  // real system print dialog (with its print-preview pane) straight away,
  // instead of leaving the user to find/click the Print icon inside the
  // PDF viewer's own UI themselves.
  //
  // A hidden <iframe> (print the PDF inline, no tab at all) was tried and
  // reverted: live-tested in both headless AND a real headed Chromium,
  // iframe.contentWindow.print() against a PDF loaded in an <iframe>
  // returns without throwing but never actually invokes Chrome's embedded
  // PDF-viewer print — no dialog ever appears. A full top-level tab
  // navigation (this path) is the only delivery mechanism actually
  // confirmed (live, across Chromium/Firefox/WebKit) to reliably pop the
  // real print dialog for a jsPDF-built, mixed-orientation document. The
  // tab is closed again automatically once the dialog is dismissed
  // ('afterprint'), so it doesn't linger as an extra open tab.
  if (previewWindow && !previewWindow.closed) {
    try {
      var blobUrl = URL.createObjectURL(blob);
      var printed = false;
      var closeTab = function () {
        try { if (!previewWindow.closed) previewWindow.close(); } catch (e) {}
      };
      var doPrint = function () {
        if (printed || previewWindow.closed) return;
        printed = true;
        try { previewWindow.focus(); } catch (e) {}
        try { previewWindow.addEventListener('afterprint', closeTab, { once: true }); } catch (e) {}
        try { previewWindow.print(); } catch (e) {}
        // Fallback close in case 'afterprint' never fires on some browser
        // (observed: it's reliable in Chromium, less consistently so
        // elsewhere) — kept deliberately long (minutes, not seconds): a
        // user picking a slow/network printer or just stepping away from
        // an open native dialog is a completely normal interaction, and an
        // earlier version of this timeout (60s) risked yanking the tab out
        // from under them mid-dialog. This is a last-resort safety net
        // only, not the primary close path (afterprint is).
        setTimeout(closeTab, 10 * 60 * 1000);
      };
      try { previewWindow.addEventListener('load', doPrint, { once: true }); } catch (e) {}
      // Fallback in case 'load' never fires for a PDF navigation in some
      // browsers — still pops the dialog, just slightly later, rather than
      // leaving the user stuck looking at a bare PDF with no prompt.
      setTimeout(doPrint, 1200);
      previewWindow.location.href = blobUrl;
      return;
    } catch (e) {
      // fall through to the forced-download fallback below
    }
  }
  var dataUrl = doc.output('dataurlstring');
  var a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function exportPrintNodesToPdf(pageNodes, opts) {
  opts = opts || {};
  var orientation = opts.orientation || 'portrait';
  var pageSize = opts.pageSize || 'a4';
  var marginMm = opts.marginMm != null ? opts.marginMm : 10;
  var filename = opts.filename || 'print.pdf';
  // Opened SYNCHRONOUSLY, before any await below, so it's still a direct
  // response to the click that invoked us — popup blockers allow that, but
  // would block a window.open() called once the PDF is actually ready
  // (several awaits later, by which point the event loop has turned over
  // and the browser no longer treats it as gesture-initiated).
  var previewWindow = null;
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    try { previewWindow = window.open('', '_blank'); } catch (e) { previewWindow = null; }
    if (previewWindow) {
      try { previewWindow.document.write('<title>Generating PDF…</title><body style="font-family:system-ui,sans-serif;padding:48px;color:#666">Generating PDF…</body>'); } catch (e) {}
    }
  }
  // Each item is either a bare node (uses `orientation` above) or
  // {node, orientation} for a page that needs a different one — filter on
  // the actual node either way, not the wrapper object itself (a
  // {node:null} would otherwise pass as "truthy" since the wrapper object
  // itself is truthy).
  var items = (pageNodes || []).filter(function (item) {
    var n = (item && typeof item === 'object' && 'node' in item) ? item.node : item;
    return !!n;
  });
  if (items.length === 0) {
    if (previewWindow && !previewWindow.closed) previewWindow.close();
    throw new Error('Nothing to export — no content node found.');
  }
  var doc = await buildPdf(items, orientation, pageSize, marginMm, !!opts.fitToOnePage);
  await deliverPdf(doc, filename, previewWindow);
}

export { exportPrintNodesToPdf };
