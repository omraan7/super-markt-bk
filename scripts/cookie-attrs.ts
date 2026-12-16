// Checks the attributes of the login cookie for the current environment (no database needed).
//   NODE_ENV=production npx tsx scripts/cookie-attrs.ts
// It prints the Set-Cookie header of a login-like and a logout response.
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.JWT_SECRET ??= 'cookie-attrs-secret-'.padEnd(40, 'x');
for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) process.env[k] ??= 'x';
process.env.SMTP_PORT ??= '25';
process.env.FRONTEND_URL ??= 'https://shop.example.com';
import express from 'express';
import jwt from 'jsonwebtoken';
const { setAuthCookie, clearAuthCookie } = await import('../src/lib/utils/cookie.js');
const app = express();
app.get('/set', (_req, res) => { setAuthCookie(res, jwt.sign({}, process.env.JWT_SECRET!, { expiresIn: '24h' })); res.end(); });
app.get('/clear', (_req, res) => { clearAuthCookie(res); res.end(); });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
for (const p of ['/set', '/clear']) {
  const c = (await fetch(base + p)).headers.get('set-cookie') ?? '';
  console.log(`${p}: ${c.replace(/sm_token=[^;]{20,}/, 'sm_token=<jwt>')}`);
}
server.close();
