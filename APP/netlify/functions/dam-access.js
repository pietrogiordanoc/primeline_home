import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { getAdminSession, jsonResponse, parseJsonBody } from '../shared/admin-auth.js';
import { createAccess, createAccessHandler, getAccessStores, sendVisitorCode } from '../shared/dam-access.js';
import { createDamLoginHandler } from '../shared/dam-login.js';
import { createRequestAdminCodeHandler } from './request-admin-code.js';
import { verifyAdminCodeHandler } from './verify-admin-code.js';

const visitor = async (event) => {
  try {
    const access = createAccess({ stores: await getAccessStores(), sendCode: sendVisitorCode });
    return await createAccessHandler({ access, getAdminSession })(event);
  } catch (error) {
    console.error('DAM access service unavailable.', error);
    return jsonResponse({ error: 'The service is temporarily unavailable.' }, 503);
  }
};

const login = createDamLoginHandler({
  requestAdmin: createRequestAdminCodeHandler(),
  verifyAdmin: verifyAdminCodeHandler,
  visitor
});

const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  const { payload, error } = parseJsonBody(event, 128 * 1024);
  if (error) return jsonResponse({ error: 'Invalid request.' }, 400);
  return ['login.request', 'login.verify'].includes(payload.action) ? login(event) : visitor(event);
};

export default adaptNetlifyHandler(handler);
