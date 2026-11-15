import { Router, type Response } from 'express';
import { config } from '../../config';
import { authenticate } from '../../shared/auth';
import { validateBody } from '../../shared/validate';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from './auth.schemas';
import { getUser, loginUser, logoutSession, refreshSession, registerUser, type SessionResult } from './auth.service';

export const authRouter = Router();

const COOKIE = 'kp_refresh';
const COOKIE_PATH = '/api/v1/auth';

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

// Le jeton de rafraîchissement voyage dans un cookie httpOnly, illisible par le JavaScript de la page
function sendSession(res: Response, s: SessionResult, status = 200): void {
  res.cookie(COOKIE, s.refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    path: COOKIE_PATH,
    expires: s.refreshExpires,
  });
  res.status(status).json({ user: s.user, accessToken: s.accessToken, expiresIn: s.expiresIn });
}

authRouter.post('/register', validateBody(registerSchema), async (req, res) => {
  sendSession(res, await registerUser(req.body as RegisterInput, req.get('user-agent')), 201);
});

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const { identifier, password } = req.body as LoginInput;
  sendSession(res, await loginUser(identifier, password, req.get('user-agent')));
});

authRouter.post('/refresh', async (req, res) => {
  sendSession(res, await refreshSession(readCookie(req.headers.cookie, COOKIE), req.get('user-agent')));
});

authRouter.post('/logout', async (req, res) => {
  await logoutSession(readCookie(req.headers.cookie, COOKIE));
  res.clearCookie(COOKIE, { path: COOKIE_PATH });
  res.sendStatus(204);
});

authRouter.get('/me', authenticate, async (req, res) => {
  res.json({ user: await getUser(req.user!.id) });
});