import { handleCatat } from '../lib/catat.js';

export default {
  fetch(request) {
    return handleCatat(request);
  },
};
