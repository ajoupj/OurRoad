export type CopyEntry = string | { readonly screen: string; readonly speech: string };
export type CopyTable = Record<string, CopyEntry>;
