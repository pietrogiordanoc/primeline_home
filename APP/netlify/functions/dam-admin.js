import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { jsonResponse, parseJsonBody, requireAdminRequest } from '../shared/admin-auth.js';
import { DamError, createDam, getDamStorage, getDamStores } from '../shared/dam.js';

const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  let authorization;
  try {
    authorization = await requireAdminRequest(event, { stateChanging: true });
  } catch (error) {
    console.error('DAM authorization could not be checked.', error);
    return jsonResponse({ error: 'Authorization is temporarily unavailable.' }, 503);
  }
  if (!authorization.ok) {
    return authorization.reason === 'csrf'
      ? jsonResponse({ error: 'Request could not be completed.' }, 403)
      : jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  const { payload, error } = parseJsonBody(event, 512 * 1024);
  if (error || typeof payload.action !== 'string') {
    return jsonResponse({ error: 'Invalid request.' }, error === 'too-large' ? 413 : 400);
  }

  try {
    const { action, ...input } = payload;
    const [stores, { storage, supabaseUrl }] = await Promise.all([getDamStores(), getDamStorage()]);
    const result = await createDam({ stores, storage, supabaseUrl })(action, input);
    return jsonResponse(result);
  } catch (caught) {
    if (caught instanceof DamError) return jsonResponse({ error: caught.message }, caught.status);
    console.error('DAM request failed.', caught);
    return jsonResponse({ error: 'The request could not be completed. Please try again.' }, 500);
  }
};

export default adaptNetlifyHandler(handler);
