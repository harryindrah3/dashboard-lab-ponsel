import { handleData } from '../lib/data-proxy.js';

export default {
  fetch(request) {
    return handleData(request);
  },
};
