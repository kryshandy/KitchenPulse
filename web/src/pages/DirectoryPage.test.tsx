import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DirectoryPage } from './DirectoryPage';

const mockGet = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: { ...actual.api, get: (...args: unknown[]) => mockGet(...args) },
  };
});

describe('DirectoryPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('garde le champ de recherche quand aucun résultat ne correspond', async () => {
    mockGet.mockResolvedValue({ restaurants: [] });

    render(
      <MemoryRouter>
        <DirectoryPage />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText('Rechercher un restaurant') as HTMLInputElement;
    expect(input).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'inexistant' } });
    expect(input.value).toBe('inexistant');

    expect(await screen.findByText('Aucun restaurant trouvé')).toBeInTheDocument();
    expect((screen.getByLabelText('Rechercher un restaurant') as HTMLInputElement).value).toBe('inexistant');
  });

  it('affiche le titre, la recherche et les boutons en tout temps', async () => {
    mockGet.mockResolvedValue({ restaurants: [] });

    render(
      <MemoryRouter>
        <DirectoryPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: /Commander/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Rechercher un restaurant')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Créer mon restaurant/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Mes commandes/i })).toBeInTheDocument();
  });
});
