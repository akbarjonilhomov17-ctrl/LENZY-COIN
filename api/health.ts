export default function handler(
  _req: { method?: string },
  res: { status: (code: number) => { json: (body: unknown) => void } }
) {
  const botConfigured = Boolean((process.env.BOT_TOKEN || '').trim());
  res.status(200).json({
    ok: true,
    runtime: 'vercel',
    botConfigured,
    botOnline: botConfigured,
  });
}
