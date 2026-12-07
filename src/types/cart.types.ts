export interface CartItem {
 id: string;
 name: string;
 price: number;
 image: string;
 quantity: number;
 stock?: number;
 trackStock?: boolean;
 unavailable?: boolean;
}

export interface CartState {
 items: CartItem[];
}

export interface CartStockUpdate {
 productId: string;
 sellable: boolean;
 availableStock: number | null;
}

export type CartStockNotice =
 | { id: string; name: string; kind: 'reduced'; from: number; to: number }
 | { id: string; name: string; kind: 'unavailable' };

export type CartAction =
 | { type: 'ADD_ITEM'; payload: CartItem }
 | { type: 'REMOVE_ITEM'; payload: string }
 | { type: 'UPDATE_QUANTITY'; payload: { id: string; quantity: number } }
 | { type: 'SYNC_STOCK'; payload: CartStockUpdate[] }
 | { type: 'CLEAR_CART' };

export interface CartContextType {
 state: CartState;
 addItem: (item: Omit<CartItem, 'quantity'>, stock?: number, trackStock?: boolean, quantity?: number) => boolean;
 removeItem: (id: string) => void;
 updateQuantity: (id: string, quantity: number) => void;
 clearCart: () => void;
 syncStock: (updates: CartStockUpdate[]) => void;
 stockNotices: CartStockNotice[];
 dismissStockNotices: () => void;
 hasUnavailableItems: boolean;
 totalItems: number;
}
