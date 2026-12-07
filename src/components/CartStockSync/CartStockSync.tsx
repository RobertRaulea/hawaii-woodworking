import type React from 'react';
import { useCartStockSync } from '../../hooks/useCartStockSync';

export const CartStockSync: React.FC = () => {
 useCartStockSync();
 return null;
};
