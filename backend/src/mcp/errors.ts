/** Tells an assistant whether it can recover from a tool error, and how. */
const PREVIEW_AGAIN = 'Call preview_order, show the user the result, and after they approve call place_order with the new confirmation_id.';
const OTHER_CHOICE = 'Tell the user why, and choose a different dish, quantity or restaurant. Do not loosen their restrictions yourself.';

const NEXT: Record<string, string> = {
  CART_RESTAURANT_CONFLICT: 'Ask the user whether to drop the current items. If they agree, retry with replace_cart=true.',
  CONFIRMATION_REQUIRED: PREVIEW_AGAIN, CONFIRMATION_INVALID: PREVIEW_AGAIN, CONFIRMATION_EXPIRED: PREVIEW_AGAIN, CART_CHANGED: PREVIEW_AGAIN,
  HIGH_VALUE_CONFIRMATION_REQUIRED: 'Ask the user to approve this exact amount. Only then call place_order again with acknowledge_high_value=true.',
  BUDGET_ACK_REQUIRED: 'Ask the user to approve going over their saved budget. Only then call place_order again with acknowledge_over_budget=true.',
  EMPTY_CART: 'Add a dish with add_to_cart first.',
  DIET_CONFLICT: OTHER_CHOICE, ALLERGEN_CONFLICT: OTHER_CHOICE, BUDGET_EXCEEDED: OTHER_CHOICE, ETA_EXCEEDED: OTHER_CHOICE,
  RESTAURANT_CLOSED: OTHER_CHOICE, WRONG_CITY: OTHER_CHOICE,
  DISH_NOT_FOUND: 'Use a dish_id from search_restaurants, get_menu or view_cart.',
  RESTAURANT_NOT_FOUND: 'Use a restaurant_id from search_restaurants.',
  VALIDATION_ERROR: 'Correct the arguments and call again.',
  RATE_LIMITED: 'Wait a minute, then try again.',
  INTERNAL_ERROR: 'Try once more. If it fails again, tell the user.',
};

/** Codes with no entry in NEXT cannot be fixed by calling again, so they are not recoverable. */
export const recovery = (code: string) => ({
  recoverable: code in NEXT,
  next_step: NEXT[code] ?? (code === 'ALLERGEN_UNVERIFIABLE'
    ? 'Tell the user ordering is blocked for this allergy. Only the user can lift the block, in the Twiggy Genie web app.'
    : 'Tell the user. Do not retry.'),
});
