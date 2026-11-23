export const isAndroidPreview = import.meta.env.MODE === "android";
export const isPhonePreview = import.meta.env.MODE === "ios" || isAndroidPreview;
