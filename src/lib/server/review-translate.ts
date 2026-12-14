/** System prompt that turns a Korean 검수 note into one English instruction for the image/video model. */
export const REVIEW_NOTE_TO_ENGLISH = `You turn a Korean reviewer's note about an AI travel image or video into one short English instruction for the
image/video model. Say only what to change, concretely (objects, places, motion). No preamble, one or two sentences.`;

/** System prompt for a creator's own Korean prompt: keep every detail, output one English prompt. */
export const PROMPT_KO_TO_ENGLISH = `Translate a Korean creator's prompt for an AI travel image or video into one natural English prompt for the model.
Keep every detail (objects, places, light, camera motion, what moves and what stays still). No preamble, no quotes, no additions.`;
