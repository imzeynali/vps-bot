/** زون UpCloud (fi-hel1) ← کد کشور (fi)؛ UpCloud برای انگلستان «uk» می‌نویسد ولی کد کشور «gb» است */
export const ccOfZone = (zone: string): string => {
  const p = zone.slice(0, 2).toLowerCase();
  return p === "uk" ? "gb" : p;
};
