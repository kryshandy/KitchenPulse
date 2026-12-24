import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { TablesManagementPage } from './TablesManagementPage';
import type { DiningTable } from '../lib/types';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDel = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      get: (...args: unknown[]) => mockGet(...args),
      post: (...args: unknown[]) => mockPost(...args),
      patch: (...args: unknown[]) => mockPatch(...args),
      del: (...args: unknown[]) => mockDel(...args),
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

function renderPage() {
  return render(
    <ThemeProvider>
      <NotificationsProvider>
        <MemoryRouter initialEntries={['/r/demo-resto/gestion/tables']}>
          <Routes>
            <Route path="/r/:slug/gestion/tables" element={<TablesManagementPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('TablesManagementPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    mockDel.mockReset();
  });

  it('affiche la liste des tables', async () => {
    const tables: DiningTable[] = [
      { id: 't1', number: 1, capacity: 4, isActive: true, version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', qrToken: 'abc123', qrPath: '/r/demo-resto?t=abc123' },
    ];
    mockGet.mockResolvedValue({ tables });

    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText('Table 1')[0]).toBeInTheDocument();
    });
    expect(screen.getByText('4 places')).toBeInTheDocument();
  });

  it('crée une table via l’API', async () => {
    mockGet.mockResolvedValue({ tables: [] });
    mockPost.mockResolvedValue({});

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucune table.')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('Numéro'), { target: { value: '5' } });
    fireEvent.change(screen.getByPlaceholderText('Capacité'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Table' }));
    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/r/demo-resto/tables',
        { number: 5, capacity: 6 },
        { auth: true },
      );
    });
  });

  it('affiche une erreur quand l’API échoue', async () => {
    mockGet.mockRejectedValue(new Error('Boom'));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Boom/)).toBeInTheDocument();
    });
  });

  it('n’a aucun élément avec largeur fixe > 360px sur mobile', async () => {
    mockGet.mockResolvedValue({ tables: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucune table.')).toBeInTheDocument();
    });

    const fixedWidthInputs = screen.getAllByRole('textbox').filter((input) => {
      const style = input.getAttribute('style') || '';
      const match = style.match(/width:\s*(\d+)px/);
      return match && parseInt(match[1], 10) > 360;
    });
    expect(fixedWidthInputs).toHaveLength(0);
  });
});
