import { handleManualProducts, wrap } from '../_lib/checkout.js';
export const onRequestGet = wrap(handleManualProducts);
