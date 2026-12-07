import { useEffect, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useCart } from '../context/CartContext';

export const useCartStockSync = () => {
 const { state, syncStock } = useCart();

 const productIds = useMemo(
 () => [...new Set(state.items.map(item => item.id))],
 [state.items]
 );

 const availability = useQuery(
 api.cart.availability,
 productIds.length > 0 ? { productIds } : 'skip'
 );

 useEffect(() => {
 if (availability) {
 syncStock(availability);
 }
 }, [availability, syncStock]);
};
