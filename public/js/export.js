// Export a release calendar as a JPG (dark, shareable) or PDF (white, printable).
import { loadScript } from './store.js';
import { CATEGORIES } from './task-library.js';

const fmt = (d, opts) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', opts);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'release';
const outLabel = (n) => (n === 0 ? 'Release day' : n < 0 ? `${-n} after` : `${n} out`);

function download(href, name) {
  const a = document.createElement('a'); a.href = href; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

export async function exportJPG(project, tasks) {
  await loadScript('vendor/html2canvas.min.js');
  await document.fonts?.ready;
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:-10000px;top:0;width:1080px;padding:64px 64px 48px;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;color:#fff;background:radial-gradient(900px 420px at 50% -120px, rgba(212,175,55,.25), transparent 70%), linear-gradient(180deg,#0d0b07,#050505 60%,#000);';
  const gold = 'color:#e2bf4f;'; // html2canvas can't render gradient text
  const rows = tasks.map(t => {
    const c = CATEGORIES[t.category] || CATEGORIES.plan;
    const rel = t.days_out === 0;
    return `<div style="display:grid;grid-template-columns:150px 110px 1fr 190px;gap:18px;align-items:center;padding:11px 16px;border-bottom:1px solid rgba(255,255,255,.08);${rel ? 'background:rgba(212,175,55,.2);' : ''}">
      <div style="font-weight:700;font-size:17px">${fmt(t.due_date, { weekday: 'short', month: 'short', day: 'numeric' })}</div>
      <div style="font-size:14px;color:rgba(255,255,255,.55)">${esc(outLabel(t.days_out))}</div>
      <div style="font-size:18px;${t.done ? 'text-decoration:line-through;color:rgba(255,255,255,.4)' : ''}">${esc(t.title)}</div>
      <div style="font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${c.color};text-align:right">${esc(c.label)}</div>
    </div>`;
  }).join('');
  el.innerHTML = `
    <div style="font-size:15px;font-weight:700;letter-spacing:.22em;color:#d4af37;text-transform:uppercase">${esc(project.release_type || 'Release')} rollout plan</div>
    <div style="font-family:'Bebas Neue',Impact,sans-serif;font-size:96px;line-height:110px;margin:14px 0 18px;letter-spacing:.03em;${gold}">${esc(project.title)}</div>
    <div style="font-size:22px;color:rgba(255,255,255,.8);margin-bottom:36px">Release date: <b style="color:#fff">${fmt(project.release_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</b></div>
    <div style="border:1px solid rgba(212,175,55,.3);border-radius:18px;overflow:hidden">${rows}</div>
    <div style="margin-top:28px;font-family:'Bebas Neue',Impact,sans-serif;font-size:26px;letter-spacing:.14em;${gold}">90-Day Rollout</div>`;
  document.body.appendChild(el);
  try {
    const canvas = await window.html2canvas(el, { backgroundColor: '#050505', scale: 1.5, useCORS: true, logging: false });
    download(canvas.toDataURL('image/jpeg', 0.92), `${slug(project.title)}-rollout.jpg`);
  } finally { el.remove(); }
}

export async function exportPDF(project, tasks) {
  await loadScript('vendor/jspdf.umd.min.js');
  await loadScript('vendor/jspdf.plugin.autotable.min.js');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();

  doc.setFillColor(10, 9, 6); doc.rect(0, 0, W, 96, 'F');
  doc.setFillColor(212, 175, 55); doc.rect(0, 96, W, 4, 'F');
  doc.setTextColor(212, 175, 55); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
  doc.text(`${(project.release_type || 'Release').toUpperCase()} ROLLOUT PLAN`, 40, 34);
  doc.setTextColor(255, 255, 255); doc.setFontSize(24);
  doc.text(project.title, 40, 62, { maxWidth: W - 80 });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(220, 220, 220);
  doc.text(`Release date: ${fmt(project.release_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`, 40, 82);

  doc.autoTable({
    startY: 118,
    head: [['Date', 'Days out', 'Task', 'Category', 'Done']],
    body: tasks.map(t => [
      fmt(t.due_date, { weekday: 'short', month: 'short', day: 'numeric' }),
      outLabel(t.days_out),
      t.title,
      (CATEGORIES[t.category] || CATEGORIES.plan).label,
      t.done ? 'Yes' : '',
    ]),
    styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 6, textColor: [25, 25, 25], lineColor: [230, 222, 200], lineWidth: 0.5 },
    headStyles: { fillColor: [212, 175, 55], textColor: [18, 14, 2], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 247, 238] },
    columnStyles: { 0: { cellWidth: 82 }, 1: { cellWidth: 62 }, 3: { cellWidth: 96 }, 4: { cellWidth: 38, halign: 'center' } },
    didParseCell: (d) => {
      if (d.section === 'body' && tasks[d.row.index]?.days_out === 0) { d.cell.styles.fillColor = [246, 228, 160]; d.cell.styles.fontStyle = 'bold'; }
    },
    didDrawPage: () => {
      const H = doc.internal.pageSize.getHeight();
      doc.setFontSize(8); doc.setTextColor(150, 150, 150);
      doc.text('Made with 90-Day Rollout', 40, H - 20);
      doc.text(`Page ${doc.internal.getNumberOfPages()}`, W - 40, H - 20, { align: 'right' });
    },
    margin: { left: 40, right: 40, bottom: 40 },
  });
  doc.save(`${slug(project.title)}-rollout.pdf`);
}
