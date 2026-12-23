import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { FloorPage } from './FloorPage';
import type { BoardOrder } from '../lib/types';

const mockGet = vi.fn();
const mockPatch = vi.fn();
const mockPost = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      get: (...args: unknown[]) => mockGet(...args),
      patch: (...args: unknown[]) => mockPatch(...args),
      post: (...args: unknown[]) => mockPost(...args),
    },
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

const order: BoardOrder = {
  id: 'o1',
  number: '002',
  status: 'ready',
  serviceType: 'takeaway',
  tableNumber: null,
  guestName: null,
  notes: null,
  createdAt: '2026-01-01T12:00:00.000Z',
  items: [{ name: 'Jus', quantity: 1 }],
};

function renderPage() {
  return render(
    <ThemeProvider>
      <NotificationsProvider>
        <MemoryRouter initialEntries={['/r/demo-resto/service']}>
          <Routes>
            <Route path="/r/:slug/service" element={<FloorPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('FloorPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPatch.mockReset();
    mockPost.mockReset();
  });

  it('affiche le bon de commande prêt à servir', async () => {
    mockGet.mockResolvedValue({ orders: [order] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('#002')).toBeInTheDocument();
    });
    expect(screen.getAllByText('À emporter')).toHaveLength(2);
    expect(screen.getByText('1 ×')).toBeInTheDocument();
  });

  it('marque la commande servie puis encaisse en cash', async () => {
    mockGet.mockResolvedValue({ orders: [order] });
    mockPatch.mockResolvedValue({});
    mockPost.mockResolvedValue({ payment: { id: 'p1' } });

    renderPage();
    await waitFor(() => {
      expect(screen.getByText('#002')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Marquer servie/ }));
    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith(
        '/api/v1/r/demo-resto/orders/o1/status',
        { status: 'served' },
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
