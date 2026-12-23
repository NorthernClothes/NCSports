import { handleProntaEntrega, wrap } from '../_lib/checkout.js';
export const onRequestGet = wrap(handleProntaEntrega);
