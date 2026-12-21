export function createPlugin(ctx, { Router }) {
  const router = Router();
  const loadedAt = new Date().toISOString();

  router.get('/summary', (_req, res) => {
    const stats = ctx.getEventsSummary();
    res.json({
      ok: true,
      plugin: 'agenda-health-insights',
      version: '1.0.0',
      loadedAt,
      appVersion: ctx.getAppVersion(),
      stats,
    });
  });

  return {
    router,
    healthCheck: () => ({ ok: true, detail: 'agenda-health-insights ready' }),
    dispose: () => {},
  };
}
