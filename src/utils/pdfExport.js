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

var PAGE_MM = {
  a4: { portrait: [210, 297], landscape: [297, 210] },
};

function nodeToCanvas(node) {
  return html2canvas(node, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
}

// Splits one tall canvas into same-width slices at most maxPxHeight tall —
// for a single "page" node whose real content runs taller than one physical
// page (e.g. the Manpower Plan's one growing table on a busy day). Slices at
// a fixed pixel height rather than at a row boundary, so a row can in rare
// cases print split across two PDF pages — an acceptable trade for staying
// generic across very different print layouts, rather than reimplementing
// each view's own pagination a second time just for PDF export.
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

// pageNodes: DOM elements, each ALREADY laid out as one physical page's
// worth of content (e.g. Day Sheet's own per-chunk divs) — or a single
// element whose content may run longer than one page, sliced automatically.
async function buildPdf(pageNodes, orientation, pageSize) {
  var dims = PAGE_MM[pageSize][orientation];
  var pageWmm = dims[0], pageHmm = dims[1];
  var doc = new jsPDF({ orientation: orientation, unit: 'mm', format: pageSize });
  var first = true;
  for (var i = 0; i < pageNodes.length; i++) {
    var canvas = await nodeToCanvas(pageNodes[i]);
    var pxPerMm = canvas.width / pageWmm;
    var maxPagePxHeight = Math.floor(pxPerMm * pageHmm);
    var slices = sliceCanvas(canvas, maxPagePxHeight);
    for (var s = 0; s < slices.length; s++) {
      var slice = slices[s];
      if (!first) doc.addPage(pageSize, orientation);
      first = false;
      var imgData = slice.toDataURL('image/jpeg', 0.92);
      var hMm = slice.height / pxPerMm;
      doc.addImage(imgData, 'JPEG', 0, 0, pageWmm, hMm);
    }
  }
  return doc;
}

async function deliverPdf(doc, filename) {
  var blob = doc.output('blob');
  if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
    try {
      var file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch (e) {
      // AbortError = user dismissed the share sheet — respect that, don't
      // also pop a second delivery attempt right behind it.
      if (e && e.name === 'AbortError') return;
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
  var filename = opts.filename || 'print.pdf';
  var nodes = (pageNodes || []).filter(Boolean);
  if (nodes.length === 0) throw new Error('Nothing to export — no content node found.');
  var doc = await buildPdf(nodes, orientation, pageSize);
  await deliverPdf(doc, filename);
}

export { exportPrintNodesToPdf };
