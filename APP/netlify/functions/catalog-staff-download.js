import { getScopedCatalogEmployeeSession } from '../shared/catalog-seller-auth.js';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import {
  CATALOG_PUBLIC_URL,
  jsonResponse
} from '../shared/catalog-guest-access.js';

export const createCatalogStaffDownloadHandler = (dependencies = {}) => async (event) => {
  if (event.httpMethod !== 'GET') return jsonResponse({ error: 'Method not allowed.' }, 405);
  try {
    const session = await getScopedCatalogEmployeeSession(event, dependencies);
    if (!session) return jsonResponse({ error: 'Employee catalog access is required.' }, 401);

    const url = new URL(CATALOG_PUBLIC_URL);
    url.searchParams.set('download', 'Prime-Line-Catalog.pdf');
    return {
      statusCode: 302,
      headers: {
        Location: url.toString(),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer'
      },
      body: ''
    };
  } catch {
    return jsonResponse({ error: 'The staff catalog download is temporarily unavailable.' }, 503);
  }
};

export default adaptNetlifyHandler(createCatalogStaffDownloadHandler());
