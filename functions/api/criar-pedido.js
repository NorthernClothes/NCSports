import { handleCreateOrder, wrap } from '../_lib/checkout.js';
export const onRequestPost = wrap(handleCreateOrder);
