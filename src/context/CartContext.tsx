import React, { createContext, useContext, useReducer, useEffect, useCallback, useState } from 'react';
import { toast } from '@/components/ui/sonner';
import { trackAnalytics } from '../utils/analytics.utils';
import type { CartItem, CartState, CartAction, CartContextType, CartStockNotice, CartStockUpdate } from '../types/cart.types';

export type { CartItem } from '../types/cart.types';

const CartContext = createContext<CartContextType | undefined>(undefined);

const cartReducer = (state: CartState, action: CartAction): CartState => {
 switch (action.type) {
 case 'ADD_ITEM': {
 const existingItem = state.items.find(item => item.id === action.payload.id);
 if (existingItem) {
 return {
 ...state,
 items: state.items.map(item =>
 item.id === action.payload.id
 ? { ...item, quantity: item.quantity + action.payload.quantity }
 : item
 ),
 };
 }
 return {
 ...state,
 items: [...state.items, action.payload],
 };
 }
 case 'REMOVE_ITEM':
 return {
 ...state,
 items: state.items.filter(item => item.id !== action.payload),
 };
 case 'UPDATE_QUANTITY':
 return {
 ...state,
 items: state.items.map(item =>
 item.id === action.payload.id
 ? { ...item, quantity: action.payload.quantity }
 : item
 ),
 };
 case 'SYNC_STOCK': {
 const updates = new Map(action.payload.map(update => [update.productId, update]));
 let changed = false;
 const items = state.items.map(item => {
 const update = updates.get(item.id);
 if (!update) {
 return item;
 }
 const nextStock = update.availableStock ?? undefined;
 const tracked = nextStock !== undefined;
 const nextUnavailable = !update.sellable || nextStock === 0;
 let nextQuantity = item.quantity;
 if (!nextUnavailable && nextStock !== undefined && item.quantity > nextStock) {
 nextQuantity = nextStock;
 }
 if (
 nextStock === item.stock &&
 tracked === (item.trackStock ?? true) &&
 nextUnavailable === (item.unavailable ?? false) &&
 nextQuantity === item.quantity
 ) {
 return item;
 }
 changed = true;
 return {
 ...item,
 stock: nextStock,
 trackStock: tracked,
 unavailable: nextUnavailable,
 quantity: nextQuantity,
 };
 });
 return changed ? { ...state, items } : state;
 }
 case 'CLEAR_CART':
 return {
 ...state,
 items: [],
 };
 default:
 return state;
 }
};

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
 const [state, dispatch] = useReducer(cartReducer, { items: [] }, () => {
 // Initialize state from localStorage
 const savedCart = localStorage.getItem('cart');
 return savedCart ? JSON.parse(savedCart) : { items: [] };
 });

 const [stockNotices, setStockNotices] = useState<CartStockNotice[]>([]);

 const totalItems = state.items.reduce((total, item) => total + item.quantity, 0);
 const hasUnavailableItems = state.items.some(item => item.unavailable ?? false);

 // Save to localStorage whenever cart state changes
 useEffect(() => {
 localStorage.setItem('cart', JSON.stringify(state));
 }, [state]);

 const addItem = (item: Omit<CartItem, 'quantity'>, stock?: number, trackStock?: boolean, quantity = 1): boolean => {
 // Check if stock tracking is enabled (default to true if undefined)
 const isTrackingStock = trackStock ?? true;
 
 if (!isTrackingStock) {
 dispatch({ type: 'ADD_ITEM', payload: { ...item, quantity, stock, trackStock } });
 trackAnalytics('add_to_cart', { product_id: item.id, quantity, surface: 'storefront' });
 toast.success(`${item.name} a fost adăugat în coș`, { duration: 3000 });
 return true;
 }

 // Get current quantity in cart
 const existingItem = state.items.find(cartItem => cartItem.id === item.id);
 const currentQuantityInCart = existingItem ? existingItem.quantity : 0;
 const availableStock = stock ?? 0;

 // Check if adding the requested amount would exceed stock
 if (currentQuantityInCart + quantity > availableStock) {
 toast.error(`Stoc insuficient! Doar ${availableStock} disponibil${availableStock !== 1 ? 'e' : ''}.`, { duration: 3000 });
 return false;
 }

 dispatch({ type: 'ADD_ITEM', payload: { ...item, quantity, stock, trackStock } });
 trackAnalytics('add_to_cart', { product_id: item.id, quantity, surface: 'storefront' });
 toast.success(`${item.name} a fost adăugat în coș`, { duration: 3000 });
 return true;
 };

 const removeItem = (id: string) => {
 dispatch({ type: 'REMOVE_ITEM', payload: id });
 setStockNotices(prev => prev.filter(notice => notice.id !== id));
 };

 const syncStock = (updates: CartStockUpdate[]) => {
 const updateMap = new Map(updates.map(update => [update.productId, update]));
 const newNotices: CartStockNotice[] = [];
 for (const item of state.items) {
 const update = updateMap.get(item.id);
 if (!update) {
 continue;
 }
 const availableStock = update.availableStock;
 const unavailable = !update.sellable || availableStock === 0;
 if (unavailable && !(item.unavailable ?? false)) {
 newNotices.push({ id: item.id, name: item.name, kind: 'unavailable' });
 } else if (
 !unavailable &&
 availableStock !== null &&
 item.quantity > availableStock
 ) {
 newNotices.push({
 id: item.id,
 name: item.name,
 kind: 'reduced',
 from: item.quantity,
 to: availableStock,
 });
 }
 }
 if (newNotices.length > 0) {
 setStockNotices(prev => {
 const byId = new Map(prev.map(notice => [notice.id, notice]));
 for (const notice of newNotices) {
 byId.set(notice.id, notice);
 }
 return [...byId.values()];
 });
 for (const notice of newNotices) {
 toast.warning(
 notice.kind === 'reduced'
 ? `Stocul pentru ${notice.name} s-a modificat. Am ajustat cantitatea de la ${notice.from} la ${notice.to}.`
 : `${notice.name} nu mai este în stoc. Scoate produsul din coș pentru a continua.`,
 { duration: 4000 }
 );
 }
 }
 dispatch({ type: 'SYNC_STOCK', payload: updates });
 };

 const dismissStockNotices = useCallback(() => {
 setStockNotices([]);
 }, []);

 const updateQuantity = (id: string, quantity: number) => {
 if (quantity <= 0) {
 return;
 }

 const item = state.items.find(cartItem => cartItem.id === id);
 if (!item) {
 return;
 }

 // Check if stock tracking is enabled (default to true if undefined)
 const isTrackingStock = item.trackStock ?? true;
 
 if (!isTrackingStock) {
 dispatch({ type: 'UPDATE_QUANTITY', payload: { id, quantity } });
 return;
 }

 const availableStock = item.stock ?? 0;
 
 // Prevent exceeding available stock
 if (quantity > availableStock) {
 toast.error(`Stoc insuficient! Doar ${availableStock} disponibil${availableStock !== 1 ? 'e' : ''}.`, { duration: 3000 });
 return;
 }

 dispatch({ type: 'UPDATE_QUANTITY', payload: { id, quantity } });
 };

 const clearCart = useCallback(() => {
 dispatch({ type: 'CLEAR_CART' });
 localStorage.removeItem('cart');
 }, []);

 return (
 <CartContext.Provider value={{ state, addItem, removeItem, updateQuantity, clearCart, syncStock, stockNotices, dismissStockNotices, hasUnavailableItems, totalItems }}>
 {children}
 </CartContext.Provider>
 );
};

export const useCart = () => {
 const context = useContext(CartContext);
 if (context === undefined) {
 throw new Error('useCart must be used within a CartProvider');
 }
 return context;
};
