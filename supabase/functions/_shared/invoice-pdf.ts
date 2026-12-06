// Server-side tax-invoice PDF: mirrors the student web invoice layout
// (src/pages/StudentInvoices.tsx hidden print template) using jsPDF drawing
// primitives, so it runs in an edge function with no DOM. The generated file
// is uploaded to the public "invoices" storage bucket and its URL is stored
// on invoices.pdf_url for the mobile app to open.
//
// Arabic: jsPDF reshapes and reorders Arabic automatically (processArabic
// defaults to true) as long as an Arabic-capable font is embedded - pass raw
// logical text, never pre-reversed text. Cairo is embedded from base64.

import { jsPDF } from "https://esm.sh/jspdf@2.5.2";
import QRCode from "https://esm.sh/qrcode@1.5.4";
import { CAIRO_REGULAR_BASE64 } from "./invoice-font-cairo-regular.ts";
import { CAIRO_BOLD_BASE64 } from "./invoice-font-cairo-bold.ts";

const INVOICES_BUCKET = "invoices";

const INK: [number, number, number] = [15, 23, 42]; // #0f172a
const MUTED: [number, number, number] = [100, 116, 139]; // #64748b
const PRIMARY: [number, number, number] = [15, 52, 96]; // #0f3460
const AMBER: [number, number, number] = [180, 83, 9]; // #b45309
const BOX_BG: [number, number, number] = [248, 250, 252]; // #f8fafc
const BORDER: [number, number, number] = [226, 232, 240]; // #e2e8f0

type InvoiceForPdf = {
  id: string;
  invoice_number: string | null;
  student_id: string;
  hours_purchased: number;
  total_amount: number;
  vat_rate: number;
  vat_amount: number;
  net_amount: number;
  currency: string;
  zatca_status: string;
  qr_code: string | null;
  issued_at: string;
};

let fontsRegistered = false;

function registerFonts(doc: jsPDF): void {
  if (fontsRegistered) return;
  doc.addFileToVFS("Cairo-Regular.ttf", CAIRO_REGULAR_BASE64);
  doc.addFont("Cairo-Regular.ttf", "Cairo", "normal");
  doc.addFileToVFS("Cairo-Bold.ttf", CAIRO_BOLD_BASE64);
  doc.addFont("Cairo-Bold.ttf", "Cairo", "bold");
  fontsRegistered = true;
}

function money(amount: unknown, currency: string): string {
  const value = Number(amount ?? 0);
  return `${(Number.isFinite(value) ? value : 0).toFixed(2)} ${currency}`;
}

function formatIssuedAt(issuedAt: string): string {
  try {
    // Deterministic Latin-digit formatting in Saudi local time. The comma is
    // dropped: jsPDF's bidi pass reorders segments around it.
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Riyadh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(issuedAt)).replace(",", "");
  } catch {
    return String(issuedAt ?? "").slice(0, 16).replace("T", " ");
  }
}

function statusLabel(zatcaStatus: string): string {
  if (zatcaStatus === "cleared") return "موثقة";
  if (zatcaStatus === "failed") return "فشل التوثيق";
  return "قيد التوثيق";
}

// Draws the QR matrix directly with filled rects - no canvas/PNG encoder needed.
function drawQr(doc: jsPDF, payload: string, x: number, y: number, size: number): void {
  const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
  const modules = qr.modules;
  const count = modules.size;
  const cell = size / (count + 2); // 1-module quiet zone each side
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, size, size, "F");
  doc.setFillColor(15, 23, 42);
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) {
        doc.rect(x + (col + 1) * cell, y + (row + 1) * cell, cell + 0.2, cell + 0.2, "F");
      }
    }
  }
}

