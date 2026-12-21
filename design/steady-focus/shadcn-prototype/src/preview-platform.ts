export const isAndroidPreview = import.meta.env.MODE === "android";
export const isPhonePreview = import.meta.env.MODE === "ios" || isAndroidPreview;

// Reference states that references/capture.mjs opens by URL (#137). `?create=minimal` makes ＋ on
// the phone open the minimal MVP create sheet instead of the full «Новая задача» form (#152), and
// `?tasks=empty` starts with an empty storage, because the phone previews keep no localStorage.
const search = new URLSearchParams(location.search);
export const minimalCreate = isPhonePreview && search.get("create") === "minimal";
export const emptyStorage = search.get("tasks") === "empty";
