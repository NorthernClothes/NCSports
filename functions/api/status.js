import { handleStatus, wrap } from '../_lib/checkout.js';
export const onRequestGet = wrap(handleStatus);
