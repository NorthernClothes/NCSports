import { handleOrderStatus, wrap } from '../_lib/checkout.js';
export const onRequestPost = wrap(handleOrderStatus);
