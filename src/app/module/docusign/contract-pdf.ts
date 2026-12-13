import PDFDocument from 'pdfkit';

/** Anchor strings DocuSign places signature and date tabs on (rendered in white). */
export const ANCHORS = {
  bookkeeper: { sign: '/bk_sign/', date: '/bk_date/' },
  business: { sign: '/biz_sign/', date: '/biz_date/' },
} as const;

export interface ContractData {
  engagementId: string;
  projectTitle: string;
  projectDetails: string;
  contractText?: string;
  projectValueCents: number;
  platformFeeCents: number;
  currency: string;
  deadline?: Date;
  scope: { title: string }[];
  bookkeeperName: string;
  businessName: string;
}

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100);

/** Renders the engagement contract to a PDF the signers sign in DocuSign. */
export function renderContractPdf(data: ContractData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const heading = (text: string) =>
      doc
        .moveDown(0.8)
        .fontSize(13)
        .fillColor('#0f4c4c')
        .text(text)
        .moveDown(0.2);
    const body = (text: string) =>
      doc.fontSize(11).fillColor('#222').text(text, { lineGap: 2 });

    doc
      .fontSize(22)
      .fillColor('#0f4c4c')
      .text('Engagement Contract', { align: 'center' });
    doc
      .fontSize(10)
      .fillColor('#777')
      .text('The Bookkeepers Marketplace', { align: 'center' })
      .text(`Reference ${data.engagementId}`, { align: 'center' });

    heading('Parties');
    body(`Business: ${data.businessName}`);
    body(`Bookkeeper: ${data.bookkeeperName}`);

    heading('Project');
    body(data.projectTitle);
    doc.moveDown(0.3);
    body(data.projectDetails);
    if (data.deadline)
      body(
        `Deadline: ${data.deadline.toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })}`,
      );

    if (data.scope.length) {
      heading('Scope');
      data.scope.forEach((item, index) => body(`${index + 1}. ${item.title}`));
    }

    heading('Fees');
    body(`Project value: ${money(data.projectValueCents, data.currency)}`);
    body(
      `Platform fee payable by the business before the engagement starts: ${money(
        data.platformFeeCents,
        data.currency,
      )}`,
    );

    if (data.contractText?.trim()) {
      heading('Terms');
      body(data.contractText.trim());
    }

    // Signature blocks. Keep each block together on one page.
    if (doc.y > doc.page.height - 300) doc.addPage();
    heading('Signatures');
    body(
      'By signing, each party agrees to the terms above. The bookkeeper signs first, then the business.',
    );
    block(doc, 'Bookkeeper', data.bookkeeperName, ANCHORS.bookkeeper);
    block(doc, 'Business', data.businessName, ANCHORS.business);

    doc.end();
  });
}

function block(
  doc: PDFKit.PDFDocument,
  role: string,
  name: string,
  anchors: { sign: string; date: string },
) {
  const top = doc.y + 24;
  doc.fontSize(10).fillColor('#444').text(`${role}: ${name}`, 56, top);
  const line = top + 40;
  doc.moveTo(56, line).lineTo(300, line).strokeColor('#999').stroke();
  doc.moveTo(330, line).lineTo(500, line).stroke();
  doc.fontSize(8).fillColor('#777');
  doc.text('Signature', 56, line + 4);
  doc.text('Date', 330, line + 4);
  // White 1pt text: invisible to readers, found by DocuSign's anchor search.
  doc.fontSize(1).fillColor('#ffffff');
  doc.text(anchors.sign, 56, line - 6, { lineBreak: false });
  doc.text(anchors.date, 330, line - 6, { lineBreak: false });
  doc.y = line + 24;
  doc.x = 56;
}
