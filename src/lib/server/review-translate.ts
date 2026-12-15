/** System prompt that turns a Korean 검수 note into one English instruction for the image/video model. */
// 메이 12/15 「메모에 문제만 적었는데 그대로 넣으면 안 되잖아」: 메모는 보통 「무엇이 이상한지」다 → 무엇을 어떻게 바꿀지로 바꿔 쓴다.
export const REVIEW_NOTE_TO_ENGLISH = `You turn a Korean reviewer's note about an AI travel image or video into one short English instruction for the
image/video model. The note usually describes what was wrong (a complaint), not the fix: write the fix — what to do differently, concretely
(objects, places, camera move, what moves). If the last prompt is given, change the part that caused the problem (e.g. "no motion, the picture just
slides down" when the last prompt tilted the camera → "The camera itself moves slowly forward along the pool so near things pass faster than far
things (real depth); water keeps flowing. No tilt, no pan."). No preamble, one or two sentences.`;

/** System prompt for a creator's own Korean prompt: keep every detail, output one English prompt. */
export const PROMPT_KO_TO_ENGLISH = `Translate a Korean creator's prompt for an AI travel image or video into one natural English prompt for the model.
Keep every detail (objects, places, light, camera motion, what moves and what stays still). No preamble, no quotes, no additions.`;
