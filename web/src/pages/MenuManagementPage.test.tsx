import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { MenuManagementPage } from './MenuManagementPage';
import type { Category, Dish } from '../lib/types';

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
        <MemoryRouter initialEntries={['/r/demo-resto/gestion/carte']}>
          <Routes>
            <Route path="/r/:slug/gestion/carte" element={<MenuManagementPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('MenuManagementPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    mockDel.mockReset();
  });

  it('affiche la liste des catégories et des plats', async () => {
    const categories: Category[] = [
      { id: 'c1', name: 'Entrées', sortOrder: 1, version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ];
    const dishes: Dish[] = [
      { id: 'd1', categoryId: 'c1', name: 'Beignets de plantain', description: 'Croustillants', priceXaf: 1500, imageKey: null, imageUrl: null, prepMinutes: 10, isAvailable: true, isPublished: true, version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ];
    mockGet
      .mockResolvedValueOnce({ categories })
      .mockResolvedValueOnce({ dishes });

    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText('Entrées')[0]).toBeInTheDocument();
    });
    expect(screen.getByText('Beignets de plantain')).toBeInTheDocument();
    expect(screen.getByText(/500 FCFA/)).toBeInTheDocument();
  });

  it('crée une catégorie via l’API', async () => {
    mockGet.mockResolvedValue({ categories: [] }).mockResolvedValue({ dishes: [] });
    mockPost.mockResolvedValue({});

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucune catégorie.')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('Nom de la catégorie'), { target: { value: 'Desserts' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Catégorie' }));
    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/r/demo-resto/categories',
        { name: 'Desserts', sortOrder: 0 },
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
    mockGet.mockResolvedValue({ categories: [] }).mockResolvedValue({ dishes: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucune catégorie.')).toBeInTheDocument();
    });

    const fixedWidthInputs = screen.getAllByRole('textbox').filter((input) => {
      const style = input.getAttribute('style') || '';
      const match = style.match(/width:\s*(\d+)px/);
      return match && parseInt(match[1], 10) > 360;
    });
    expect(fixedWidthInputs).toHaveLength(0);
  });
});
