import type React from 'react';
import { XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCart } from '../../context/CartContext';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

export const CartStockNotice: React.FC = () => {
 const { t } = useTranslation();
 const { stockNotices = [], dismissStockNotices } = useCart();

 if (stockNotices.length === 0) {
 return null;
 }

 return (
 <Alert
 role="status"
 aria-live="polite"
 className="mb-8 flex items-center justify-between border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 [&>svg]:text-amber-800 dark:[&>svg]:text-amber-300"
 >
 <AlertDescription className="text-sm text-amber-800 dark:text-amber-300">
 <ul className="space-y-1">
 {stockNotices.map(notice => (
 <li key={notice.id}>
 {notice.kind === 'reduced'
 ? t('cart.stockReduced', { name: notice.name, from: notice.from, to: notice.to })
 : t('cart.stockUnavailable', { name: notice.name })}
 </li>
 ))}
 </ul>
 </AlertDescription>
 <Button
 variant="ghost"
 onClick={dismissStockNotices}
 aria-label={t('common.close')}
 className="h-auto w-auto shrink-0 p-0 text-amber-800 dark:text-amber-300 hover:bg-transparent hover:text-amber-600 dark:hover:text-amber-400 [&_svg]:size-4"
 >
 <XCircle className="w-4 h-4" />
 </Button>
 </Alert>
 );
};
