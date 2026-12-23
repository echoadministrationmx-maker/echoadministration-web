export const RECEIPTS_FROM =
  "Echo Administración <recibos@echoadministration.com>";

type ReceiptConcept = { c: string; m: number; tipo?: string; convenio_id?: number; numero_pago?: number; total_pagos?: number | null; periodo_abono?: string }; 

// Group only explicitly classified, actually applied historical payment rows.
// Preserve the legacy raw concepts in the database for cancellations and audits.
function installmentPeriodLabel(periodo?: string): string {
  if (!periodo || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) return "";
  return new Date(periodo + "-01T12:00:00Z").toLocaleDateString("es-MX",{month:"long",year:"numeric",timeZone:"UTC"});
}
export function groupPaymentConcepts(concepts: ReceiptConcept[]): ReceiptConcept[] {
  const result: ReceiptConcept[] = [];
  const groups = new Map<string, { row: ReceiptConcept; periods: string[] }>();
  for (const concept of concepts) {
    if (concept.tipo !== "abono_convenio_aplicado") {
      result.push({ ...concept });
      continue;
    }
    const key = String(concept.convenio_id) + ":" + String(concept.numero_pago);
    let group = groups.get(key);
    if (!group) {
      const row = { ...concept, c: "Abono de convenio · Pago " + concept.numero_pago + (concept.total_pagos ? " de " + concept.total_pagos : "") + (installmentPeriodLabel(concept.periodo_abono) ? " · " + installmentPeriodLabel(concept.periodo_abono) : ""), m: 0 };
      group = { row, periods: [] };
      groups.set(key, group);
      result.push(row);
    }
    group.row.m = Math.round((group.row.m + Number(concept.m)) * 100) / 100;
    group.periods.push(String(concept.c).replace(/^Mantenimiento /i, ""));
  }
  for (const group of groups.values()) group.row.c += " · Aplicado a: " + group.periods.join(", ");
  return result;
}

type ReceiptEmailInput = {
  folio: string | number;
  destination: string;
  nombre: string;
  ident: string;
  fecha: string;
  conceptos: ReceiptConcept[];
  total: number;
  formaPago: string;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatMoney(value: number): string {
  return `$${Number(value).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function receiptIdempotencyKey(
  folio: string | number,
  destination: string,
): string {
  return `receipt/${String(folio)}/${destination.trim().toLowerCase()}`.slice(
    0,
    256,
  );
}

export function buildReceiptEmail(input: ReceiptEmailInput) {
  const rows = groupPaymentConcepts(input.conceptos)
    .map(
      ({ c, m }) =>
        `<tr><td style="padding:14px 0;color:#374151;border-bottom:1px solid #F3F4F6;font-size:15px">${escapeHtml(c)}</td><td style="padding:14px 0;text-align:right;font-weight:500;color:#374151;border-bottom:1px solid #F3F4F6;font-size:15px">${formatMoney(m)}</td></tr>`,
    )
    .join("");
  const total = formatMoney(input.total);
  const folio = escapeHtml(input.folio);

  return {
    from: RECEIPTS_FROM,
    to: [input.destination.trim()],
    subject: `Comprobante de pago #${input.folio} · Manzana 80`,
    html: `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:24px;background:#F3F4F6;font-family:Arial,Helvetica,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table width="620" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;border:1px solid #DBEAFE">
<tr><td style="background:#1E40AF;padding:28px 32px"><table width="100%"><tr>
<td><div style="font-size:11px;font-weight:bold;letter-spacing:3px;color:#BFDBFE">ECHO ADMINISTRATION</div><div style="font-size:28px;font-weight:bold;color:#fff">MANZANA 80</div><div style="color:#BFDBFE;font-size:14px">ALDEA TULUM</div></td>
<td align="right" valign="top"><div style="font-size:10px;letter-spacing:3px;color:#BFDBFE">FOLIO</div><div style="font-size:22px;font-weight:bold;color:#fff">#${folio}</div></td>
</tr></table></td></tr>
<tr><td style="padding:28px 32px">
<table width="100%"><tr><td><div style="font-size:11px;font-weight:bold;color:#1E40AF">DATOS DEL CLIENTE</div><div style="font-size:16px;color:#1F2937">${escapeHtml(input.nombre)}</div><div style="color:#4B5563;font-size:14px">Domicilio: ${escapeHtml(input.ident.replace("-", " "))}</div></td><td align="right"><div style="font-size:11px;font-weight:bold;color:#1E40AF">FECHA</div><div style="font-size:16px;color:#1F2937">${escapeHtml(input.fecha)}</div></td></tr></table>
<table width="100%" style="margin-top:26px;border-collapse:collapse"><tr><th align="left" style="padding-bottom:9px;font-size:11px;color:#6B7280;border-bottom:2px solid #DBEAFE">CONCEPTO</th><th align="right" style="padding-bottom:9px;font-size:11px;color:#6B7280;border-bottom:2px solid #DBEAFE">IMPORTE</th></tr>${rows}</table>
<table width="100%" style="margin-top:18px"><tr><td></td><td width="50%"><table width="100%"><tr><td style="font-size:19px;font-weight:bold;color:#1E3A5F;border-top:1px solid #E5E7EB;padding-top:9px">Total</td><td align="right" style="font-size:19px;font-weight:bold;color:#1E3A5F;border-top:1px solid #E5E7EB;padding-top:9px">${total}</td></tr></table></td></tr></table>
<table width="100%" style="margin-top:26px;background:#EFF6FF;border-radius:8px"><tr><td style="padding:14px;font-size:13px;color:#1E3A5F"><b>Forma de pago</b><br>${escapeHtml(input.formaPago)}</td><td style="padding:14px;font-size:13px;color:#1E3A5F"><b>Moneda</b><br>Pesos mexicanos</td></tr></table>
<div style="text-align:center;margin-top:24px;padding-top:16px;border-top:1px solid #E5E7EB"><div style="font-weight:bold;color:#2563EB;font-size:13px">RECIBOS@ECHOADMINISTRATION.COM</div></div>
</td></tr></table></td></tr></table></body></html>`,
  };
}

