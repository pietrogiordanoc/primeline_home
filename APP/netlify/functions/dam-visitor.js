import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { jsonResponse } from '../shared/admin-auth.js';
import { createAccess, getAccessStores } from '../shared/dam-access.js';
import { getDamStorage, getDamStores } from '../shared/dam.js';
import { createVisitorHandler } from '../shared/dam-visitor.js';

const handler = async (event) => {
  try {
    const [accessStores, stores, { storage }] = await Promise.all([getAccessStores(), getDamStores(), getDamStorage()]);
    return await createVisitorHandler({ access: createAccess({ stores: accessStores }), stores, storage })(event);
  } catch (error) {
    console.error('DAM visitor service unavailable.', error);
    return jsonResponse({ error: 'The service is temporarily unavailable.' }, 503);
  }
};

export default adaptNetlifyHandler(handler);
