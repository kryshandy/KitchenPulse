import { beforeEach, describe, expect, it } from 'vitest';
import { cartCount, cartTotalXaf, clearCart, readCart, writeCart } from './cart';

describe('cart storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores and reads cart lines per restaurant', () => {
    writeCart('demo-resto', [
      { dishId: 'd1', name: 'Poulet', priceXaf: 2500, quantity: 2 },
      { dishId: 'd2', name: 'Jus', priceXaf: 500, quantity: 1 },
    ]);
    expect(readCart('demo-resto')).toHaveLength(2);
    expect(cartCount(readCart('demo-resto'))).toBe(3);
    expect(cartTotalXaf(readCart('demo-resto'))).toBe(5500);
  });

  it('clears cart', () => {
    writeCart('demo-resto', [{ dishId: 'd1', name: 'Poulet', priceXaf: 2500, quantity: 1 }]);
    clearCart('demo-resto');
    expect(readCart('demo-resto')).toEqual([]);
  });

  it('ignores invalid stored data', () => {
    localStorage.setItem('kp_cart_demo-resto', '{bad json');
    expect(readCart('demo-resto')).toEqual([]);
  });
});
