import { handleTerbit } from '../lib/snapshot-live.js';

export default {
  fetch(request) {
    return handleTerbit(request);
  },
};