export function buildInvoicePdf(
  invoice: InvoiceForPdf,
  studentName: string,
  studentEmail: string,
): Uint8Array {
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  registerFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const right = pageWidth - 48;
  const left = 48;
  const currency = invoice.currency || "SAR";

  // Header
  doc.setFont("Cairo", "bold");
  doc.setFontSize(24);
  doc.setTextColor(...PRIMARY);
  doc.text("تعلم المستقبل", right, 76, { align: "right" });
  doc.setFont("Cairo", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...MUTED);
  doc.text("Future Learn — منصة تعليمية", right, 96, { align: "right" });

  doc.setFont("Cairo", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...INK);
  doc.text("فاتورة ضريبية", left, 76, { align: "left" });
  doc.setFont("Cairo", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...MUTED);
  doc.text("Tax Invoice", left, 96, { align: "left" });

  doc.setDrawColor(...PRIMARY);
  doc.setLineWidth(2.5);
  doc.line(left, 112, right, 112);

  // Info boxes (RTL: student box on the right, invoice box on the left)
  const boxWidth = 241;
  const boxHeight = 78;
  const boxY = 128;
  const rightBoxX = right - boxWidth;
  const leftBoxX = left;
  doc.setFillColor(...BOX_BG);
  doc.roundedRect(rightBoxX, boxY, boxWidth, boxHeight, 6, 6, "F");
  doc.roundedRect(leftBoxX, boxY, boxWidth, boxHeight, 6, 6, "F");

  doc.setFont("Cairo", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text("بيانات الطالب", rightBoxX + boxWidth - 12, boxY + 18, { align: "right" });
  doc.setFont("Cairo", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...INK);
  doc.text(studentName || "طالب", rightBoxX + boxWidth - 12, boxY + 38, { align: "right" });
  if (studentEmail) {
    doc.setFont("Cairo", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    doc.text(studentEmail, rightBoxX + boxWidth - 12, boxY + 56, { align: "right" });
  }

  doc.setFont("Cairo", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text("تفاصيل الفاتورة", leftBoxX + boxWidth - 12, boxY + 18, { align: "right" });
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(`رقم الفاتورة: ${invoice.invoice_number ?? ""}`, leftBoxX + boxWidth - 12, boxY + 36, { align: "right" });
  doc.text(`التاريخ: ${formatIssuedAt(invoice.issued_at)}`, leftBoxX + boxWidth - 12, boxY + 52, { align: "right" });
  doc.text(`الحالة: ${statusLabel(invoice.zatca_status)}`, leftBoxX + boxWidth - 12, boxY + 68, { align: "right" });

  // Line items table
  const tableTop = 224;
  const totalColWidth = 130;
  const qtyColWidth = 110;
  doc.setFillColor(...PRIMARY);
  doc.rect(left, tableTop, right - left, 26, "F");
  doc.setFont("Cairo", "bold");
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text("الوصف", right - 10, tableTop + 17, { align: "right" });
  doc.text("الكمية", left + totalColWidth + qtyColWidth / 2, tableTop + 17, { align: "center" });
  doc.text("الإجمالي", left + 10, tableTop + 17, { align: "left" });

  const rowY = tableTop + 26;
  doc.setFont("Cairo", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text("باقة ساعات تعليمية", right - 10, rowY + 18, { align: "right" });
  const hours = Number(invoice.hours_purchased ?? 0);
  doc.text(`${(Number.isFinite(hours) ? hours : 0).toFixed(1)} ساعة`, left + totalColWidth + qtyColWidth / 2, rowY + 18, { align: "center" });
  doc.text(money(invoice.net_amount, currency), left + 10, rowY + 18, { align: "left" });
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(1);
  doc.line(left, rowY + 28, right, rowY + 28);

  // QR (right) + totals (left)
  const qrSize = 108;
  const qrX = right - qrSize;
  const qrY = 300;
  const qrPayload = invoice.qr_code || invoice.invoice_number || invoice.id;
  drawQr(doc, qrPayload, qrX, qrY, qrSize);
  doc.setDrawColor(...BORDER);
  doc.rect(qrX, qrY, qrSize, qrSize, "S");
  doc.setFont("Cairo", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text("رمز ZATCA", qrX + qrSize / 2, qrY + qrSize + 14, { align: "center" });

  const totalsWidth = 260;
  const totalsRight = left + totalsWidth;
  const vatPercent = Math.round(Number(invoice.vat_rate || 0.15) * 100);
  doc.setFontSize(11);
  doc.setTextColor(...MUTED);
  doc.text("الصافي قبل الضريبة", totalsRight, 316, { align: "right" });
  doc.setTextColor(...INK);
  doc.text(money(invoice.net_amount, currency), left, 316, { align: "left" });
  doc.setTextColor(...MUTED);
  doc.text(`ضريبة القيمة المضافة (${vatPercent}%)`, totalsRight, 340, { align: "right" });
  doc.setTextColor(...AMBER);
  doc.text(money(invoice.vat_amount, currency), left, 340, { align: "left" });

  doc.setDrawColor(...PRIMARY);
  doc.setLineWidth(2);
  doc.line(left, 352, totalsRight, 352);
  doc.setFont("Cairo", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...INK);
  doc.text("الإجمالي المدفوع", totalsRight, 372, { align: "right" });
  doc.setTextColor(...PRIMARY);
  doc.text(money(invoice.total_amount, currency), left, 372, { align: "left" });

  return new Uint8Array(doc.output("arraybuffer"));
}

// Generates the PDF for one invoice, uploads it to storage, and saves the
// public URL on the row. Throws on failure - callers must catch (a PDF
// failure must never fail the payment flow that issued the invoice).
// deno-lint-ignore no-explicit-any
export async function issueInvoicePdf(adminClient: any, invoiceId: string): Promise<string | null> {
  const { data: invoice, error } = await adminClient
    .from("invoices")
    .select("*")
    .eq("id", invoiceId)
    .single();
  if (error || !invoice) throw new Error(`invoice ${invoiceId} not found: ${error?.message ?? "no row"}`);

  const { data: profile } = await adminClient
    .from("profiles")
    .select("full_name")
    .eq("user_id", invoice.student_id)
    .maybeSingle();

  let studentEmail = "";
  try {
    const { data: userData } = await adminClient.auth.admin.getUserById(invoice.student_id);
    studentEmail = userData?.user?.email ?? "";
  } catch {
    // Email is a nice-to-have on the document; never block on it.
  }

  const pdfBytes = buildInvoicePdf(invoice as InvoiceForPdf, profile?.full_name ?? "", studentEmail);
  const objectPath = `${invoice.id}.pdf`;
  const { error: uploadError } = await adminClient.storage
    .from(INVOICES_BUCKET)
    .upload(objectPath, pdfBytes, { contentType: "application/pdf", upsert: true });
  if (uploadError) throw new Error(`storage upload failed: ${uploadError.message}`);

  const { data: publicData } = adminClient.storage.from(INVOICES_BUCKET).getPublicUrl(objectPath);
  const publicUrl: string | null = publicData?.publicUrl ?? null;
  if (publicUrl) {
    await adminClient.from("invoices").update({ pdf_url: publicUrl }).eq("id", invoice.id);
  }
  return publicUrl;
}
