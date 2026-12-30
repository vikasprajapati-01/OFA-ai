// A one-page ASCII fixture keeps personal documents out of upload tests.
export function samplePDF(empty=false) {
  const content = empty ? 'BT ET' : 'BT /F1 15 Tf 72 700 Td (Synthetic resume - example experience) Tj ET';
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  parts.forEach((body,i) => {
    xref += String(pdf.length).padStart(10,'0') + ' 00000 n \n';
    pdf += `${i+1} 0 obj\n${body}\nendobj\n`;
  });
  return pdf + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF';
}
