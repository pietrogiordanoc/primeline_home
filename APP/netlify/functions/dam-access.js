import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { getAdminSession, jsonResponse } from '../shared/admin-auth.js';
import { createAccess, createAccessHandler, getAccessStores, sendVisitorCode } from '../shared/dam-access.js';

const handler = async (event) => {
  try {
    const access = createAccess({ stores: await getAccessStores(), sendCode: sendVisitorCode });
    return await createAccessHandler({ access, getAdminSession })(event);
  } catch (error) {
    console.error('DAM access service unavailable.', error);
    return jsonResponse({ error: 'The service is temporarily unavailable.' }, 503);
  }
};

export default adaptNetlifyHandler(handler);
