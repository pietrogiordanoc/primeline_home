import { randomBytes, randomUUID } from 'node:crypto';
import { ADMIN_CHALLENGE_COOKIE, ADMIN_EMAIL, isSameOrigin, jsonResponse, makeCookie, parseJsonBody, readCookie } from './admin-auth.js';

const VISITOR_CHALLENGE_COOKIE = '__Host-pl-dam-code';

export const createDamLoginHandler = ({ requestAdmin, verifyAdmin, visitor }) => async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const { payload, error } = parseJsonBody(event, 128 * 1024);
  if (error || typeof payload.email !== 'string' || payload.email.length > 254 ||
      !['login.request', 'login.verify'].includes(payload.action)) {
    return jsonResponse({ error: 'Invalid request.' }, 400);
  }
  const admin = payload.email.trim().toLowerCase() === ADMIN_EMAIL;
  const request = payload.action === 'login.request';
  const forwarded = {
    ...event,
    body: JSON.stringify({ ...payload, action: request ? 'auth.request' : 'auth.verify' }),
    isBase64Encoded: false
  };
  const result = admin ? await (request ? requestAdmin : verifyAdmin)(forwarded) : await visitor(forwarded);
  if (request && result.statusCode === 202) {
    const cookies = result.multiValueHeaders?.['Set-Cookie'] || [];
    const adminCookie = cookies.find((cookie) => cookie.startsWith(`${ADMIN_CHALLENGE_COOKIE}=`)) ||
      makeCookie(ADMIN_CHALLENGE_COOKIE, readCookie(event, ADMIN_CHALLENGE_COOKIE) || randomUUID(), 10 * 60);
    const visitorCookie = cookies.find((cookie) => cookie.startsWith(`${VISITOR_CHALLENGE_COOKIE}=`)) ||
      makeCookie(VISITOR_CHALLENGE_COOKIE, readCookie(event, VISITOR_CHALLENGE_COOKIE) || randomBytes(32).toString('hex'), 30 * 60);
    return { ...result, multiValueHeaders: { ...result.multiValueHeaders, 'Set-Cookie': [adminCookie, visitorCookie] } };
  }
  if (!request && result.statusCode === 200) {
    return { ...result, body: JSON.stringify({ ...JSON.parse(result.body), role: admin ? 'admin' : 'visitor' }) };
  }
  return result;
};
