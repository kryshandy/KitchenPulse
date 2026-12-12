import { Router, type Response } from 'express';
import { config } from '../../config';
import { authenticate } from '../../shared/auth';
import { AppError } from '../../shared/errors';
import {
  identifierKey,
  limitPasswordChange,
  limitRefresh,
  limitRegister,
  limitResetPassword,
  loginFailureRateLimiter,
  loginIpRateLimiter,
  requestIp,
  throwTooManyRequests,
} from '../../shared/rateLimit';
import { validateBody } from '../../shared/validate';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
} from './auth.schemas';
import {
  changePassword,
  getUser,
  loginUser,
  logoutSession,
  refreshSession,
  registerUser,
  resetPassword,
  type SessionResult,
} from './auth.service';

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

authRouter.post('/register', limitRegister, validateBody(registerSchema), async (req, res) => {
  sendSession(res, await registerUser(req.body as RegisterInput, req.get('user-agent')), 201);
});

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const { identifier, password } = req.body as LoginInput;
  const ip = requestIp(req);
  const idKey = identifierKey(identifier);

  const ipCheck = loginIpRateLimiter.peek(ip);
  const failureCheck = loginFailureRateLimiter.peek(idKey);
  if (!ipCheck.allowed || !failureCheck.allowed) {
    const retryAfterSeconds = Math.max(
      ipCheck.allowed ? 0 : ipCheck.retryAfterSeconds,
      failureCheck.allowed ? 0 : failureCheck.retryAfterSeconds,
    );
    throwTooManyRequests(res, retryAfterSeconds);
  }

  loginIpRateLimiter.record(ip);
  let session: SessionResult;
  try {
    session = await loginUser(identifier, password, req.get('user-agent'));
  } catch (err) {
    if (err instanceof AppError && err.status === 401 && err.code === 'invalid_credentials') {
      // Un identifiant inconnu et un mot de passe faux incrémentent pareil, sans révéler lequel.
      loginFailureRateLimiter.record(idKey);
    }
    throw err;
  }
  sendSession(res, session);
});

authRouter.post('/refresh', limitRefresh, async (req, res) => {
  sendSession(res, await refreshSession(readCookie(req.headers.cookie, COOKIE), req.get('user-agent')));
});

authRouter.post(
  '/change-password',
  authenticate,
  limitPasswordChange,
  validateBody(changePasswordSchema),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body as ChangePasswordInput;
    await changePassword(req.user!.id, currentPassword, newPassword);
    res.sendStatus(204);
  },
);

authRouter.post('/reset-password', limitResetPassword, validateBody(resetPasswordSchema), async (req, res) => {
  const { code, newPassword } = req.body as ResetPasswordInput;
  await resetPassword(code, newPassword);
  res.sendStatus(204);
});

authRouter.post('/logout', async (req, res) => {
  await logoutSession(readCookie(req.headers.cookie, COOKIE));
  res.clearCookie(COOKIE, { path: COOKIE_PATH });
  res.sendStatus(204);
});

authRouter.get('/me', authenticate, async (req, res) => {
  res.json({ user: await getUser(req.user!.id) });
});