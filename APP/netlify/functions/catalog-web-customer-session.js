import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { jsonResponse } from '../shared/catalog-guest-access.js';
import { clearWebCustomerCookie, validateWebCustomerSession } from '../shared/catalog-web-customer.js';

export const createWebCustomerSessionHandler = (dependencies = {}) => async event => {
  if (event.httpMethod !== 'GET') return jsonResponse({ error: 'Method not allowed.' }, 405);
  try {
    const session = await validateWebCustomerSession(event, dependencies);
    if (!session) return jsonResponse({ authenticated: false }, 401, [clearWebCustomerCookie()]);
    return jsonResponse({ authenticated: true, resource: 'catalog-web-customer', expiresAt: session.accessExpiresAt });
  } catch {
    return jsonResponse({ error: 'Catalog access could not be verified.' }, 503);
  }
};

export default adaptNetlifyHandler(createWebCustomerSessionHandler());
