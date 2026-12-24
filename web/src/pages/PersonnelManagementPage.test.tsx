import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { PersonnelManagementPage } from './PersonnelManagementPage';
import type { Member } from '../lib/types';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      get: (...args: unknown[]) => mockGet(...args),
      post: (...args: unknown[]) => mockPost(...args),
      patch: (...args: unknown[]) => mockPatch(...args),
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
        <MemoryRouter initialEntries={['/r/demo-resto/gestion/personnel']}>
          <Routes>
            <Route path="/r/:slug/gestion/personnel" element={<PersonnelManagementPage />} />
          </Routes>
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('PersonnelManagementPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
  });

  it('affiche la liste des membres', async () => {
    const members: Member[] = [
      { id: 'u1', firstName: 'Jean', lastName: 'Dupont', role: 'owner', isActive: true },
      { id: 'u2', firstName: 'Marie', lastName: 'Curie', role: 'waiter', isActive: true },
    ];
    mockGet.mockResolvedValue({ members });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Jean Dupont')).toBeInTheDocument();
    });
    expect(screen.getByText('Marie Curie')).toBeInTheDocument();
    expect(screen.getByText('owner')).toBeInTheDocument();
  });

  it('crée une invitation via l’API', async () => {
    mockGet.mockResolvedValue({ members: [] });
    mockPost.mockResolvedValue({ invitation: { code: 'abc123', role: 'waiter', expiresAt: '2026-01-02T00:00:00Z' } });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucun membre.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Inviter' }));
    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/r/demo-resto/invitations',
        { role: 'waiter' },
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
    mockGet.mockResolvedValue({ members: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Aucun membre.')).toBeInTheDocument();
    });

    const fixedWidthInputs = screen.queryAllByRole('textbox')
      .concat(screen.queryAllByRole('combobox'))
      .filter((input) => {
        const style = input.getAttribute('style') || '';
        const match = style.match(/width:\s*(\d+)px/);
        return match && parseInt(match[1], 10) > 360;
      });
    expect(fixedWidthInputs).toHaveLength(0);
  });
});
