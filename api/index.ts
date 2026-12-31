let appPromise: Promise<(req: unknown, res: unknown) => unknown> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = import('../apps/server/dist/index.js').then((m) => m.createApp() as unknown as (req: unknown, res: unknown) => unknown);
  }
  return appPromise;
}

export default async function handler(req: unknown, res: unknown) {
  const app = await getApp();
  return app(req, res);
}
