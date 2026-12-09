import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { ADMIN_EMAIL, jsonResponse, parseJsonBody, readCookie, requireAdminRequest } from '../shared/admin-auth.js';
import { createAccess, getAccessStores, getDamActivityStore, SESSION_COOKIE } from '../shared/dam-access.js';
import { DamError, createDam, getDamStorage, getDamStores } from '../shared/dam.js';

export const createDamAdminHandler = ({
  authorize = requireAdminRequest,
  openAccessStores = getAccessStores,
  openActivityStore = getDamActivityStore,
  openDamStores = getDamStores,
  openStorage = getDamStorage,
  makeAccess = createAccess
} = {}) => async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  let authorization;
  try {
    authorization = await authorize(event, { stateChanging: true });
  } catch (error) {
    console.error('DAM authorization could not be checked.', error);
    return jsonResponse({ error: 'Authorization is temporarily unavailable.' }, 503);
  }
  if (!authorization.ok) {
    return authorization.reason === 'csrf'
      ? jsonResponse({ error: 'Request could not be completed.' }, 403)
      : jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  if (readCookie(event, SESSION_COOKIE)) {
    try {
      const access = makeAccess({ stores: await openAccessStores() });
      if ((await access.visitorSession(event))?.preview) return jsonResponse({ error: 'Preview sessions cannot use administrator actions.' }, 403);
    } catch (error) {
      console.error('DAM preview session could not be checked.', error);
      return jsonResponse({ error: 'Authorization is temporarily unavailable.' }, 503);
    }
  }

  const { payload, error } = parseJsonBody(event, 512 * 1024);
  if (error || typeof payload.action !== 'string') {
    return jsonResponse({ error: 'Invalid request.' }, error === 'too-large' ? 413 : 400);
  }

  try {
    const { action, ...input } = payload;
    const [stores, { storage, supabaseUrl }] = await Promise.all([openDamStores(), openStorage()]);
    const result = await createDam({ stores, storage, supabaseUrl })(action, input);
    if ((action === 'asset.list' && input.logVisit !== false) || action === 'folder.download' || (action === 'asset.sign' && input.mode === 'download')) {
      try {
        const access = makeAccess({ stores: { events: await openActivityStore() } });
        const collection = action === 'asset.list' ? result.collection :
          await stores.collections.get(input.collectionId, { type: 'json' });
        const item = action === 'asset.sign' || action === 'folder.download' ?
          await stores.assets.get(`${input.collectionId}/${input.id}`, { type: 'json' }) : null;
        await access.log(event, action === 'asset.list' ? 'collection_visit' : 'download_requested', ADMIN_EMAIL, {
          collectionId: input.collectionId, collectionName: collection?.name || null,
          ...(item ? { assetId: item.id, assetName: item.name } : {})
        });
      } catch (error) {
        console.error('DAM administrator activity could not be recorded.', error);
        result.activityWarning = 'This action could not be recorded in the Activity Log.';
      }
    }
    return jsonResponse(result);
  } catch (caught) {
    if (caught instanceof DamError) return jsonResponse({ error: caught.message }, caught.status);
    console.error('DAM request failed.', caught);
    return jsonResponse({ error: 'The request could not be completed. Please try again.' }, 500);
  }
};

export default adaptNetlifyHandler(createDamAdminHandler());
