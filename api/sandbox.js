// Vercel Node Web-standard handler: preserve raw JSON, including duplicate keys.
import {createProxy} from '../lib/sandbox-proxy.js';
export default {fetch(request) {return createProxy()(request);}};
