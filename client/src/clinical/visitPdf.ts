import { jsPDF } from 'jspdf';

/**
 * The visit papers as one PDF (follow-up box, RUL-112). Each ticked paper opens its own print page in a hidden
 * frame with ?pdf=1: the page draws itself as a picture once it has loaded (AutoPrint) and hands it back here.
 * The pictures go onto A4 pages, a long paper running over several pages.
 */

export type Paper = { title: string; url: string };

type PageMsg = { type: 'avc-pdf-page'; key: string; url?: string; w?: number; h?: number; error?: string };

function capture(url: string, key: string): Promise<{ url: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;visibility:hidden';
    const done = () => {
      window.removeEventListener('message', on);
      clearTimeout(timer);
      f.remove();
    };
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const m = e.data as PageMsg;
      if (m?.type !== 'avc-pdf-page' || m.key !== key) return;
      done();
      if (m.error || !m.url) reject(new Error(m.error ?? 'Could not make the page'));
      else resolve({ url: m.url, w: m.w!, h: m.h! });
    };
    const timer = setTimeout(() => (done(), reject(new Error('The page took too long to load'))), 30000);
    window.addEventListener('message', on);
    f.src = `${url}${url.includes('?') ? '&' : '?'}pdf=${encodeURIComponent(key)}`;
    document.body.appendChild(f);
  });
}

export async function buildVisitPdf(papers: Paper[], onStep?: (text: string) => void): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  let first = true;
  for (const [i, p] of papers.entries()) {
    onStep?.(`Making ${p.title} (${i + 1} of ${papers.length})…`);
    const img = await capture(p.url, `p${i}-${Date.now()}`);
    // CSS pixels to mm (96 px = 25.4 mm), never wider than the page
    const wMm = Math.min(pageW, (img.w * 25.4) / 96);
    const hMm = (img.h / img.w) * wMm;
    const x = (pageW - wMm) / 2;
    for (let top = 0; top < hMm - 1; top += pageH) {
      if (!first) doc.addPage();
      first = false;
      doc.addImage(img.url, 'JPEG', x, -top, wMm, hMm, undefined, 'FAST');
    }
  }
  return doc.output('blob');
}

export function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

export function saveBlob(b: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
}
