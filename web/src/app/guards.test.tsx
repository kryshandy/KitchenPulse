import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequireAuth, RequireRole } from './guards';

const mockUseAuth = vi.fn();
vi.mock('./AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const mockGet = vi.fn();
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: { ...actual.api, get: (...args: unknown[]) => mockGet(...args) },
  };
});

describe('RequireAuth', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockGet.mockReset();
  });

  it('redirects to login with safe next when not authenticated', () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: false, isLoading: false });
    render(
      <MemoryRouter initialEntries={['/compte?tab=1']}>
        <Routes>
          <Route path="/connexion" element={<div>LOGIN</div>} />
          <Route path="/compte" element={<RequireAuth><div>SECRET</div></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('LOGIN')).toBeInTheDocument();
  });

  it('renders children when authenticated', () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    render(
      <MemoryRouter initialEntries={['/compte']}>
        <Routes>
          <Route path="/compte" element={<RequireAuth><div>SECRET</div></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('SECRET')).toBeInTheDocument();
  });
});

describe('RequireRole', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockGet.mockReset();
  });

  it('blocks access when role is not allowed', async () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockGet.mockResolvedValue({ restaurant: { slug: 'demo-resto' }, role: 'customer' });

    render(
      <MemoryRouter initialEntries={['/r/demo-resto/cuisine']}>
        <Routes>
          <Route
            path="/r/:slug/cuisine"
            element={<RequireRole roles={['cook', 'manager', 'owner']}><div>KITCHEN</div></RequireRole>}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Accès refusé')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/api/v1/r/demo-resto/me', { auth: true });
  });

  it('renders children when role is allowed', async () => {
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockGet.mockResolvedValue({ restaurant: { slug: 'demo-resto' }, role: 'cook' });

    render(
      <MemoryRouter initialEntries={['/r/demo-resto/cuisine']}>
        <Routes>
          <Route
            path="/r/:slug/cuisine"
            element={<RequireRole roles={['cook', 'manager', 'owner']}><div>KITCHEN</div></RequireRole>}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('KITCHEN')).toBeInTheDocument();
  });
});
