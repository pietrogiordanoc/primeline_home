import { createClient } from '@supabase/supabase-js';
import { ADMIN_SESSION_COOKIE, readCookie, requireAdminRequest } from './admin-auth.js';
import { HR_VIEWER_COOKIE,getHrViewerSession } from './hr-viewer-access.js';
export const createHrClient=()=>createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
export const authorizeHrRequest=async(event,{stateChanging=false,allowViewer=false,clientFactory=createHrClient,adminAuth=requireAdminRequest,viewerAuth=getHrViewerSession}={})=>{
  try{
    if(readCookie(event,ADMIN_SESSION_COOKIE)){
      const admin=await adminAuth(event,{stateChanging});
      if(admin.ok)return {ok:true,client:clientFactory(),mode:'admin'};
      if(admin.reason==='csrf')return {ok:false,status:403};
    }
    if(allowViewer&&!stateChanging&&readCookie(event,HR_VIEWER_COOKIE)){
      const viewer=await viewerAuth(event);if(viewer)return {ok:true,client:clientFactory(),mode:'viewer'};
    }
    const token=String(event.headers?.authorization||'').match(/^Bearer ([^\s]+)$/i)?.[1];
    if(!token)return {ok:false,status:401};
    const client=clientFactory(),result=await client.auth.getUser(token);
    if(result.error||!result.data?.user)return {ok:false,status:401};
    if(!['hr','admin'].includes(result.data.user.app_metadata?.role))return {ok:false,status:403};
    return {ok:true,client,mode:'hr'};
  }catch{return {ok:false,status:503};}
};
