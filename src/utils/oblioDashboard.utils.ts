export const OBLIO_INVOICE_REPORT_URL =
  'https://www.oblio.eu/report/invoices';
export const OBLIO_STORNO_URL = 'https://www.oblio.eu/docs/storno/invoice';

const OBLIO_HOSTS = new Set(['oblio.eu', 'www.oblio.eu']);

// Only Oblio-hosted https links are rendered as "open invoice" targets; a
// stored URL from anywhere else is treated as missing.
export const safeOblioInvoiceUrl = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !OBLIO_HOSTS.has(parsed.hostname))
      return null;
    return url;
  } catch {
    return null;
  }
};
