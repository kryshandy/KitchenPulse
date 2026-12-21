import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../app/ThemeContext';
import { NotificationsProvider } from '../app/NotificationsContext';
import { RestaurantPage } from './RestaurantPage';
import { DishCard } from '../components/DishCard';
import { CartDrawer } from '../components/CartDrawer';
import type { MenuDish } from '../lib/types';

const mockGet = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: { ...actual.api, get: (...args: unknown[]) => mockGet(...args) },
  };
});

const restaurant = {
  id: 'r1',
  slug: 'demo-resto',
  name: 'Chez Demo',
  city: 'Yaoundé',
  address: 'Rue du marché',
  currency: 'XAF',
  offersDineIn: true,
  offersTakeaway: true,
  offersDelivery: false,
  status: 'active',
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const dish: MenuDish = {
  id: 'd1',
  categoryId: 'c1',
  name: 'Beignets de plantain',
  description: 'Croustillants et chauds',
  priceXaf: 1500,
  imageKey: null,
  imageUrl: null,
  prepMinutes: 10,
};

const dishB: MenuDish = { ...dish, id: 'd2', name: 'Autre plat', priceXaf: 1000 };

const menu = [
  {
    id: 'c1',
    name: 'Entrées',
    sortOrder: 1,
    dishes: [dish],
  },
];

function renderPage() {
  return render(
    <ThemeProvider>
      <NotificationsProvider>
        <MemoryRouter initialEntries={['/r/demo-resto']}>
          <RestaurantPage />
        </MemoryRouter>
      </NotificationsProvider>
    </ThemeProvider>,
  );
}

describe('RestaurantPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('affiche le chargement puis le menu avec un plat', async () => {
    mockGet.mockResolvedValueOnce(restaurant).mockResolvedValueOnce({ menu });

    renderPage();

    expect(screen.getByText(/Chargement…/)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Beignets de plantain')).toBeInTheDocument();
    });
  });

  it('le panier compte les quantités et non le nombre de lignes', async () => {
    mockGet.mockResolvedValueOnce(restaurant).mockResolvedValueOnce({
      menu: [{ id: 'c1', name: 'Entrées', sortOrder: 1, dishes: [dish, dishB] }],
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Beignets de plantain')).toBeInTheDocument();
    });

    // Ajoute 2 unités du premier plat
    const addButtons = screen.getAllByRole('button', { name: 'Ajouter' });
    fireEvent.click(addButtons[0]);
    // Le bouton devient "+" après la première ajout : on clique sur "+"
    fireEvent.click(screen.getByRole('button', { name: /Augmenter Beignets de plantain/ }));

    // La barre du panier doit compter 2 articles (quantités), pas 1 ligne
    expect(await screen.findByText('2 article(s)')).toBeInTheDocument();
  });
});

describe('DishCard', () => {
  it('le bouton moins retire une seule unité (onDecrement)', () => {
    const onDecrement = vi.fn();
    const onAdd = vi.fn();

    render(
      <DishCard dish={dish} quantity={2} onAdd={onAdd} onDecrement={onDecrement} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Diminuer Beignets de plantain/ }));
    expect(onDecrement).toHaveBeenCalledWith('d1');
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('CartDrawer', () => {
  it('le bouton Passer la commande appelle onCheckout', () => {
    const onCheckout = vi.fn();

    render(
      <CartDrawer
        lines={[{ dishId: 'd1', name: 'Beignets de plantain', priceXaf: 1500, quantity: 2 }]}
        onChangeQty={vi.fn()}
        onRemove={vi.fn()}
        onCheckout={onCheckout}
        open
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Passer la commande/ }));
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });
});
