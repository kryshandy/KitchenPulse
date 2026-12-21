import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderTicket } from './OrderTicket';
import type { BoardOrder } from '../lib/types';

function makeOrder(overrides: Partial<BoardOrder> = {}): BoardOrder {
  return {
    id: 'o1',
    number: '003',
    status: 'ready',
    serviceType: 'dine_in',
    tableNumber: 7,
    guestName: 'Marie',
    notes: 'Allergie arachide',
    createdAt: new Date().toISOString(),
    items: [{ name: 'Poulet', quantity: 3 }],
    ...overrides,
  };
}

describe('OrderTicket', () => {
  it('affiche le bon avec numéro, table, plats et note', () => {
    const onAction = vi.fn();
    render(<OrderTicket order={makeOrder()} actionLabel="Marquer servie" onAction={onAction} busy={false} />);

    expect(screen.getByText('#003')).toBeInTheDocument();
    expect(screen.getByText('Table 7')).toBeInTheDocument();
    expect(screen.getByText('3 ×')).toBeInTheDocument();
    expect(screen.getByText('Poulet')).toBeInTheDocument();
    expect(screen.getByText('Note : Allergie arachide')).toBeInTheDocument();
  });

  it('affiche le mode de service à emporter sans table', () => {
    const onAction = vi.fn();
    render(<OrderTicket order={makeOrder({ serviceType: 'takeaway', tableNumber: null })} actionLabel="Encaisser" onAction={onAction} busy={false} />);

    expect(screen.getAllByText('À emporter')).toHaveLength(2);
  });

  it('appelle l’action principale une seule fois', () => {
    const onAction = vi.fn();
    render(<OrderTicket order={makeOrder()} actionLabel="Encaisser (cash)" onAction={onAction} busy={false} />);

    fireEvent.click(screen.getByRole('button', { name: /Encaisser \(cash\)/ }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('désactive le bouton quand une action est en cours', () => {
    render(<OrderTicket order={makeOrder()} actionLabel="Marquer servie" onAction={vi.fn()} busy={true} />);

    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('…');
  });
});
