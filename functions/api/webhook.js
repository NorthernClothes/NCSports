import { handleWebhook, wrap } from '../_lib/checkout.js';
export const onRequestPost = wrap(handleWebhook);
