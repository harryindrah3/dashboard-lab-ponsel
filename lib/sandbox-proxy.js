import https from 'node:https';
const HOST='labponsel-sandbox.duckdns.org';
function reply(status,data) {
  return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vercel-CDN-Cache-Control':'no-store','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function createProxy({env=process.env,send=https.request}={}) {
  return async request=>{
    const url=new URL(request.url), ui='https://labponsel.vercel.app';
    const origin=request.headers.get('origin'), site=request.headers.get('sec-fetch-site');
    if(url.origin!==ui || (request.headers.has('host') && request.headers.get('host')!=='labponsel.vercel.app') || (origin!==null && origin!==ui) || (site!==null && !['same-origin','none'].includes(site)))return reply(403,{error:'sandbox_origin_denied'});
    let action;
    const pathAction=url.pathname.match(/^\/api\/sandbox\/([A-Za-z]+)$/)?.[1];
    const queryKeys=[...url.searchParams.keys()];
    if(pathAction && queryKeys.every(k=>k==='action'))action=pathAction;
    else if(url.pathname==='/api/sandbox' && queryKeys.join(',')==='action')action=url.searchParams.get('action');
    const methods={session:'GET',catalog:'GET',login:'POST',logout:'POST',preview:'POST',commit:'POST'};
    if(!Object.hasOwn(methods,action))return reply(404,{error:'sandbox_route_not_found'});
    if(request.method!==methods[action])return reply(405,{error:'sandbox_method_not_allowed'});
    if(request.method==='POST' && origin!==ui)return reply(403,{error:'sandbox_origin_denied'});
    const cookies=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.split('=',1)[0]==='lp_dashboard_session');
    if(cookies.length>1 || (cookies.length===1 && !/^lp_dashboard_session=[A-Za-z0-9_-]{1,128}$/.test(cookies[0])))return reply(400,{error:'sandbox_cookie_invalid'});
    let body;
    if(request.method==='POST'){
      if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply(415,{error:'sandbox_json_required'});
      if(request.headers.has('transfer-encoding') || (request.headers.has('content-encoding') && request.headers.get('content-encoding')!=='identity'))return reply(400,{error:'sandbox_framing_invalid'});
      const length=request.headers.get('content-length');
      if(length!==null && !/^[0-9]{1,5}$/.test(length))return reply(400,{error:'sandbox_framing_invalid'});
      if(length!==null && Number(length)>16384)return reply(413,{error:'sandbox_body_too_large'});
      const reader=request.body?.getReader(), chunks=[];let size=0;
      try {
        if(!reader)return reply(400,{error:'sandbox_body_empty'});
        while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();return reply(413,{error:'sandbox_body_too_large'});}chunks.push(Buffer.from(value));}
      } catch{return reply(400,{error:'sandbox_body_invalid'});}
      if(size<1 || (length!==null && Number(length)!==size))return reply(400,{error:'sandbox_framing_invalid'});
      body=Buffer.concat(chunks);
    }
    if(!/^[a-f0-9]{64}$/.test(env.LAB_SANDBOX_BRIDGE_KEY||''))return reply(503,{error:'sandbox_not_configured'});
    const response=await new Promise(resolve=>{
      let outgoing,settled=false;
      const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);request.signal.removeEventListener('abort',abort);resolve(value);};
      const fail=()=>finish(reply(502,{error:'sandbox_upstream_unavailable'}));
      const abort=()=>{outgoing?.destroy();fail();};
      const timer=setTimeout(abort,12000);
      request.signal.addEventListener('abort',abort,{once:true});
      if(request.signal.aborted){abort();return;}
      const headers={Host:HOST,Origin:ui,'Sec-Fetch-Site':'same-origin','X-Lab-Sandbox-Bridge':env.LAB_SANDBOX_BRIDGE_KEY};
      if(cookies[0])headers.Cookie=cookies[0];
      if(request.headers.has('x-csrf-token'))headers['X-CSRF-Token']=request.headers.get('x-csrf-token');
      if(body){headers['Content-Type']='application/json';headers['Content-Length']=String(body.length);}
      try{
        outgoing=send({hostname:HOST,port:443,path:`/api/${action}`,method:request.method,headers},upstream=>{
          const status=upstream.statusCode;
          const cookie=upstream.headers['set-cookie'];
          const safeCookie=/^lp_dashboard_session=(?:[A-Za-z0-9_-]{1,128}; Path=\/; Secure; HttpOnly; SameSite=Strict|; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Strict)$/;
          if(![200,400,401,403,404,405,409,413,415,422,429,500,503].includes(status) || upstream.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json' || (cookie && (cookie.length!==1 || !safeCookie.test(cookie[0])))){
            upstream.destroy();fail();return;
          }
          const chunks=[];let size=0;
          upstream.on('error',fail);upstream.on('aborted',fail);
          upstream.on('data',chunk=>{size+=chunk.length;if(size>1048576){upstream.destroy();fail();return;}chunks.push(chunk);});
          upstream.on('end',()=>{
            if(settled)return;
            const raw=Buffer.concat(chunks);
            try{const data=JSON.parse(raw.toString('utf8'));if(data===null || typeof data!=='object' || Array.isArray(data))throw new Error();}
            catch{fail();return;}
            const responseHeaders=reply(status,{}).headers;
            if(cookie)responseHeaders.set('Set-Cookie',cookie[0]);
            finish(new Response(raw,{status,headers:responseHeaders}));
          });
        });
        outgoing.on('error',fail);
        outgoing.end(body);
      }catch{outgoing?.destroy();fail();}
    });
    return response;
  };
}
