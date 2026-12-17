import type React from 'react';
import { useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '../../../convex/_generated/api';
import { BUSINESS } from '../../../shared/seo/seo.utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
 Dialog,
 DialogContent,
 DialogHeader,
 DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import {
 Table,
 TableBody,
 TableCell,
 TableFooter,
 TableHead,
 TableHeader,
 TableRow,
} from '@/components/ui/table';

type OrderStatus =
 'pending' | 'paid' | 'shipped' | 'delivered' | 'cancelled' | 'returned';

const STATUS_BADGES: Record<
 OrderStatus,
 'yellow' | 'success' | 'blue' | 'emerald' | 'destructive' | 'stone'
> = {
 pending: 'yellow',
 paid: 'success',
 shipped: 'blue',
 delivered: 'emerald',
 cancelled: 'destructive',
 returned: 'stone',
};

const formatPrice = (price: number): string => `${price.toFixed(2)} RON`;

export const OrderStatus: React.FC = () => {
 const { t, i18n } = useTranslation();
 const { token } = useParams<{ token: string }>();

 const STATUS_LABELS: Record<OrderStatus, string> = {
 pending: t('orders.pending'),
 paid: t('orders.paid'),
 shipped: t('orders.shipped'),
 delivered: t('orders.delivered'),
 cancelled: t('orders.cancelled'),
 returned: t('orders.returned'),
 };

 const order = useQuery(
 api.orders.getByAccessToken,
 token ? { token } : 'skip',
 );
 const cancelByAccessToken = useMutation(api.orders.cancelByAccessToken);
 // One requestId per dialog open, kept across retries until success.
 const cancelRequestId = useRef<string | null>(null);
 const [cancelOpen, setCancelOpen] = useState(false);
 const [cancelReason, setCancelReason] = useState('');
 const [busy, setBusy] = useState(false);

 const backendMessage = (error: unknown, fallback: string) =>
 error instanceof ConvexError && typeof error.data === 'string'
 ? error.data
 : fallback;

 const formatDate = (timestamp: number): string => {
 const locale = i18n.language === 'de' ? 'de-DE' : i18n.language === 'en' ? 'en-US' : 'ro-RO';
 return new Date(timestamp).toLocaleDateString(locale, {
 day: '2-digit',
 month: '2-digit',
 year: 'numeric',
 hour: '2-digit',
 minute: '2-digit',
 });
 };

 if (order === undefined) {
 return (
 <div
 className="flex items-center justify-center min-h-[60vh] gap-2"
 role="status"
 aria-label={t('orders.loadingOrder')}
 >
 <Spinner className="size-5 text-muted-foreground" />
 <p className="text-muted-foreground">{t('orders.loadingOrder')}</p>
 </div>
 );
 }

 if (order === null) {
 return (
 <div className="container mx-auto px-4 py-12 text-center">
 <h1 className="text-2xl font-bold text-foreground mb-3">
 {t('orderLink.invalidTitle')}
 </h1>
 <p className="text-muted-foreground mb-2">
 {t('orderLink.invalidMessage')}
 </p>
 <p className="text-sm text-muted-foreground mb-6">
 {BUSINESS.email} · {BUSINESS.phoneDisplay}
 </p>
 <Button asChild variant="secondary">
 <Link to="/">{t('orderLink.backHome')}</Link>
 </Button>
 </div>
 );
 }

 return (
 <div className="mx-auto max-w-4xl px-6 py-8 lg:px-8">
 {/* Header */}
 <div className="mb-6">
 <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
 <div>
 <h1 className="text-2xl font-bold text-foreground">
 {t('orders.orderNumber')}{order.number}
 </h1>
 <p className="text-sm text-muted-foreground mt-1">{formatDate(order.createdAt)}</p>
 </div>
 <Badge
 variant={STATUS_BADGES[order.status as OrderStatus]}
 className="self-start rounded-full border-0 px-3 py-1 text-sm font-medium"
 >
 {STATUS_LABELS[order.status as OrderStatus]}
 </Badge>
 </div>
 </div>

 {/* Status messages */}
 {order.status === 'cancelled' && order.refundStatus === 'manual_required' ? (
 <Alert variant="info" className="mb-6">
 <AlertDescription>{t('orders.statusCancelledRefund')}</AlertDescription>
 </Alert>
 ) : order.status === 'cancelled' && order.paymentMethod === 'cod' ? (
 <Alert variant="info" className="mb-6">
 <AlertDescription>{t('orders.statusCancelledCod')}</AlertDescription>
 </Alert>
 ) : null}

 {/* Actions */}
 {order.canCancel ? (
 <Card className="mb-6 rounded-lg border-border p-5 shadow-none">
 <Button
 type="button"
 variant="destructive"
 disabled={busy}
 onClick={() => {
 cancelRequestId.current ??= crypto.randomUUID();
 setCancelReason('');
 setCancelOpen(true);
 }}
 className="rounded-md"
 >
 {t('orders.cancelOrder')}
 </Button>
 </Card>
 ) : order.fulfillmentStatus === 'packed' &&
 order.status !== 'cancelled' &&
 order.status !== 'shipped' &&
 order.status !== 'delivered' ? (
 <Alert variant="info" className="mb-6">
 <AlertDescription>
 {t('orderLink.packedMessage')}{' '}
 <a
 href={`mailto:${BUSINESS.email}`}
 className="font-medium underline"
 >
 {BUSINESS.email}
 </a>{' '}
 ·{' '}
 <a href={BUSINESS.phoneHref} className="font-medium underline">
 {BUSINESS.phoneDisplay}
 </a>
 </AlertDescription>
 </Alert>
 ) : null}

 {/* Shipping summary */}
 {order.shippingName ? (
 <Card className="mb-6 rounded-lg border-border p-5 shadow-none">
 <h3 className="text-lg font-semibold text-stone-800 dark:text-stone-100 mb-4">
 {t('orders.shippingInfo')}
 </h3>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
 <div>
 <h4 className="text-sm font-medium text-muted-foreground mb-1">
 {t('orders.name')}
 </h4>
 <p className="text-sm text-foreground">{order.shippingName}</p>
 </div>
 {order.shippingCity ? (
 <div>
 <h4 className="text-sm font-medium text-muted-foreground mb-1">
 {t('orders.shippingAddress')}
 </h4>
 <p className="text-sm text-foreground">{order.shippingCity}</p>
 </div>
 ) : null}
 </div>
 </Card>
 ) : null}

 {/* Order Items */}
 <Card className="mb-6 rounded-lg border-border p-5 shadow-none">
 <h3 className="text-lg font-semibold text-stone-800 dark:text-stone-100 mb-4">
 {t('orders.orderedProducts')}
 </h3>
 <div className="overflow-x-auto">
 <Table>
 <TableHeader>
 <TableRow className="border-border hover:bg-transparent">
 <TableHead className="px-0 pb-2 text-left font-medium text-stone-600 dark:text-stone-300">
 {t('orders.product')}
 </TableHead>
 <TableHead className="px-0 pb-2 text-right font-medium text-stone-600 dark:text-stone-300">
 {t('orders.price')}
 </TableHead>
 <TableHead className="px-0 pb-2 text-right font-medium text-stone-600 dark:text-stone-300">
 {t('orders.quantity')}
 </TableHead>
 <TableHead className="px-0 pb-2 text-right font-medium text-stone-600 dark:text-stone-300">
 {t('orders.subtotal')}
 </TableHead>
 </TableRow>
 </TableHeader>
 <TableBody>
 {order.items.map((item, index) => (
 <TableRow
 key={`${item.name}-${index}`}
 className="border-stone-100 dark:border-stone-800 hover:bg-transparent last:border-b-0"
 >
 <TableCell className="px-0 py-3 text-foreground">{item.name}</TableCell>
 <TableCell className="px-0 py-3 text-right text-stone-700 dark:text-stone-300">
 {formatPrice(item.price)}
 </TableCell>
 <TableCell className="px-0 py-3 text-right text-stone-700 dark:text-stone-300">
 {item.quantity}
 </TableCell>
 <TableCell className="px-0 py-3 text-right font-medium text-foreground">
 {formatPrice(item.price * item.quantity)}
 </TableCell>
 </TableRow>
 ))}
 </TableBody>
 <TableFooter>
 {(order.shippingCost ?? 0) > 0 ? (
 <TableRow className="border-border hover:bg-transparent">
 <TableCell colSpan={3} className="px-0 pt-3 text-right text-stone-700 dark:text-stone-300">
 {t('orderLink.shipping')}
 </TableCell>
 <TableCell className="px-0 pt-3 text-right text-stone-700 dark:text-stone-300">
 {formatPrice(order.shippingCost ?? 0)}
 </TableCell>
 </TableRow>
 ) : null}
 {(order.codFee ?? 0) > 0 ? (
 <TableRow className="border-border hover:bg-transparent">
 <TableCell colSpan={3} className="px-0 text-right text-stone-700 dark:text-stone-300">
 {t('orderLink.codFee')}
 </TableCell>
 <TableCell className="px-0 text-right text-stone-700 dark:text-stone-300">
 {formatPrice(order.codFee ?? 0)}
 </TableCell>
 </TableRow>
 ) : null}
 <TableRow className="border-t-2 border-border hover:bg-transparent">
 <TableCell colSpan={3} className="px-0 pt-3 text-right font-semibold text-stone-800 dark:text-stone-100">
 {t('orders.total')}
 </TableCell>
 <TableCell className="px-0 pt-3 text-right font-bold text-foreground text-base">
 {formatPrice(order.total)}
 </TableCell>
 </TableRow>
 </TableFooter>
 </Table>
 </div>
 </Card>

 <Dialog
 open={cancelOpen}
 onOpenChange={(open) => {
 if (!open && !busy) setCancelOpen(false);
 }}
 >
 <DialogContent>
 <DialogHeader>
 <DialogTitle>{t('orders.cancelDialogTitle')}</DialogTitle>
 </DialogHeader>
 <form
 onSubmit={async (event) => {
 event.preventDefault();
 if (busy || !cancelRequestId.current || !token) return;
 setBusy(true);
 try {
 await cancelByAccessToken({
 requestId: cancelRequestId.current,
 token,
 ...(cancelReason.trim()
 ? { reason: cancelReason.trim() }
 : {}),
 });
 cancelRequestId.current = null;
 setCancelOpen(false);
 toast.success(t('orders.cancelSuccess'));
 } catch (mutationError) {
 toast.error(
 backendMessage(mutationError, t('orders.cancelError')),
 );
 } finally {
 setBusy(false);
 }
 }}
 className="space-y-4"
 >
 <p className="text-sm text-stone-600 dark:text-stone-300">
 {t('orders.cancelExplain')}
 {order.paymentMethod !== 'cod' && order.paymentConfirmed
 ? ` ${t('orders.cancelExplainRefund')}`
 : ''}
 </p>
 <div>
 <Label htmlFor="guest-cancel-reason">
 {t('orders.cancelReasonOptional')}
 </Label>
 <Textarea
 id="guest-cancel-reason"
 value={cancelReason}
 onChange={(event) => setCancelReason(event.target.value)}
 rows={3}
 maxLength={300}
 className="mt-1 w-full rounded-lg px-3 py-2"
 />
 </div>
 <div className="flex justify-end gap-2">
 <Button
 type="button"
 variant="outline"
 disabled={busy}
 onClick={() => setCancelOpen(false)}
 >
 {t('orders.dismiss')}
 </Button>
 <Button type="submit" variant="destructive" disabled={busy}>
 {t('orders.confirmCancel')}
 </Button>
 </div>
 </form>
 </DialogContent>
 </Dialog>
 </div>
 );
};

export default OrderStatus;
