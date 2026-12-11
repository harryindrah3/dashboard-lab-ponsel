import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// Ingress guard must run before any DNS/TLS/network activity.
test('invalid browser origins paths methods framing and config never reach upstream', async()=>{
  const {createProxy}=await import('../lib/sandbox-proxy.js');
  let calls=0;
  const proxy=createProxy({env:{LAB_SANDBOX_BRIDGE_KEY:'a'.repeat(64)},send:()=>{calls++;throw new Error('network must not be used');}});
  const cases=[
    [new Request('https://evil.example/api/sandbox/session'),403],
    [new Request('https://labponsel.vercel.app/api/sandbox/session',{headers:{host:'evil.example'}}),403],
    [new Request('https://labponsel.vercel.app/api/sandbox/session',{headers:{origin:'https://evil.example'}}),403],
    [new Request('https://labponsel.vercel.app/api/sandbox/session',{headers:{'sec-fetch-site':'cross-site'}}),403],
    [new Request('https://labponsel.vercel.app/api/sandbox/session?url=https://evil.example'),404],
    [new Request('https://labponsel.vercel.app/api/sandbox/anything'),404],
    [new Request('https://labponsel.vercel.app/api/sandbox/login',{method:'OPTIONS'}),405],
    [new Request('https://labponsel.vercel.app/api/sandbox/login',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),403],
    [new Request('https://labponsel.vercel.app/api/sandbox/login',{method:'POST',headers:{origin:'https://labponsel.vercel.app','content-type':'text/plain'},body:'{}'}),415],
    [new Request('https://labponsel.vercel.app/api/sandbox/session',{headers:{cookie:'lp_dashboard_session=one; lp_dashboard_session=two'}}),400],
    [new Request('https://labponsel.vercel.app/api/sandbox/login',{method:'POST',headers:{origin:'https://labponsel.vercel.app','content-type':'application/json'},body:'x'.repeat(16385)}),413],
  ];
  for(const [request,status] of cases)assert.equal((await proxy(request)).status,status,request.url);
  const unconfigured=createProxy({env:{},send:()=>{calls++;throw new Error('must not send');}});
  assert.equal((await unconfigured(new Request('https://labponsel.vercel.app/api/sandbox/session'))).status,503);
  assert.equal(calls,0);
});

