import {
  clearOAuthStateCookie,
  clearSessionCookie,
  OAUTH_STATE_COOKIE_NAME,
  setOAuthStateCookie,
  setSessionCookie,
} from '../auth/session.js';
import { AppError } from '../lib/errors.js';
import { updateMeBodySchema } from '../schemas/common.js';
import {
  completeOAuthCallback,
  deleteParentAccount,
  revokeSession,
  startOAuthFlow,
  updateParentProfile,
} from '../services/auth.js';
import { deleteDemoDataForParent } from '../services/demo-seed.js';

export function registerAuthRoutes(app, { db, config, googleOAuth, guards }) {
  app.get(
    '/api/auth/google',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      const { authUrl, stateHash } = await startOAuthFlow(db, { googleOAuth });
      setOAuthStateCookie(reply, stateHash, config);
      return reply.redirect(authUrl);
    }
  );

  app.get(
    '/api/auth/google/callback',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const cookieStateHash = request.cookies?.[OAUTH_STATE_COOKIE_NAME];
      clearOAuthStateCookie(reply, config);

      const { code, state, error } = request.query || {};
      if (error) {
        return reply.redirect(`${config.appOrigin}/login?error=oauth_denied`);
      }
      if (typeof code !== 'string' || !code.trim() || typeof state !== 'string' || !state.trim()) {
        throw new AppError(400, 'OAUTH_CALLBACK_INVALID', 'Thiếu mã xác thực hoặc state OAuth.');
      }

      const { session } = await completeOAuthCallback(db, {
        code: code.trim(),
        state: state.trim(),
        cookieStateHash,
        config,
        googleOAuth,
      });

      setSessionCookie(reply, session.rawToken, config);
      return reply.redirect(`${config.appOrigin}/`);
    }
  );

  app.post(
    '/api/auth/logout',
    { preHandler: guards.requireAuthenticatedMutation },
    async (request, reply) => {
      await revokeSession(db, request.auth.sessionId);
      clearSessionCookie(reply, config);
      return reply.code(204).send();
    }
  );

  app.get('/api/me', { preHandler: guards.requireAuth }, async (request) => ({
    parent: request.auth.parent,
    csrf_token: request.auth.csrfToken,
  }));

  app.patch(
    '/api/me',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { body: updateMeBodySchema },
    },
    async (request) => {
      const parent = await updateParentProfile(db, {
        parentId: request.auth.parent.id,
        input: request.body,
      });
      return { parent };
    }
  );

  app.delete(
    '/api/me/demo-data',
    { preHandler: guards.requireAuthenticatedMutation },
    async (request) => deleteDemoDataForParent(db, { parentId: request.auth.parent.id })
  );

  app.delete(
    '/api/me',
    { preHandler: guards.requireAuthenticatedMutation },
    async (request, reply) => {
      await deleteParentAccount(db, request.auth.parent.id);
      clearSessionCookie(reply, config);
      return reply.code(204).send();
    }
  );
}
