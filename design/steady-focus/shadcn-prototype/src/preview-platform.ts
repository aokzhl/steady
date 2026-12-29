export const isAndroidPreview = import.meta.env.MODE === "android";
export const isPhonePreview = import.meta.env.MODE === "ios" || isAndroidPreview;

// Reference states that references/capture.mjs opens by URL (#137). `?create=minimal` makes ＋ on
// the phone open the minimal MVP create sheet instead of the full «Новая задача» form (#152), and
// `?tasks=empty` starts with an empty storage, because the phone previews keep no localStorage unless
// `?storage=local` asks for it: then they keep their data like the Mac, so that the capture can seed
// states the demo data lacks.
const search = new URLSearchParams(location.search);
// PROTOTYPE: the throwaway builds of «Ассистент» (assistant-engine.ts) keep nothing between reloads.
export const assistantPreview = import.meta.env.VITE_ASSISTANT === "1";
export const keepsStorage = !assistantPreview && (!isPhonePreview || search.get("storage") === "local");
export const minimalCreate = isPhonePreview && search.get("create") === "minimal";
export const emptyStorage = search.get("tasks") === "empty";