// End-to-end transport tracer bullet: real HTTPS, raw JSON and cookie/CSRF.
test('all allowlisted actions preserve raw body CSRF and safe session cookies', async()=>{
  const {createProxy}=await import('../lib/sandbox-proxy.js');
  const https=await import('node:https'), os=await import('node:os');
  const {execFileSync}=await import('node:child_process');
  const dir=fs.mkdtempSync(`${os.tmpdir()}/lp-proxy-actions-`);
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=labponsel-sandbox.duckdns.org','-addext','subjectAltName=DNS:labponsel-sandbox.duckdns.org','-keyout',`${dir}/key`,'-out',`${dir}/cert`],{stdio:'ignore'});
  const ca=fs.readFileSync(`${dir}/cert`),seen=[];
  const cookie='lp_dashboard_session=opaque; Path=/; Secure; HttpOnly; SameSite=Strict';
  const upstream=https.createServer({key:fs.readFileSync(`${dir}/key`),cert:ca},(req,res)=>{
    const chunks=[]; req.on('data',x=>chunks.push(x));req.on('end',()=>{
      seen.push({path:req.url,method:req.method,headers:req.headers,raw:Buffer.concat(chunks).toString()});
      res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':cookie});res.end('{"transport":"ok"}');
    });
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  try{
    const proxy=createProxy({env:{LAB_SANDBOX_BRIDGE_KEY:'a'.repeat(64)},send:(opts,cb)=>https.request({...opts,port:upstream.address().port,family:4,ca,lookup:(_h,_o,cb)=>cb(null,'127.0.0.1',4)},cb)});
    for(const action of ['login','preview','commit','logout']){
      const raw='{ "raw": 1, "raw": 2 }';
      const response=await proxy(new Request(`https://labponsel.vercel.app/api/sandbox/${action}`,{method:'POST',headers:{origin:'https://labponsel.vercel.app','content-type':'application/json','x-csrf-token':'tokenCSRF','cookie':'other=private; lp_dashboard_session=opaque','authorization':'Bearer should-not-forward','x-lab-sandbox-bridge':'forged'},body:raw}));
      assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),cookie);
      const record=seen.at(-1);
      assert.equal(record.path,`/api/${action}`);assert.equal(record.method,'POST');assert.equal(record.raw,raw);
      assert.equal(record.headers['x-csrf-token'],'tokenCSRF');assert.equal(record.headers.origin,'https://labponsel.vercel.app');
      assert.equal(record.headers.cookie,'lp_dashboard_session=opaque');assert.equal(record.headers.authorization,undefined);
      assert.equal(record.headers['x-lab-sandbox-bridge'],'a'.repeat(64));
      assert.equal(record.headers['transfer-encoding'],undefined);
      assert.equal(Number(record.headers['content-length']),Buffer.byteLength(raw));
    }
    const rewritten=await proxy(new Request('https://labponsel.vercel.app/api/sandbox?action=catalog'));
    assert.equal(rewritten.status,200);assert.equal(seen.at(-1).path,'/api/catalog');
  }finally{await new Promise(resolve=>upstream.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});

test('upstream failures redirects malformed data and unsafe cookies fail closed',async()=>{
  const {createProxy}=await import('../lib/sandbox-proxy.js');
  const https=await import('node:https'),os=await import('node:os');
  const {execFileSync}=await import('node:child_process');
  const dir=fs.mkdtempSync(`${os.tmpdir()}/lp-proxy-failure-`);
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=labponsel-sandbox.duckdns.org','-addext','subjectAltName=DNS:labponsel-sandbox.duckdns.org','-keyout',`${dir}/key`,'-out',`${dir}/cert`],{stdio:'ignore'});
  const ca=fs.readFileSync(`${dir}/cert`);let mode;
  const upstream=https.createServer({key:fs.readFileSync(`${dir}/key`),cert:ca},(req,res)=>{
    const headers={'Content-Type':'application/json'};
    if(mode==='redirect'){res.writeHead(302,{...headers,location:'https://evil.example'});res.end('{}');return;}
    if(mode==='unsafe-cookie')headers['Set-Cookie']='lp_dashboard_session=opaque; Domain=duckdns.org; Path=/';
    if(mode==='multiple-cookies')headers['Set-Cookie']=['one=a','two=b'];
    if(mode==='html')headers['Content-Type']='text/html';
    if(mode==='reset'){req.socket.destroy();return;}
    res.writeHead(200,headers);
    res.end(mode==='bad-json'?'not JSON':mode==='huge'?'x'.repeat(1048577):'{}');
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const send=(opts,cb)=>https.request({...opts,port:upstream.address().port,family:4,ca,lookup:(_h,_o,cb)=>cb(null,'127.0.0.1',4)},cb);
  const env={LAB_SANDBOX_BRIDGE_KEY:'a'.repeat(64)};
  const make=()=>new Request('https://labponsel.vercel.app/api/sandbox/session');
  try{
    const proxy=createProxy({env,send});
    for(mode of ['redirect','unsafe-cookie','multiple-cookies','html','bad-json','huge','reset']){
      const response=await proxy(make());assert.equal(response.status,502,mode);assert.equal(response.headers.get('set-cookie'),null);
      assert.deepEqual(await response.json(),{error:'sandbox_upstream_unavailable'});
    }
    mode='ok';
    const untrusted=createProxy({env,send:(opts,cb)=>https.request({...opts,port:upstream.address().port,family:4,lookup:(_h,_o,cb)=>cb(null,'127.0.0.1',4)},cb)});
    assert.equal((await untrusted(make())).status,502,'untrusted self signed must not pass');
    const wrongName=createProxy({env,send:(opts,cb)=>https.request({...opts,port:upstream.address().port,family:4,ca,servername:'wrong.example',lookup:(_h,_o,cb)=>cb(null,'127.0.0.1',4)},cb)});
    assert.equal((await wrongName(make())).status,502,'wrong certificate name must not pass');
  }finally{await new Promise(resolve=>upstream.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});

test('Vercel entry exposes a fetch handler and exact six-route rewrites',async()=>{
  const entry=new URL('../api/sandbox.js',import.meta.url), config=new URL('../vercel.json',import.meta.url);
  assert.ok(fs.existsSync(fileURLToPath(entry)),'Vercel entry missing');
  const {default:handler}=await import(entry);assert.equal(typeof handler.fetch,'function');
  const previous=process.env.LAB_SANDBOX_BRIDGE_KEY;delete process.env.LAB_SANDBOX_BRIDGE_KEY;
  try{assert.equal((await handler.fetch(new Request('https://labponsel.vercel.app/api/sandbox/session'))).status,503);}
  finally{if(previous!==undefined)process.env.LAB_SANDBOX_BRIDGE_KEY=previous;}
  const configuration=JSON.parse(fs.readFileSync(config));
  assert.deepEqual(configuration.rewrites.map(x=>x.source).sort(),['session','catalog','login','logout','preview','commit'].map(x=>`/api/sandbox/${x}`).sort());
  for(const r of configuration.rewrites)assert.equal(r.destination,`/api/sandbox?action=${r.source.split('/').at(-1)}`);
});

// First tracer bullet: a GET may only proxy the production dashboard origin.
test('same-origin session forwarding preserves TLS and no-store', async () => {
  const path = new URL('../lib/sandbox-proxy.js', import.meta.url);
  assert.ok(fs.existsSync(fileURLToPath(path)), 'same-origin proxy implementation missing');
  const {createProxy} = await import(path);
  const https = await import('node:https');
  const os = await import('node:os');
  const {execFileSync} = await import('node:child_process');
  const dir = fs.mkdtempSync(`${os.tmpdir()}/lp-proxy-tls-`);
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=labponsel-sandbox.duckdns.org','-addext','subjectAltName=DNS:labponsel-sandbox.duckdns.org','-keyout',`${dir}/key`,'-out',`${dir}/cert`],{stdio:'ignore'});
  const ca = fs.readFileSync(`${dir}/cert`);
  const upstream = https.createServer({key:fs.readFileSync(`${dir}/key`),cert:ca}, (req,res) => {
    assert.equal(req.url,'/api/session');
    assert.equal(req.headers.host,'labponsel-sandbox.duckdns.org');
    assert.equal(req.headers['x-lab-sandbox-bridge'],'a'.repeat(64));
    assert.equal(req.headers.cookie,'lp_dashboard_session=abc');
    res.writeHead(401,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*'});
    res.end('{"error":"unauthenticated"}'); // Transport fixture, not business data.
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  try {
    const send=(options, cb)=>https.request({...options,port:upstream.address().port,family:4,ca,lookup:(_host,_opts,cb)=>cb(null,'127.0.0.1',4)},cb);
    const proxy=createProxy({env:{LAB_SANDBOX_BRIDGE_KEY:'a'.repeat(64)},send});
    const response=await proxy(new Request('https://labponsel.vercel.app/api/sandbox/session',{headers:{cookie:'unrelated=secret; lp_dashboard_session=abc','sec-fetch-site':'same-origin'}}));
    assert.equal(response.status,401);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('access-control-allow-origin'),null);
    assert.deepEqual(await response.json(),{error:'unauthenticated'});
  } finally {await new Promise(resolve=>upstream.close(resolve)); fs.rmSync(dir,{recursive:true,force:true});}
});
