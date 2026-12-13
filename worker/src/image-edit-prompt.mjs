// Keep provider instructions minimal: verbose meta-prompts can trigger
// false-positive output moderation and can override the user's exact edit.
export function buildImageEditPrompt(userPrompt) {
  const prompt = String(userPrompt || "").trim();
  if (!prompt || prompt.length > 1600) {
    const error = new Error("IMAGE_EDIT_PROMPT_INVALID");
    error.retryable = false;
    throw error;
  }
  return prompt;
}
