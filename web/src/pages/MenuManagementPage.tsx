import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import { formatXaf } from '../lib/format';
import { fr } from '../i18n/fr';
import type { Category, Dish } from '../lib/types';

export function MenuManagementPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [catError, setCatError] = useState<string | null>(null);
  const [dishError, setDishError] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatSort, setNewCatSort] = useState('0');
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatSort, setEditCatSort] = useState('');

  const cats = useAsyncData(
    () => api.get<{ categories: Category[] }>(`/api/v1/r/${encodeURIComponent(slug)}/categories`, { auth: true }),
    [slug],
  );
  const dishes = useAsyncData(
    () => api.get<{ dishes: Dish[] }>(`/api/v1/r/${encodeURIComponent(slug)}/dishes`, { auth: true }),
    [slug],
  );

  const categories = cats.data?.categories ?? [];
  const allDishes = dishes.data?.dishes ?? [];

  const catLoading = cats.loading;
  const catErr = cats.error;
  const dishLoading = dishes.loading;
  const dishErr = dishes.error;

  const createCategory = useCallback(async () => {
    setCatError(null);
    try {
      await api.post(`/api/v1/r/${encodeURIComponent(slug)}/categories`, {
        name: newCatName.trim(),
        sortOrder: parseInt(newCatSort, 10) || 0,
      }, { auth: true });
      setNewCatName('');
      setNewCatSort('0');
      void cats.reload();
    } catch (err) {
      setCatError(getErrorMessage(err));
    }
  }, [slug, newCatName, newCatSort, cats]);

  const updateCategory = useCallback(async (id: string) => {
    setCatError(null);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/categories/${encodeURIComponent(id)}`, {
        name: editCatName.trim(),
        sortOrder: parseInt(editCatSort, 10) || 0,
      }, { auth: true });
      setEditCatId(null);
      void cats.reload();
    } catch (err) {
      setCatError(getErrorMessage(err));
    }
  }, [slug, editCatId, editCatName, editCatSort, cats]);

  const deleteCategory = useCallback(async (id: string) => {
    if (!window.confirm('Supprimer cette catégorie ?')) return;
    setCatError(null);
    try {
      await api.del(`/api/v1/r/${encodeURIComponent(slug)}/categories/${encodeURIComponent(id)}`, { auth: true });
      void cats.reload();
    } catch (err) {
      setCatError(getErrorMessage(err));
    }
  }, [slug, cats]);

  const createDish = useCallback(async (categoryId: string) => {
    setDishError(null);
    try {
      await api.post(`/api/v1/r/${encodeURIComponent(slug)}/dishes`, {
        categoryId,
        name: '',
        priceXaf: 0,
        isAvailable: true,
        isPublished: false,
      }, { auth: true });
      void dishes.reload();
    } catch (err) {
      setDishError(getErrorMessage(err));
    }
  }, [slug, dishes]);

  const updateDish = useCallback(async (dishId: string, updates: Partial<Dish>) => {
    setDishError(null);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/dishes/${encodeURIComponent(dishId)}`, updates, { auth: true });
      void dishes.reload();
    } catch (err) {
      setDishError(getErrorMessage(err));
    }
  }, [slug, dishes]);

  const deleteDish = useCallback(async (dishId: string) => {
    if (!window.confirm('Supprimer ce plat ?')) return;
    setDishError(null);
    try {
      await api.del(`/api/v1/r/${encodeURIComponent(slug)}/dishes/${encodeURIComponent(dishId)}`, { auth: true });
      void dishes.reload();
    } catch (err) {
      setDishError(getErrorMessage(err));
    }
  }, [slug, dishes]);

  if (catLoading || dishLoading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }
  if (catErr || dishErr) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(catErr ?? dishErr)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => { void cats.reload(); void dishes.reload(); }}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.95rem' }}>
          ← {fr.nav.directory}
        </Link>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Gestion de la carte</h1>
      </header>

      <div style={{ display: 'grid', gap: '1.5rem' }}>
        {/* Catégories */}
        <section className="card" style={{ padding: '1rem' }}>
          <div className="mobile-wrap" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Catégories</h2>
            <button type="button" className="btn btn-primary" onClick={createCategory} disabled={!newCatName.trim()}>
              + Catégorie
            </button>
          </div>
          {catError && <p className="error-text" style={{ margin: '0 0 0.75rem' }}>{catError}</p>}
          <div className="mobile-col" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <label style={{ fontWeight: 600, fontSize: '0.9rem' }}>Nom de la catégorie</label>
            <input
              className="input mobile-full"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Nom de la catégorie"
              maxLength={80}
            />
            <div className="mobile-col" style={{ display: 'flex', gap: '0.5rem' }}>
              <label style={{ fontWeight: 600, fontSize: '0.9rem' }}>Ordre</label>
              <input
                className="input mobile-full"
                style={{ width: '90px' }}
                type="number"
                value={newCatSort}
                onChange={(e) => setNewCatSort(e.target.value)}
                placeholder="Ordre"
              />
            </div>
          </div>
          <div className="mobile-col" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="list-row"
                style={{ padding: '0.5rem', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
              >
                {editCatId === cat.id ? (
                  <>
                    <input
                      className="input mobile-full"
                      style={{ flex: 1 }}
                      value={editCatName}
                      onChange={(e) => setEditCatName(e.target.value)}
                      maxLength={80}
                    />
                    <input
                      className="input mobile-full"
                      style={{ width: '90px' }}
                      type="number"
                      value={editCatSort}
                      onChange={(e) => setEditCatSort(e.target.value)}
                    />
                    <button type="button" className="btn btn-secondary" onClick={() => updateCategory(cat.id)}>Enregistrer</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setEditCatId(null)}>Annuler</button>
                  </>
                ) : (
                  <>
                    <div className="mobile-col" style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, overflowWrap: 'break-word' }}>{cat.name}</span>
                        <span className="muted" style={{ fontSize: '0.85rem' }}>{cat.sortOrder}</span>
                      </div>
                    </div>
                    <div className="list-row-actions">
                      <button type="button" className="btn btn-secondary" onClick={() => { setEditCatId(cat.id); setEditCatName(cat.name); setEditCatSort(String(cat.sortOrder)); }}>
                        Modifier
                      </button>
                      <button type="button" className="btn btn-danger" onClick={() => deleteCategory(cat.id)}>Supprimer</button>
                    </div>
                  </>
                )}
              </div>
            ))}
            {categories.length === 0 && <p className="muted">Aucune catégorie.</p>}
          </div>
        </section>

        {/* Plats */}
        <section className="card" style={{ padding: '1rem' }}>
          <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Plats</h2>
          {dishError && <p className="error-text" style={{ margin: '0 0 0.75rem' }}>{dishError}</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {allDishes.map((dish) => {
              const cat = categories.find((c) => c.id === dish.categoryId);
              return (
                <div
                  key={dish.id}
                  className="list-row"
                  style={{ padding: '0.5rem', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                >
                  <div className="mobile-col" style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, overflowWrap: 'break-word' }}>{dish.name}</span>
                      <span className="muted" style={{ fontSize: '0.85rem' }}>{cat?.name ?? '—'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.25rem' }}>
                      <span style={{ fontWeight: 800 }}>{formatXaf(dish.priceXaf)}</span>
                      <span className="muted" style={{ fontSize: '0.85rem' }}>{dish.isPublished ? 'Publié' : 'Brouillon'} · {dish.isAvailable ? 'Disponible' : 'Indisponible'}</span>
                    </div>
                  </div>
                  <div className="list-row-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => updateDish(dish.id, { isAvailable: !dish.isAvailable })}
                      disabled={dishLoading}
                    >
                      {dish.isAvailable ? 'Indisponible' : 'Disponible'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => updateDish(dish.id, { isPublished: !dish.isPublished })}
                      disabled={dishLoading}
                    >
                      {dish.isPublished ? 'Retirer' : 'Publier'}
                    </button>
                    <button type="button" className="btn btn-danger" onClick={() => deleteDish(dish.id)}>Supprimer</button>
                  </div>
                </div>
              );
            })
            }
            {allDishes.length === 0 && <p className="muted">Aucun plat.</p>}
            <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className="btn btn-primary"
                  onClick={() => createDish(cat.id)}
                  style={{ minHeight: 36, padding: '0 0.75rem', fontSize: '0.9rem' }}
                >
                  + {cat.name}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
