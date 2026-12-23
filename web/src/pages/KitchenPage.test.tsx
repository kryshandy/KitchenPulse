import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { KitchenPage } from './KitchenPage';
import type { BoardOrder, OrderStatus } from '../lib/types';

const mockGet = vi.fn();
const mockPatch = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: { ...actual.api, get: (...args: unknown[]) => mockGet(...args), patch: (...args: unknown[]) => mockPatch(...args) },
  };
});

vi.mock('../lib/socket', () => ({
  realtime: {
    connect: vi.fn(() => ({})),
    joinRestaurant: vi.fn(),
    on: vi.fn(() => vi.fn()),
    onReconnect: vi.fn(() => vi.fn()),
  },
}));

function renderPage() {
  return render(
    <ThemeProvider>
      <NotificationsProvider>
        <MemoryRouter initialEntries={['/r/demo-resto/cuisine']}>
          <Routes>
            <Route path="/r/:slug/cuisine" element={<KitchenPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('KitchenPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPatch.mockReset();
  });

  it('affiche le bon de commande avec numéro, table et plats', async () => {
    const order: BoardOrder = {
      id: 'o1',
      number: '001',
      status: 'received',
      serviceType: 'dine_in',
      tableNumber: 5,
      guestName: 'Jean',
      notes: 'Sans sel',
      createdAt: '2026-01-01T12:00:00.000Z',
      items: [{ name: 'Beignets de plantain', quantity: 2 }],
    };
    mockGet.mockResolvedValue({ orders: [order] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('#001')).toBeInTheDocument();
    });
    expect(screen.getByText('Table 5')).toBeInTheDocument();
    expect(screen.getByText('2 ×')).toBeInTheDocument();
    expect(screen.getByText('Beignets de plantain')).toBeInTheDocument();
  });

  it.each([
    ['received', 'Commencer', 'preparing'],
    ['preparing', 'Marquer prête', 'ready'],
    ['ready', 'Marquer servie', 'served'],
  ])('affiche le libellé d’action %s pour une commande %s et passe au statut %s', async (status, label, nextStatus) => {
    const s = status as OrderStatus;
    const ns = nextStatus as OrderStatus;
    const order: BoardOrder = {
      id: 'o1',
      number: '001',
      status: s,
      serviceType: 'dine_in',
      tableNumber: 5,
      guestName: null,
      notes: null,
      createdAt: '2026-01-01T12:00:00.000Z',
      items: [{ name: 'Plat', quantity: 1 }],
    };
    mockGet.mockResolvedValue({ orders: [order] });
    mockPatch.mockResolvedValue({});

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('#001')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith(
        '/api/v1/r/demo-resto/orders/o1/status',
        { status: ns },
        { auth: true },
      );
    });
  });

  it('affiche le bandeau d’erreur quand l’API échoue', async () => {
    mockGet.mockRejectedValue(new Error('Boom'));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Boom/)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
  });
});
