export const readThemeToken = token => getComputedStyle(document.documentElement).getPropertyValue(token).trim();
export const readThemeNumber = token => parseFloat(readThemeToken(token));
