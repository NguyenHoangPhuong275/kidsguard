export function registerHealthRoutes(app, { db }) {
  app.get('/api/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return reply.code(200).send({ status: 'ok', db: 'ok' });
    } catch {
      return reply.code(503).send({ status: 'error', db: 'error' });
    }
  });
}
