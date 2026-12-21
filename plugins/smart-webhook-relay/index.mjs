export function createPlugin(ctx, { Router }) {
  const router = Router();
  const loadedAt = new Date().toISOString();

  router.get('/status', (_req, res) => {
    res.json({
      ok: true,
      plugin: 'smart-webhook-relay',
      version: '1.0.0',
      loadedAt,
      appVersion: ctx.getAppVersion(),
    });
  });

  router.post('/preview', (req, res) => {
    const title = String(req.body?.title || 'วาระงานทดสอบ').slice(0, 140);
    res.json({
      ok: true,
      formatted: `[ปภ.ระยอง] ${title}`,
      timestamp: ctx.getBangkokNow().toISOString(),
    });
  });

  return {
    router,
    healthCheck: () => ({ ok: true, detail: 'smart-webhook-relay ready' }),
    dispose: () => {},
  };
}
