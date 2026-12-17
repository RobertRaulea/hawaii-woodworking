import type React from 'react';
import { useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink } from 'lucide-react';
import { AdminDialog } from '../../../components/AdminDialog/AdminDialog';
import { StripePaymentLink } from '../../../components/StripePaymentLink/StripePaymentLink';
import { buildStripePaymentUrl } from '../../../utils/stripeDashboard.utils';
import { getAppEnvironment } from '../../../utils/environment.utils';
import {
  OBLIO_INVOICE_REPORT_URL,
  OBLIO_STORNO_URL,
  safeOblioInvoiceUrl,
} from '../../../utils/oblioDashboard.utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type {
  OrderActionController,
  OrderAdminDetail,
} from '../../../types/orders.types';

const formatDate = (timestamp: number): string =>
  new Date(timestamp).toLocaleDateString('ro-RO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const formatPrice = (price: number): string => `${price.toFixed(2)} RON`;

const ISSUING_STALE_MS = 15 * 60 * 1000;

type ResolutionKind = 'cancelled' | 'storno' | 'none_found';

const RESOLUTION_LABELS: Record<ResolutionKind, string> = {
  cancelled: 'Anulată în Oblio',
  storno: 'Stornată',
  none_found: 'Nicio factură în Oblio',
};

const resolutionLabel = (
  resolution: NonNullable<OrderAdminDetail['invoiceResolution']>,
): string =>
  resolution.kind === 'storno'
    ? `Stornată (${resolution.stornoReference ?? ''})`
    : RESOLUTION_LABELS[resolution.kind];

interface OrderFollowUpProps {
  order: OrderAdminDetail;
  controller: OrderActionController;
  canAct: boolean;
  userLabel: (userId: string | null | undefined) => string;
}

export const OrderFollowUp: React.FC<OrderFollowUpProps> = ({
  order,
  controller,
  canAct,
  userLabel,
}) => {
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundReference, setRefundReference] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [resolution, setResolution] = useState<ResolutionKind | null>(null);
  const [stornoReference, setStornoReference] = useState('');

  const followUp = order.followUp;
  if (!followUp || (!followUp.money && !followUp.invoice)) return null;

  const money = followUp.money;
  const invoice = followUp.invoice;
  const stripeUrl = money?.method === 'stripe'
    ? buildStripePaymentUrl(order.stripePaymentIntentId, getAppEnvironment())
    : null;
  const refundReferenceTrimmed = refundReference.trim();
  const refundReferenceValid =
    refundReferenceTrimmed.length === 0 ||
    money?.method !== 'stripe' ||
    /^re_[A-Za-z0-9]+$/.test(refundReferenceTrimmed);
  const stornoTrimmed = stornoReference.trim();
  const resolutionValid =
    resolution !== null && (resolution !== 'storno' || stornoTrimmed.length > 0);
  const invoiceUrl = invoice ? safeOblioInvoiceUrl(invoice.invoicePdfUrl ?? undefined) : null;
  const issuingStale =
    invoice?.state === 'issuing' &&
    invoice.attemptAt !== null &&
    Date.now() - invoice.attemptAt > ISSUING_STALE_MS;
  const issuingFresh = invoice?.state === 'issuing' && !issuingStale;

  const invoiceStateText = (): string => {
    switch (invoice?.state) {
      case 'issued':
        return `Factură emisă ${invoice.invoiceId ?? ''}: necesită anulare sau storno în Oblio.`;
      case 'failed':
        return 'Emiterea a dat eroare. Factura poate exista totuși în Oblio: verifică.';
      case 'issuing':
        return 'Emitere în curs.';
      case 'unknown':
        return 'Stare necunoscută (comandă veche sau emitere programată): verifică în Oblio.';
      case 'cod_manual':
        return 'Factură manuală (ramburs): verifică în Oblio dacă a fost emisă.';
      case 'simulated':
        return 'Factură simulată (TEST): nu există în Oblio. Poți exersa confirmarea.';
      default:
        return '';
    }
  };

  return (
    <Card className="rounded-lg">
      <CardContent className="space-y-5 p-5">
        <h2 className="text-lg font-semibold text-stone-800 dark:text-stone-100">
          Acțiuni rămase
        </h2>

        {money ? (
          <section aria-label="Rambursare de confirmat">
            <h3 className="text-sm font-semibold text-stone-800 dark:text-stone-100">
              Bani
            </h3>
            <p className="mt-1 flex items-center gap-1.5 text-sm">
              {money.pending ? (
                <>
                  <AlertCircle
                    className="size-4 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span className="font-medium">De făcut</span>
                </>
              ) : (
                <>
                  <CheckCircle2
                    className="size-4 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span className="font-medium">
                    Confirmat manual de{' '}
                    {userLabel(money.confirmation?.confirmedBy)} la{' '}
                    {money.confirmation
                      ? formatDate(money.confirmation.confirmedAt)
                      : ''}
                    {money.confirmation?.reference
                      ? ` — ${money.confirmation.reference}`
                      : ''}
                  </span>
                </>
              )}
            </p>
            <div className="mt-2 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
              <p className="text-sm text-foreground">
                {money.method === 'stripe'
                  ? `Rambursare manuală necesară: ${formatPrice(money.amount)}, din Stripe.`
                  : `Restituire manuală prin transfer bancar: ${formatPrice(money.amount)}.`}
              </p>
              {money.method === 'stripe' ? (
                stripeUrl ? (
                  <StripePaymentLink url={stripeUrl} />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Lipsește Payment Intent ID: caută plata în Stripe după
                    Session ID {order.stripeSessionId}.
                  </span>
                )
              ) : null}
            </div>
            {money.method === 'stripe' ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Deschiderea plății nu confirmă rambursarea.
              </p>
            ) : null}
            {money.pending ? (
              <div className="mt-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canAct}
                  onClick={() => {
                    setRefundReference('');
                    setRefundOpen(true);
                  }}
                  className="rounded-lg"
                >
                  Confirm rambursarea făcută
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}

        {invoice ? (
          <section aria-label="Factură de rezolvat">
            <h3 className="text-sm font-semibold text-stone-800 dark:text-stone-100">
              Factură
            </h3>
            <p className="mt-1 flex items-center gap-1.5 text-sm">
              {invoice.pending ? (
                <>
                  <AlertCircle
                    className="size-4 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span className="font-medium">De făcut</span>
                </>
              ) : (
                <>
                  <CheckCircle2
                    className="size-4 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span className="font-medium">
                    Confirmat manual:{' '}
                    {invoice.resolution
                      ? resolutionLabel(invoice.resolution)
                      : ''}{' '}
                    de {userLabel(invoice.resolution?.confirmedBy)} la{' '}
                    {invoice.resolution
                      ? formatDate(invoice.resolution.confirmedAt)
                      : ''}
                  </span>
                </>
              )}
            </p>
            <p className="mt-2 text-sm text-foreground">{invoiceStateText()}</p>
            {issuingStale ? (
              <p className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400">
                Emitere neconfirmată de peste 15 minute: verifică în Oblio.
              </p>
            ) : null}
            {invoice.invoiceId ? (
              <p className="mt-1 text-sm text-foreground">
                Factura:{' '}
                <code className="select-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                  {invoice.invoiceId}
                </code>
              </p>
            ) : null}
            {invoice.state !== 'simulated' ? (
              <div className="mt-2 space-y-2">
                <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
                  {invoiceUrl ? (
                    <Button asChild variant="outline" size="sm">
                      <a
                        href={invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="size-4" aria-hidden="true" />
                        Deschide factura în Oblio
                      </a>
                    </Button>
                  ) : invoice.invoiceId ? (
                    <span className="text-xs text-muted-foreground">
                      Lipsește linkul facturii: caută {invoice.invoiceId} în
                      Raport facturi.
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      Factura nu are număr salvat în aplicație: caută comanda #
                      {order.shortNumber} în Raport facturi.
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  <a
                    href={OBLIO_INVOICE_REPORT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-4"
                  >
                    Raport facturi (pagină generală Oblio)
                  </a>
                  {' · '}
                  <a
                    href={OBLIO_STORNO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-4"
                  >
                    Emite storno (pagină generală Oblio)
                  </a>
                </p>
                <p className="text-xs text-muted-foreground">
                  Butonul doar deschide factura. Anularea sau stornarea o faci tu
                  în Oblio.
                </p>
                <p className="text-xs text-muted-foreground">
                  Dacă factura a fost trimisă și validată în SPV (e-Factura), nu
                  mai poate fi anulată: emite o factură storno și trimite-o în
                  SPV. Altfel o poți anula din Raport facturi → Opțiuni →
                  Anulează.
                </p>
              </div>
            ) : null}
            {invoice.pending ? (
              <div className="mt-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canAct}
                  onClick={() => {
                    setResolution(null);
                    setStornoReference('');
                    setInvoiceOpen(true);
                  }}
                  className="rounded-lg"
                >
                  Confirm rezolvarea facturii
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}
      </CardContent>

      {refundOpen && money ? (
        <AdminDialog
          title="Confirm rambursarea făcută"
          onClose={() => setRefundOpen(false)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!refundReferenceValid) return;
              void controller.start({
                kind: 'refund_confirmed',
                orderId: order._id,
                ...(refundReferenceTrimmed
                  ? { reference: refundReferenceTrimmed }
                  : {}),
              });
              setRefundOpen(false);
            }}
            className="space-y-4"
          >
            <div>
              <Label htmlFor="refund-reference">
                {money.method === 'stripe'
                  ? 'ID rambursare Stripe (opțional, re_…)'
                  : 'Referință transfer (opțional)'}
              </Label>
              <Input
                id="refund-reference"
                value={refundReference}
                onChange={(event) => setRefundReference(event.target.value)}
                maxLength={100}
                className="mt-1 h-auto w-full rounded-lg px-3 py-2"
              />
              {!refundReferenceValid ? (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  ID-ul rambursării Stripe începe cu re_.
                </p>
              ) : null}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRefundOpen(false)}
                className="rounded-lg"
              >
                Renunță
              </Button>
              <Button
                type="submit"
                disabled={!canAct || !refundReferenceValid}
                className="rounded-lg"
              >
                Confirm manual
              </Button>
            </div>
          </form>
        </AdminDialog>
      ) : null}

      {invoiceOpen && invoice ? (
        <AdminDialog
          title="Confirm rezolvarea facturii"
          onClose={() => setInvoiceOpen(false)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!resolution || !resolutionValid) return;
              void controller.start({
                kind: 'invoice_resolved',
                orderId: order._id,
                resolution,
                ...(resolution === 'storno'
                  ? { stornoReference: stornoTrimmed }
                  : {}),
              });
              setInvoiceOpen(false);
            }}
            className="space-y-4"
          >
            <fieldset>
              <legend className="text-sm font-medium text-foreground">
                Ce s-a întâmplat cu factura (obligatoriu)
              </legend>
              <RadioGroup
                value={resolution ?? ''}
                onValueChange={(value) =>
                  setResolution(value as ResolutionKind)
                }
                className="mt-2 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="cancelled" id="resolution-cancelled" />
                  <Label
                    htmlFor="resolution-cancelled"
                    className="font-normal"
                  >
                    Anulată în Oblio
                  </Label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="storno" id="resolution-storno" />
                  <Label htmlFor="resolution-storno" className="font-normal">
                    Stornată (factură storno emisă)
                  </Label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem
                    value="none_found"
                    id="resolution-none-found"
                    disabled={issuingFresh}
                  />
                  <div>
                    <Label
                      htmlFor="resolution-none-found"
                      className="font-normal"
                    >
                      Nicio factură în Oblio
                    </Label>
                    {issuingFresh ? (
                      <p className="text-xs text-muted-foreground">
                        Emiterea este în curs: așteaptă rezultatul înainte de a
                        confirma că nu există factură.
                      </p>
                    ) : null}
                  </div>
                </div>
              </RadioGroup>
            </fieldset>
            {resolution === 'storno' ? (
              <div>
                <Label htmlFor="storno-reference">
                  Referința facturii storno (ex. FCT-0013)
                </Label>
                <Input
                  id="storno-reference"
                  value={stornoReference}
                  onChange={(event) =>
                    setStornoReference(event.target.value)
                  }
                  required
                  maxLength={60}
                  className="mt-1 h-auto w-full rounded-lg px-3 py-2"
                />
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setInvoiceOpen(false)}
                className="rounded-lg"
              >
                Renunță
              </Button>
              <Button
                type="submit"
                disabled={!canAct || !resolutionValid}
                className="rounded-lg"
              >
                Confirm manual
              </Button>
            </div>
          </form>
        </AdminDialog>
      ) : null}
    </Card>
  );
};

export default OrderFollowUp;
